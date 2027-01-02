// v0.9.339：语音信箱详情抽屉打开时被定时来电切屏，挂断后回电话 App 不能残留旧抽屉或背景 inert。
const { test, expect } = require('@playwright/test');

test('语音详情抽屉遇来电切走后不残留，再进电话 App 可正常重开抽屉（v0.9.339）', async ({ page }) => {
  await page.goto('/?debug=1');
  await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine, null, { timeout: 20000 });
  await page.evaluate(() => { try { localStorage.clear(); } catch (_) {} });
  await page.click('#lock-screen');
  await page.waitForSelector('#home-screen.active', { timeout: 10000 });

  await page.evaluate(() => {
    const e = window.__neonTest.engine;
    e.addVoicemail('shenyan', '（语音信箱 8"）：展签译名……算了。晚安。', '', null);
    window.openApp('phone');
  });
  await page.waitForSelector('#phone-app.active', { timeout: 5000 });
  await page.locator('[data-phone-tab="voicemail"]').click();
  await page.waitForSelector('#voicemail-list .vm-open-btn', { timeout: 5000 });
  await page.locator('#voicemail-list .vm-open-btn').first().click();
  await expect(page.locator('.vm-sheet')).toBeVisible();
  expect(await page.evaluate(() => {
    const ov = document.getElementById('vm-overlay');
    const sibs = [...ov.parentElement.children].filter(el => el !== ov);
    return sibs.length > 0 && sibs.every(el => el.inert);
  })).toBe(true);

  // 定时来电抢占电话 App：离开时应收起抽屉并撤销背景 inert，不能把抽屉留到来电屏后面
  await page.evaluate(() => window.__neonTest.engine.triggerCall('shenyan_call_labels'));
  await page.waitForSelector('#incoming-call.active', { timeout: 5000 });
  await expect(page.locator('.vm-sheet')).toHaveCount(0);
  await expect(page.locator('#vm-overlay')).toBeHidden();
  expect(await page.evaluate(() => {
    const ov = document.getElementById('vm-overlay');
    const sibs = [...ov.parentElement.children].filter(el => el !== ov);
    return {
      sibsInert: sibs.filter(el => el.inert).length,
      callInert: document.getElementById('incoming-call').inert,
    };
  })).toEqual({ sibsInert: 0, callInert: false });

  // 挂断回首页，再进电话 App：不应带着旧抽屉重新弹出，兄弟节点也不应残留 inert
  await page.click('#incoming-call [data-call="decline"]');
  await page.waitForSelector('#home-screen.active', { timeout: 5000 });
  await page.evaluate(() => window.openApp('phone'));
  await page.waitForSelector('#phone-app.active', { timeout: 5000 });
  await page.waitForTimeout(300);
  await expect(page.locator('.vm-sheet')).toHaveCount(0);
  await expect(page.locator('#vm-overlay')).toBeHidden();
  expect(await page.evaluate(() => {
    const ov = document.getElementById('vm-overlay');
    const sibs = [...ov.parentElement.children].filter(el => el !== ov);
    return {
      anyInert: sibs.some(el => el.inert),
      role: ov.getAttribute('role'),
    };
  })).toEqual({ anyInert: false, role: null });

  // 修复后仍能正常从列表重开抽屉，并用 Esc 关闭归还焦点
  await page.locator('[data-phone-tab="voicemail"]').click();
  await page.waitForSelector('#voicemail-list .vm-open-btn', { timeout: 5000 });
  const openBtn = page.locator('#voicemail-list .vm-open-btn').first();
  const vmId = await openBtn.getAttribute('data-vm-open');
  await openBtn.click();
  await expect(page.locator('.vm-sheet')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('.vm-sheet')).toHaveCount(0);
  expect(await page.evaluate(() => {
    const ae = document.activeElement;
    return ae && ae.dataset ? ae.dataset.vmOpen || null : null;
  })).toBe(vmId);
});
