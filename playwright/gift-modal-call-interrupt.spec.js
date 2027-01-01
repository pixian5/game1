const { test, expect } = require('@playwright/test');

/* ===== v0.9.326：赠礼弹窗打开时来电抢占 =====
 * 赠礼弹窗挂在 document.body 顶层（z-index 1000），并经 openDecisionModal 把 #phone-frame 设为 inert。
 * 旧 showScreen 切到 incomingCall 只切屏，不关赠礼弹窗也不撤 inert：
 * 来电屏被弹窗完全盖住、接挂按钮 inert 点不到，玩家只能漏接，25 秒后在背后记 missed。
 * 修法：showScreen 切屏（目标不是 shop）时统一 closeGiftSendModal()，撤销 inert 并丢弃未确认的赠礼选择。
 */

async function boot(page){
  await page.goto('/?debug=1');
  await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine, null, { timeout: 20000 });
  await page.click('#lock-screen');
  await page.waitForSelector('#home-screen.active', { timeout: 10000 });
  await page.evaluate(() => {
    const e = window.__neonTest.engine;
    e.state.day = 12;
    e.state.minute = 20 * 60;
    e.state.appsUnlocked = Object.fromEntries([...document.querySelectorAll('[data-app]')].map(el => [el.dataset.app, true]));
    const id = Object.keys(STORY.shop.items)[0];
    e.state.inventory.push({ id, ts: Date.now() });
  });
}

test('赠礼弹窗打开时来电会关闭弹窗并撤销 inert，可正常挂断（v0.9.326）', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => window.openApp('shop'));
  await expect(page.locator('#shop-app')).toHaveClass(/active/);
  await page.click('.shop-tab[data-shop-tab="inventory"]');
  const sendBtn = page.locator('[data-send-gift]').first();
  await expect(sendBtn).toBeVisible();
  await sendBtn.click();
  await expect(page.locator('#gift-send-modal')).toBeVisible();
  expect(await page.evaluate(() => document.getElementById('phone-frame').inert)).toBe(true);

  await page.evaluate(() => window.__neonTest.engine.triggerCall('shenyan_call_labels'));
  await page.waitForSelector('#incoming-call.active', { timeout: 5000 });
  const during = await page.evaluate(() => ({
    active: document.querySelector('.screen.active')?.id,
    giftCount: document.querySelectorAll('#gift-send-modal').length,
    phoneFrameInert: document.getElementById('phone-frame').inert,
    declineInert: document.querySelector('#incoming-call [data-call="decline"]').closest('[inert]') !== null,
    bodyInertCount: [...document.body.children].filter(el => el.inert).length,
  }));
  expect(during.active).toBe('incoming-call');
  expect(during.giftCount).toBe(0);
  expect(during.phoneFrameInert).toBe(false);
  expect(during.declineInert).toBe(false);
  expect(during.bodyInertCount).toBe(0);

  await page.click('#incoming-call [data-call="decline"]', { timeout: 1500 });
  await page.waitForSelector('#home-screen.active', { timeout: 5000 });
  const after = await page.evaluate(() => ({
    active: document.querySelector('.screen.active')?.id,
    modal: !!document.getElementById('gift-send-modal'),
    phoneFrameInert: document.getElementById('phone-frame').inert,
    lastCall: (window.__neonTest.engine.state.callLog || [])[0]?.type || '',
  }));
  expect(after.active).toBe('home-screen');
  expect(after.modal).toBe(false);
  expect(after.phoneFrameInert).toBe(false);
  expect(after.lastCall).toBe('declined');

  await page.click('#home-screen [data-app="messages"]', { timeout: 1500 });
  await expect(page.locator('#messages-app')).toHaveClass(/active/);
});
