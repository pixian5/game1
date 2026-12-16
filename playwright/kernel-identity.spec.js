const { test, expect } = require('@playwright/test');

/* ===== 内核身份自检（v0.9.168）=====
 * 起因：playwright.config.js 的 firefox / webkit project 曾漏写 browserName，
 * 三个 project 实际跑的全是 Chromium——历史「三浏览器全量」只有同一内核的证据。
 * 本用例在三个 project 里各跑一遍，把「project 名 = 真实内核」钉死：
 *   1) browser.browserType().name() 必须等于该 project 的 browserName；
 *   2) navigator.userAgent 必须是该内核的真实 UA（并排除伪装：WebKit 不得含 Chrome，Firefox 必须是 Gecko）。
 * 以后谁再把 browserName 配丢，这条会第一个红。
 */
test('project 名称与真实内核一致（v0.9.168）', async ({ browser, browserName, page }) => {
  expect(browser.browserType().name()).toBe(browserName);
  await page.goto('/');
  const ua = await page.evaluate(() => navigator.userAgent);
  if(browserName === 'firefox'){
    expect(ua).toMatch(/Firefox\//);
    expect(ua).toMatch(/Gecko\//);
    expect(ua).not.toMatch(/Chrome\//);
  } else if(browserName === 'webkit'){
    expect(ua).toMatch(/AppleWebKit\//);
    expect(ua).not.toMatch(/Chrome\//);
  } else if(browserName === 'chromium'){
    expect(ua).toMatch(/Chrome\//);
  }
});