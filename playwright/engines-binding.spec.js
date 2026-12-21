const { test, expect } = require('@playwright/test');

/* 三内核绑定守门用例（v0.9.217）
 * 背景：v0.9.168 之前 firefox / webkit 两个 project 漏写 browserName，Playwright 默认一律回落到
 * Chromium，于是「三个内核全绿」其实是同一个内核跑了三遍。现在每个 project 都显式声明了内核，
 * 本用例在运行期核对真实 UA 与 project 名是否对得上，防止以后再悄悄回落。
 * 三个 project 都会各跑一次，各自只断言自己那一份。
 */

test('project 名与真实内核一致', async ({ page }, testInfo) => {
  await page.goto('/?debug=1', { waitUntil: 'domcontentloaded' });
  const ua = await page.evaluate(() => navigator.userAgent);
  const name = testInfo.project.name;

  if (name === 'chromium') {
    expect(ua, `chromium project 实际内核：${ua}`).toMatch(/Chrome\//);
    expect(ua).not.toMatch(/Firefox\//);
  } else if (name === 'firefox') {
    expect(ua, `firefox project 实际内核：${ua}`).toMatch(/Firefox\//);
    expect(ua).not.toMatch(/Chrome\//);
  } else if (name === 'webkit') {
    expect(ua, `webkit project 实际内核：${ua}`).toMatch(/AppleWebKit\//);
    expect(ua).toMatch(/Safari\//);
    expect(ua).not.toMatch(/Chrome\/|Firefox\//);
  } else {
    throw new Error(`未知 project：${name}`);
  }
});
