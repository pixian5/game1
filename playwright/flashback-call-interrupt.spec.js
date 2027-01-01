const { test, expect } = require('@playwright/test');

/* ===== v0.9.328：闪回剧情屏与定时来电互相打断 =====
 * 闪回是阻塞剧情选择，没有返回出口；旧实现里：
 * 1) 来电直接切屏吞掉闪回，拒接/接完/漏接后一律回首页，闪回永久丢失（trigger 已标 seen，奖励/碎片/人格点都拿不到）；
 * 2) 闪回选完选项后 1.8 秒延时无条件 showScreen('home')，期间来电话会把来电屏盖回首页，只能漏接。
 * 修法：来电结束时优先经 restorePendingUi 恢复未结算闪回；闪回延时回首页前先确认自己仍是活动屏。
 */

async function boot(page){
  await page.goto('/?debug=1');
  await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine, null, { timeout: 20000 });
  try { await page.evaluate(() => localStorage.clear()); } catch(_) {}
  await page.click('#lock-screen');
  await page.waitForSelector('#home-screen.active', { timeout: 10000 });
}

async function openFlashback(page){
  await page.evaluate(() => window.showFlashback('fb_highschool_luci', STORY.flashbacks.fb_highschool_luci));
  await page.waitForSelector('#flashback-screen.active', { timeout: 5000 });
}

test('闪回未选完被来电打断：拒接后恢复闪回，选完仍能拿奖励（v0.9.328）', async ({ page }) => {
  await boot(page);
  await openFlashback(page);
  await page.evaluate(() => window.__neonTest.engine.triggerCall('shenyan_call_labels', Date.now() + 20000));
  await page.waitForSelector('#incoming-call.active', { timeout: 5000 });
  await page.click('#incoming-call [data-call="decline"]');
  await page.waitForSelector('#flashback-screen.active', { timeout: 5000 });
  const restored = await page.evaluate(() => ({
    active: document.querySelector('.screen.active')?.id,
    currentCall: window._currentCall ? window._currentCall.eventId : null,
    lastCallType: (window.__neonTest.engine.state.callLog || [])[0]?.type || '',
  }));
  expect(restored.active).toBe('flashback-screen');
  expect(restored.currentCall).toBeNull();
  expect(restored.lastCallType).toBe('declined');

  await page.click('#flashback-options [data-fb-opt="0"]');
  await page.waitForSelector('#home-screen.active', { timeout: 5000 });
  const reward = await page.evaluate(() => ({
    flag: !!window.__neonTest.engine.state.flags.fb_highschool_luci,
    photo: (window.__neonTest.engine.state.photos || []).some(p => p.id === 'luci_album'),
    shard: (window.__neonTest.engine.state.flashbackShards || []).some(x => x.fbId === 'fb_highschool_luci'),
  }));
  expect(reward.flag).toBe(true);
  expect(reward.photo).toBe(true);
  expect(reward.shard).toBe(true);
});

test('闪回未选完被来电打断：接听并通话结束后仍恢复到闪回（v0.9.328）', async ({ page }) => {
  await boot(page);
  await openFlashback(page);
  await page.evaluate(() => window.__neonTest.engine.triggerCall('shenyan_call_labels', Date.now() + 20000));
  await page.waitForSelector('#incoming-call.active', { timeout: 5000 });
  await page.click('#incoming-call [data-call="accept"]');
  // 依次点完通话里两处选项
  await page.waitForSelector('#call-script .choices button', { timeout: 8000 });
  await page.click('#call-script .choices button');
  await page.waitForFunction(() => !document.querySelector('#call-script .choices'), null, { timeout: 5000 });
  await page.waitForSelector('#call-script .choices button', { timeout: 8000 });
  await page.click('#call-script .choices button');
  await page.waitForSelector('#flashback-screen.active', { timeout: 10000 });
  const state = await page.evaluate(() => ({
    active: document.querySelector('.screen.active')?.id,
    currentCall: window._currentCall ? window._currentCall.eventId : null,
    lastCallType: (window.__neonTest.engine.state.callLog || [])[0]?.type || '',
  }));
  expect(state.active).toBe('flashback-screen');
  expect(state.currentCall).toBeNull();
  expect(state.lastCallType).toBe('incoming');
});

test('闪回未选完被来电打断：漏接后同样恢复闪回（v0.9.328）', async ({ page }) => {
  await boot(page);
  await openFlashback(page);
  await page.evaluate(() => window.__neonTest.engine.triggerCall('shenyan_call_labels', Date.now() + 600));
  await page.waitForSelector('#incoming-call.active', { timeout: 5000 });
  await page.waitForSelector('#flashback-screen.active', { timeout: 5000 });
  const state = await page.evaluate(() => ({
    active: document.querySelector('.screen.active')?.id,
    currentCall: window._currentCall ? window._currentCall.eventId : null,
    lastCallType: (window.__neonTest.engine.state.callLog || [])[0]?.type || '',
  }));
  expect(state.active).toBe('flashback-screen');
  expect(state.currentCall).toBeNull();
  expect(state.lastCallType).toBe('missed');
});

test('闪回选完后 1.8 秒内来电话：延时回首页不能盖掉来电屏（v0.9.328）', async ({ page }) => {
  await boot(page);
  await openFlashback(page);
  await page.click('#flashback-options [data-fb-opt="0"]');
  await page.evaluate(() => window.__neonTest.engine.triggerCall('shenyan_call_labels', Date.now() + 20000));
  await page.waitForSelector('#incoming-call.active', { timeout: 5000 });
  await page.waitForTimeout(2200);
  const during = await page.evaluate(() => ({
    active: document.querySelector('.screen.active')?.id,
    currentCall: window._currentCall ? window._currentCall.eventId : null,
    lastCallType: (window.__neonTest.engine.state.callLog || [])[0]?.type || '',
  }));
  expect(during.active).toBe('incoming-call');
  expect(during.currentCall).toBe('shenyan_call_labels');
  expect(during.lastCallType).not.toBe('missed');

  await page.click('#incoming-call [data-call="decline"]');
  await page.waitForSelector('#home-screen.active', { timeout: 5000 });
});
