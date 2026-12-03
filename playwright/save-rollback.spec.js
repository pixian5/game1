const { test, expect } = require('@playwright/test');

// v0.9.49：坏槽位读档时，引擎回滚上一档，锁屏提示必须明确写出回滚目标。
test('坏槽位读档回滚上一档并在锁屏提示', async ({ page }) => {
  await page.goto('/');
  await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine, null, { timeout: 20000 });

  const result = await page.evaluate(() => {
    const e = window.__neonTest.engine;
    e.newGame();
    e.state.day = 1;
    e.save('slot1', { manual:true });
    e.state.day = 2;
    e.save('slot2', { manual:true });
    // 直接在主文件里塞一个坏 slot3，模拟坏档落盘；不动 slot1/slot2 好档。
    const raw = JSON.parse(localStorage.getItem('neon_phone_saves'));
    raw.slot3 = { v: 3, slot: 'slot3', state: 'not-an-object' };
    localStorage.setItem('neon_phone_saves', JSON.stringify(raw));
    e._savesCache = null;
    const ok = e.load('slot3');
    return { ok, info: e.lastLoadInfo, day: e.state.day };
  });

  expect(result.ok).toBe(true);
  expect(result.day).toBe(2);
  expect(result.info && result.info.rolledBack).toBe(true);
  expect(result.info && result.info.loadedSlot).toBe('slot2');
  await expect(page.locator('#save-health-notice')).toBeVisible();
  await expect(page.locator('#save-health-text')).toContainText('已回滚到上一档');
  await expect(page.locator('#save-health-text')).toContainText('手动槽位 2');
});
