/* ===== v0.9.21：第 14 天「再过一天」的浏览器冒烟 =====
 * 引擎直测（test_route_timing.mjs 的 TC-D14-*）只证明状态机对，
 * 这里补一层「玩家真的点得到」，四条线各走一遍：
 *   1. 落一个结局 → 结局屏出现 → 「再过一天」可见
 *   2. 点它 → 回到手机主屏，时间是第 14 天 09:00
 *   3. 走完该线三段消息 → 又回结局屏，后日谈里多一行「第 14 天也已经过去」
 *   4. 真结局上不给这个按钮
 * 用法：先起服务器（node test_server.js），再 node tools/day14_smoke.mjs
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
const clickChoice = async () => {
  const sel = '.chat-opt, #narrator-choice-modal button:not([data-back]), .msg-choice button';
  if(await page.locator(sel).count()){
    await page.locator(sel).first().click({ timeout: 3000 }).catch(() => {});
    return true;
  }
  return false;
};

await page.goto(BASE + '/index.html', { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => !!(window.__neonTest && window.__neonTest.engine), null, { timeout: 15000 });

const ROUTES = [
  { route: 'shenyan', ending: 'shenyan_good' },
  { route: 'luci', ending: 'luci_good' },
  { route: 'jiangyu', ending: 'jiangyu_good' },
  { route: 'solo', ending: 'solo_good' },
];

for(const { route, ending } of ROUTES){
  await page.evaluate(({ route, ending }) => {
    const e = window.__neonTest.engine;
    e.newGame();
    e.state.route = route;
    e.state.ended = false;
    e.state.day14Done = false;
    e.state.afterEnding = false;
    e.triggerEnding(ending);
  }, { route, ending });
  await wait(600);

  check(`[${route}] 结局屏出现`, await page.locator('#ending-screen.active').count() > 0);
  check(`[${route}] 「再过一天」可见`, await page.locator('#btn-day14:not([hidden])').count() === 1);
  await page.click('#btn-day14');
  await wait(800);
  const after = await page.evaluate(() => ({
    screen: [...document.querySelectorAll('.screen.active')].map(s => s.id),
    day: window.__neonTest.engine.state.day,
    minute: window.__neonTest.engine.state.minute,
    ended: window.__neonTest.engine.state.ended,
    afterEnding: window.__neonTest.engine.state.afterEnding,
  }));
  check(`[${route}] 回到主屏 + 第 14 天 09:00`, after.screen.includes('home-screen') && after.day === 14 && after.minute === 540, JSON.stringify(after));
  check(`[${route}] ended 关 / afterEnding 开`, after.ended === false && after.afterEnding === true);

  let clicked = 0;
  for(let i = 0; i < 40; i++){
    if(await page.locator('#ending-screen.active').count()) break;
    if(await clickChoice()) clicked++;
    await wait(400);
  }
  check(`[${route}] 点到了选项并收尾`, clicked >= 1 && await page.locator('#ending-screen.active').count() > 0, 'clicked=' + clicked);
  const epi = await page.locator('#ending-epilogue-text').innerText();
  check(`[${route}] 后日谈多出「第 14 天也已经过去」`, /第 14 天也已经过去/.test(epi));
  const st = await page.evaluate(() => ({ done: window.__neonTest.engine.state.day14Done, ended: window.__neonTest.engine.state.ended, id: window.__neonTest.engine.state.lastEndingId }));
  check(`[${route}] 状态落定且结局 id 未被改`, st.done === true && st.ended === true && st.id === ending, JSON.stringify(st));
}

// 真结局不给按钮
await page.evaluate(() => {
  const e = window.__neonTest.engine;
  e.newGame();
  e.state.route = 'shenyan';
  e.state.ended = false;
  e.triggerEnding('true_ending');
});
await wait(600);
check('真结局不显示「再过一天」', await page.locator('#btn-day14:not([hidden])').count() === 0);

await browser.close();
console.log(`\n${pass} 项通过 / ${fails.length} 项失败`);
if(errs.length) console.log('控制台异常：\n  ' + errs.slice(0, 6).join('\n  '));
process.exit(fails.length || errs.length ? 1 : 0);
