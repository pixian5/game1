const { test, expect } = require('@playwright/test');

/* ===== v0.9.327 / v0.9.340：阻塞式决策弹窗打开时来了定时电话 =====
 * 旁白选择 #narrator-choice-modal / 路线选择 #route-choice-modal 挂在 #phone 顶层（v0.9.340 起 z-index 191），
 * 经 openDecisionModal 把 #phone 下其它直接子节点（含 #incoming-call）设为 inert；玩家必须先选完才能接电话。
 * 旧实现：showIncomingCall 只把来电屏切到弹窗背后，25 秒未接倒计时照走 —— 玩家读完长选项后来电已在背后被记成 missed。
 * 修法：决策弹窗打开期间暂停来电未接倒计时，最后一个弹窗关闭后重新给满 25 秒，并让来电屏可正常接挂。
 * v0.9.340：补真实绘制层级断言——来电屏是 .overlay-screen(185)，弹窗旧 z-index 160 会被视觉盖死，
 * 但 inert 让脚本点击仍能穿透，旧用例一直假绿；现要求弹窗 z-index 必须高于来电屏。 */

async function boot(page){
  await page.goto('/?debug=1');
  await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine, null, { timeout: 20000 });
  try { await page.evaluate(() => localStorage.clear()); } catch(_) {}
  await page.click('#lock-screen');
  await page.waitForSelector('#home-screen.active', { timeout: 10000 });
  await page.evaluate(() => {
    const e = window.__neonTest.engine;
    e.state.day = 12;
    e.state.minute = 20 * 60;
    e.state.appsUnlocked = Object.fromEntries([...document.querySelectorAll('[data-app]')].map(el => [el.dataset.app, true]));
  });
}

async function expectPausedWhileModalOpen(page, modalSelector, modalState){
  // 电话在 800ms 后到未接截止线；等 1.4s 验证倒计时确实被暂停，不是碰巧没到时间
  await page.evaluate(() => window.__neonTest.engine.triggerCall('shenyan_call_labels', Date.now() + 800));
  await page.waitForSelector('#incoming-call.active', { timeout: 5000 });
  await page.waitForTimeout(1400);
  const during = await page.evaluate((sel) => ({
    modalOpen: !!document.querySelector(sel),
    active: document.querySelector('.screen.active')?.id,
    currentCall: window._currentCall ? window._currentCall.eventId : null,
    lastCallType: (window.__neonTest.engine.state.callLog || [])[0]?.type || '',
    timerCount: window.__neonTest.engine._callMissTimers.size,
    incomingInert: document.getElementById('incoming-call').inert,
    // v0.9.340：必须核对真实绘制层级。来电屏是 .overlay-screen（z-index 185），决策弹窗若仍是旧的 160，
    // 即使来电屏被 inert，也会在视觉上盖死弹窗——玩家只看到一屏「接/挂都点不动」的来电，必须保证弹窗在上。
    modalZ: Number(getComputedStyle(document.querySelector(sel)).zIndex) || 0,
    incomingZ: Number(getComputedStyle(document.getElementById('incoming-call')).zIndex) || 0,
  }), modalSelector);
  expect(during.modalOpen).toBe(modalState);
  expect(during.active).toBe('incoming-call');
  expect(during.currentCall).toBe('shenyan_call_labels');
  expect(during.lastCallType).not.toBe('missed');
  expect(during.timerCount).toBe(0);            // 倒计时已暂停
  expect(during.incomingInert).toBe(true);      // 决策弹窗仍挡在前面（阻塞语义不变）
  expect(during.modalZ).toBeGreaterThan(during.incomingZ); // 弹窗必须绘制在来电屏之上，否则真实玩家看到的是死来电屏
}

async function expectCallResumedAndDeclinable(page){
  // 微任务里恢复计时后，来电屏必须变为可交互并重新挂上 25 秒倒计时
  await page.waitForFunction(() => window.__neonTest.engine._callMissTimers.size === 1, null, { timeout: 3000 });
  const afterChoice = await page.evaluate(() => ({
    modalOpen: !!document.querySelector('#narrator-choice-modal, #route-choice-modal'),
    active: document.querySelector('.screen.active')?.id,
    currentCall: window._currentCall ? window._currentCall.eventId : null,
    timerCount: window.__neonTest.engine._callMissTimers.size,
    incomingInert: document.getElementById('incoming-call').inert,
    lastCallType: (window.__neonTest.engine.state.callLog || [])[0]?.type || '',
  }));
  expect(afterChoice.modalOpen).toBe(false);
  expect(afterChoice.active).toBe('incoming-call');
  expect(afterChoice.currentCall).toBe('shenyan_call_labels');
  expect(afterChoice.timerCount).toBe(1);
  expect(afterChoice.incomingInert).toBe(false);
  expect(afterChoice.lastCallType).not.toBe('missed');

  await page.click('#incoming-call [data-call="decline"]', { timeout: 1500 });
  await page.waitForSelector('#home-screen.active', { timeout: 5000 });
  const afterDecline = await page.evaluate(() => ({
    lastCallType: (window.__neonTest.engine.state.callLog || [])[0]?.type || '',
    modalOpen: !!document.querySelector('#narrator-choice-modal, #route-choice-modal'),
    inertCount: [...document.querySelectorAll('#phone > *')].filter(el => el.inert).length,
  }));
  expect(afterDecline.lastCallType).toBe('declined');
  expect(afterDecline.modalOpen).toBe(false);
  expect(afterDecline.inertCount).toBe(0);
}

test('旁白决策弹窗打开期间来电暂停未接倒计时，选完后可正常挂断（v0.9.327）', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => {
    window.__neonTest.engine.emit('choicePrompt', {
      convId: 'narrator',
      conv: null,
      choice: {
        prompt: '测试：面对这段旁白，你准备怎么做？',
        options: [
          { text: '先听完她说的', effects: {} },
          { text: '现在就回她', effects: {} },
        ],
      },
    });
  });
  await page.waitForSelector('#narrator-choice-modal [data-narrator-choice="0"]', { timeout: 5000 });

  await expectPausedWhileModalOpen(page, '#narrator-choice-modal', true);
  await page.click('#narrator-choice-modal [data-narrator-choice="0"]', { timeout: 2000 });
  await expectCallResumedAndDeclinable(page);
});

test('路线选择弹窗打开期间来电同样暂停未接倒计时，选完路线后可正常挂断（v0.9.327）', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => window.__neonTest.engine.emit('routeChoiceReady', window.__neonTest.engine.story.routeChoice));
  await page.waitForSelector('#route-choice-modal [data-route]', { timeout: 5000 });

  await expectPausedWhileModalOpen(page, '#route-choice-modal', true);
  await page.locator('#route-choice-modal [data-route="solo"]').click({ timeout: 2000 });
  await expectCallResumedAndDeclinable(page);
});
