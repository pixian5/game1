/* ===== 前端语法与引用完整性校验 =====
 * 1) ui/*.js 合并编译：拆分后各文件共享全局词法作用域，合并编译可拦截语法错误与跨文件重复声明
 * 2) audio.js / pwa.js / sw.js 单独编译
 * 3) index.html 引用的本地资源必须真实存在
 * 4) sw.js PRECACHE 清单必须真实存在，且覆盖 index.html 的全部本地脚本（漏缓存 = 离线打不开）
 * 5) sw.js 必须排除 /api 接口（账号响应带登录态，不能进 Cache Storage）
 * 运行：node check_ui.js（已接入 npm run test:all 与 CI）
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { spawnSync } = require('child_process');

const root = __dirname;
const failures = [];
const notes = [];
const ok = msg => notes.push('✓ ' + msg);

function compile(label, code){
  try { new vm.Script(code, { filename: label }); ok(`${label} 编译通过`); }
  catch(e){ failures.push(`✗ ${label} 编译失败: ${e.message}`); }
}

// 1) ui/ 合并编译 + 单文件编译
const uiFiles = fs.readdirSync(path.join(root, 'ui')).filter(f => f.endsWith('.js')).sort();
compile('ui/*.js 合并', uiFiles.map(f => fs.readFileSync(path.join(root, 'ui', f), 'utf8')).join('\n'));
compile('audio.js', fs.readFileSync(path.join(root, 'audio.js'), 'utf8'));
compile('pwa.js', fs.readFileSync(path.join(root, 'pwa.js'), 'utf8'));
compile('types.js', fs.readFileSync(path.join(root, 'types.js'), 'utf8'));
compile('sw.js', fs.readFileSync(path.join(root, 'sw.js'), 'utf8'));

// 2) index.html 引用的本地资源存在性
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
// v0.7.8：负向断言排除 data-i18n-href（其值形如 "privacy.html|privacy-en.html"，按管道拆分后单独校验）
const refs = [...html.matchAll(/(?<!data-i18n-)(?:src|href)="([^"#?]+)(?:\?[^"]*)?"/g)].map(m => m[1]);
const i18nHrefs = [...html.matchAll(/data-i18n-href="([^"]+)"/g)].flatMap(m => m[1].split('|'));
const missing = [...refs, ...i18nHrefs].filter(f => !/^https?:/.test(f) && !fs.existsSync(path.join(root, f)));
if(missing.length) failures.push('✗ index.html 引用了不存在的文件: ' + missing.join(', '));
else ok(`index.html 引用 ${refs.length + i18nHrefs.length} 个本地资源全部存在`);

// 3) sw.js PRECACHE 清单存在性 + 覆盖 index.html 的本地脚本
const sw = fs.readFileSync(path.join(root, 'sw.js'), 'utf8');
const precache = [...sw.matchAll(/\'\.\/([^']+)\'/g)].map(m => m[1]);
const precacheMissing = precache.filter(f => f && !fs.existsSync(path.join(root, f)));
if(precacheMissing.length) failures.push('✗ sw.js PRECACHE 引用了不存在的文件: ' + precacheMissing.join(', '));
else ok(`sw.js PRECACHE ${precache.length} 项全部存在`);

// 账号接口带登录态，绝不能走 Service Worker 的 cache-first，否则刷新后拿旧响应=登录态丢失
if(!sw.includes("url.pathname.startsWith('/api/')")){
  failures.push('✗ sw.js 未排除 /api 接口缓存（会导致刷新后登录态丢失）');
}else{
  ok('sw.js 已排除 /api 接口缓存');
}

const htmlScripts = refs.filter(f => f.endsWith('.js'));
const notCached = htmlScripts.filter(f => !precache.includes(f));
if(notCached.length) failures.push('✗ index.html 的脚本未加入 sw.js 离线缓存: ' + notCached.join(', '));
else ok(`index.html 全部 ${htmlScripts.length} 个脚本已纳入离线缓存`);

// ---------- 3.55) iOS「添加到主屏幕」启动参数（v0.9.259 加） ----------
// iOS 只认 apple-mobile-web-app-* 这套 meta，manifest.json 的 display:standalone 在 Safari 上不生效：
// 缺 capable 时加到主屏的图标点开仍是「带地址栏的网页」，缺 status-bar-style 时深色主题顶上会顶一条白栏。
// 这两个缺陷只在真机「加到主屏幕」后才出现，本机自动化（Chromium）永远看不到，所以用静态断言钉住。
const pwaMetas = [
  ['apple-mobile-web-app-capable', 'yes',    'iOS 全屏启动，否则带 Safari 地址栏'],
  ['mobile-web-app-capable',       'yes',    '安卓/通用全屏启动'],
  ['apple-mobile-web-app-status-bar-style', null, '深色主题下的状态栏配色'],
];
const pwaMissing = pwaMetas.filter(([name, want]) => {
  const m = html.match(new RegExp('<meta[^>]*name=["\']' + name + '["\'][^>]*>'));
  if(!m) return true;
  return want ? !new RegExp('content=["\']' + want + '["\']').test(m[0]) : false;
});
if(pwaMissing.length){
  failures.push('✗ index.html 缺 PWA 启动 meta: ' + pwaMissing.map(x => x[0] + '（' + x[2] + '）').join('; '));
}else{
  ok(`index.html PWA 启动 meta 齐备（${pwaMetas.length} 条，iOS 全屏 + 状态栏配色）`);
}
// 长按防护：html/body 已 user-select:none，但图片/立绘的长按菜单要 touch-callout 才关得掉
const cssText = fs.readFileSync(path.join(root, 'style.css'), 'utf8');
if(!/touch-callout\s*:\s*none/.test(cssText)){
  failures.push('✗ style.css 缺 -webkit-touch-callout:none（iPhone 长按图片/立绘会弹「存储图像」菜单）');
}else{
  ok('style.css 已禁用长按菜单（-webkit-touch-callout:none）');
}
// 视口高度必须用动态单位：iOS Safari 的 100vh 是「大视口」（含折叠的地址栏），
// 整屏布局用 100vh 会让底部 dock 被地址栏/工具栏盖住；100dvh 才会跟着工具栏伸缩。
// v0.9.260 起 #phone-frame / #phone 都写成「100vh 回退 + 100dvh 覆盖」，这里只校验 dvh 没被删回去。
if(!/100dvh/.test(cssText)){
  failures.push('✗ style.css 缺 100dvh（iOS Safari 的 100vh 是大视口，底部 dock 会被地址栏盖住）');
}else{
  // 只校验两条装机的整屏高度声明：每处都必须是「100vh 回退 + 100dvh 覆盖」成对出现。
  // 用具体声明匹配而不是数 100vh/100dvh 出现次数——注释里也会写这两个词，计数必被污染。
  const pairs = [
    ['#phone-frame', 'height:100vh;height:100dvh'],
    ['#phone',       'height:min(900px,100vh);height:min(900px,100dvh)'],
  ];
  const missingPair = pairs.filter(([, decl]) => !cssText.includes(decl));
  if(missingPair.length){
    failures.push('✗ style.css 的整屏高度缺 dvh 覆盖: ' + missingPair.map(x => x[0]).join(', ')
      + '（iOS 大视口会让底部 dock 落在地址栏下面）');
  }else{
    ok('style.css 整屏高度 dvh 覆盖到位（#phone-frame / #phone，100vh 仅作旧内核回退）');
  }
}

// ---------- 3.56) 鼠标 :hover 必须关进 @media (hover:hover)（v0.9.264 加） ----------
// 触摸屏点一下就进 :hover 且**点了不退**（iOS Safari 尤其明显）。0.9.263 之前 style.css 里
// 12 处 :hover 全裸写在全局，真实后果：主题页点选壁纸后那张卡一直 scale(1.02)（像"选中放大"），
// 心情/观赏策略/图标主题点完后整块保持高亮底色，玩家会以为它还处于悬停或选中态。
// 桌面浏览器永远看不出（鼠标移开就退），Chromium 的 hasTouch 上下文也会立刻清 hover，
// 所以只能用静态判据：剥掉注释和 @media (hover:hover) 块之后，CSS 里不该再剩 :hover。
(function checkHoverMediaGate(){
  const stripComments = cssText.replace(/\/\*[\s\S]*?\*\//g, '');
  // 逐个挖掉 @media (hover:hover) / @media (hover: hover) 块（按花括号配对，块内可含嵌套规则）
  let rest = '';
  let i = 0;
  const re = /@media\s*\(\s*hover\s*:\s*hover\s*\)\s*\{/gi;
  while(true){
    re.lastIndex = i;
    const m = re.exec(stripComments);
    if(!m){ rest += stripComments.slice(i); break; }
    rest += stripComments.slice(i, m.index);
    let depth = 0;
    let j = m.index + m[0].length - 1; // 指向 '{'
    for(; j < stripComments.length; j++){
      const ch = stripComments[j];
      if(ch === '{') depth++;
      else if(ch === '}'){ depth--; if(depth === 0){ j++; break; } }
    }
    i = j;
  }
  const stray = [...rest.matchAll(/[^{}]*:hover[^{}]*\{/g)].map(m => m[0].replace(/\s+/g, ' ').trim());
  if(stray.length){
    failures.push(`✗ style.css 有 ${stray.length} 处 :hover 没包进 @media (hover:hover)：`
      + stray.slice(0, 6).join(' | ') + (stray.length > 6 ? ' …' : '')
      + '（触摸屏点一下会粘住悬停态，退到点别处为止）');
  }else{
    ok('style.css 的 :hover 全部关在 @media (hover:hover) 内（触摸设备不再粘住悬停态）');
  }
})();

// ---------- 3.58) iOS 主屏启动图（v0.9.266 加） ----------
// 没有 apple-touch-startup-image 时，iOS 从主屏幕启动会先铺一层**纯白**再渲染页面。
// 游戏主色是深紫 #0a0416，白闪一下非常扎眼，也直接破掉「这就是一部手机」的沉浸感。
// iOS 只认 media 完全命中的那张（不命中就退回白屏），所以每条都必须带 media，且 href 必须真实存在。
(function checkIOSStartupImage(){
  const tags = [...html.matchAll(/<link[^>]*rel=["']apple-touch-startup-image["'][^>]*>/g)].map(m => m[0]);
  if(!tags.length){
    failures.push('✗ index.html 缺 apple-touch-startup-image（iOS 从主屏幕启动会先闪一层白屏）');
    return;
  }
  const noMedia = tags.filter(t => !/media=["'][^"']*device-width[^"']*device-height[^"']*/.test(t));
  if(noMedia.length){
    failures.push(`✗ ${noMedia.length} 条 apple-touch-startup-image 没带精确 media（iOS 只认完全命中的那张，缺 media 等于不生效）`);
    return;
  }
  const missingFile = tags.filter(t => {
    const m = t.match(/href=["']([^"']+)["']/);
    return !m || !fs.existsSync(path.join(root, m[1]));
  });
  if(missingFile.length){
    failures.push(`✗ ${missingFile.length} 条 apple-touch-startup-image 指向的文件不存在`);
    return;
  }
  // 每条 media 必须三段齐全：iOS 匹配用的是 device-width + device-height + device-pixel-ratio，
  // 少任何一段都不会命中（退回白屏），而 device-width/height 齐全但缺 ratio 时很容易被漏看。
  const noRatio = tags.filter(t => !/-webkit-device-pixel-ratio\s*:/.test(t));
  if(noRatio.length){
    failures.push(`✗ ${noRatio.length} 条 apple-touch-startup-image 没带 -webkit-device-pixel-ratio（iOS 三段全对才命中）`);
  }
  // 同一个文件不能被两条 link 引用：说明某个机型的图漏了（两张图叠到一条 href 上，那个机型仍然白闪）。
  const hrefs = tags.map(t => (t.match(/href=["']([^"']+)["']/) || [])[1]).filter(Boolean);
  const dupHref = [...new Set(hrefs.filter((h, i) => hrefs.indexOf(h) !== i))];
  if(dupHref.length){
    failures.push(`✗ 启动图被重复引用（有机型缺图）：${dupHref.join(', ')}`);
  }
  // 像素尺寸必须等于 media 里的 (width × ratio, height × ratio)：三者错位在桌面上完全看不出来，
  // 真机只会表现为图被拉伸/裁切（不会白屏，所以更隐蔽）。直接读 PNG 的 IHDR，不依赖任何图像库。
  const badSize = [];
  const startupTotal = { bytes: 0, max: 0, maxName: '' };
  for(const t of tags){
    const href = (t.match(/href=["']([^"']+)["']/) || [])[1];
    const mm = t.match(/device-width:\s*(\d+)px[\s\S]*device-height:\s*(\d+)px[\s\S]*device-pixel-ratio:\s*([\d.]+)/);
    if(!href || !mm) continue;
    const p = path.join(root, href);
    const size = fs.statSync(p).size;
    startupTotal.bytes += size;
    if(size > startupTotal.max){ startupTotal.max = size; startupTotal.maxName = href; }
    const buf = fs.readFileSync(p);
    const isPng = buf.length > 24 && buf.readUInt32BE(0) === 0x89504e47 && buf.toString('ascii', 12, 16) === 'IHDR';
    if(!isPng){ badSize.push(`${href}（不是 PNG）`); continue; }
    const w = buf.readUInt32BE(16), h = buf.readUInt32BE(20);
    const ratio = parseFloat(mm[3]);
    const wantW = Math.round(parseInt(mm[1], 10) * ratio), wantH = Math.round(parseInt(mm[2], 10) * ratio);
    if(w !== wantW || h !== wantH) badSize.push(`${href} 实际 ${w}x${h} ≠ media 期望 ${wantW}x${wantH}`);
  }
  if(badSize.length){
    failures.push(`✗ 启动图像素尺寸与 media 不一致（真机会被拉伸）：${badSize.join('；')}`);
  }
  // 单张上限：启动图不进 PRECACHE、不进页面加载路径，iOS 只在启动前取命中那一张，
  // 所以这里管的是「别把单张做成几百 KB」，不管总量（总量口径见第 5 段预算的说明）。
  const oversized = tags
    .map(t => (t.match(/href=["']([^"']+)["']/) || [])[1])
    .filter(h => h && fs.existsSync(path.join(root, h)) && fs.statSync(path.join(root, h)).size > 120*1024);
  if(oversized.length){
    failures.push(`✗ 单张启动图超 120KB：${oversized.join(', ')}`);
  }
  // v0.9.272：页面这一侧校验完，还要和「生成脚本里的机型清单」对一遍。
  // 只验页面是不够的：新机型（例如 iPhone 16 逻辑 402x874）如果只在 DEVICES 里加了、忘了往
  // index.html 补 link，那台机器上仍旧白闪，而页面自身所有断言都是绿的——真机上才看得出来。
  // 反向同理：页面加了 link 但清单里没有，说明图不是用生成脚本出的（渐变/尺寸口径不受控）。
  (function crossCheckDeviceList(){
    const pyPath = path.join(root, 'tools/generate_startup_images.py');
    if(!fs.existsSync(pyPath)) return;
    const py = fs.readFileSync(pyPath, 'utf8');
    // 只认 DEVICES 里那种四元组：('xxx.png', 逻辑宽, 逻辑高, 像素比)
    const listed = [...py.matchAll(/\(\s*'([^']+\.png)'\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*([\d.]+)\s*\)/g)]
      .map(m => ({ name: m[1], w: Number(m[2]), h: Number(m[3]), r: Number(m[4]) }));
    if(!listed.length) return;
    const pageMap = new Map();   // 文件名 -> 页面 media 里的三段
    for(const t of tags){
      const href = (t.match(/href=["']([^"']+)["']/) || [])[1];
      if(!href) continue;
      const mm = t.match(/device-width:\s*(\d+)px[\s\S]*device-height:\s*(\d+)px[\s\S]*device-pixel-ratio:\s*([\d.]+)/);
      if(!mm) continue;
      pageMap.set(href.split('/').pop(), { w: Number(mm[1]), h: Number(mm[2]), r: Number(mm[3]) });
    }
    const noLink = listed.filter(d => !pageMap.has(d.name)).map(d => d.name);
    if(noLink.length){
      failures.push(`✗ 启动图清单里有、index.html 没引用（这些机型仍会白闪）：${noLink.join(', ')}`);
    }
    const mismatch = [];
    for(const d of listed){
      const p = pageMap.get(d.name);
      if(!p) continue;
      if(p.w !== d.w || p.h !== d.h || Math.abs(p.r - d.r) > 1e-6){
        mismatch.push(`${d.name} 页面 ${p.w}x${p.h}@${p.r} ≠ 清单 ${d.w}x${d.h}@${d.r}`);
      }
    }
    if(mismatch.length){
      failures.push(`✗ 启动图 media 与生成清单不一致（真机命不中就看白屏）：${mismatch.join('；')}`);
    }
    const orphan = [...pageMap.keys()].filter(n => !listed.some(d => d.name === n));
    if(orphan.length){
      failures.push(`✗ index.html 引用了清单外的启动图（不是生成脚本产出的）：${orphan.join(', ')}`);
    }
  })();
  // 注意：这句只陈述「页面这一侧」的事实。清单一致性由上面的 ✗ 负责——
  // 不能在这里宣城「一一对应」，否则漏了机型时会出现「✓ 一一对应 + ✗ 缺机型」的自相矛盾输出。
  ok(`iOS 主屏启动图 ${tags.length} 张齐备（三段 media 全对、文件存在、像素与 media 相符、单张最大 ${(startupTotal.max/1024).toFixed(0)}KB）`);
})();

// ---------- 3.59) 触摸设备输入框字号 ≥16px（v0.9.268 加） ----------
// Safari 在 input / textarea 的 computed font-size < 16px 时，一聚焦就把**整页**放大（zoom-on-focus），
// 收起键盘也不缩回；`touch-action` 管不了这个，viewport 的 maximum-scale 从 iOS 10 起被忽略。
// 本项目定高布局，放大后 dock 跑出屏幕。规矩：粗指针设备上这些控件必须 ≥16px。
(function checkCoarsePointerInputSize(){
  const css = (() => {
    try { return fs.readFileSync(path.join(root, 'style.css'), 'utf8'); } catch(e) { return ''; }
  })();
  if(!css) return;
  // 先剥注释：否则注释里出现的「16px」「pointer: coarse」会把断言骗成假绿（0.9.260/0.9.265 两次同类坑）
  const clean = css.replace(/\/\*[\s\S]*?\*\//g, '');
  // 按花括号配对取出 @media (pointer: coarse) 的块体
  const start = clean.search(/@media\s*\(\s*pointer\s*:\s*coarse\s*\)\s*\{/);
  if(start < 0){
    failures.push('✗ style.css 缺 @media (pointer: coarse) 块（触摸设备输入框字号没有兜底，iOS 聚焦会放大整页）');
    return;
  }
  const open = clean.indexOf('{', start);
  let depth = 0, end = -1;
  for(let i = open; i < clean.length; i++){
    if(clean[i] === '{') depth++;
    else if(clean[i] === '}'){ depth--; if(depth === 0){ end = i; break; } }
  }
  if(end < 0){
    failures.push('✗ style.css 的 @media (pointer: coarse) 块花括号不配对');
    return;
  }
  const body = clean.slice(open + 1, end);
  const required = ['.chat-free-input input', '.post-moment-text', '.mood-diary-input', '.player-edit-input', '.acct-form input'];
  const missing = required.filter(sel => !body.includes(sel));
  if(missing.length){
    failures.push(`✗ @media (pointer: coarse) 块里缺这些输入控件（iOS 聚焦仍会放大整页）：${missing.join('、')}`);
  }
  // 块里声明的 font-size 必须 ≥16px（解析数值，不是看有没有写 16px 这几个字）
  const sizes = [...body.matchAll(/font-size\s*:\s*([\d.]+)px/g)].map(m => parseFloat(m[1]));
  if(!sizes.length){
    failures.push('✗ @media (pointer: coarse) 块里没有任何 font-size 声明（输入框字号没被提升到 16px）');
  } else if(Math.min(...sizes) < 16){
    failures.push(`✗ @media (pointer: coarse) 块里有 font-size < 16px（${Math.min(...sizes)}px），iOS 聚焦仍会放大整页`);
  }
  if(!missing.length && sizes.length && Math.min(...sizes) >= 16){
    ok(`触摸设备输入框字号已提升（${required.length} 类控件，最小 ${Math.min(...sizes)}px）`);
  }
})();

// ---------- 3.57) 移动端整页手势：双击缩放与下拉橡皮筋（v0.9.265 加） ----------
// iOS 10 以后**故意忽略** viewport 里的 user-scalable=no / maximum-scale=1（无障碍理由），
// 所以 index.html 那行 meta 在 iPhone 上拦不住双击放大：玩家在按钮上连点两下，整页放大 2 倍、
// 之后 UI 全部错位，得手动双指缩回去。唯一有效的拦法是 CSS `touch-action: manipulation`
// （允许单指平移与双指缩放，只禁 double-tap zoom）。
// 另：html,body 是 overflow:hidden，但 iOS 仍有整页橡皮筋——在列表顶部继续下拉，整页被拉下去露出黑底。
// `overscroll-behavior:none` 关掉它（iOS 16+ 生效，旧版忽略，无副作用）。
(function checkTouchGesture(){
  // 先剥注释：这条断言的说明文字里就写着 touch-action:manipulation，按原文匹配会被自己的注释骗成假绿
  const cssNoComment = cssText.replace(/\/\*[\s\S]*?\*\//g, '');
  const bodyRule = (cssNoComment.match(/(?:^|\})\s*html,body\{[^}]*\}/) || [''])[0];
  const missing = [];
  if(!/touch-action\s*:\s*manipulation/.test(bodyRule)) missing.push('touch-action:manipulation（iOS 忽略 user-scalable=no，双击会放大整页）');
  if(!/overscroll-behavior\s*:\s*none/.test(bodyRule)) missing.push('overscroll-behavior:none（列表顶部下拉会拉走整页露出黑底）');
  if(missing.length){
    failures.push('✗ style.css 的 html,body 缺整页手势声明: ' + missing.join('；'));
  }else{
    ok('style.css 整页手势已锁（touch-action:manipulation 禁双击缩放 + overscroll-behavior:none 禁橡皮筋）');
  }
})();

// ---------- 3.5) story/ 脚本顺序必须等于目录字典序（2026-11-30 加，起因：01_events.js 拆成 8 份） ----------
// 浏览器按 index.html 的 <script> 顺序执行（词法全局逐文件扩展）；
// Node 测试侧 story/index.mjs 按 fs.readdirSync().sort() 的字典序用 vm 逐个加载。
// 两者一旦分叉，「单测通过」就不再等于「浏览器里也对」，而且分叉表现是「某条事件被后加载的同名 key 覆盖」，
// 极难在运行时发现。这条断言把问题拦在提交前，而不是等玩家踩到。
const storyHtmlOrder = htmlScripts.filter(f => f.startsWith('story/')).map(f => f.slice('story/'.length));
// 口径与 story/index.mjs 的正则保持一致：两位数字 + 可选单个小写字母 + 下划线
const storyDirOrder = fs.readdirSync(path.join(root, 'story')).filter(f => /^\d{2}[a-z]?_.*\.js$/.test(f)).sort();
if(storyHtmlOrder.join('|') !== storyDirOrder.join('|')){
  const onlyHtml = storyHtmlOrder.filter(f => !storyDirOrder.includes(f));
  const onlyDir  = storyDirOrder.filter(f => !storyHtmlOrder.includes(f));
  failures.push('✗ story/ 加载顺序或清单与目录不一致（浏览器 ≠ Node 测试）'
    + (onlyHtml.length ? '\n     index.html 多出: ' + onlyHtml.join(', ') : '')
    + (onlyDir.length  ? '\n     目录里缺失: ' + onlyDir.join(', ') : '')
    + (onlyHtml.length || onlyDir.length ? '' : '\n     清单相同但顺序不同:\n     index.html: ' + storyHtmlOrder.join(' ')
        + '\n     目录字典序: ' + storyDirOrder.join(' ')));
}else{
  ok(`story/ ${storyDirOrder.length} 个数据脚本的加载顺序与目录字典序一致`);
}


// ---------- 4.5) i18n 语言包完整性（en-US 须覆盖 zh-CN 全部 key，v0.4.7 P2） ----------
try {
  const sb2 = { window: {} };
  vm.createContext(sb2);
  for(const f of ['i18n/index.js','i18n/zh-CN.js','i18n/en-US.js']){
    vm.runInContext(fs.readFileSync(path.join(root, f), 'utf8'), sb2, { filename: f });
  }
  const packs = sb2.window.I18N_PACKS || {};
  const zhKeys = Object.keys(packs['zh-CN'] || {});
  const enPack = packs['en-US'] || {};
  const missing = zhKeys.filter(k => !(k in enPack));
  if(missing.length) failures.push('✗ en-US 缺少 ' + missing.length + ' 条译文: ' + missing.slice(0,5).join(' / '));
  else notes.push('✓ i18n 完整：en-US 覆盖 zh-CN 全部 ' + zhKeys.length + ' 条 key');
} catch(e){ failures.push('✗ i18n 语言包加载失败: ' + e.message); }

// ---------- 4.6) 发布包拆分（v0.9.40） ----------
// 懒加载只有在「主包不含英文赋值、英文单包含全部 14 个译包」时才成立。
// 这里主动跑一次发布构建，避免检查依赖上一次残留的 dist；构建失败直接算门禁失败。
try {
  const build = spawnSync(process.execPath, [path.join(root, 'tools', 'build_bundle.mjs')], {
    cwd: root, encoding: 'utf8', timeout: 60000,
  });
  if(build.status !== 0){
    throw new Error('build_bundle.mjs 退出码 ' + build.status + '\n' + String(build.stderr || '').slice(-800));
  }
  // 0.9.81：legacy bundle.js 默认不产出，主包路径以 dist/index.html 的 hashed script 为准。
  const distHtml = fs.readFileSync(path.join(root, 'dist', 'index.html'), 'utf8');
  const mainMatch = distHtml.match(/<script\b[^>]*\bsrc="(bundle\.[0-9a-f]{8}\.js)(?:\?[^"]*)?"/);
  if(!mainMatch) throw new Error('dist/index.html 未找到 bundle.<sha8>.js');
  const mainBundle = fs.readFileSync(path.join(root, 'dist', mainMatch[1]), 'utf8');
  const enBundle = fs.readFileSync(path.join(root, 'dist', 'i18n', 'en-US.bundle.js'), 'utf8');
  // 只匹配赋值，不匹配 lazy-en.js 里的读取/错误文案；否则会把合法加载器误判成英文包。
  const enAssign = /I18N_PACKS\s*\[\s*['"]en-US['"]\s*\]\s*=/;
  if(enAssign.test(mainBundle)){
    failures.push('✗ 主 bundle 仍含 I18N_PACKS[\'en-US\'] 赋值，英文懒加载拆分失败');
  }else{
    ok('主 bundle 不含 I18N_PACKS[\'en-US\'] 赋值');
  }
  const enSources = htmlScripts.filter(f => /^i18n\/(?:en-US|story-en-translations(?:-\d+)?)\.js$/.test(f));
  if(enSources.length !== 14){
    failures.push('✗ 英文译包清单应为 14 个，实际 ' + enSources.length + ' 个');
  }
  // 负向断言：英文源包应整体拆到 en-US.bundle.js，主包不能残留任何英文源文件头。
  // 只查源文件头，不查译文 key 或 lazy loader 文案，避免把合法加载器误伤。
  const leakedHeaders = enSources.filter(src => mainBundle.includes('/* ===== ' + src + ' ===== */'));
  if(leakedHeaders.length){
    failures.push('✗ 主 bundle 含英文译包源文件头: ' + leakedHeaders.join(', '));
  }else{
    ok('主 bundle 不含英文译包源文件头');
  }
  const enMissing = enSources.filter(src => !enBundle.includes('/* ===== ' + src + ' ===== */'));
  if(enMissing.length){
    failures.push('✗ 英文单包缺少译包: ' + enMissing.join(', '));
  }else if(enSources.length === 14){
    ok('英文单包包含全部 14 个译包');
  }
} catch(e){
  failures.push('✗ 发布包拆分检查失败: ' + e.message);
}

// ---------- 5) 资源体积预算（v0.4.6 P1.2：CI 门禁，防资产与脚本无限膨胀） ----------
// 基线 v0.4.5 实测：assets 图片共约 2.5MB；阈值 = 基线 ×1.3 留余量
const BUDGET = { singleImage: 420*1024, singleJs: 160*1024, assetsTotal: 3.3*1024*1024 };
const imgExts = /\.(png|jpg|jpeg)$/i;
let assetsTotal = 0;
// v0.9.267：assets/startup/ 是 iOS 主屏启动图，**不进任何页面的加载路径**——iOS 只在从主屏幕启动、
// WebView 起来之前按 media 取**一张**，我们也没把它们放进 sw.js 的 PRECACHE。把它们算进「图片资产总量」
// 等于把 12 张（约 0.6MB）当成每个用户都要下的量，口径不准；单张体积另设独立上限（12KB→120KB）防失控。
const STARTUP_DIR = path.join(root, 'assets', 'startup');
const inStartup = p => p.startsWith(STARTUP_DIR + path.sep);
const walkBudget = dir => {
  for(const name of fs.readdirSync(dir)){
    const p = path.join(dir, name);
    const st = fs.statSync(p);
    if(st.isDirectory()) walkBudget(p);
    else if(imgExts.test(name) && !inStartup(p)) assetsTotal += st.size;
  }
};
walkBudget(path.join(root, 'assets'));
const imgFiles = [];
const walkImgs = dir => {
  for(const name of fs.readdirSync(dir)){
    const p = path.join(dir, name);
    if(fs.statSync(p).isDirectory()) walkImgs(p);
    else if(imgExts.test(name) && !inStartup(p)) imgFiles.push(p);
  }
};
walkImgs(path.join(root, 'assets'));
for(const p of imgFiles){
  const sz = fs.statSync(p).size;
  if(sz > BUDGET.singleImage) failures.push('✗ 图片超预算: ' + path.relative(root, p) + ' = ' + (sz/1024).toFixed(0) + 'KB > ' + (BUDGET.singleImage/1024).toFixed(0) + 'KB');
}
for(const f of fs.readdirSync(root)){
  if(!f.endsWith('.js') && !f.endsWith('.css')) continue;
  const sz = fs.statSync(path.join(root, f)).size;
  if(sz > BUDGET.singleJs) failures.push('✗ 脚本超预算: ' + f + ' = ' + (sz/1024).toFixed(0) + 'KB > ' + (BUDGET.singleJs/1024).toFixed(0) + 'KB');
}
if(assetsTotal > BUDGET.assetsTotal) failures.push('✗ 图片资产总量超预算: ' + (assetsTotal/1024/1024).toFixed(2) + 'MB > 3.3MB');
else notes.push('✓ 资源预算通过（图片共 ' + (assetsTotal/1024/1024).toFixed(2) + 'MB / 3.3MB，单图≤420KB，单脚本≤160KB）');

// ---------- 剧情英译 100% 门禁（v0.9.273 加） ----------
// 英文玩家（本作主要受众在海外）读到中文原句等于剧情断裂。剧情文本 1202 条现已 100% 有英译，
// 这条断言防止「新加剧情但忘了翻译就发版」——那是最容易被漏、也最伤体验的一类回归。
// 注：统计口径在 tools/extract_story_strings.mjs；它在 0.9.272 之前只合并前 4 个译包，
// 把 13 个译包的真实 100% 低报成 66%，差点让一轮翻译工作白做——所以这里以它的输出为准。
(function checkStoryEnglishComplete(){
  let out = '';
  try {
    out = require('child_process').execFileSync(process.execPath, [path.join(root, 'tools/extract_story_strings.mjs')], {
      cwd: root, encoding: 'utf8', timeout: 120000,
    });
  } catch(e){
    failures.push('✗ 剧情英译覆盖率统计跑不起来：' + (e && e.message ? e.message.slice(0, 120) : 'unknown'));
    return;
  }
  const total = Number((out.match(/剧情文本总量:\s*(\d+)/) || [])[1] || 0);
  const done = Number((out.match(/已翻译:\s*(\d+)/) || [])[1] || 0);
  const miss = Number((out.match(/待翻译:\s*(\d+)/) || [])[1] || 0);
  if(!total){
    failures.push('✗ 剧情文本统计为 0（抽取管线可能失效，等于这条门禁在空转）');
    return;
  }
  if(miss > 0){
    failures.push(`✗ 剧情英译缺 ${miss} 条 / 共 ${total} 条（英文玩家会读到中文原句）：先补 i18n/story-en-translations-*.js 再发版`);
    return;
  }
  notes.push(`✓ 剧情英译覆盖 ${done}/${total} 条（100%）`);
})();

// ---------- 英文译名一致性（v0.9.274 加） ----------
// 同一角色在英文版里出现两种拼法，英文读者会当成两个人——女性向剧情里角色认错等于情节读崩。
// 译名表（见 i18n/story-en-translations.js 文件头）：Lin Xia / Shen Yanzhi / Lu Ci / Jiang Yu / Su Su / Xiaxia / Nicheng / Wugang。
// 0.9.273 之前实测混用：Shen Yan（漏 zhi）/ Susu / Luci 共 7 处，已统一；这条断言防再退化。
(function checkEnglishNameConsistency(){
  const dir = path.join(root, 'i18n');
  const files = ['en-US.js'].concat(
    fs.readdirSync(dir).filter(f => /^story-en-translations(-\d+)?\.js$/.test(f))
  ).map(f => path.join(dir, f)).filter(p => fs.existsSync(p));
  const VARIANTS = [
    { re: /Shen Yan(?![zhi])/g, hint: '应为 Shen Yanzhi（漏了 zhi）' },
    { re: /\bSusu\b/g, hint: '应为 Su Su' },
    { re: /\bLuci\b(?! )/g, hint: '应为 Lu Ci' },
    { re: /\bJiangyu\b/g, hint: '应为 Jiang Yu' },
    { re: /\bLinxia\b/g, hint: '应为 Lin Xia' },
  ];
  const bad = [];
  for(const p of files){
    const txt = fs.readFileSync(p, 'utf8');
    for(const v of VARIANTS){
      const n = (txt.match(v.re) || []).length;
      if(n) bad.push(`${path.basename(p)}: ${n} 处 ${v.re.source} → ${v.hint}`);
    }
  }
  if(bad.length){
    failures.push('✗ 英文译名混用（同一角色两种拼法，读者会当成两个人）：' + bad.join('；'));
  } else {
    notes.push('✓ 英文译名一致（Shen Yanzhi / Lu Ci / Su Su / Jiang Yu / Lin Xia 无变体）');
  }
})();

for(const line of notes) console.log(line);
if(failures.length){
  console.error('\n' + failures.join('\n'));
  console.error('\n前端语法/引用校验失败。');
  process.exit(1);
}
console.log('\n前端语法与引用完整性校验通过。');
