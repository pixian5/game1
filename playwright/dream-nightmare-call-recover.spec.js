// v0.9.333：未结算梦境/梦魇与来电、兜底定时器的抢占回归
//   1) 玩家停在梦境或梦魇屏时来电响铃，刷新 PWA 后必须先把来电屏恢复到前台（25 秒未接倒计时在跑），
//      挂断后再回到原梦境/梦魇；旧实现 unlock 先恢复梦境/梦魇，来电被盖住并在后台自动记未接。
//   2) 同一夜梦境未答又触发梦魇时，ensureDreamVisible 每秒兜底不能把梦魇屏盖回梦境；解完梦魇后再继续梦境。
const { test, expect } = require('@playwright/test');

async function boot(page){
  await page.goto('/?debug=1');
  await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine, null, { timeout: 20000 });
  await page.evaluate(() => { try { localStorage.clear(); } catch(_) {} });
  await page.click('#lock-screen');
  await page.waitForSelector('#home-screen.active', { timeout: 10000 });
}

test('梦境未结算时刷新遇到响铃来电：解锁先恢复来电，挂断后再回到梦境', async ({ page }) => {
  await boot(page);
  const seeded = await page.evaluate(() => {
    const e = window.__neonTest.engine;
    const dreamId = Object.keys(e.story.dreams)[0];
    const callId = Object.keys(e.story.events).find((id) => e.story.events[id].type === 'call');
    e.triggerDream(dreamId);
    e.triggerCall(callId, Date.now() + 15000);
    const ok = e.autoSave(true);
    const data = e.getAllSaves().auto && e.getAllSaves().auto.state;
    return {
      ok,
      dreamId,
      callId,
      active: document.querySelector('.screen.active')?.id || '',
      savedDream: data ? data.activeDream : null,
      savedPending: data ? (data.pendingInteractions || []).map((x) => x.type + ':' + x.eventId) : [],
    };
  });
  expect(seeded.dreamId, '剧情表里应至少有一个梦境').toBeTruthy();
  expect(seeded.callId, '剧情表里应至少有一个 call 事件').toBeTruthy();
  expect(seeded.ok).toBe(true);
  expect(seeded.active).toBe('incoming-call');
  expect(seeded.savedDream).toBe(seeded.dreamId);
  expect(seeded.savedPending).toContain('call:' + seeded.callId);

  // 刷新页面重新进入：锁屏解锁后，响铃中的来电必须在最前面，而不是被梦境盖住
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine, null, { timeout: 20000 });
  await page.click('#lock-screen');
  await expect(page.locator('#incoming-call')).toHaveClass(/active/, { timeout: 5000 });
  await expect(page.locator('#dream-screen')).not.toHaveClass(/active/);
  const restored = await page.evaluate(() => ({
    active: document.querySelector('.screen.active')?.id || '',
    activeDream: window.__neonTest.engine.state.activeDream,
    pending: window.__neonTest.engine.getPendingInteractions().map((x) => x.type + ':' + x.eventId),
  }));
  expect(restored.active).toBe('incoming-call');
  expect(restored.activeDream).toBe(seeded.dreamId);
  expect(restored.pending).toContain('call:' + seeded.callId);

  // 挂断来电：通知照常记为 declined（不能被后台计时记成 missed），并自动回到未结算的梦境
  await page.click('#incoming-call [data-call="decline"]');
  await expect(page.locator('#dream-screen')).toHaveClass(/active/, { timeout: 5000 });
  const afterDecline = await page.evaluate(() => {
    const e = window.__neonTest.engine;
    return {
      active: document.querySelector('.screen.active')?.id || '',
      activeDream: e.state.activeDream,
      lastLog: (e.state.callLog || [])[0]?.type || null,
      logs: (e.state.callLog || []).map((x) => x.type),
      pending: e.getPendingInteractions().map((x) => x.type + ':' + x.eventId),
    };
  });
  expect(afterDecline.active).toBe('dream-screen');
  expect(afterDecline.activeDream).toBe(seeded.dreamId);
  expect(afterDecline.logs).toContain('declined');
  expect(afterDecline.logs).not.toContain('missed');
  expect(afterDecline.pending).not.toContain('call:' + seeded.callId);

  // 梦境照常可答完并清空待结算状态
  await page.locator('#dream-screen .dream-opt').first().click();
  await expect.poll(() => page.evaluate(() => window.__neonTest.engine.state.activeDream), {
    timeout: 5000, intervals: [200],
  }).toBeFalsy();
});

test('梦境未答又触发梦魇：兜底不抢梦魇屏，解完梦魇后再回到梦境', async ({ page }) => {
  await boot(page);
  const start = await page.evaluate(() => {
    const e = window.__neonTest.engine;
    const dreamId = Object.keys(e.story.dreams)[0];
    e.state.minute = 20 * 60;
    e.state.activeDream = null;
    e.state.activeNightmare = null;
    e.state.resolvedDreams = {};
    e.state.nightmaresSeen = {};
    e.state.lastNightmareDay = 0;
    e.state.affectionDetail = e.state.affectionDetail || {};
    e.state.affectionDetail.shenyan = Object.assign({}, e.state.affectionDetail.shenyan, { tension: 0, closeness: 0 });
    e.triggerDream(dreamId);
    const nm = e.checkNightmare();
    return {
      dreamId,
      nightmareId: nm ? nm.id : null,
      active: document.querySelector('.screen.active')?.id || '',
      activeDream: e.state.activeDream,
      activeNightmare: e.state.activeNightmare,
    };
  });
  expect(start.dreamId).toBeTruthy();
  expect(start.nightmareId, '低好感低张力应触发空房间梦魇').toBeTruthy();
  expect(start.active).toBe('nightmare-screen');
  expect(start.activeDream).toBe(start.dreamId);
  expect(start.activeNightmare).toBe(start.nightmareId);

  // 梦境的每秒兜底不能在 1 秒后把梦魇屏盖掉
  await page.waitForTimeout(1600);
  const during = await page.evaluate(() => ({
    active: document.querySelector('.screen.active')?.id || '',
    nightmareActive: !!document.querySelector('#nightmare-screen.active'),
    dreamActive: !!document.querySelector('#dream-screen.active'),
  }));
  expect(during.nightmareActive, '梦魇屏应保持在前台').toBe(true);
  expect(during.dreamActive, '兜底不能把梦境盖到梦魇上').toBe(false);

  // 先解梦魇：清空 activeNightmare，并自动恢复仍未结算的梦境
  await page.locator('#nightmare-screen .nightmare-opt').first().click();
  await expect(page.locator('#dream-screen')).toHaveClass(/active/, { timeout: 5000 });
  const afterNightmare = await page.evaluate(() => {
    const e = window.__neonTest.engine;
    return {
      active: document.querySelector('.screen.active')?.id || '',
      activeDream: e.state.activeDream,
      activeNightmare: e.state.activeNightmare,
      nightmareSeen: Object.keys(e.state.nightmaresSeen || {}),
    };
  });
  expect(afterNightmare.active).toBe('dream-screen');
  expect(afterNightmare.activeDream).toBe(start.dreamId);
  expect(afterNightmare.activeNightmare).toBeNull();
  expect(afterNightmare.nightmareSeen).toContain(start.nightmareId);

  // 再答梦境：两项待结算状态都清空
  await page.locator('#dream-screen .dream-opt').first().click();
  await expect.poll(() => page.evaluate(() => window.__neonTest.engine.state.activeDream), {
    timeout: 5000, intervals: [200],
  }).toBeFalsy();
  const end = await page.evaluate(() => {
    const e = window.__neonTest.engine;
    return {
      activeDream: e.state.activeDream,
      activeNightmare: e.state.activeNightmare,
      resolved: Object.keys(e.state.resolvedDreams || {}),
    };
  });
  expect(end.activeDream).toBeNull();
  expect(end.activeNightmare).toBeNull();
  expect(end.resolved).toContain(start.dreamId);
});
