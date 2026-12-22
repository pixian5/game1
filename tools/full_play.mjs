/* ===== 完整真实玩家游玩（v0.7.2）=====
 * 纯 UI 交互到结局。策略循环：
 *   1. 回复所有可见选择  2. 点通知  3. 出行多次推进时间  4. 巡览 App
 *   5. 检查结局屏  6. 无事发生则继续出行
 * 退出条件：结局屏出现 或 超时
 */
// v0.9.202：原来直接 import 本机绝对路径的 @playwright/test，
// 换机器就 ERR_MODULE_NOT_FOUND；改用仓库统一的 launchBrowser（含代理透传与内核回退）。
import fs from 'node:fs';
import { launchBrowser } from './browser.mjs';

const BASE = process.env.TEST_BASE || 'http://127.0.0.1:4187';
// v0.9.203：--until-ending 表示“跑到结局为止”，此时只用 --minutes 作为硬上限（默认 45）；
// 原先只认第一个位置参数，且卡住时只打印“空窗期”，看不出到底卡在哪一屏/哪个弹窗。
const argUntilEnding = process.argv.includes('--until-ending');
const argMinutes = (process.argv.find(a => /^--minutes=\d+$/.test(a)) || '').split('=')[1];
const TIMEOUT_MIN = Number(argMinutes || process.argv[2] || (argUntilEnding ? 45 : 15));
// v0.9.206：--no-rooftop 表示「整局都不去天台」。
// 选线链只挂在天台遭遇链尾部，这个开关用来长效验证 v0.9.205 的选线兜底：
// 不去天台也必须能在 finaleGate 拿到选线、并最终落到一个结局。
const argNoRooftop = process.argv.includes('--no-rooftop');
// v0.9.233：--route=<shenyan|luci|jiangyu|solo> 指定路线。
// 旧版路线弹窗里三个选项都是 .chat-opt，机器人永远点第一个 → 只能覆盖「沈砚之」一条线。
const argRoute = (process.argv.find(a => /^--route=[a-z]+$/.test(a)) || '').split('=')[1] || '';
// v0.9.207：--sleep-only 表示「从不跨地点出行，每晚直接点『等到明天』」。
// 这是一类真实玩家（懒得出门、只推进时间）的路径，用来抓“只推进时间就卡死”这类软锁。
const argSleepOnly = process.argv.includes('--sleep-only');
// v0.9.209：--ignore-choices 表示「只点通知、从不回消息选项」。
// 真实玩家会搁着消息不回；引擎对 pendingChoice 有 15 秒 overdue 放行（_retryDeferredEvents），
// 这个策略用来验证「一直不回」不会把主线彻底卡死。
const argIgnoreChoices = process.argv.includes('--ignore-choices');
const ROOFTOP_RE = /天台|rooftop/i;
const browser = await launchBrowser({ headless: true });
const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
if (argNoRooftop) {
  // 注入到页面上下文：出行时过滤掉天台
  await page.addInitScript(() => { window.__noRooftop = true; });
}
if (argSleepOnly) {
  await page.addInitScript(() => { window.__sleepOnly = true; });
}
if (argIgnoreChoices) {
  await page.addInitScript(() => { window.__ignoreChoices = true; });
}
const errs = [];
page.on('pageerror', e => errs.push('pageerror: ' + String(e).slice(0, 150)));
page.on('console', m => { if (m.type() === 'error' && !/favicon|net::|Failed|quota/.test(m.text())) errs.push('console: ' + m.text().slice(0, 120)); });

const log = [];
const note = m => { log.push(m); console.log(m); };
try { fs.mkdirSync('/tmp/play', { recursive: true }); } catch (_) {}
const shot = async n => { try { await page.screenshot({ path: `/tmp/play/g-${n}.png` }); } catch (_) {} };

// --- 纯 UI 操作函数 ---
const clickAllChoices = () => page.evaluate((wantRoute) => {
  if (window.__ignoreChoices) return 0;   // v0.9.209：只点通知、不答题
  let n = 0;
  // 路线弹窗先按 --route 点对应项；找不到就落回第一个（保持旧行为）
  const routeModal = document.getElementById('route-choice-modal');
  if (routeModal && routeModal.offsetParent) {
    const opts = [...routeModal.querySelectorAll('[data-route]')].filter(b => b.offsetParent);
    if (opts.length) {
      const pick = (wantRoute && opts.find(b => b.dataset.route === wantRoute)) || opts[0];
      pick.click();
      return 1;
    }
  }
  const sels = ['.chat-opt', '#narrator-choice-modal button:not([data-back])', '#dream-screen .dream-opt', '#encounter-screen .dream-opt', '#call-script button'];
  for (const sel of sels) {
    [...document.querySelectorAll(sel)].forEach(b => { if (b.offsetParent && !(wantRoute && b.dataset.route)) { b.click(); n++; } });
  }
  return n;
}, argRoute);
const clickNotifications = () => page.evaluate(() => {
  const stack = document.getElementById('notif-stack');
  if (!stack) return 0;
  let n = 0;
  [...stack.children].forEach(c => { c.click(); n++; });
  return n;
});
// v0.9.212：梦境屏/偶遇屏是**阻塞式**全屏选择。点通知会盖在它上面，
// 卡片随即不可见（offsetParent=null），此后主循环再也点不到 → 整局停在第 1 天 22:30。
// 实测：序章选「入睡 · 梦境」后停 6 秒仍是 day1 22:30；点一张梦境卡立刻到 day2 08:00。
const handleBlockingChoiceScreen = () => page.evaluate(() => {
  const active = document.querySelector('.screen.active');
  if (!active || !/dream-screen|encounter-screen/.test(active.id)) return 0;
  let n = 0;
  [...active.querySelectorAll('.dream-opt')].forEach((b) => {
    if (b.offsetParent && n === 0) { b.click(); n++; }
  });
  return n;
});
const travel = () => page.evaluate(() => {
  try { openApp('map'); } catch(_) {}
  if (window.__sleepOnly) {
    const skipOnly = document.querySelector('#map-list .map-skip-day');
    if (skipOnly) { skipOnly.click(); return 1; }
  }
  const all = [...document.querySelectorAll('#map-list .map-item:not(.locked):not(.current)')];
  const items = window.__noRooftop ? all.filter(el => !/天台|rooftop/i.test(el.textContent || '')) : all;
  if (items.length) { items[Math.floor(Math.random() * items.length)].click(); return items.length; }
  // v0.9.206：夜间/未解锁时地图上没有任何「可去的新地点」，旧实现退回点「当前地点」——
  // 引擎不接受，时间一分钟都不走，于是整局永远停在第 1 天 22:30（实测空窗期 100+ 轮）。
  // 真实玩家这时点的是地图顶部的「⏩ 等到明天」，工具也必须走这条路。
  const skip = document.querySelector('#map-list .map-skip-day');
  if (skip) { skip.click(); return 1; }
  const home = document.querySelector('#map-list .map-item');
  if (home) { home.click(); return 1; }
  return 0;
});
const browse = () => page.evaluate(() => {
  const apps = ['messages', 'moments', 'profile', 'contacts', 'tarot', 'mood', 'calendar', 'shop', 'achievements', 'collection', 'hints'];
  const a = apps[Math.floor(Math.random() * apps.length)];
  try { openApp(a); } catch(_) {}
});
const goHome = () => page.evaluate(() => { try { showScreen('home'); } catch(_) {} });
const handleCall = (action) => page.evaluate((act) => {
  if (document.querySelector('.screen.active')?.id !== 'incoming-call') return false;
  const btn = document.querySelector(`[data-call="${act}"]`);
  if (btn && btn.offsetParent) { btn.click(); return true; }
  return false;
}, action);
// v0.9.205：不能只盯 `#ending-screen.active`。
// 实测 0.9.203 那轮：结局在 day13 就结算了（state.endingSeen 有值），但结局屏早被主循环的后续操作顶掉，
// 于是「已经到结局」被判成「没到结局」，一路空转到 day28。
// 所以先看屏幕，再看引擎状态：state.ended && lastEndingId 也算到达结局。
const checkEnding = () => page.evaluate(() => {
  if (document.querySelector('.screen.active')?.id === 'ending-screen') {
    return document.getElementById('ending-title')?.textContent || '(结局)';
  }
  const e = window.__neonTest?.engine;
  if (e && e.state.ended && !e.state.afterEnding && e.state.lastEndingId) return '（state）' + e.state.lastEndingId;
  return null;
});
// 去消息 App 并打开第一个会话
const goToMessages = () => page.evaluate(() => {
  try { openApp('messages'); } catch(_) {}
  const conv = document.querySelector('#conv-list .conv-item');
  if (conv) conv.click();
});


// v0.9.203：把「有未读」的会话都点开看一眼。
// 旧实现只在序章打开过一次第一个会话，之后所有新消息都躺在其它的会话里，
// 带选项的主线/终局选择因此永远没被点到：实测 20 分钟跑到 day22、消息数从 day13 起卡在 165 不动。
// v0.9.232：旧实现用 `#conv-list .conv-item` 选行，但真实行是 `[data-conv]` 的 `.conv-list-item`
// → 永远选到 0 行，「打开所有未读会话」这步形同虚设。表现：玩家（机器人）停在消息列表空转，
// 带选项的消息永远没被打开，日志只能看到「空窗期 屏=messages-app 可见选项=0」。
// 现在按 data-conv 逐条进入，进去就尝试回选项。
// v0.9.236：除了「有未读」，还要打开「挂着待答选择但已读」的会话。
// 实测（江屿线 14 分钟）：机器人进过会话、但选项条要 400ms 后才出现，它当场没点到；
// 会话随即变成已读，之后再也不会被打开 —— 整局停在 day17-18，
// 状态里一直挂着 pendingChoiceConvs="luci,jiangyu"，到不了结局。
// 现在按引擎状态挑：unread>0 或 pendingChoice/choiceQueue 非空都算「要处理」。
const listUnreadConvIds = () => page.evaluate(() => {
  try { openApp('messages'); } catch(_) {}
  const rows = [...document.querySelectorAll('#conv-list [data-conv]')];
  const st = (window.__neonEngine && window.__neonEngine.state) || {};
  const convs = st.conversations || {};
  const ids = rows.filter((el) => {
    const c = convs[el.dataset.conv] || {};
    const waiting = c.pendingChoice || (Array.isArray(c.choiceQueue) && c.choiceQueue.length);
    return waiting || el.querySelector('.conv-unread') || el.classList.contains('unread');
  }).map(el => el.dataset.conv);
  return { total: rows.length, ids };
});
const openUnreadChats = async () => {
  const { total, ids } = await listUnreadConvIds();
  let picked = 0;
  for (const cid of ids) {
    await page.evaluate((id) => {
      try { openApp('messages'); openConversation(id); } catch (_) {}
    }, cid);
    // 选项条是打开会话后 400ms 才插进来的，等够再点，否则这一次等于白进
    await page.waitForTimeout(700);
    picked += await clickAllChoices();
    await page.waitForTimeout(200);
    picked += await clickAllChoices();
  }
  if (ids.length) await goHome();
  return { total, unread: ids.length, picked };
};

// ===== 开始 =====
console.log('════ 完整真实玩家游玩（纯 UI，最长 ' + TIMEOUT_MIN + ' 分钟）════');
await page.goto(BASE, { timeout: 30000 });
await page.waitForTimeout(3000);
await shot('g-start');
note('[启动] 锁屏出现');
await page.locator('#lock-screen').click();
await page.waitForTimeout(2500);
note('[主屏] 解锁');

// 等首波消息
await page.waitForTimeout(6000);
const notifCount = await clickNotifications();
note('[序章] 点击了 ' + notifCount + ' 条通知');
await goToMessages();
await page.waitForTimeout(1500);
const bubbles = await page.evaluate(() => document.querySelectorAll('#chat-body .msg').length);
note('[序章] 气泡数: ' + bubbles);
await shot('g-prologue');

// ===== 主循环 =====
const t0 = Date.now();
let cycle = 0;
let endingReached = null;
let totalChoices = 0;
let totalNotifs = 0;
let totalTravels = 0;
let lastNotifCount = 0;
let stallRounds = 0;
let phase = '序章';

while ((Date.now() - t0) < TIMEOUT_MIN * 60 * 1000) {
  cycle++;

  // 1. 处理来电
  if (await handleCall('accept')) {
    note(`[${cycle}] 📞 接听来电`);
    for (let i = 0; i < 20; i++) {
      await page.waitForTimeout(1200);
      const done = await page.evaluate(() => document.querySelector('.screen.active')?.id !== 'incoming-call');
      if (done) break;
      await clickAllChoices();
    }
    continue;
  }
  if (await handleCall('decline')) { note(`[${cycle}] 📵 拒接`); continue; }

  // 2. 回复选择
  const choices = await clickAllChoices();
  if (choices > 0) {
    totalChoices += choices;
    note(`[${cycle}] ✓ ${choices} 个选择`);
    await page.waitForTimeout(1500);
    continue;
  }

  // 2.5 梦境/偶遇这类阻塞式全屏选择：必须优先点掉，否则被通知盖住后再也点不到
  for (let d = 0; d < 3; d++) {
    const dc = await handleBlockingChoiceScreen();
    if (!dc) break;
    totalChoices += dc;
    note(`[${cycle}] 🌙 梦境/偶遇卡片 ${dc} 张`);
    await page.waitForTimeout(1800);
  }

  // 3. 点击通知
  const notifs = await clickNotifications();
  if (notifs > 0) {
    totalNotifs += notifs;
    note(`[${cycle}] 🔔 ${notifs} 条通知`);
    await page.waitForTimeout(1200);
    continue;
  }

  // 3.5 打开所有有未读的会话（v0.9.203）：新消息不会自动出现在当前屏上，
  // 只盯当前屏会漏掉主线/终局那个带选项的消息，表现为“天数一直涨、没有任何事件”。
  const un = await openUnreadChats();
  if (un.unread > 0) {
    note(`[${cycle}] 💬 未读会话 ${un.unread}/${un.total}${un.picked ? ` · 回了 ${un.picked} 个选择` : ''}`);
    totalChoices += un.picked;
    await page.waitForTimeout(400);
    continue;
  }

  // 4. 出行推进时间（连续 3 次出行 = 1.5 小时）
  for (let t = 0; t < 3; t++) {
    await travel();
    await page.waitForTimeout(600);
  }
  totalTravels += 3;

  // 5. 巡览
  await browse();
  await page.waitForTimeout(800);

  // 6. 检查结局
  endingReached = await checkEnding();
  if (endingReached) {
    note(`🏁 [${cycle}] 🎉 到达结局: ${endingReached}`);
    await shot('g-ending');
    break;
  }

  // 7. 停滞检测（通知数不变 + 无选择 = 停滞）
  const curNotifs = await page.evaluate(() => document.getElementById('notif-stack')?.children.length || 0);
  const hasPendingChoice = await page.evaluate(() =>
    [...document.querySelectorAll('.chat-opt')].some(b => b.offsetParent)
  );
  if (hasPendingChoice) {
    // 还有选择没回完
    const c = await clickAllChoices();
    if (c > 0) { totalChoices += c; continue; }
  }

  // 停滞判断
  if (curNotifs === lastNotifCount && choices === 0) stallRounds++;
  else stallRounds = 0;
  lastNotifCount = curNotifs;

  if (stallRounds >= 5) {
    // 空窗期：连续出行 10 次快速推进半天
    // v0.9.203：先把“卡在哪”打出来，再推进——盲等超时等于什么都不知道
    const where = await page.evaluate(() => {
      const e = window.__neonTest?.engine;
      const scr = document.querySelector('.screen.active')?.id || '(none)';
      const modal = [...document.querySelectorAll('#narrator-choice-modal,#route-choice-modal,#call-script')].find(m => m && m.offsetParent);
      const opts = [...document.querySelectorAll('.chat-opt')].filter(b => b.offsetParent).length;
      // v0.9.236：还要打出主线链的「阻塞项」，否则只能看到屏和弹窗、看不到为什么推进不了
      const st = e ? e.state : {};
      const convPending = Object.entries(st.conversations || {})
        .filter(([, c]) => c && (c.pendingChoice || (Array.isArray(c.choiceQueue) && c.choiceQueue.length)))
        .map(([id, c]) => `${id}${c.choiceQueue && c.choiceQueue.length ? '+' + c.choiceQueue.length : ''}`);
      const groupPending = Object.entries(st.groups || {})
        .filter(([, g]) => g && g.pendingChoice).map(([id]) => id);
      return {
        scr, modal: modal ? modal.id : '', opts, day: e ? e.state.day : 0, min: e ? e.state.minute : 0,
        q: (st.pendingEventDispatches || []).length,
        msgs: (st.pendingMessages || []).length,
        inter: (st.pendingInteractions || []).length,
        convPending, groupPending,
        dream: st.activeDream || '', fallback: !!(st.flags && st.flags.day1_night_fallback),
      };
    });
    note(`[${cycle}] ⏰ 空窗期（${stallRounds} 轮无新事件）卡点：屏=${where.scr} 弹窗=${where.modal || '无'} 可见选项=${where.opts} day${where.day} ${String(Math.floor(where.min / 60)).padStart(2, '0')}:${String(where.min % 60).padStart(2, '0')} | 待派发=${where.q} 待消息=${where.msgs} 待交互=${where.inter} 会话挂起=[${where.convPending.join(',')}] 群挂起=[${where.groupPending.join(',')}] 梦境=${where.dream || '无'} 夜间兜底=${where.fallback ? 'y' : 'n'}`);
    // 空窗期先回头把未读会话挨个打开（带选项的消息常常躺在没人点过的会话里）
    const retry = await openUnreadChats();
    if (retry.unread > 0) {
      totalChoices += retry.picked;
      note(`[${cycle}] 💬 空窗期补开未读 ${retry.unread} 个 · 回选项 ${retry.picked}`);
      stallRounds = 0;
      continue;
    }
    for (let t = 0; t < 10; t++) {
      await travel();
      await page.waitForTimeout(400);
      await clickAllChoices();
    }
    await page.waitForTimeout(2000);
    // 检查结局
    endingReached = await checkEnding();
    if (endingReached) { note(`🏁 到达结局!`); break; }
    stallRounds = 0;
  }

  // 周期截图
  if (cycle % 20 === 0) {
    const info = await page.evaluate(() => {
      const e = window.__neonTest?.engine;
      return e ? `day${e.state.day} ${String(Math.floor(e.state.minute/60)).padStart(2,'0')}:00 消息${Object.values(e.state.conversations).reduce((a,c)=>a+c.messages.length,0)}` : '';
    });
    note(`[${cycle}] 📸 ${info}`);
    await shot('g-cycle' + cycle);
  }

  await page.waitForTimeout(1200);
}

// 最终状态
await shot('g-final');
const finalEnding = await checkEnding();
if (finalEnding) endingReached = finalEnding;
const finalScreen = await page.evaluate(() => document.querySelector('.screen.active')?.id);
const gameState = await page.evaluate(() => {
  const e = window.__neonTest?.engine;
  return e ? {
    day: e.state.day,
    msgs: Object.values(e.state.conversations).reduce((a,c)=>a+c.messages.length,0),
    affection: JSON.stringify(e.state.affection),
    endings: Object.keys(e.state.endingSeen || {}),
    achievements: Object.keys(e.state.achievements || {}).length,
    collected: e.state.collected.length,
    // v0.9.205：把“为什么没到结局”需要看的字段一并打出来
    route: e.state.route || '(未选线)',
    ended: !!e.state.ended,
    afterEnding: !!e.state.afterEnding,
    pendingFinale: e.state.pendingFinale ? (e.state.pendingFinale.eventId + '@day' + e.state.pendingFinale.day) : '(无)',
    firedEvents: Object.keys(e.state.firedEvents || {}).length,
    pendingChoiceConvs: Object.entries(e.state.conversations || {}).filter(([,c]) => c && c.pendingChoice)
      .map(([k]) => k).join(',') || '(无)',
    pendingQueue: Object.entries(e.state.conversations || {}).reduce((a, [,c]) => a + ((c && c.choiceQueue && c.choiceQueue.length) || 0), 0)
  } : {};
});

console.log('\n════ 游玩汇总 ════');
console.log(`轮次: ${cycle} | 选择: ${totalChoices} | 通知: ${totalNotifs} | 出行: ${totalTravels}`);
console.log('到达结局: ' + (endingReached || '未到达'));
console.log('最终状态: ' + JSON.stringify(gameState));
console.log('屏幕集: ' + [...new Set(log.filter(l => l.includes('屏:')).map(l => l.match(/屏:(\S+)/)?.[1]))].join(', '));

const report = await page.evaluate(() => {
  const D = window.NeonDebug;
  return D ? { issues: D.issues().length, list: D.issues().slice(0, 30).map(i => `${i.at} [${i.level}] ${i.tag}: ${i.msg}`) } : { issues: 0, list: [] };
});
console.log('调试异常: ' + report.issues);
report.list.forEach(l => console.log('  ' + l));
console.log('浏览器错误: ' + errs.length);
errs.slice(0, 5).forEach(e => console.log('  • ' + e));

console.log('\n=== 结论 ===');
if (endingReached) console.log('✅ 完整游玩到结局: ' + endingReached);
else console.log('⏱ 超时退出（' + TIMEOUT_MIN + ' 分钟）| 最终屏: ' + finalScreen);

const dump = await page.evaluate(() => window.NeonDebug?.dump() || '');
fs.writeFileSync('/tmp/neon-full-play.log', dump);

await browser.close();
process.exit(0);
