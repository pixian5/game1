// v0.9.324：约会进行中来了定时电话，玩家挂断后被送回首页；原实现没有取消引擎里的 _pendingDate，
// 又再也回不到被顶掉的约会屏，之后点任何约会都只弹「已有进行中的约会」，整周约会入口卡死到刷新。
// 这里走真实 UI：首页 → 约会 App → 开始一场约会 → 来电接管 → 挂断 → 再次约会应能正常进入。
const { test, expect } = require('@playwright/test');

test('来电打断约会并挂断后，约会名额不残留、可以重新开始（v0.9.324）', async ({ page }) => {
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
    window.openApp('dates');
  });
  await page.waitForSelector('#dates-app.active', { timeout: 5000 });
  await page.locator('#dates-content [data-date]').first().click();
  await page.waitForSelector('#date-scene-screen.active', { timeout: 5000 });
  const firstScene = await page.evaluate(() => window.__neonTest.engine._pendingDate?.sceneId || null);
  expect(firstScene).toBeTruthy();

  // 定时来电在约会屏上接管
  await page.evaluate(() => window.__neonTest.engine.triggerCall('shenyan_call_labels'));
  await page.waitForSelector('#incoming-call.active', { timeout: 5000 });
  expect(await page.evaluate(() => window.__neonTest.engine._pendingDate)).toBeNull();

  await page.click('#incoming-call [data-call="decline"]');
  await page.waitForSelector('#home-screen.active', { timeout: 5000 });
  expect(await page.evaluate(() => window.__neonTest.engine._pendingDate)).toBeNull();

  // 重新打开约会 App 点一个场次：应该正常进入约会屏，而不是被「已有进行中的约会」挡住
  await page.evaluate(() => window.openApp('dates'));
  await page.waitForSelector('#dates-app.active', { timeout: 5000 });
  await page.locator('#dates-content [data-date]').first().click();
  await page.waitForSelector('#date-scene-screen.active', { timeout: 5000 });
  const againScene = await page.evaluate(() => window.__neonTest.engine._pendingDate?.sceneId || null);
  expect(againScene).toBeTruthy();
  expect(await page.locator('#toast').textContent()).not.toContain('已有进行中的约会');
});
