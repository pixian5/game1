const { test, expect } = require('@playwright/test');

/* ===== v0.9.330：通话结束 1.5 秒延时必须只收尾「仍是同一通来电」的界面 =====
 * 旧实现 runCallScript 末尾的 1.5 秒延时无条件 window._currentCall = null 再恢复/回首页。
 * 若这 1.5 秒内有第二通来电到达并已被接听，旧通话的延时会把第二通接听中的界面踢回首页：
 * #call-label 仍写「通话中」、脚本和计时器还在跑，但来电屏不可见且 _currentCall 被清空，
 * 玩家无法继续通话、也点不到选项。修法：延时回调先比 window._currentCall === finishedCall，
 * 只收尾自己这通来电的界面；evt.then 的剧情后续仍照常派发。
 */

async function boot(page){
  await page.goto('/?debug=1');
  await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine, null, { timeout: 20000 });
  try { await page.evaluate(() => localStorage.clear()); } catch(_) {}
  await page.click('#lock-screen');
  await page.waitForSelector('#home-screen.active', { timeout: 10000 });
}

// 接听 shenyan_call_labels 并点完两处选项，等到「通话结束」（此时进入 1.5 秒收尾等待）
async function finishShenyanLabelsCall(page){
  await page.evaluate(() => window.__neonTest.engine.triggerCall('shenyan_call_labels', Date.now() + 20000));
  await page.waitForSelector('#incoming-call.active', { timeout: 5000 });
  await page.click('#incoming-call [data-call="accept"]');
  for(let i = 0; i < 2; i++){
    await page.waitForSelector('#call-script .choices button', { timeout: 15000 });
    await page.click('#call-script .choices button');
    await page.waitForFunction(() => !document.querySelector('#call-script .choices'), null, { timeout: 5000 });
  }
  await page.waitForFunction(() => document.getElementById('call-label')?.textContent === '通话结束', null, { timeout: 15000 });
}

test('通话结束 1.5 秒窗口内第二通来电被接听，不被上一通延时踢回首页（v0.9.330）', async ({ page }) => {
  await boot(page);
  await finishShenyanLabelsCall(page);
  await page.evaluate(() => window.__neonTest.engine.triggerCall('shenyan_call_silent', Date.now() + 20000));
  await page.waitForFunction(() => window._currentCall && window._currentCall.eventId === 'shenyan_call_silent', null, { timeout: 3000 });
  await page.click('#incoming-call [data-call="accept"]', { timeout: 1000 });
  // 越过上一通来电的 1.5 秒收尾线
  await page.waitForTimeout(1800);
  const during = await page.evaluate(() => ({
    active: document.querySelector('.screen.active')?.id || null,
    currentCall: window._currentCall ? window._currentCall.eventId : null,
    label: document.getElementById('call-label')?.textContent || '',
    scriptVisible: !document.getElementById('call-script').hidden,
    timerVisible: !document.getElementById('call-timer').hidden,
    pending: (window.__neonTest.engine.state.pendingInteractions || []).map(x => x.type + ':' + x.eventId),
  }));
  expect(during.active).toBe('incoming-call');
  expect(during.currentCall).toBe('shenyan_call_silent');
  expect(during.label).toBe('通话中');
  expect(during.scriptVisible).toBe(true);
  expect(during.timerVisible).toBe(true);
  expect(during.pending).not.toContain('call:shenyan_call_silent');

  // 第二通电话还能正常走完：点选项后等通话结束回首页，通话记录留着接听占位
  await page.waitForSelector('#call-script .choices button', { timeout: 15000 });
  await page.click('#call-script .choices button');
  await page.waitForSelector('#home-screen.active', { timeout: 15000 });
  const after = await page.evaluate(() => ({
    currentCall: window._currentCall,
    log: (window.__neonTest.engine.state.callLog || []).slice(0, 2).map(x => x.type),
  }));
  expect(after.currentCall).toBeNull();
  expect(after.log[0]).toBe('incoming');
});

test('通话结束 1.5 秒窗口内第二通来电仍在响，不被上一通延时盖掉且可正常拒接（v0.9.330）', async ({ page }) => {
  await boot(page);
  await finishShenyanLabelsCall(page);
  await page.evaluate(() => window.__neonTest.engine.triggerCall('shenyan_call_silent', Date.now() + 20000));
  await page.waitForFunction(() => window._currentCall && window._currentCall.eventId === 'shenyan_call_silent', null, { timeout: 3000 });
  await page.waitForTimeout(1800);
  const during = await page.evaluate(() => ({
    active: document.querySelector('.screen.active')?.id || null,
    currentCall: window._currentCall ? window._currentCall.eventId : null,
    label: document.getElementById('call-label')?.textContent || '',
    pending: (window.__neonTest.engine.state.pendingInteractions || []).map(x => x.type + ':' + x.eventId),
  }));
  expect(during.active).toBe('incoming-call');
  expect(during.currentCall).toBe('shenyan_call_silent');
  expect(during.label).toBe('来电…');
  expect(during.pending).toContain('call:shenyan_call_silent');

  await page.click('#incoming-call [data-call="decline"]');
  await page.waitForSelector('#home-screen.active', { timeout: 5000 });
  const after = await page.evaluate(() => ({
    currentCall: window._currentCall,
    log: (window.__neonTest.engine.state.callLog || []).slice(0, 2).map(x => x.type),
    pending: (window.__neonTest.engine.state.pendingInteractions || []).map(x => x.type + ':' + x.eventId),
  }));
  expect(after.currentCall).toBeNull();
  expect(after.log[0]).toBe('declined');
  expect(after.pending).not.toContain('call:shenyan_call_silent');
});
