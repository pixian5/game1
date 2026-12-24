const { test, expect } = require('@playwright/test');

/* ===== 内核身份自检（v0.9.168 建立 / v0.9.283 合并三份重复用例）=====
 * 起因：playwright.config.js 的 firefox / webkit project 曾漏写 browserName，
 * 三个 project 实际跑的全是 Chromium——历史「三浏览器全量」只有同一内核的证据。
 *
 * v0.9.283 合并说明：仓库里曾同时存在 `kernel-identity`（v0.9.168）、
 * `engines-binding`（v0.9.217，和前者重复）、`engine-identity`（v0.9.282，又重复了一遍），
 * 而且**三份都没进总闸**——等于谁都没在跑。现在只留这一份，三条断言取三者的最强项：
 *   1) Playwright 自己的 `browserType().name()` 必须等于 project 名（最能抓「静默回落 Chromium」）；
 *   2) UA 必须是该内核真实 UA，且用 UA-CH（`navigator.userAgentData`，只有 Chromium 系有）做硬判别；
 *   3) 首屏不白屏、引擎真的挂上（防「内核起了但页面半残」）。
 * 以后谁再把 browserName 配丢，第 1、2 条会立刻红。
 */

test('project 名称与真实内核一致', async ({ browser, browserName, page }) => {
  expect(browser.browserType().name()).toBe(browserName);
  await page.goto('/?debug=1', { waitUntil: 'domcontentloaded' });
  const info = await page.evaluate(() => ({
    ua: navigator.userAgent,
    uaData: typeof navigator.userAgentData !== 'undefined'
  }));
  const tag = `${browserName} 实际内核：${info.ua}`;
  if (browserName === 'firefox') {
    expect(info.ua, tag).toMatch(/Firefox\//);
    expect(info.ua, tag).toMatch(/Gecko\//);
    expect(info.ua, tag).not.toMatch(/Chrome\//);
    expect(info.uaData, `firefox project 不该有 UA-CH：${info.ua}`).toBe(false);
  } else if (browserName === 'webkit') {
    expect(info.ua, tag).toMatch(/AppleWebKit\//);
    expect(info.ua, tag).not.toMatch(/Chrome\//);
    expect(info.ua, tag).not.toMatch(/Firefox\//);
    expect(info.uaData, `webkit project 不该有 UA-CH：${info.ua}`).toBe(false);
  } else {
    expect(info.ua, tag).toMatch(/Chrome\//);
    expect(info.ua, tag).not.toMatch(/Firefox\//);
    expect(info.uaData, 'chromium project 必须有 UA-CH').toBe(true);
  }
  console.log(`[内核] ${browserName} → ${info.ua}`);
});

test('该内核下首屏不白屏、引擎已挂载', async ({ page }) => {
  await page.goto('/index.html');
  // __neonTest 由 ui/21_init.js 在引擎建好后挂上（仅本机地址有）
  await page.waitForFunction(() => {
    const t = window.__neonTest;
    return !!t && typeof t.engine === 'object';
  }, null, { timeout: 20000 });
  const txt = (await page.locator('body').innerText()).trim();
  expect(txt.length).toBeGreaterThan(10);
  expect(await page.evaluate(() => typeof window.__neonTest.engine)).toBe('object');
  expect(await page.evaluate(() => !!window.localStorage)).toBe(true);
});
