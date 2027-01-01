// v0.9.325：主角档案编辑弹窗打开时，openPlayerEditModal() 会把 #phone 下除编辑屏外的兄弟节点
// 全部设为 inert（含 #incoming-call 来电屏与 #home-screen 首页）。原实现只在点取消/保存时
// closePlayerEditModal 撤销 inert；定时来电直接 showScreen('incomingCall') 会把编辑屏切走，
// 却留下 55 个兄弟节点全部 inert —— 来电按钮点不动、未接后回首页也点不动，整部手机锁死到刷新。
// 这里走真实 UI：档案 App → ✎ 编辑弹窗 → 定时来电接管 → 断言 inert 全部撤销、来电可挂断、首页可点。
const { test, expect } = require('@playwright/test');

test('编辑档案时来电会关闭编辑弹窗并撤销 inert，可正常挂断并操作首页（v0.9.325）', async ({ page }) => {
  await page.goto('/?debug=1');
  await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine, null, { timeout: 20000 });
  await page.evaluate(() => { try { localStorage.clear(); } catch (_) {} });
  await page.click('#lock-screen');
  await page.waitForSelector('#home-screen.active', { timeout: 10000 });
  await page.evaluate(async () => {
    const e = window.__neonTest.engine;
    e.state.day = 12;
    e.state.minute = 20 * 60;
    e.emit('stateChange', e.state);
    await new Promise((r) => setTimeout(r, 600));
    e.state.appsUnlocked = Object.fromEntries(
      [...document.querySelectorAll('[data-app]')].map((el) => [el.dataset.app, true])
    );
    window.openApp('player');
  });
  await page.waitForSelector('#player-app.active', { timeout: 5000 });
  await page.click('#player-edit-btn');
  await page.waitForSelector('#player-edit-screen.active', { timeout: 5000 });
  // 编辑弹窗打开时确实把其它兄弟节点置为 inert
  const editingInert = await page.evaluate(() =>
    [...document.querySelectorAll('#phone > *')].filter((el) => el.inert).length
  );
  expect(editingInert).toBeGreaterThan(0);

  // 定时来电在编辑弹窗期间到达
  await page.evaluate(() => window.__neonTest.engine.triggerCall('shenyan_call_labels'));
  await page.waitForSelector('#incoming-call.active', { timeout: 5000 });
  const duringCall = await page.evaluate(() => ({
    editActive: document.getElementById('player-edit-screen').classList.contains('active'),
    incomingInert: document.getElementById('incoming-call').inert,
    homeInert: document.getElementById('home-screen').inert,
    inertCount: [...document.querySelectorAll('#phone > *')].filter((el) => el.inert).length,
  }));
  expect(duringCall.editActive).toBe(false);
  expect(duringCall.incomingInert).toBe(false);
  expect(duringCall.homeInert).toBe(false);
  expect(duringCall.inertCount).toBe(0);

  // 来电按钮必须真实可点
  await page.click('#incoming-call [data-call="decline"]');
  await page.waitForSelector('#home-screen.active', { timeout: 5000 });
  expect(await page.evaluate(() =>
    [...document.querySelectorAll('#phone > *')].filter((el) => el.inert).length
  )).toBe(0);

  // 首页 App 也必须真实可点（修前 inert 会让该点击超时、整机锁死到刷新）
  await page.click('#home-screen [data-app="messages"]');
  await page.waitForSelector('#messages-app.active', { timeout: 5000 });
});
