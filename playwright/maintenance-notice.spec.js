// v0.9.96：云端维护提示的浏览器验收。
// 只 mock /api/health，不改真实服务；覆盖 409（免费箱冷却）、503、200 三种情况。
const { test, expect } = require('@playwright/test');

async function mockHealth(page, status, retryAfter){
  await page.route('**/api/health', route => route.fulfill({
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...(retryAfter ? { 'Retry-After': String(retryAfter) } : {}),
    },
    body: JSON.stringify(status === 200
      ? { service: 'neon-account', version: 'test' }
      : { error: { code: status === 409 ? 'machine_cooldown' : 'maintenance' } }),
  }));
}

test('409 冷却时显示维护提示，且带预计恢复时间', async ({ page }) => {
  await mockHealth(page, 409, 120);
  await page.goto('/');
  const notice = page.locator('#maintenance-notice');
  await expect(notice).toBeVisible({ timeout: 10000 });
  await expect(page.locator('#maintenance-text')).toContainText('云端维护中');
  await expect(page.locator('#maintenance-text')).toContainText('本地存档可正常游玩');
  await expect(page.locator('#maintenance-text')).toContainText('预计');
  const status = page.locator('#maintenance-status');
  await expect(status).toBeVisible();
  await expect(status).toHaveAttribute('href', 'https://status.instabox.sh');
  await expect(status).toHaveAttribute('target', '_blank');
  await expect(status).toHaveText('平台状态');
});

test('503 维护时也显示提示', async ({ page }) => {
  await mockHealth(page, 503, 0);
  await page.goto('/');
  await expect(page.locator('#maintenance-notice')).toBeVisible({ timeout: 10000 });
  await expect(page.locator('#maintenance-text')).toContainText('云端维护中');
});

test('点击重试后恢复 200，提示自动收起', async ({ page }) => {
  let status = 409;
  await page.route('**/api/health', route => route.fulfill({
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Retry-After': '120' },
    body: JSON.stringify({ error: { code: status === 409 ? 'machine_cooldown' : '' } }),
  }));
  await page.goto('/');
  await expect(page.locator('#maintenance-notice')).toBeVisible({ timeout: 10000 });
  status = 200;
  await page.locator('#maintenance-retry').click();
  await expect(page.locator('#maintenance-notice')).toBeHidden({ timeout: 10000 });
});

test('200 正常时不显示维护提示', async ({ page }) => {
  await mockHealth(page, 200, 0);
  await page.goto('/');
  await page.waitForTimeout(3500);
  await expect(page.locator('#maintenance-notice')).toBeHidden();
});

test('英文模式下状态链接显示 Status', async ({ page }) => {
  await page.addInitScript(() => {
    try { localStorage.setItem('neon_lang', 'en-US'); } catch (_) {}
  });
  await mockHealth(page, 409, 120);
  await page.goto('/');
  await expect(page.locator('#maintenance-notice')).toBeVisible({ timeout: 10000 });
  await expect(page.locator('#maintenance-status')).toHaveText('Status');
});
