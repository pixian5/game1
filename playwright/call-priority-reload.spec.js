// v0.9.337：偶遇屏响铃期间刷新，挂起队列原始顺序是 [encounter, call]，而优先级是 call:100 > encounter:80。
// 旧 restorePendingUi 取原始 [0] 得到 encounter，跳过 call 恢复分支：来电屏被偶遇屏盖住但仍在后台
// 倒计时，最终被记成未接来电并留语音。刷新后必须先恢复来电，挂断后再回到被压住的偶遇。
const { test, expect } = require('@playwright/test');

async function boot(page){
  await page.goto('/?debug=1');
  await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine, null, { timeout: 20000 });
  await page.evaluate(() => { try { localStorage.clear(); } catch(_) {} });
  await page.click('#lock-screen');
  await page.waitForSelector('#home-screen.active', { timeout: 10000 });
}

test('偶遇屏响铃期间刷新：来电屏必须先于偶遇恢复，不能藏在后台被记成未接', async ({ page }) => {
  await boot(page);
  const start = await page.evaluate(() => {
    const e = window.__neonTest.engine;
    e.state.day = 2;
    e.state.affection.shenyan = Math.max(1, e.state.affection.shenyan || 0);
    const okEnc = e.tryEncounter('home');
    const activeAfterEnc = document.querySelector('.screen.active')?.id || '';
    e.triggerCall('shenyan_call_labels');
    const list = e.getPendingInteractions();
    const callItem = list.find(x => x.type === 'call');
    if(callItem) callItem.dueAt = Date.now() + 8000;   // 留足刷新耗时，保证断言期间仍在响铃
    const raw = list.map(x => x.type);
    const legacy = e.state.pendingInteraction?.type || null;
    const saved = e.save('auto', { auto: true, note: 'call-priority-probe' });
    return {
      okEnc, activeAfterEnc, saved, raw, legacy,
      active: document.querySelector('.screen.active')?.id || '',
      encounterTitle: document.getElementById('encounter-title')?.textContent || '',
    };
  });
  expect(start.okEnc, '第 2 天好感>0 时家应能触发苏苏视频偶遇').toBe(true);
  expect(start.activeAfterEnc).toBe('encounter-screen');
  expect(start.active).toBe('incoming-call');
  expect(start.raw).toEqual(['encounter', 'call']);
  expect(start.legacy).toBe('call');
  expect(start.saved).toBe(true);

  // 模拟响铃期间刷新并点「继续游戏」：恢复入口必须认优先级最高的来电
  await page.reload();
  await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine && !document.getElementById('lock-continue-btn')?.hidden, null, { timeout: 20000 });
  await page.click('#lock-continue-btn');
  await expect(page.locator('#incoming-call')).toHaveClass(/active/, { timeout: 5000 });
  const after = await page.evaluate(() => {
    const e = window.__neonTest.engine;
    return {
      active: document.querySelector('.screen.active')?.id || '',
      pending: e.getPendingInteractions().map(x => x.type),
      callPending: e.getPendingInteractions().some(x => x.type === 'call'),
      missed: (e.state.callLog || []).filter(x => x.type === 'missed').length,
      voicemails: (e.state.voicemails || []).length,
    };
  });
  expect(after.active).toBe('incoming-call');
  expect(after.pending).toContain('encounter');
  expect(after.callPending).toBe(true);
  expect(after.missed).toBe(0);
  expect(after.voicemails).toBe(0);

  // 仍在响铃期内不能被记未接
  await page.waitForTimeout(1200);
  const stillRinging = await page.evaluate(() => {
    const e = window.__neonTest.engine;
    return {
      active: document.querySelector('.screen.active')?.id || '',
      callPending: e.getPendingInteractions().some(x => x.type === 'call'),
      missed: (e.state.callLog || []).filter(x => x.type === 'missed').length,
    };
  });
  expect(stillRinging.active).toBe('incoming-call');
  expect(stillRinging.callPending).toBe(true);
  expect(stillRinging.missed).toBe(0);

  // 拒接后应回到被压住的偶遇，且挂起队列只剩偶遇
  await page.locator('#incoming-call [data-call="decline"]').click();
  await expect(page.locator('#encounter-screen')).toHaveClass(/active/, { timeout: 5000 });
  const resumed = await page.evaluate(() => ({
    active: document.querySelector('.screen.active')?.id || '',
    title: document.getElementById('encounter-title')?.textContent || '',
    pending: window.__neonTest.engine.getPendingInteractions().map(x => x.type),
  }));
  expect(resumed.active).toBe('encounter-screen');
  expect(resumed.title).toContain('苏苏的视频请求');
  expect(resumed.pending).toEqual(['encounter']);
});

test('已结局存档：刷新解锁、接听完来电、漏接来电都应回到结局屏而不是主屏（v0.9.342）', async ({ page }) => {
  await boot(page);

  // 造「已结局 + 挂起来电」自动档：shenyan_call_silent 缩短为一句，避免等待多轮选项。
  await page.evaluate(() => {
    const e = window.__neonTest.engine;
    e.state.ended = true;
    e.state.afterEnding = false;
    e.state.lastEndingId = 'shenyan_good';
    e.state.route = 'shenyan';
    e.state.day = 14;
    e.state.day14Done = true;
    e.story.events['shenyan_call_silent'].script = [{ who: 'him', text: '（测试通话）' }];
    e.triggerCall('shenyan_call_silent');
    const call = e.getPendingInteractions().find(x => x.type === 'call');
    call.dueAt = Date.now() + 12000;
  });
  expect(await page.evaluate(() => window.__neonTest.engine.save('auto', { auto: true, note: 'ending-call-accept' }))).toBe(true);
  await page.reload();
  await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine && document.getElementById('lock-screen')?.classList.contains('active'), null, { timeout: 20000 });
  await page.evaluate(() => { window.__neonTest.engine.story.events['shenyan_call_silent'].script = [{ who: 'him', text: '（测试通话）' }]; });
  await page.click('#lock-screen');
  await expect(page.locator('#incoming-call')).toHaveClass(/active/, { timeout: 5000 });
  await page.locator('#incoming-call [data-call="accept"]').click();
  await expect(page.locator('#ending-screen')).toHaveClass(/active/, { timeout: 8000 });
  const afterAccept = await page.evaluate(() => ({
    active: document.querySelector('.screen.active')?.id || '',
    ended: window.__neonTest.engine.state.ended,
    ending: window.__neonTest.engine.state.lastEndingId,
    currentCall: !!window._currentCall,
  }));
  expect(afterAccept.active).toBe('ending-screen');
  expect(afterAccept.ended).toBe(true);
  expect(afterAccept.ending).toBe('shenyan_good');
  expect(afterAccept.currentCall).toBe(false);

  // 再挂一通往返，刷新解锁后等漏接（把未接定时器缩短到 400ms 加速）→ 也必须回结局屏。
  await page.evaluate(() => {
    const e = window.__neonTest.engine;
    e.triggerCall('shenyan_call_silent');
    const call = e.getPendingInteractions().find(x => x.type === 'call');
    call.dueAt = Date.now() + 12000;
    e.save('auto', { auto: true, note: 'ending-call-miss' });
  });
  await page.reload();
  await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine && document.getElementById('lock-screen')?.classList.contains('active'), null, { timeout: 20000 });
  await page.click('#lock-screen');
  await expect(page.locator('#incoming-call')).toHaveClass(/active/, { timeout: 5000 });
  const beforeMiss = await page.evaluate(() => {
    const e = window.__neonTest.engine;
    const id = e.state.pendingInteraction?.eventId || e._pendingCallEventId;
    const missedBefore = (e.state.callLog || []).filter(x => x.type === 'missed').length;
    const vmBefore = (e.state.voicemails || []).length;
    e._scheduleActiveCall(id, Date.now() + 400);
    return { id, missedBefore, vmBefore };
  });
  await expect(page.locator('#ending-screen')).toHaveClass(/active/, { timeout: 5000 });
  const afterMissed = await page.evaluate(() => ({
    active: document.querySelector('.screen.active')?.id || '',
    currentCall: !!window._currentCall,
    pending: window.__neonTest.engine.getPendingInteractions().map(x => x.type),
    missed: (window.__neonTest.engine.state.callLog || []).filter(x => x.type === 'missed').length,
    vm: (window.__neonTest.engine.state.voicemails || []).length,
  }));
  expect(afterMissed.active).toBe('ending-screen');
  expect(afterMissed.currentCall).toBe(false);
  expect(afterMissed.pending).toEqual([]);
  expect(afterMissed.missed).toBe(beforeMiss.missedBefore + 1);
  expect(afterMissed.vm).toBe(beforeMiss.vmBefore + 1);

  // 已结局存档无挂起来电：刷新后点锁屏解锁也必须直接回结局屏（v0.9.342 补的解锁分支）。
  await page.evaluate(() => window.__neonTest.engine.save('auto', { auto: true, note: 'ending-no-call' }));
  await page.reload();
  await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine && document.getElementById('lock-screen')?.classList.contains('active'), null, { timeout: 20000 });
  await page.click('#lock-screen');
  await expect(page.locator('#ending-screen')).toHaveClass(/active/, { timeout: 5000 });
  const afterUnlock = await page.evaluate(() => ({
    active: document.querySelector('.screen.active')?.id || '',
    homeActive: document.getElementById('home-screen')?.classList.contains('active'),
  }));
  expect(afterUnlock.active).toBe('ending-screen');
  expect(afterUnlock.homeActive).toBe(false);
});
