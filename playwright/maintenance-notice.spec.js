// v0.9.98：恢复时间解析与“剩余分钟”验收。
// 真实 Instabox 409 往往只在 JSON 的 retryAfterSeconds / message 里给时间，
// 不一定有 HTTP Retry-After 头，所以三种来源都要覆盖。
const { test, expect } = require('@playwright/test');

// v0.9.168：本文件用 page.route 伪造 /api/health 的 409/503 响应。
// 真 WebKit 的 Playwright 路由拦不到「Service Worker 接管页面后发出的同源 fetch」——
// SW 对 /api/* 直接 return 放行，请求改由 SW 上下文出网，page.route 收不到（11 条全挂在提示不出现）。
// 这些用例考的是维护提示逻辑本身，与 SW 缓存无关，所以显式阻断 SW，让路由拦截在三内核一致生效。
test.use({ serviceWorkers: 'block' });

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
  await expect(page.locator('#maintenance-text-sr')).toContainText('约 2 分钟后');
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
  await expect(page.locator('#maintenance-text-sr')).toContainText('约 2 分钟后');
});

test('409 仅 message 里的 ISO 时间也能算出恢复时间', async ({ page }) => {
  const until = new Date(Date.now() + 120000).toISOString();
  await mockHealth(page, 409, 0, {
    error: { code: 'machine_cooldown', message: `machine is cooling down until ${until}` },
  });
  await page.goto('/');
  await expect(page.locator('#maintenance-notice')).toBeVisible({ timeout: 10000 });
  await expect(page.locator('#maintenance-text')).toContainText('预计');
  await expect(page.locator('#maintenance-text-sr')).toContainText('约 2 分钟后');
});

test('409 retryAfterSeconds 为带单位字符串也能算出恢复时间', async ({ page }) => {
  await mockHealth(page, 409, 0, {
    error: { code: 'machine_cooldown', retryAfterSeconds: '2m' },
  });
  await page.goto('/');
  await expect(page.locator('#maintenance-notice')).toBeVisible({ timeout: 10000 });
  await expect(page.locator('#maintenance-text-sr')).toContainText('约 2 分钟后');
});

test('409 message 用 +00:00 偏移与 at 措辞也能算出恢复时间', async ({ page }) => {
  const until = new Date(Date.now() + 120000).toISOString().replace('Z', '+00:00');
  await mockHealth(page, 409, 0, {
    error: { code: 'machine_cooldown', message: `box is cooling down, can wake again at ${until}` },
  });
  await page.goto('/');
  await expect(page.locator('#maintenance-notice')).toBeVisible({ timeout: 10000 });
  await expect(page.locator('#maintenance-text-sr')).toContainText('约 2 分钟后');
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
  await expect(page.locator('#maintenance-text-sr')).toContainText('in ~2 min');
});

// v0.9.112：秒级倒计时可见，但读屏文案保持分钟级——避免 aria-live 每秒打断。
test('倒计时按秒递减，读屏文案不跟着每秒变', async ({ page }) => {
  test.setTimeout(30000);
  await mockHealth(page, 409, 125);
  await page.goto('/');
  const count = page.locator('#maintenance-countdown');
  await expect(count).toBeVisible({ timeout: 10000 });
  await expect(count).toHaveAttribute('aria-hidden', 'true');
  const first = (await count.textContent()).trim();
  expect(first).toMatch(/^\d{1,2}:\d{2}$/);
  const sr = page.locator('#maintenance-text-sr');
  await expect(sr).toHaveAttribute('role', 'status');
  await expect(sr).toHaveAttribute('aria-live', 'polite');
  const srFirst = (await sr.textContent()).trim();
  await page.waitForTimeout(1600);
  expect((await count.textContent()).trim()).not.toBe(first);
  expect((await sr.textContent()).trim()).toBe(srFirst);
});

// 需要验收的尺寸：390px、320px、200% 字号，横幅不能横向溢出。
test('320/390 宽与 200% 字号下横幅不横向溢出', async ({ page }) => {
  test.setTimeout(60000);
  for(const width of [390, 320]){
    await page.setViewportSize({ width, height: 720 });
    await mockHealth(page, 409, 3600);
    await page.goto('/');
    await expect(page.locator('#maintenance-notice')).toBeVisible({ timeout: 10000 });
    await page.evaluate(() => {
      const root = document.getElementById('maintenance-notice');
      const items = [];
      for(const el of [root, ...root.querySelectorAll('*')]){
        const size = parseFloat(getComputedStyle(el).fontSize);
        if(Number.isFinite(size) && size > 0) items.push([el, size]);
      }
      for(const [el, size] of items) el.style.fontSize = (size * 2) + 'px';
    });
    await page.waitForTimeout(200);
    const overflow = await page.evaluate(() => {
      const notice = document.getElementById('maintenance-notice');
      const rect = notice.getBoundingClientRect();
      const issues = [];
      if(rect.left < -1 || rect.right > window.innerWidth + 1) issues.push(`横幅越界 ${rect.left}..${rect.right}/${window.innerWidth}`);
      if(document.documentElement.scrollWidth > window.innerWidth + 1) issues.push(`页面横向溢出 ${document.documentElement.scrollWidth}/${window.innerWidth}`);
      for(const child of notice.querySelectorAll('*')){
        const r = child.getBoundingClientRect();
        if(r.width > 0 && (r.right > window.innerWidth + 1 || r.left < -1)) issues.push(`${child.id || child.className} 越界 ${r.left}..${r.right}`);
      }
      return issues;
    });
    expect(overflow).toEqual([]);
  }
});

// v0.9.113：倒计时到点立刻重探，不必等最长 60 秒的定时重试。
test('倒计时归零立即重探，恢复后马上收起', async ({ page }) => {
  test.setTimeout(30000);
  let healthCalls = 0;
  await page.route('**/api/health', route => {
    healthCalls += 1;
    if(healthCalls === 1){
      return route.fulfill({
        status: 409,
        headers: { 'Content-Type': 'application/json; charset=utf-8', 'Retry-After': '3' },
        body: JSON.stringify({ error: { code: 'machine_cooldown' } }),
      });
    }
    return route.fulfill({
      status: 200,
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
      body: JSON.stringify({ service: 'neon-account', version: 'test' }),
    });
  });
  await page.goto('/');
  const notice = page.locator('#maintenance-notice');
  await expect(notice).toBeVisible({ timeout: 10000 });
  await expect(notice).toBeHidden({ timeout: 12000 });
  expect(healthCalls).toBeGreaterThanOrEqual(2);
});
