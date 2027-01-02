// v0.9.338：带未结算梦境的存档刷新后，锁屏期间 ensureDreamVisible 每秒兜底不能绕过锁屏直接弹梦境。
// 旧实现只避让梦魇/来电/overlay/决策弹窗，不避让 #lock-screen：刷新约 1 秒后 lock-screen 被 showScreen('dream')
// 切走，玩家从未点「继续游戏」就进入梦境，答完还直接回首页；点继续按钮的读档路径被完全绕过。
const { test, expect } = require('@playwright/test');

async function boot(page){
  await page.goto('/?debug=1');
  await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine, null, { timeout: 20000 });
  await page.evaluate(() => { try { localStorage.clear(); } catch(_) {} });
  await page.click('#lock-screen');
  await page.waitForSelector('#home-screen.active', { timeout: 10000 });
}

test('带未结算梦境的存档刷新：锁屏不能被每秒兜底绕过，点继续游戏后再恢复梦境', async ({ page }) => {
  await boot(page);
  const seeded = await page.evaluate(() => {
    const e = window.__neonTest.engine;
    const dreamId = Object.keys(e.story.dreams)[0];
    e.triggerDream(dreamId);
    const ok = e.save('auto', { auto: true, note: 'dream-lock-probe' });
    const data = e.getAllSaves().auto && e.getAllSaves().auto.state;
    return {
      ok, dreamId,
      active: document.querySelector('.screen.active')?.id || '',
      savedDream: data ? data.activeDream : null,
      savedPending: data ? (data.pendingInteractions || []).map((x) => x.type) : [],
    };
  });
  expect(seeded.dreamId, '剧情表里应至少有一个梦境').toBeTruthy();
  expect(seeded.ok).toBe(true);
  expect(seeded.active).toBe('dream-screen');
  expect(seeded.savedDream).toBe(seeded.dreamId);

  await page.reload();
  await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine && !document.getElementById('lock-continue-btn')?.hidden, null, { timeout: 20000 });
  await expect(page.locator('#lock-screen')).toHaveClass(/active/);
  await expect(page.locator('#dream-screen')).not.toHaveClass(/active/);

  // 等过至少一轮 1 秒兜底：必须仍停在锁屏，activeDream 原样挂着等玩家点继续
  await page.waitForTimeout(1600);
  const duringLock = await page.evaluate(() => ({
    active: document.querySelector('.screen.active')?.id || '',
    lockActive: document.getElementById('lock-screen')?.classList.contains('active'),
    dreamActive: document.getElementById('dream-screen')?.classList.contains('active'),
    activeDream: window.__neonTest.engine.state.activeDream || null,
    dreamTitle: document.getElementById('dream-title')?.textContent || '',
  }));
  expect(duringLock).toEqual({
    active: 'lock-screen',
    lockActive: true,
    dreamActive: false,
    activeDream: seeded.dreamId,
    dreamTitle: '',
  });

  // 玩家主动点「继续游戏」：此时才恢复梦境屏，且显示出对应标题
  await page.locator('#lock-continue-btn').click();
  await expect(page.locator('#dream-screen')).toHaveClass(/active/, { timeout: 5000 });
  await expect(page.locator('#lock-screen')).not.toHaveClass(/active/);
  const restored = await page.evaluate(() => ({
    active: document.querySelector('.screen.active')?.id || '',
    activeDream: window.__neonTest.engine.state.activeDream || null,
    dreamTitle: document.getElementById('dream-title')?.textContent || '',
  }));
  expect(restored.active).toBe('dream-screen');
  expect(restored.activeDream).toBe(seeded.dreamId);
  expect(restored.dreamTitle.length).toBeGreaterThan(0);

  // 梦境仍可正常答完并清空待结算状态回首页
  await page.locator('#dream-screen .dream-opt').first().click();
  await expect.poll(() => page.evaluate(() => window.__neonTest.engine.state.activeDream), {
    timeout: 5000, intervals: [200],
  }).toBeFalsy();
  await expect(page.locator('#home-screen')).toHaveClass(/active/, { timeout: 5000 });
});
