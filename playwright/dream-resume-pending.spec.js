// v0.9.334：梦境结算后必须恢复被它压在下面的其它挂起交互（偶遇）
// 缺陷：玩家已进入偶遇屏时，后台梦境事件到点触发会切到梦境屏；梦境答题后 1800ms 直接回主屏，
// 未结算偶遇仍留在 pendingInteractions 且 visitedEncounters 已标记触发过，界面没有任何入口恢复，
// 玩家不刷新/重开 PWA 就永远拿不到这场偶遇（刷新解锁时 restorePendingUi 先梦境后偶遇也会复现）。
const { test, expect } = require('@playwright/test');

async function boot(page){
  await page.goto('/?debug=1');
  await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine, null, { timeout: 20000 });
  await page.evaluate(() => { try { localStorage.clear(); } catch(_) {} });
  await page.click('#lock-screen');
  await page.waitForSelector('#home-screen.active', { timeout: 10000 });
}

test('梦境压在未结算偶遇上并刷新：答完梦境后必须回到偶遇屏，不能把偶遇丢在挂起队列里', async ({ page }) => {
  await boot(page);
  const start = await page.evaluate(() => {
    const e = window.__neonTest.engine;
    e.state.day = 2;
    e.state.affection.shenyan = Math.max(1, e.state.affection.shenyan || 0);
    const okEnc = e.tryEncounter('home');
    const afterEnc = document.querySelector('.screen.active')?.id || '';
    const dreamId = Object.keys(e.story.dreams)[0];
    e.triggerDream(dreamId);
    const okSave = e.autoSave(true);
    const saved = e.getAllSaves().auto && e.getAllSaves().auto.state;
    return {
      okEnc, afterEnc, dreamId, okSave,
      encId: (e.getPendingInteractions()[0] && e.getPendingInteractions()[0].id) || '',
      afterDream: document.querySelector('.screen.active')?.id || '',
      pending: e.getPendingInteractions().map(x => x.type + ':' + x.id),
      savedDream: saved ? saved.activeDream : null,
      savedPending: saved ? (saved.pendingInteractions || []).map(x => x.type + ':' + x.id) : [],
    };
  });
  expect(start.okEnc, '第 2 天好感>0 时家应能触发苏苏视频偶遇').toBe(true);
  expect(start.afterEnc).toBe('encounter-screen');
  expect(start.afterDream).toBe('dream-screen');
  expect(start.okSave).toBe(true);
  expect(start.savedDream).toBe(start.dreamId);
  expect(start.pending.some(x => x.startsWith('encounter:'))).toBe(true);
  expect(start.savedPending.some(x => x.startsWith('encounter:'))).toBe(true);

  // 刷新后解锁：未结算梦境优先恢复，偶遇仍挂在 pendingInteractions 等待梦境结束
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine, null, { timeout: 20000 });
  await page.click('#lock-screen');
  await expect(page.locator('#dream-screen')).toHaveClass(/active/, { timeout: 5000 });
  const restored = await page.evaluate(() => ({
    active: document.querySelector('.screen.active')?.id || '',
    pending: window.__neonTest.engine.getPendingInteractions().map(x => x.type + ':' + x.id),
  }));
  expect(restored.active).toBe('dream-screen');
  expect(restored.pending.some(x => x.startsWith('encounter:'))).toBe(true);

  // 答完梦境：不能直接丢玩家回主屏，必须自动恢复被压住的偶遇屏
  await page.locator('#dream-screen .dream-opt').first().click();
  await expect(page.locator('#encounter-screen')).toHaveClass(/active/, { timeout: 5000 });
  const resumed = await page.evaluate(() => ({
    active: document.querySelector('.screen.active')?.id || '',
    title: document.getElementById('encounter-title')?.textContent || '',
    activeDream: window.__neonTest.engine.state.activeDream,
    pending: window.__neonTest.engine.getPendingInteractions().map(x => x.type + ':' + x.id),
  }));
  expect(resumed.active).toBe('encounter-screen');
  expect(resumed.title).toContain('苏苏的视频请求');
  expect(resumed.activeDream).toBeNull();
  expect(resumed.pending.some(x => x.startsWith('encounter:'))).toBe(true);

  // 恢复后的偶遇能正常结算并清空挂起交互
  await page.locator('#encounter-options .dream-opt').first().click();
  await expect(page.locator('#encounter-screen')).not.toHaveClass(/active/, { timeout: 5000 });
  const done = await page.evaluate(() => ({
    pending: window.__neonTest.engine.getPendingInteractions().map(x => x.type + ':' + x.id),
  }));
  expect(done.pending).toEqual([]);
});
