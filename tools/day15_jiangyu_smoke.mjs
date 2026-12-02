/* ===== v0.9.27：第 15 天江屿两条链 + 独行线的浏览器冒烟 =====
 * 引擎直测（test_route_timing.mjs 的 TC-D15-07/08）只证明状态机对，
 * 这里补一层「玩家真的点得到」，江屿 good / BAD / 独行 good 各走一遍：
 *   1. 落一个结局 → 结局屏出现 → 「再过一天」可见
 *   2. 点它 → 回到手机主屏，时间是第 15 天 09:00
 *   3. 走完该线五段消息 → 又回结局屏，后日谈里多一行「第 15 天也已经过去」，按钮消失
 *   4. 结束时 day15Done 为真、结局 id 不变
 * 用法：先起服务器（node test_server.js），再 node tools/day15_jiangyu_smoke.mjs
 *      容器里 headless-shell 缺失时：PW_EXECUTABLE_PATH=$HOME/.cache/ms-playwright/chromium-1243/chrome-linux64/chrome
 */
import pw from '@playwright/test';
const { chromium } = pw;

const BASE = process.env.TEST_BASE || 'http://127.0.0.1:4187';
// 容器里的 Playwright 默认 headless-shell 常常缺；按 PW_EXECUTABLE_PATH 兜底（与 README 的跑法一致）
const EXE = process.env.PW_EXECUTABLE_PATH || process.env.CHROME_PATH || '';
const browser = await chromium.launch(EXE ? { headless: true, executablePath: EXE } : { headless: true });
const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
const errs = [];
page.on('pageerror', e => errs.push('pageerror: ' + String(e).slice(0, 160)));
page.on('console', m => { if(m.type() === 'error' && !/favicon|net::|Failed|quota/.test(m.text())) errs.push('console: ' + m.text().slice(0, 140)); });

let pass = 0;
const fails = [];
function check(name, ok, detail=''){
  if(ok){ pass++; console.log('  ok  ' + name); }
  else { fails.push(name + (detail ? ' :: ' + detail : '')); console.log('FAIL  ' + name + (detail ? ' :: ' + detail : '')); }
}
const wait = ms => page.waitForTimeout(ms);
// 角色发来的选择会落在会话里（narrator 的才弹模态框），所以要像真人一样先打开那个聊天
const clickChoice = async () => {
  const modal = '#narrator-choice-modal button:not([data-back])';
  if(await page.locator(modal).count()){
    await page.locator(modal).first().click({ timeout: 3000 }).catch(() => {});
    return 'modal';
  }
  if(await page.locator('.chat-opt').count()){
    await page.locator('.chat-opt').first().click({ timeout: 3000 }).catch(() => {});
    return 'chat';
  }
  const conv = await page.evaluate(() => {
    const st = window.__neonTest.engine.state;
    const hit = Object.entries(st.conversations || {}).find(([, c]) => c && c.pendingChoice);
    return hit ? hit[0] : null;
  });
  if(conv){
    await page.click('[data-app="messages"]').catch(() => {});
    await wait(250);
    const sel = `[data-conv="${conv}"]`;
    if(await page.locator(sel).count()) await page.locator(sel).first().click().catch(() => {});
    await wait(250);
    if(await page.locator('.chat-opt').count()){
      await page.locator('.chat-opt').first().click({ timeout: 3000 }).catch(() => {});
      return 'conv';
    }
  }
  return null;
};

await page.goto(BASE + '/index.html', { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => !!(window.__neonTest && window.__neonTest.engine), null, { timeout: 15000 });


const CASES = [
  { route: 'jiangyu', ending: 'jiangyu_good', startEvent: 'day15_jiangyu', forbid: 'day15_jiangyu_bad' },
  { route: 'jiangyu', ending: 'jiangyu_bad', startEvent: 'day15_jiangyu_bad', forbid: 'day15_jiangyu' },
  // 独行线没有选项，单独标 noChoice，等两段消息自己走完
  { route: 'solo', ending: 'solo_good', startEvent: 'day15_solo', forbid: 'day15_jiangyu', noChoice: true },
];

for(const { route, ending, startEvent, forbid, noChoice } of CASES){
  const tag = `[${route}/${ending}]`;
  // 先把第 14 天标记成“已过完”，再落一次结局屏——这就是玩家过完第 14 天后的真实状态
  await page.evaluate(({ route, ending }) => {
    const e = window.__neonTest.engine;
    e.newGame();
    e.state.route = route;
    e.state.ended = false;
    e.state.day14Done = true;
    e.state.day15Done = false;
    e.state.afterEnding = false;
    e.state.afterEndingDay = 0;
    e.triggerEnding(ending);
  }, { route, ending });
  await wait(600);

  check(`${tag} 结局屏出现`, await page.locator('#ending-screen.active').count() > 0);
  check(`${tag} 「再往后一天」可见`, await page.locator('#btn-day14:not([hidden])').count() === 1);
  const label = await page.locator('#btn-day14 span').innerText();
  check(`${tag} 按钮文案变成「再往后一天」`, label.includes('再往后一天'), label);

  await page.click('#btn-day14');
  await wait(800);
  const after = await page.evaluate(() => ({
    screen: [...document.querySelectorAll('.screen.active')].map(s => s.id),
    day: window.__neonTest.engine.state.day,
    minute: window.__neonTest.engine.state.minute,
    ended: window.__neonTest.engine.state.ended,
    afterEnding: window.__neonTest.engine.state.afterEnding,
    afterEndingDay: window.__neonTest.engine.state.afterEndingDay,
  }));
  check(`${tag} 回到主屏 + 第 15 天 09:00`, after.screen.includes('home-screen') && after.day === 15 && after.minute === 540, JSON.stringify(after));
  check(`${tag} ended 关 / afterEnding 开 / 记在第 15 天`, after.ended === false && after.afterEnding === true && after.afterEndingDay === 15, JSON.stringify(after));
  const fired = await page.evaluate(({ startEvent, forbid }) => ({
    start: !!window.__neonTest.engine.state.firedEvents[startEvent],
    forbid: !!window.__neonTest.engine.state.firedEvents[forbid],
  }), { startEvent, forbid });
  check(`${tag} 走了第 15 天的正确开场`, fired.start && !fired.forbid, JSON.stringify(fired));

  let clicked = 0;
  for(let i = 0; i < 90; i++){
    if(await page.locator('#ending-screen.active').count()) break;
    if(noChoice) await wait(400);
    else if(await clickChoice()) clicked++;
    else await wait(400);
  }
  if(!clicked && !noChoice){
    const dbg = await page.evaluate(() => {
      const e = window.__neonTest.engine.state;
      return { pending: e.pendingMessages.length, fired: Object.keys(e.firedEvents).filter(k => k.startsWith('day15_')) };
    });
    console.log('    诊断：' + JSON.stringify(dbg));
  }
  const reached = await page.locator('#ending-screen.active').count() > 0;
  check(noChoice ? `${tag} 两段消息走完并收尾` : `${tag} 点到了选项并收尾`, noChoice ? reached : (clicked >= 1 && reached), 'clicked=' + clicked);
  const epi = await page.locator('#ending-epilogue-text').innerText();
  check(`${tag} 后日谈多出「第 15 天也已经过去」`, /第 15 天也已经过去/.test(epi), epi.slice(-40));
  const st = await page.evaluate(() => ({ done: window.__neonTest.engine.state.day15Done, ended: window.__neonTest.engine.state.ended, id: window.__neonTest.engine.state.lastEndingId }));
  check(`${tag} 状态落定且结局 id 未被改`, st.done === true && st.ended === true && st.id === ending, JSON.stringify(st));
  check(`${tag} 过完第 15 天后按钮消失`, await page.locator('#btn-day14:not([hidden])').count() === 0);
}

await browser.close();
console.log(`\n${pass} 项通过 / ${fails.length} 项失败`);
if(errs.length) console.log('控制台异常：\n  ' + errs.slice(0, 6).join('\n  '));
process.exit(fails.length || errs.length ? 1 : 0);
