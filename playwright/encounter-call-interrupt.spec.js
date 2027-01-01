// v0.9.329：偶遇选完后 200ms 的 closeEncounter 延时不得盖掉期间到达的来电
const { test, expect } = require('@playwright/test');

async function bootEncounter(page) {
  await page.goto('/?debug=1');
  await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine, null, { timeout: 20000 });
  await page.click('#lock-screen');
  await page.waitForSelector('#home-screen.active', { timeout: 10000 });
  const shown = await page.evaluate(() => {
    const e = window.__neonTest.engine;
    e.scheduleEvent('inv_shenyan_studio_scene');
    const enc = e.getPendingEncounter();
    if (!enc) return false;
    window.__neonTest.showEncounter(enc);
    return true;
  });
  expect(shown).toBe(true);
  await page.waitForSelector('#encounter-screen.active', { timeout: 10000 });
}

test('偶遇选完后 200ms 内来电不被延时回地图盖掉，可正常拒接（v0.9.329）', async ({ page }) => {
  await bootEncounter(page);
  // 选完普通偶遇后立刻来电话（落在 200ms closeEncounter 延时窗口内）
  await page.evaluate(() => {
    document.querySelector('#encounter-options [data-enc-opt="0"]').click();
    window.__neonTest.engine.triggerCall('shenyan_call_labels', Date.now() + 20000);
  });
  await page.waitForSelector('#incoming-call.active', { timeout: 5000 });
  // 等过原本 200ms 延时：仍必须停在来电屏，不能被 map-app 盖掉
  await page.waitForTimeout(420);
  const during = await page.evaluate(() => ({
    active: (document.querySelector('.screen.active') || {}).id || null,
    currentCall: window._currentCall ? window._currentCall.eventId : null,
    callLog: (window.__neonTest.engine.state.callLog || []).slice(-1).map(x => x.type),
    pending: window.__neonTest.engine.getPendingInteractions().map(p => p.type),
  }));
  expect(during.active).toBe('incoming-call');
  expect(during.currentCall).toBe('shenyan_call_labels');
  expect(during.callLog).toEqual([]);
  expect(during.pending).toContain('call');

  // 真实指针点拒绝：来电屏可操作，记 declined 而不是漏接
  await page.click('#incoming-call [data-call="decline"]', { timeout: 2000 });
  await page.waitForSelector('#home-screen.active', { timeout: 5000 });
  const after = await page.evaluate(() => ({
    callLog: (window.__neonTest.engine.state.callLog || []).slice(-1).map(x => x.type),
    currentCall: window._currentCall ? window._currentCall.eventId : null,
    pending: window.__neonTest.engine.getPendingInteractions().map(p => p.type),
  }));
  expect(after.callLog).toEqual(['declined']);
  expect(after.currentCall).toBe(null);
  expect(after.pending).not.toContain('call');
});

test('偶遇选完后无来电时仍在 200ms 后正常回地图并清掉待处理交互（v0.9.329 回归）', async ({ page }) => {
  await bootEncounter(page);
  await page.click('#encounter-options [data-enc-opt="0"]');
  await page.waitForSelector('#map-app.active', { timeout: 5000 });
  const after = await page.evaluate(() => ({
    active: (document.querySelector('.screen.active') || {}).id || null,
    pending: window.__neonTest.engine.getPendingInteractions().map(p => p.type),
  }));
  expect(after.active).toBe('map-app');
  expect(after.pending).not.toContain('encounter');
});
