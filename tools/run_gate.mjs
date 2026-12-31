/* ===== 总闸：把检查串成一条命令（v0.9.11 配套）=====
 * 背景：tools 下 27 个脚本只有 6 个被 npm 命令引用，云端流水线又已删除，
 *       很多有价值的检查（结局可达性、翻译缺口、安全、离线可用性）全靠人记得手动跑。
 *
 * 三档：
 *   hook  推送前钩子用。不依赖浏览器：verify:offline + lint          （约 50 秒）
 *         verify:offline 里含双语三项：翻译层测试、选项类文字覆盖、界面代码字面量覆盖
 *   gate  默认档。hook + 四项浏览器检查 + 英文模式中文残留实测        （约 90 秒）
 *   full  完整档。gate + 三浏览器端到端 + 英文模式深入残留实测        （约 5 分钟）
 *
 * 依赖数据库的测试（账号接口测试会启动服务进程并用 SQLite；
 * 账号与云存档端到端同理）默认不在本机运行，需要时加 --with-db。
 * 用户的规定是：本机不启动数据库、不部署任何环境；这类测试一律放到 Instabox 沙箱上跑：
 *   npm run test:db:instabox
 *
 * 用法：
 *   npm run gate            默认档
 *   npm run gate:full       完整档
 *   node tools/run_gate.mjs --hook --if-stamped   推送前钩子内部调用
 *   node tools/run_gate.mjs --with-db             额外跑依赖数据库的测试（仅限允许跑数据库的环境）
 *
 * 通过标记：同一提交通过某一档后，结果记在 .gate-stamp（不入库）。
 *   之后对同一提交再跑同等或更低档位的检查会直接跳过——往多个远端连续推送时不会重复跑。
 *   工作区有未提交改动时不记标记（因为检查的其实是工作区，不是那个提交本身）。
 *
 * 退出码：0 全部通过；1 有检查未通过；2 无法确定要检查的提交。
 */
import { spawn, spawnSync } from 'node:child_process';
import net from 'node:net';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/* 内核目录与代理兜底（v0.9.227）--------------------------------------------
 * 镜像把 PLAYWRIGHT_BROWSERS_PATH 预设到 /opt/vm/preinstall/ms-playwright（只有 chromium-1169），
 * 跟本地 playwright 期望的 revision 不符，命中巡检/死按钮巡检一启动就报
 * `Executable doesn't exist at .../chromium_headless_shell-1228/...`（2026-12-22 实际踩到，白等一轮）。
 * 这里在任何子步骤之前挑一个真的含期望 revision 的根写回环境变量；
 * 另外给 127.0.0.1 补 NO_PROXY——本机代理会把 localhost 请求拦走。
 */
function pickBrowsersPath(){
  let rev = '';
  try{
    const data = JSON.parse(fs.readFileSync(path.join(ROOT, 'node_modules/playwright-core/browsers.json'), 'utf8'));
    rev = (data.browsers.find(b => b.name === 'chromium') || {}).revision || '';
  }catch(_){ /* 没装依赖就交给子步骤自己报错 */ }
  const roots = [
    process.env.PLAYWRIGHT_BROWSERS_PATH,
    path.join(process.env.HOME || '/root', '.cache', 'ms-playwright'),
    '/opt/vm/preinstall/ms-playwright',
  ].filter(Boolean);
  for(const root of roots){
    if(fs.existsSync(path.join(root, `chromium-${rev}`)) && fs.existsSync(path.join(root, `chromium_headless_shell-${rev}`))) return root;
  }
  return '';
}
const chosenBrowsersPath = pickBrowsersPath();
const prevBrowsersPath = process.env.PLAYWRIGHT_BROWSERS_PATH;
if(chosenBrowsersPath && chosenBrowsersPath !== prevBrowsersPath){
  process.env.PLAYWRIGHT_BROWSERS_PATH = chosenBrowsersPath;
  console.log(`[总闸] 内核目录改用 ${chosenBrowsersPath}（原值 ${prevBrowsersPath || '未设'} 不含期望 revision）`);
}
// NO_PROXY 只影响本机回环，追加而不覆盖已有值
const noProxy = (process.env.NO_PROXY || process.env.no_proxy || '');
for(const host of ['127.0.0.1', 'localhost']){
  if(!noProxy.split(',').map(v => v.trim()).includes(host)){
    process.env.NO_PROXY = (process.env.NO_PROXY ? process.env.NO_PROXY + ',' : '') + host;
    process.env.no_proxy = process.env.NO_PROXY;
  }
}
const STAMP = path.join(ROOT, '.gate-stamp');
const PORT = 4187;
const argv = process.argv.slice(2);
const MODE = argv.includes('--full') ? 'full' : argv.includes('--hook') ? 'hook' : 'gate';
const IF_STAMPED = argv.includes('--if-stamped');
// 依赖数据库的测试默认不跑（本机规则：数据库相关一律放到 Instabox）；--with-db 时才加进来
const WITH_DB = argv.includes('--with-db');
const RANK = { hook: 0, gate: 1, full: 2 };
const LABEL = { hook: '离线档', gate: '默认档', full: '完整档' };

function git(...args){
  return spawnSync('git', args, { cwd: ROOT, encoding: 'utf8' }).stdout.trim();
}
function readStamp(){
  try { return JSON.parse(fs.readFileSync(STAMP, 'utf8')); } catch(_) { return null; }
}
function hasEslint(){
  return fs.existsSync(path.join(ROOT, 'node_modules', '.bin', 'eslint'));
}

const head = git('rev-parse', 'HEAD');
if(!head){
  console.error('✗ 不在 git 仓库里，无法确定要检查的提交');
  process.exit(2);
}
// 只看已跟踪文件有没有改动；未跟踪的新文件不参与判断（它们同样会被检查到，只是不据此拒绝记标记）
const dirty = git('status', '--porcelain', '--untracked-files=no') !== '';

if(IF_STAMPED){
  const stamp = readStamp();
  if(stamp && stamp.head === head && RANK[stamp.mode] >= RANK[MODE]){
    console.log(`[总闸] 提交 ${head.slice(0, 7)} 已通过「${LABEL[stamp.mode]}」检查（${stamp.at}），本次跳过`);
    process.exit(0);
  }
}

// 每一步：npm 命令名或直接跑 node 脚本。顺序即执行顺序，前面的快、定位准。
const steps = [];
const npm = (label, script) => steps.push({ label, cmd: 'npm', args: ['run', '--silent', script] });
const node = (label, file) => steps.push({ label, cmd: process.execPath, args: [file] });

npm('离线检查集（译包语法预检 / 版本号 / 剧情数据 / 界面静态 / 回归 / 剧情链路 / 路线时序 / 路线矩阵 / 覆盖探测 / 双语翻译层与文字覆盖 / 监控租约并发）', 'verify:offline');
if(hasEslint()) npm('代码规范（eslint）', 'lint');
else console.log('[总闸] 未安装测试依赖（没有 node_modules），跳过代码规范检查');
// v0.9.311：免费箱保活脚本离线自检（stub 替身，秒级，不碰线上）
steps.push({ label: '免费箱保活脚本自检（stub 替身，不碰线上）', cmd: process.execPath, args: [path.join(ROOT, 'tools/box-keepalive.mjs'), '--selftest'] });

if(MODE !== 'hook'){
  npm('结局可达性（17 个结局）', 'check:endings');
  npm('翻译缺口', 'check:i18n');
  npm('安全检查（存档注入 / 跨站脚本 / 恶意图片）', 'check:security');
  npm('离线可用性（PWA）', 'check:pwa');
  // v0.9.152：全量回归跑开发版 index.html，没有哈希 bundle；这里单独 build dist 并验收真实 SW。
  npm('PWA SW 缓存（dist 产物）', 'test:public-sw');
  // v0.9.12：在真实浏览器里看英文模式下各应用首层界面还剩多少中文（带对照自检，扫描失效会报错而不是报零）
  npm('英文模式中文残留实测（全部应用首层界面）', 'check:i18n-leak');
  // v0.9.160：320 宽 + 200% 字号下面向全部应用首层的溢出体检（英文实测被挤出屏幕的“全部已读”按钮）
  npm('小屏 200% 字号布局（全部应用首层，chromium）', 'check:layout:apps');
  // v0.9.240：同一套判定搬到二级界面与浮层（单聊/设置/任务/统计/图鉴/照片大图/关系/约会/成就/日历/
  // 商城背包/档案编辑/群聊/音乐/塔罗/心情/谜题/好感/存档/地图/联系人 + 旁白选择/路线选择/结局屏）。
  // 当场发现照片大图在 320 宽被裁 9px（.photo-art 固定 280 + 左右 32 内边距 = 344 > 320）。
  // v0.9.242：同一批用例补了「纵向可达性」——设置页/照片大图/梦境屏/音乐页在 200% 字号下内容 1200px 塞进 566px，
  // 原来既不可滚也没内部滚动容器（梦境选项、照片说明、设置下半部分都看不到）。
  npm('小屏 200% 字号布局（二级界面/浮层 + 纵向可达：设置·照片·梦境·音乐·决策弹窗·语音抽屉，chromium）', 'check:layout:screens');
  // v0.9.215：每个应用首层逐个点可点控件，屏/文案/toast 全无变化即为死按钮候选（音乐 ⏮▶⏭ 就是这么发现的）
  npm('死按钮巡检（全部应用首层可见控件，390 宽）', 'test:noop-scan');
  // v0.9.220：命中测试——控件中心点最上层必须是它自己；横幅/toast 盖住模态浮层也算缺陷（0.9.219 的照片大图关闭按钮）
  // v0.9.223：改成跑 390×844 与 320×480 两档——小屏是抽屉/弹层最容易压住底部按钮的地方
  npm('点击命中巡检（390×844 + 320×480，含模态/抽屉叠通知）', 'test:hit-scan');
  // v0.9.249：小屏 + 系统 200% 字号档。放大后按钮高度翻倍、底栏挤在一起，是最容易「点 A 中 B」的真实场景。
  npm('点击命中巡检（320×568 + 200% 字号，含模态/抽屉叠通知）', 'test:hit-scan:zoom');
  // v0.9.250：命中巡检只判「点中心会不会点到别人」，不判「目标本身够不够大」。
  // 这一档量 44×44 触摸下限（按伪元素热区算，不是按视觉盒），并先跑一次负例自证口径有效。
  npm('触摸目标尺寸巡检（320×568 + 200% 字号，负例自检 + 44×44 下限）', 'test:touch-target:selftest');
  npm('触摸目标尺寸巡检（320×568 + 200% 字号，44×44 下限）', 'test:touch-target');
  // v0.9.251：常规档也要量 —— 320@200% 因为字形撑高，反而漏掉了「360/390 常规档歌单每行只有 40px」这种缺陷。
  npm('触摸目标尺寸巡检（360×640 常规档，44×44 下限）', 'test:touch-target:360');
  npm('触摸目标尺寸巡检（390×844 常规档，44×44 下限）', 'test:touch-target:390');
  // v0.9.257：命中巡检测量前会把控件滚到屏幕中间，恰好抹平「滑到底末项被吸底条盖住」。
  // 这一档只回答一件事：滚到底后最后一条内容还在不在视口内、有没有被 sticky/fixed 常驻条压住。
  npm('滚到底末项可达巡检（320×568 矮屏，负例自检）', 'test:bottom-reach:selftest');
  npm('滚到底末项可达巡检（320×568 矮屏）', 'test:bottom-reach');
  npm('滚到底末项可达巡检（390×844 常规档）', 'test:bottom-reach:390');
  // v0.9.258：此前全项目没有任何 popstate 处理，手机返回手势会直接退出游戏。
  // 这一档验三层：App 屏返回回首页、浮层返回只关浮层、首页返回不拦截（不能做成返回陷阱）。
  npm('返回键守护（App 返回回首页 / 浮层返回只关浮层 / 首页允许退出）', 'test:back-guard');
  // v0.9.258 测试轮：用户要求「choice.timeout 不接邀约」。锁死契约：邀约 choice 不带 timeout，
  // 超时由引擎判 missed（好感 -3 + missEvent），绝不可能变成 accepted。
  npm('邀约超时结算（必须是错过而非接受）', 'test:invitation-timeout');
  // v0.9.261：contrast.spec.js 从 v0.9.166 就存在，但一直只在 full 档（test:browser）里跑，
  // 默认档 25 步完全没有对比度判据——改一行颜色能一路绿到线上。这一档把 11 个屏 / 95 处取样的
  // 真实截图取色对比度检查拉进默认档（三内核，约 60 秒）。
  npm('无障碍对比度（真实截图取色，12 屏 106 处 ≥4.5:1）', 'test:contrast');
  // v0.9.264：触摸屏点一下就进 :hover 且点了不退（iOS Safari），主题卡会一直保持 scale(1.02)、
  // 心情/策略选项点完后整块保持高亮。判据两头钉：check_ui 静态（hover 必须关在 @media (hover:hover) 内）
  // + 这条动态（桌面 hover 仍生效、hover:none 上下文收到 mousemove 也不该生效），约 17 秒。
  npm('鼠标悬停只在有鼠标的设备生效（触摸屏不粘 hover 态）', 'test:hover:gate');
  // v0.9.265：iOS 10 起故意忽略 viewport 的 user-scalable=no，双击照样放大整页；
  // 拦法只能是 touch-action:manipulation（外加 overscroll-behavior:none 关掉整页橡皮筋）。
  // 同时回归一条：加了 touch-action 之后单指滚动不能死（首页列表仍要能滚到末项）。
  npm('整页手势锁（双击不缩放 / 无橡皮筋 / 滚动未受影响）', 'test:touch-gesture');
  npm('触摸设备输入框 ≥16px（iOS 聚焦不放大整页）', 'test:input-zoom');
  // v0.9.269：iOS 切后台会把 AudioContext 挂起，回前台首次 resume 可能被系统拒绝。
  // 0.9.244 把**任意一次**拒绝记成永久损坏，等于玩家切出去回个微信、回来整个会话再没声音。
  // 判据：一次拒绝后仍要重试；结构性失败后页面重新可见要给一次重试机会。
  npm('音频切后台恢复（resume 被拒不永久静音）', 'test:audio-resume');
  // v0.9.270：邀约超时按真实时间判 missed，于是"切后台 5 分钟"等于"错过"——玩家看不到屏幕却掉好感，
  // 回来还连弹多条错过通知。判据：后台 5 分钟不该判错过；前台同样时长必须照常判错过（补偿不能废掉超时）。
  npm('邀约响应窗口不含后台时间', 'test:invitation-hidden');
  // v0.9.271：英文文案普遍比中文长（Achievements vs 成就），窄屏最容易被撑破，而 390/桌面档与中文档都看不出来。
  // 走真实入口（openApp）逐个量 36 个 App 首层；负例自检保证"空扫描不会假绿"。
  npm('中英双语窄屏文字不溢出（36 App × 320/360）', 'test:i18n-overflow');
  // v0.9.275：系统类通知（新收集/节日/新 App 上线/礼物/新动态）此前不传 onClick，点击退回
  // openConversation(头像那个人)，玩家点「新 App 上线」反被丢进苏苏的聊天（没消息时一片空白）。
  // 四条链补了直达 App 的 onClick；这一档在真实点击路径上钉住，缺一条就红。
  npm('系统类通知点击直达对应 App（新收集/节日/新动态/礼物）', 'test:notif-routing');
  // v0.9.276：玩家正停在某个人的聊天里时，他的新消息已经直接渲染进对话，再弹同源横幅只会
  // 盖住正在读的文字（3 条叠起来约 240px）。消息类通知在同源且已在该会话时不弹，
  // 跨会话消息与系统类通知照常提醒；这一档同时钉住「别修过头把跨会话提醒也吞掉」。
  npm('同源消息不弹横幅盖住正在读的对话（跨会话仍提醒）', 'test:notif-in-chat');
  // v0.9.277：来电屏的「通话中」下面原来那块 #call-timer 从来没写过文本（只有 hidden=false），
  // 通话记录更是在接听瞬间就写死 03:24。现在按墙钟计时并把真实时长回填，这一档钉住「别退回去」。
  npm('通话计时真的在走 + 通话记录写真实时长（拒接仍 00:00）', 'test:call-duration');
  // v0.9.278：塔罗「好运」日商店标价/可买判定必须与引擎结算价同源。
  // 修前 UI 用原价判 canAfford，好运日金币落在原价与折后价之间时按钮灰着、玩家买不了。
  npm('商店标价==今日结算价（好运折后价可买、能买时实扣对得上标签）', 'test:shop-luck-price');
  npm('群聊选项能真正作答（停留中即时亮出 + 观赏模式投票落地 flag 与结果消息）', 'test:group-vote');
  npm('聊天重绘不拽走正在翻旧消息的玩家（单聊/群聊真实到达路径 + 贴底仍跟随）', 'test:chat-scroll-anchor');
  // v0.9.281：0.9.280 修好「上翻不被拽回底部」之后，另一半缺口是「上翻期间到达的新消息完全看不见」。
  // 这一档钉住会话内「↓ N 条新消息」胶囊：计数=离开底部后到达的条数、点回底部、贴底不弹、群聊同款、
  // 320×568+200% 字号下 44×44 且在屏内不被选项栏盖住。
  npm('会话内「有新消息 ↓」胶囊（计数准确/点回底部/群聊同款/200% 不遮挡）', 'test:chat-newmsg-pill');
  // 内核绑定实证。v0.9.168 之前 firefox/webkit 漏写 browserName、三个 project 全跑 Chromium；
  // v0.9.283 又把三份重复用例（kernel-identity / engines-binding / engine-identity，此前都没进总闸）合并成一份。
  // 这一档只问「真跑起来的是谁」：browserType().name() + UA-CH + UA 正则三刀，再验首屏不白屏、引擎挂上。
  npm('三内核绑定实证（Chromium/Firefox/WebKit 各自真内核 + 首屏不白屏）', 'test:kernel-identity');
  // v0.9.283：跨内核回归（Firefox + WebKit 各跑一遍主链路：胶囊/滚动锚点/选项排队/读档/通知同源去重）。
  // 背景：这些用例历史上只在 chromium 跑，「三浏览器全绿」其实只是单内核证据。
  npm('跨内核回归（Firefox/WebKit：胶囊·滚动锚点·选项排队·读档·通知）', 'test:cross-kernel');
  // v0.9.284：用例接线审计（秒级）。v0.9.283 发现内核身份用例被写了三遍且三份都没接线——
  // 「写了没人跑」只能靠人偶然想起来才暴露。这一档钉住：不存在既没脚本点名、也没有全量脚本覆盖的 spec。
  npm('用例接线审计（不存在「写了没人跑」的孤儿 spec）', 'audit:specs');
  // v0.9.285：通知栈满时不再静默丢弃最旧一条，改为排队补显示（最多同时可见 3 条不变）。
  npm('通知满栈不丢（点掉一条补一条 / 静默窗口不入队）', 'test:notif-overflow');
  // v0.9.295：队列 20 条封顶后不再静默丢弃——排空后弹「还有 N 条新消息未显示」合并横幅，点开直达消息列表。
  npm('通知队列溢出合并横幅（25 条：23 条全露 + 还有 2 条，点开进消息列表）', 'test:notif-overflow-summary');
  npm('重开一局清通知（旧局横幅+排队通知不补弹）', 'test:newgame-notifs');
  // v0.9.290：44×44 触控下限原来只在「新消息胶囊」一条用例里断言过，设置屏一直是漏的。
  npm('设置屏触控区 ≥44×44（390 / 320 / 320+200% 字号）', 'test:touch-targets');
  npm('标题栏按钮触控热区 ≥44×44（返回 / 发帖 / 全部已读，四边外 20px 仍命中）', 'test:hitarea');
  npm('观赏模式开关两处一致（设置屏 ↔ 观赏 App，能开也能关）', 'test:watch-toggle');
  npm('状态字段形态审计（对布尔/数字/字符串/数组取对象字段 = 形态误读）', 'audit:state-shape');
  npm('设置屏在 account chunk（core 不含其标记 / chunk 含 / core 体积回落）', 'test:settings-chunk');
  npm('设置屏三内核 e2e（dist 产物：冷启偏好生效 / 切语言重译 / chunk 按需 / 滑块落盘）', 'test:settings-chunk-e2e');
  // v0.9.282：回滚脚本「不加 --go 不许写线上」守卫。2026-12-25 真踩过：想 dry 检查，
  // 预览分支却不看 --go 直接推 gh-pages，把当时唯一可用的线上地址降级了。
  npm('回滚 dry 守卫（不带 --go 只打印计划，不许推线上）', 'test:rollback-dry-guard');
  // v0.9.55：三条产品性能硬门。任一红都让总闸失败；只跑 dist 产物，不用源码测试服务器。
  npm('性能门：首屏 core ≤500KB/请求数硬门 + 冷启读档 P95 ≤800ms', 'perf:gate:cold');
  npm('性能门：320 图鉴+统计滚动合计 ≤900px', 'perf:gate:layout');
  npm('性能门：320 首屏完整可见卡片 ≥4', 'perf:gate:cards');
}
if(MODE === 'full'){
  npm('三浏览器端到端', 'test:browser');
  // v0.9.12：逐类点进详情页、弹层后再测一遍，约 2 分钟，所以只放在完整档
  npm('英文模式中文残留实测（深入：点进详情页与弹层）', 'check:i18n-leak:deep');
}
if(WITH_DB){
  npm('依赖数据库的测试（账号接口 + 账号与云存档端到端）', 'test:db');
}

/* 四项浏览器检查与端到端用例都需要本地服务器在 4187 端口；没开的话由这里代开，结束时关掉 */
function portOpen(){
  return new Promise(resolve => {
    const socket = net.connect(PORT, '127.0.0.1');
    const done = ok => { socket.destroy(); resolve(ok); };
    socket.once('connect', () => done(true));
    socket.once('error', () => done(false));
    socket.setTimeout(800, () => done(false));
  });
}
let server = null;
if(MODE !== 'hook' && !(await portOpen())){
  server = spawn(process.execPath, ['test_server.js'], { cwd: ROOT, stdio: 'ignore' });
  for(let i = 0; i < 40 && !(await portOpen()); i++) await new Promise(r => setTimeout(r, 400));
}

/* v0.9.311：默认档/完整档跑得久（默认档约 39 分钟），而免费箱 30 分钟无活动会自动挂起——
 * 2027-01-01 0.9.310 发布轮就因此在 upload 的 cp/重启那一步撞上 `machine has an active suspend operation`（链 exit 3）。
 * 这里在跑步骤前拉起独立保活子进程（本进程用 spawnSync 同步跑步骤，定时器发不出去，必须独立进程），
 * 结束（通过或失败）都 SIGTERM 杀掉；没有 INSTABOX_API_KEY 或找不到 instabox 时静默跳过，不影响检查。
 * 离线档（--hook，约 50~150 秒）不需要保活。 */
let keepalive = null;
function stopKeepalive(){
  if(keepalive){ try { keepalive.kill('SIGTERM'); } catch(_){} keepalive = null; }
}
if(MODE !== 'hook' && process.env.INSTABOX_API_KEY){
  const ibx = process.env.INSTABOX_BIN || 'instabox';
  const found = spawnSync('sh', ['-c', `command -v ${JSON.stringify(ibx)}`], { encoding: 'utf8' });
  if(found.status === 0 && String(found.stdout).trim()){
    keepalive = spawn(process.execPath, [path.join(ROOT, 'tools/box-keepalive.mjs'), '--parent-pid', String(process.pid)], { cwd: ROOT, stdio: ['ignore', 'inherit', 'inherit'], env: process.env });
    keepalive.on('error', () => { keepalive = null; });
    process.on('exit', stopKeepalive);
    console.log('[总闸] 已启动免费箱保活子进程（每 5 分钟探活一次，防 30 分钟空闲自动挂起）');
  } else {
    console.log(`[总闸] 未找到 ${ibx}，跳过免费箱保活（不影响检查）`);
  }
}

console.log(`[总闸] 提交 ${head.slice(0, 7)}，执行「${LABEL[MODE]}」共 ${steps.length} 步${dirty ? '（工作区有未提交改动，检查的是工作区当前内容）' : ''}`);
let failed = null;
for(const step of steps){
  const started = Date.now();
  const bin = step.cmd === 'npm' ? 'npm' : process.execPath;
  const result = spawnSync(bin, step.args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  const seconds = ((Date.now() - started) / 1000).toFixed(1);
  if(result.status === 0){
    console.log(`  ✓ ${step.label}（${seconds} 秒）`);
    continue;
  }
  console.log(`  ✗ ${step.label}（${seconds} 秒，退出码 ${result.status}）`);
  failed = step;
  const output = String(result.stdout || '') + '\n' + String(result.stderr || '');
  const lines = output.split('\n').filter(line => !/ExperimentalWarning|trace-warnings/.test(line));
  console.log('  ---- 失败输出（最后 30 行）----');
  console.log(lines.slice(-30).map(line => '  | ' + line.slice(0, 200)).join('\n'));
  break;
}

if(server) server.kill();
stopKeepalive();

if(failed){
  console.log(`\n[总闸] ✗ 未通过：${failed.label}`);
  process.exit(1);
}

if(dirty){
  console.log('\n[总闸] ✓ 全部通过。工作区有未提交改动，所以不记通过标记（提交之后才会记）。');
} else {
  fs.writeFileSync(STAMP, JSON.stringify({ head, mode: MODE, at: new Date().toISOString() }));
  console.log(`\n[总闸] ✓ 全部通过（${LABEL[MODE]}），已为提交 ${head.slice(0, 7)} 记录通过标记`);
}
if(!WITH_DB){
  console.log('[总闸] 提示：依赖数据库的账号测试没有在本机运行。提交之后执行  npm run test:db:instabox  在 Instabox 上跑。');
}
