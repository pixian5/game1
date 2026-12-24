// v0.9.282：内核绑定实证。历史上 v0.9.168 之前 firefox/webkit 两个 project 漏写 browserName，
// 实际跑的全是 Chromium（等于从未测过另外两个内核），而配置看着完全正常。
// 这份用例只看「真跑起来的内核是谁」，与任何业务逻辑无关，红了一定是配置或内核安装的问题。
const {test, expect} = require('@playwright/test');

test('内核身份与 project 名一致（防再次假绑定）', async ({page}, testInfo) => {
  await page.goto('/index.html');
  const info = await page.evaluate(() => ({
    ua: navigator.userAgent,
    vendor: navigator.vendor,
    // UA-CH 只有 Chromium 系有；Firefox / WebKit 上恒 undefined
    uaData: typeof navigator.userAgentData !== 'undefined'
  }));
  const project = testInfo.project.name;

  if (project === 'chromium') {
    expect(info.uaData, 'chromium project 必须是有 UA-CH 的 Chromium 系').toBe(true);
    expect(info.ua).toMatch(/Chrome\//);
    expect(info.ua).not.toMatch(/Firefox\//);
  } else if (project === 'firefox') {
    expect(info.uaData, 'firefox project 不该有 UA-CH，说明跑成了 Chromium').toBe(false);
    expect(info.ua).toMatch(/Firefox\//);
    expect(info.ua).not.toMatch(/Chrome\//);
  } else if (project === 'webkit') {
    expect(info.uaData, 'webkit project 不该有 UA-CH，说明跑成了 Chromium').toBe(false);
    expect(info.ua).toMatch(/Safari\//);
    expect(info.ua).not.toMatch(/Chrome\//);
    expect(info.ua).not.toMatch(/Firefox\//);
  } else {
    throw new Error(`未知 project：${project}`);
  }
  console.log(`[内核] ${project} → ${info.ua}`);
});

test('三个内核都能跑通首屏渲染（不白屏）', async ({page}) => {
  await page.goto('/index.html');
  // 等到启动真正完成（__neonTest 由 ui/21_init.js 在引擎建好后挂上，仅本机地址有）
  await page.waitForFunction(() => {
    const t = window.__neonTest;
    return !!t && typeof t.engine === 'object';
  }, null, {timeout: 20000});
  const txt = (await page.locator('body').innerText()).trim();
  expect(txt.length).toBeGreaterThan(10);
  // 引擎与存档系统必须都挂上（缺一个就是首屏半残）
  expect(await page.evaluate(() => typeof window.__neonTest.engine)).toBe('object');
  expect(await page.evaluate(() => !!window.localStorage)).toBe(true);
});
