// v0.9.335：闪回结算后必须恢复被它压在下面的其它挂起交互（偶遇）
// 缺陷：玩家已进入偶遇屏未结算时，后台时间推进触发闪回（checkFlashbacks）会切到闪回屏；
// 闪回选完后旧实现 1800ms 只判闪回屏 active 就 showScreen('home')，偶遇仍留在 pendingInteractions，
// 且 visitedEncounters 已标记不会自然再触发，界面没有任何入口恢复，挂起队列一直残留。
const { test, expect } = require('@playwright/test');

async function boot(page){
  await page.goto('/?debug=1');
  await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine, null, { timeout: 20000 });
  await page.evaluate(() => { try { localStorage.clear(); } catch(_) {} });
  await page.click('#lock-screen');
  await page.waitForSelector('#home-screen.active', { timeout: 10000 });
}

test('闪回压在未结算偶遇上：选完闪回后必须回到偶遇屏，不能把偶遇丢在挂起队列里', async ({ page }) => {
  await boot(page);
  const start = await page.evaluate(() => {
    const e = window.__neonTest.engine;
    e.state.day = 2;
    e.state.affection.shenyan = Math.max(1, e.state.affection.shenyan || 0);
    const okEnc = e.tryEncounter('home');
    const afterEnc = document.querySelector('.screen.active')?.id || '';
    e.state.affection.luci = 4;
    e.state.flags.intel_luci_milan = true;
    delete e.state.flags.fb_highschool_luci;
    delete e.state.flashbacksSeen.fb_highschool_luci;
    e.advanceTime(1);
    return {
      okEnc, afterEnc,
      active: document.querySelector('.screen.active')?.id || '',
      activeFlashback: e.state.activeFlashback || null,
      pending: e.getPendingInteractions().map(x => x.type + ':' + x.id),
    };
  });
  expect(start.okEnc, '第 2 天好感>0 时家应能触发苏苏视频偶遇').toBe(true);
  expect(start.afterEnc).toBe('encounter-screen');
  expect(start.active).toBe('flashback-screen');
  expect(start.activeFlashback).toBe('fb_highschool_luci');
  expect(start.pending.some(x => x.startsWith('encounter:'))).toBe(true);

  // 选完闪回：不能直接丢玩家回主屏，必须自动恢复被压住的偶遇屏
  await page.locator('#flashback-options [data-fb-opt="0"]').click();
  await expect(page.locator('#encounter-screen')).toHaveClass(/active/, { timeout: 5000 });
  const resumed = await page.evaluate(() => {
    const e = window.__neonTest.engine;
    return {
      active: document.querySelector('.screen.active')?.id || '',
      title: document.getElementById('encounter-title')?.textContent || '',
      activeFlashback: e.state.activeFlashback || null,
      flag: !!e.state.flags.fb_highschool_luci,
      photo: (e.state.photos || []).some(p => p.id === 'luci_album'),
      pending: e.getPendingInteractions().map(x => x.type + ':' + x.id),
    };
  });
  expect(resumed.active).toBe('encounter-screen');
  expect(resumed.title).toContain('苏苏的视频请求');
  expect(resumed.activeFlashback).toBeNull();
  expect(resumed.flag).toBe(true);
  expect(resumed.photo).toBe(true);
  expect(resumed.pending.some(x => x.startsWith('encounter:'))).toBe(true);

  // 恢复后的偶遇能正常结算并清空挂起交互
  await page.locator('#encounter-options .dream-opt').first().click();
  await expect(page.locator('#encounter-screen')).not.toHaveClass(/active/, { timeout: 5000 });
  const done = await page.evaluate(() => ({
    pending: window.__neonTest.engine.getPendingInteractions().map(x => x.type + ':' + x.id),
  }));
  expect(done.pending).toEqual([]);
});
