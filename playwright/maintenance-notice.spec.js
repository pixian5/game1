// v0.9.98：恢复时间解析与“剩余分钟”验收。
// 真实 Instabox 409 往往只在 JSON 的 retryAfterSeconds / message 里给时间，
// 不一定有 HTTP Retry-After 头，所以三种来源都要覆盖。
const { test, expect } = require('@playwright/test');

async function mockHealth(page, status, retryAfter, payload){
  await page.route('**/api/health', route => route.fulfill({
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...(retryAfter ? { 'Retry-After': String(retryAfter) } : {}),
    },
    body: JSON.stringify(payload || (status === 200
      ? { service: 'neon-account', version: 'test' }
      : { error: { code: status === 409 ? 'machine_cooldown' : 'maintenance' } })),
  }));
}

test('409 冷却时显示维护提示，且带预计恢复与剩余分钟', async ({ page }) => {
  await mockHealth(page, 409, 120);
  await page.goto('/');
  const notice = page.locator('#maintenance-notice');
  await expect(notice).toBeVisible({ timeout: 10000 });
  await expect(page.locator('#maintenance-text')).toContainText('云端维护中');
  await expect(page.locator('#maintenance-text')).toContainText('本地存档可正常游玩');
  await expect(page.locator('#maintenance-text')).toContainText('预计');
  await expect(page.locator('#maintenance-text')).toContainText('约 2 分钟后');
  const status = page.locator('#maintenance-status');
  await expect(status).toBeVisible();
  await expect(status).toHaveAttribute('href', 'https://status.instabox.sh');
  await expect(status).toHaveAttribute('target', '_blank');
  await expect(status).toHaveText('平台状态');
});

test('409 仅 JSON retryAfterSeconds 也能算出恢复时间', async ({ page }) => {
  await mockHealth(page, 409, 0, {
    error: { code: 'machine_cooldown', retryAfterSeconds: 120 },
  });
  await page.goto('/');
  await expect(page.locator('#maintenance-notice')).toBeVisible({ timeout: 10000 });
  await expect(page.locator('#maintenance-text')).toContainText('预计');
  await expect(page.locator('#maintenance-text')).toContainText('约 2 分钟后');
});

test('409 仅 message 里的 ISO 时间也能算出恢复时间', async ({ page }) => {
  const until = new Date(Date.now() + 120000).toISOString();
  await mockHealth(page, 409, 0, {
    error: { code: 'machine_cooldown', message: `machine is cooling down until ${until}` },
  });
  await page.goto('/');
  await expect(page.locator('#maintenance-notice')).toBeVisible({ timeout: 10000 });
  await expect(page.locator('#maintenance-text')).toContainText('预计');
  await expect(page.locator('#maintenance-text')).toContainText('约 2 分钟后');
});

test('409 retryAfterSeconds 为带单位字符串也能算出恢复时间', async ({ page }) => {
  await mockHealth(page, 409, 0, {
    error: { code: 'machine_cooldown', retryAfterSeconds: '2m' },
  });
  await page.goto('/');
  await expect(page.locator('#maintenance-notice')).toBeVisible({ timeout: 10000 });
  await expect(page.locator('#maintenance-text')).toContainText('约 2 分钟后');
});

test('409 message 用 +00:00 偏移与 at 措辞也能算出恢复时间', async ({ page }) => {
  const until = new Date(Date.now() + 120000).toISOString().replace('Z', '+00:00');
  await mockHealth(page, 409, 0, {
    error: { code: 'machine_cooldown', message: `box is cooling down, can wake again at ${until}` },
  });
  await page.goto('/');
  await expect(page.locator('#maintenance-notice')).toBeVisible({ timeout: 10000 });
  await expect(page.locator('#maintenance-text')).toContainText('约 2 分钟后');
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

test('英文模式下恢复时间与状态链接均为英文', async ({ page }) => {
  await page.addInitScript(() => {
    try { localStorage.setItem('neon_lang', 'en-US'); } catch (_) {}
  });
  await mockHealth(page, 409, 120);
  await page.goto('/');
  await expect(page.locator('#maintenance-notice')).toBeVisible({ timeout: 10000 });
  await expect(page.locator('#maintenance-status')).toHaveText('Status');
  await expect(page.locator('#maintenance-text')).toContainText('Expected back at');
  await expect(page.locator('#maintenance-text')).toContainText('in ~2 min');
});
