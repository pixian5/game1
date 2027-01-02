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

/* ===== v0.9.344：闪回兜底不得抢走照片大图 / 语音信箱抽屉 =====
 * ensureFlashbackVisible() 每秒对账 activeFlashback 时，旧避让清单只有来电/偶遇/梦魇/梦境/弹窗/输入条，
 * 没有避让照片大图（#photo-view.active）、语音抽屉（#vm-overlay:not([hidden])）等正在交互的覆盖屏。
 * 结果 activeFlashback 挂着（例如刷新恢复窗口 / flashbackStart 被吞）时，玩家点开照片或留言后最多 1 秒
 * 就被闪回兜底切到闪回屏，语音抽屉还会被 showScreen 的离页钩子连带关闭。关闭覆盖屏后兜底应重新补弹闪回。
 */
test('照片大图打开时闪回兜底不抢屏，关闭大图后再补弹闪回', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => window.openApp('album'));
  await page.waitForSelector('#album-app.active', { timeout: 10000 });
  await page.waitForFunction(() => document.querySelector('#album-grid [data-photo]'), null, { timeout: 10000 });
  const pid = await page.evaluate(() => {
    const e = window.__neonTest.engine;
    e.state.photos = Object.keys(e.story.photos || {}).map(id => ({ id, ...e.story.photos[id], unlocked: true }));
    window.renderAlbum();
    const f = document.querySelector('#album-grid [data-photo]');
    if (!f) return null;
    window.viewPhoto(f.dataset.photo);
    return f.dataset.photo;
  });
  expect(pid).toBeTruthy();
  await expect(page.locator('#photo-view')).toHaveClass(/active/);

  const fbId = await page.evaluate(() => {
    const e = window.__neonTest.engine;
    const id = Object.keys(e.story.flashbacks || {})[0];
    if (!id) return null;
    e.state.flashbacksSeen[id] = true;
    e.state.activeFlashback = id;
    return id;
  });
  expect(fbId).toBeTruthy();
  // 等过两轮 1 秒兜底：照片大图必须保持在前台
  await page.waitForTimeout(1700);
  expect(await page.locator('#photo-view').getAttribute('class')).toContain('active');
  expect(await page.locator('#flashback-screen').getAttribute('class') || '').not.toContain('active');
  expect(await page.evaluate(() => window.__neonTest.engine.state.activeFlashback)).toBe(fbId);

  // 关闭大图回相册后，兜底再把闪回屏补弹出来
  await page.locator('#photo-view .photo-close').click();
  await expect(page.locator('#flashback-screen')).toHaveClass(/active/, { timeout: 5000 });
});

test('语音信箱抽屉打开时闪回兜底不抢屏且抽屉不被关闭，关闭抽屉后再补弹闪回', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => {
    const e = window.__neonTest.engine;
    e.state.voicemails = [{ id: 'vm_probe', from: 'shenyan', day: 12, time: '21:40', text: '录给你的第三通留言，还是没说完', heard: false }];
    window.openApp('phone');
  });
  await page.waitForSelector('#phone-app.active', { timeout: 10000 });
  await page.locator('[data-phone-tab="voicemail"]').click();
  await expect(page.locator('#voicemail-list [data-vm-open]').first()).toBeVisible({ timeout: 5000 });
  await page.locator('#voicemail-list [data-vm-open]').first().click();
  await expect(page.locator('#vm-overlay')).toBeVisible({ timeout: 3000 });

  const fbId = await page.evaluate(() => {
    const e = window.__neonTest.engine;
    const id = Object.keys(e.story.flashbacks || {})[0];
    if (!id) return null;
    e.state.flashbacksSeen[id] = true;
    e.state.activeFlashback = id;
    return id;
  });
  expect(fbId).toBeTruthy();
  // 等过两轮 1 秒兜底：语音抽屉必须保持打开、电话页仍在前台
  await page.waitForTimeout(1700);
  await expect(page.locator('#vm-overlay')).toBeVisible();
  expect(await page.locator('#vm-overlay').getAttribute('role')).toBe('dialog');
  expect(await page.locator('#flashback-screen').getAttribute('class') || '').not.toContain('active');
  expect(await page.evaluate(() => document.querySelector('.screen.active')?.id)).toBe('phone-app');

  // 关闭抽屉后，兜底再把闪回屏补弹出来
  await page.locator('[data-vm-close]').click();
  await expect(page.locator('#vm-overlay')).toBeHidden();
  await expect(page.locator('#flashback-screen')).toHaveClass(/active/, { timeout: 5000 });
});
