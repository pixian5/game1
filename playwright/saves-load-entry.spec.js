// v0.9.193：存档页的「读取」按钮是第三条读档入口（锁屏解锁 / 锁屏「继续游戏」/ 存档页读取）。
// 前两条已有用例，这条此前全仓 grep 0 命中。点「读取」后必须离开存档页进主屏，
// 且焦点按 0.9.183 的切屏策略落到主屏标题/首控件——不能留在已隐藏的存档页里，也不能掉回 BODY。
// 注：带待处理交互的读档恢复已在 lock-continue-a11y 覆盖（同一条 afterLoadRefresh 链路），这里只钉入口本身。
const { test, expect } = require('@playwright/test');

test('存档页「读取」：读档后离开存档页进主屏，焦点不留在存档页', async ({ page }) => {
  await page.goto('/');
  const seeded = await page.evaluate(() => {
    const e = window.__neonTest.engine;
    e.advanceTime(40);
    e.save('slot1', { note: 'probe', manual: true });
    return !!e.listSaveSlots().find((s) => s.slot === 'slot1' && !s.empty);
  });
  expect(seeded).toBe(true);

  await page.reload();
  await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine, null, { timeout: 20000 });
  await page.locator('#lock-screen [data-action="open-saves"]').click();
  await expect(page.locator('#saves-app')).toHaveClass(/active/);

  const loadBtn = page.locator('[data-save-action="load"][data-slot="slot1"]');
  await expect(loadBtn).toBeVisible();
  await loadBtn.click();

  await expect(page.locator('#saves-app')).not.toHaveClass(/active/);
  await expect(page.locator('#home-screen')).toHaveClass(/active/);
  const focus = await page.evaluate(() => {
    const ae = document.activeElement;
    return {
      onBody: ae === document.body,
      inSaves: !!document.getElementById('saves-app')?.contains(ae),
      tag: ae && ae.tagName,
    };
  });
  expect(focus.onBody, JSON.stringify(focus)).toBe(false);
  expect(focus.inSaves, JSON.stringify(focus)).toBe(false);
});
