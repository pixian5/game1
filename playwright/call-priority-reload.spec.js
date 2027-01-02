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
