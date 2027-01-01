const { test, expect } = require('@playwright/test');

/* ===== v0.9.332：未结算闪回跨刷新恢复 =====
 * 缺陷：闪回的进行中状态只存在 UI 闭包 currentFlashback 里；引擎在触发时就把 flashbacksSeen[id]=true 写进存档。
 * 玩家在闪回选择界面刷新/重开 PWA 后，读档直接回主屏，闪回不会再触发——照片/碎片/剧情标记与 then 后续消息永久丢失。
 * 修法：引擎把 activeFlashback 持久化进 state（读档白名单校验剧情 id），刷新解锁后恢复闪回屏；
 * 结算后清空 activeFlashback，且一次只挂起一段，避免同拍多段互相覆盖。
 */

async function boot(page){
  await page.goto('/?debug=1');
  await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine, null, { timeout: 20000 });
  try { await page.evaluate(() => localStorage.clear()); } catch(_) {}
  await page.click('#lock-screen');
  await page.waitForSelector('#home-screen.active', { timeout: 10000 });
}

async function seedFlashbackConditions(page){
  return page.evaluate(() => {
    const e = window.__neonTest.engine;
    e.state.affection.luci = 4;
    e.state.flags.intel_luci_milan = true;
    delete e.state.flags.fb_highschool_luci;
    delete e.state.flashbacksSeen.fb_highschool_luci;
    e.advanceTime(1);
    return {
      active: document.querySelector('.screen.active')?.id || '',
      activeFlashback: e.state.activeFlashback || null,
      seen: !!e.state.flashbacksSeen.fb_highschool_luci,
    };
  });
}

test('闪回未结算时刷新：恢复闪回屏、选完拿齐奖励且结算后清空待结算标记', async ({ page }) => {
  await boot(page);
  const triggered = await seedFlashbackConditions(page);
  expect(triggered.active, '推进时间后应进入闪回屏').toBe('flashback-screen');
  expect(triggered.activeFlashback).toBe('fb_highschool_luci');
  expect(triggered.seen).toBe(true);

  // 模拟玩家停留在闪回界面期间，60 秒周期自动存档把状态落盘
  const saved = await page.evaluate(() => {
    const e = window.__neonTest.engine;
    const ok = e.autoSave(true);
    const data = e.getAllSaves().auto && e.getAllSaves().auto.state;
    return { ok, savedActive: data ? data.activeFlashback : null, savedSeen: !!(data && data.flashbacksSeen && data.flashbacksSeen.fb_highschool_luci) };
  });
  expect(saved.ok).toBe(true);
  expect(saved.savedSeen).toBe(true);
  expect(saved.savedActive, '未结算闪回 id 必须随存档落盘').toBe('fb_highschool_luci');

  // 刷新页面 → 解锁后必须自动回到闪回屏，而不是丢掉闪回回主屏
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine, null, { timeout: 20000 });
  await page.click('#lock-screen');
  await expect(page.locator('#flashback-screen')).toHaveClass(/active/, { timeout: 5000 });
  await expect(page.locator('#flashback-title')).toContainText('军训操场');
  const restored = await page.evaluate(() => ({
    active: document.querySelector('.screen.active')?.id || '',
    activeFlashback: window.__neonTest.engine.state.activeFlashback || null,
    options: document.querySelectorAll('#flashback-options [data-fb-opt]').length,
  }));
  expect(restored.active).toBe('flashback-screen');
  expect(restored.activeFlashback).toBe('fb_highschool_luci');
  expect(restored.options).toBeGreaterThan(0);

  // 恢复后的闪回照常结算：照片/碎片/剧情标记全部拿到
  await page.click('#flashback-options [data-fb-opt="0"]');
  await expect(page.locator('#home-screen')).toHaveClass(/active/, { timeout: 5000 });
  const reward = await page.evaluate(() => {
    const e = window.__neonTest.engine;
    e.autoSave(true);
    const data = e.getAllSaves().auto && e.getAllSaves().auto.state;
    return {
      flag: !!e.state.flags.fb_highschool_luci,
      photo: (e.state.photos || []).some(p => p.id === 'luci_album'),
      shard: (e.state.flashbackShards || []).some(x => x.fbId === 'fb_highschool_luci'),
      activeFlashback: e.state.activeFlashback || null,
      savedActive: data ? data.activeFlashback : 'no-data',
    };
  });
  expect(reward.flag).toBe(true);
  expect(reward.photo).toBe(true);
  expect(reward.shard).toBe(true);
  expect(reward.activeFlashback).toBeNull();
  expect(reward.savedActive).toBeNull();
});

test('同拍同时满足两段闪回：一次只挂起一段，结算后下一段仍会触发', async ({ page }) => {
  await boot(page);
  const first = await page.evaluate(() => {
    const e = window.__neonTest.engine;
    e.state.affection.luci = 4;
    e.state.affection.jiangyu = 4;
    e.state.flags.intel_luci_milan = true;
    e.state.flags.want_listen = true;
    delete e.state.flags.fb_highschool_luci;
    delete e.state.flags.fb_highschool_jiangyu;
    delete e.state.flashbacksSeen.fb_highschool_luci;
    delete e.state.flashbacksSeen.fb_highschool_jiangyu;
    e.advanceTime(1);
    return {
      active: document.querySelector('.screen.active')?.id || '',
      activeFlashback: e.state.activeFlashback || null,
      luciSeen: !!e.state.flashbacksSeen.fb_highschool_luci,
      jiangyuSeen: !!e.state.flashbacksSeen.fb_highschool_jiangyu,
    };
  });
  expect(first.active).toBe('flashback-screen');
  expect(first.activeFlashback).toBe('fb_highschool_luci');
  expect(first.luciSeen).toBe(true);
  expect(first.jiangyuSeen, '第二段先标记已看会丢剧情，必须等前一段结算').toBe(false);

  await page.click('#flashback-options [data-fb-opt="0"]');
  await expect(page.locator('#home-screen')).toHaveClass(/active/, { timeout: 5000 });

  const second = await page.evaluate(() => {
    const e = window.__neonTest.engine;
    e.advanceTime(1);
    return {
      active: document.querySelector('.screen.active')?.id || '',
      activeFlashback: e.state.activeFlashback || null,
      title: document.getElementById('flashback-title')?.textContent || '',
    };
  });
  expect(second.active).toBe('flashback-screen');
  expect(second.activeFlashback).toBe('fb_highschool_jiangyu');
  expect(second.title).toContain('天台');
});
