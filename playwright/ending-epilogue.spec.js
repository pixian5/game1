const {test, expect} = require('@playwright/test');

// v0.9.19：结局页的后日谈区块。两条用例分别覆盖中文与英文模式，
// 确认文案不是只写进了数据、却在渲染层被漏掉。
test('结局页显示中文后日谈（v0.9.19）', async ({page}) => {
  await page.goto('/');
  await page.locator('#lock-screen').click();
  const ok = await page.evaluate(() => window.__neonTest.engine.triggerEnding('true_ending'));
  expect(ok).toBe(true);

  await expect(page.locator('#ending-screen')).toBeVisible({timeout: 5000});
  await expect(page.locator('#ending-epilogue')).toBeVisible();
  await expect(page.locator('#ending-epilogue .ending-epilogue-label')).toHaveText('后日谈');
  await expect(page.locator('#ending-epilogue-text')).toContainText('闭展那天');
});

test('英文模式下后日谈显示英文译文（v0.9.19）', async ({page}) => {
  await page.goto('/');
  await page.locator('#lock-screen').click();
  await page.evaluate(() => window.I18N.setLang('en-US'));
  const ok = await page.evaluate(() => window.__neonTest.engine.triggerEnding('shenyan_good'));
  expect(ok).toBe(true);

  await expect(page.locator('#ending-epilogue')).toBeVisible({timeout: 5000});
  const text = await page.locator('#ending-epilogue-text').textContent();
  expect(text).toContain('Three months later');
  expect(text).not.toContain('三个月后');
});
