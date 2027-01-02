// v0.9.336：路线选择弹窗会先 showScreen('home') 压住未结算偶遇；选完路线后必须恢复被压住的偶遇，
// 不能把偶遇留在 pendingInteractions 里，且 visitedEncounters 已标记、界面再无入口恢复。
const { test, expect } = require('@playwright/test');

async function boot(page){
  await page.goto('/?debug=1');
  await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine, null, { timeout: 20000 });
  await page.evaluate(() => { try { localStorage.clear(); } catch(_) {} });
  await page.click('#lock-screen');
  await page.waitForSelector('#home-screen.active', { timeout: 10000 });
}

test('路线选择压在未结算偶遇上：选完路线后必须回到偶遇屏，不能把偶遇丢在挂起队列里', async ({ page }) => {
  await boot(page);
  const start = await page.evaluate(() => {
    const e = window.__neonTest.engine;
    e.state.day = 2;
    e.state.affection.shenyan = Math.max(1, e.state.affection.shenyan || 0);
    const okEnc = e.tryEncounter('home');
    const afterEnc = document.querySelector('.screen.active')?.id || '';
    // 第 13 天尚未选线：checkTimeEvents 的兜底会调用 _ensureRouteChoiceOffered() 递出路线选择
    e.state.day = 13;
    e.state.route = null;
    delete e.state.flags.route;
    e.state.flags.route_choice_offered = 0;
    const offered = e._ensureRouteChoiceOffered();
    return {
      okEnc, afterEnc, offered,
      active: document.querySelector('.screen.active')?.id || '',
      routeModal: !!document.getElementById('route-choice-modal'),
      pending: e.getPendingInteractions().map(x => x.type + ':' + x.id),
      encounterTitle: document.getElementById('encounter-title')?.textContent || '',
    };
  });
  expect(start.okEnc, '第 2 天好感>0 时家应能触发苏苏视频偶遇').toBe(true);
  expect(start.afterEnc).toBe('encounter-screen');
  expect(start.offered, '第 13 天未选线时兜底应递出路线选择').toBe(true);
  expect(start.active).toBe('home-screen');
  expect(start.routeModal).toBe(true);
  expect(start.pending.some(x => x.startsWith('encounter:'))).toBe(true);
  expect(start.pending.some(x => x.startsWith('route_choice:'))).toBe(true);
  expect(start.encounterTitle).toContain('苏苏的视频请求');

  // 选完路线：不能直接停在被压回的主屏，必须自动恢复背后的偶遇屏
  await page.locator('#route-choice-modal [data-route="shenyan"]').click();
  await expect(page.locator('#encounter-screen')).toHaveClass(/active/, { timeout: 5000 });
  const resumed = await page.evaluate(() => {
    const e = window.__neonTest.engine;
    return {
      active: document.querySelector('.screen.active')?.id || '',
      title: document.getElementById('encounter-title')?.textContent || '',
      route: e.state.route || null,
      routeModal: !!document.getElementById('route-choice-modal'),
      pending: e.getPendingInteractions().map(x => x.type + ':' + x.id),
    };
  });
  expect(resumed.active).toBe('encounter-screen');
  expect(resumed.title).toContain('苏苏的视频请求');
  expect(resumed.route).toBe('shenyan');
  expect(resumed.routeModal).toBe(false);
  expect(resumed.pending.some(x => x.startsWith('encounter:'))).toBe(true);
  expect(resumed.pending.some(x => x.startsWith('route_choice:'))).toBe(false);

  // 恢复后的偶遇能正常结算并清空挂起交互
  await page.locator('#encounter-options .dream-opt').first().click();
  await expect(page.locator('#encounter-screen')).not.toHaveClass(/active/, { timeout: 5000 });
  const done = await page.evaluate(() => ({
    pending: window.__neonTest.engine.getPendingInteractions().map(x => x.type + ':' + x.id),
  }));
  expect(done.pending).toEqual([]);
});
