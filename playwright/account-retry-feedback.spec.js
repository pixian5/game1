const { test, expect } = require('@playwright/test');

/* 账号卡「重新连接」不是死按钮（v0.9.217）
 * 起因：对静态部署（/api/health 404）跑死按钮巡检时，设置页的「重新连接」被记成「点了没反应」。
 * 实测：点击后卡片会先渲染「正在连接账号服务…」，本机 abort 极快（2ms 出现 / 18ms 回到原卡），
 * 前后快照抓不到 → 属误报，产品代码未改（曾加的 toast/禁用态已回退）。
 * 工具侧修法：点后逐帧采样屏 ID / 文案 / toast（见 tools/noop-control-scan.mjs）。
 * 本用例守的是「真实行为」：点一下必须真的重新请求 /api/health，且失败后按钮还在、还能再点。
 *
 * 不需要起账号服务：浏览器层把 /api/health 打掉，走的就是「服务不可用」那条分支。
 */

const BASE = process.env.NH_BASE || 'http://127.0.0.1:4187';

// WebKit 的 page.route 拦不到 Service Worker 接管后页面发出的同源 fetch（sw.js 对 /api/* 直接放行），
// 会把「服务不可用」拦成 200，页面永远不显示失败卡片。本用例与 SW 无关，直接阻断 SW。
test.use({ serviceWorkers: 'block' });

async function enterSettings(page) {
  await page.goto(`${BASE}/?debug=1`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine, null, { timeout: 30000 });
  await page.evaluate(() => { try { localStorage.clear(); } catch (_) {} });
  await page.click('#lock-screen');
  await page.evaluate(async () => {
    const e = window.__neonTest.engine;
    e.state.day = 12;
    e.state.minute = 20 * 60;
    e.emit('stateChange', e.state);
    await new Promise((r) => setTimeout(r, 500));
    e.state.appsUnlocked = Object.fromEntries([...document.querySelectorAll('[data-app]')].map((el) => [el.dataset.app, true]));
    window.openApp('settings');
  });
}

test.describe('账号服务不可用', () => {
  test('「重新连接」会真的重新探测账号服务', async ({ page }) => {
    let hits = 0;
    await page.route('**/api/health*', (route) => { hits += 1; return route.abort(); });
    await enterSettings(page);

    const retry = page.locator('[data-acct-action="retry-health"]');
    await expect(retry).toBeVisible({ timeout: 10000 });
    await expect(retry).toHaveText(/重新连接|Reconnect/i);
    const before = hits;

    await retry.click();
    // 关键断言：确实又发了一次健康探测（而不是点了没反应）
    await expect.poll(() => hits, { timeout: 8000, message: '点击后没有重新发起 /api/health' }).toBeGreaterThan(before);
    // 仍然失败：卡片留在设置页，按钮还在，可以再点
    await expect(page.locator('[data-acct-action="retry-health"]')).toBeVisible({ timeout: 8000 });
    await expect(retry).toBeEnabled();
  });

  test('连点两次就会探测两次（不吞点击、不叠加卡片）', async ({ page }) => {
    let hits = 0;
    await page.route('**/api/health*', (route) => { hits += 1; return route.abort(); });
    await enterSettings(page);
    const retry = page.locator('[data-acct-action="retry-health"]');
    await expect(retry).toBeVisible({ timeout: 10000 });

    const before = hits;
    await retry.click();
    await expect.poll(() => hits, { timeout: 8000 }).toBeGreaterThan(before);
    const mid = hits;
    await page.locator('[data-acct-action="retry-health"]').click();
    await expect.poll(() => hits, { timeout: 8000 }).toBeGreaterThan(mid);
    await expect(page.locator('[data-acct-action="retry-health"]')).toHaveCount(1);
  });
});
