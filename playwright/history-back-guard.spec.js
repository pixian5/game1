const { test, expect } = require('@playwright/test');

/* ===== 返回键守护（v0.9.258）=====
 * 缺陷：纯前端 PWA 此前没有任何 popstate / history 处理。
 * 实测：在 phone-app 里按浏览器返回，直接跳到 /health.json —— 玩家离开游戏，而不是回上一屏；
 * 赠礼弹窗里返回同样直接离开。手机上滑返回/Android 返回键就是这个行为。
 * 本用例验三层：App 屏返回→回首页、浮层返回→只关浮层、首页返回→允许真的退出。
 */

async function enterGame(page) {
  await page.goto('/?debug=1');
  await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine, null, { timeout: 20000 });
  await page.evaluate(() => { try { localStorage.clear(); } catch (_) {} });
  await page.click('#lock-screen');
  await page.waitForSelector('#home-screen.active', { timeout: 10000 });
  // day12 + 全部 App 解锁：shop 等 App 有天数门槛，未解锁时 openApp 只会 toast
  await page.evaluate(async () => {
    const e = window.__neonTest.engine;
    e.state.day = 12;
    e.state.minute = 20 * 60;
    e.emit('stateChange', e.state);
    await new Promise((r) => setTimeout(r, 600));
    e.state.appsUnlocked = Object.fromEntries(
      [...document.querySelectorAll('[data-app]')].map((el) => [el.dataset.app, true])
    );
  });
}

test('App 屏按返回：回到首页而不是退出游戏（v0.9.258）', async ({ page }) => {
  await enterGame(page);
  await page.evaluate(() => window.openApp('phone'));
  await page.waitForSelector('#phone-app.active', { timeout: 10000 });
  // 先在站内制造一条历史，模拟玩家从别的页面点进来
  expect(await page.evaluate(() => window.__neonHistoryGuard.isArmed())).toBe(true);

  await page.goBack();
  await page.waitForTimeout(400);

  expect(await page.evaluate(() => (document.querySelector('.screen.active') || {}).id)).toBe('home-screen');
  expect(page.url()).toContain('/?debug=1');
  expect(await page.evaluate(() => !!window.__neonTest)).toBe(true);
});

test('浮层里按返回：只关掉浮层，仍停在原 App（v0.9.258）', async ({ page }) => {
  await enterGame(page);
  await page.evaluate(() => window.openApp('shop'));
  await page.waitForSelector('#shop-app.active', { timeout: 10000 });
  await page.evaluate(() => window.openGiftSendModal(Object.keys(window.STORY.shop.items)[0]));
  await page.waitForSelector('#gift-send-modal', { timeout: 10000 });
  expect(await page.evaluate(() => !!document.querySelector('#gift-send-modal'))).toBe(true);

  await page.goBack();
  await page.waitForTimeout(400);

  expect(await page.evaluate(() => !!document.querySelector('#gift-send-modal'))).toBe(false);
  expect(await page.evaluate(() => (document.querySelector('.screen.active') || {}).id)).toBe('shop-app');
});

test('深链路返回：单聊退回会话列表、照片大图退回相册（v0.9.258）', async ({ page }) => {
  await enterGame(page);

  // 会话列表 → 单聊
  await page.evaluate(() => window.openApp('messages'));
  await page.waitForSelector('#messages-app.active', { timeout: 10000 });
  await page.evaluate(() => document.querySelector('[data-conv]').click());
  await page.waitForSelector('#chat-screen.active', { timeout: 10000 });
  await page.goBack();
  await page.waitForTimeout(400);
  expect(await page.evaluate(() => (document.querySelector('.screen.active') || {}).id)).toBe('messages-app');

  // 相册 → 照片大图（照片必须先解锁，否则 viewPhoto 只 toast 不切屏）
  await page.evaluate(() => {
    const e = window.__neonTest.engine;
    e.state.photos = Object.keys(window.STORY.photos).map((id) => ({ id, at: 0 }));
    window.openApp('album');
  });
  await page.waitForSelector('#album-app.active', { timeout: 10000 });
  await page.evaluate(() => {
    const el = document.querySelector('[data-photo]');
    el.click();
  });
  await page.waitForSelector('#photo-view.active', { timeout: 10000 });
  await page.goBack();
  await page.waitForTimeout(400);
  expect(await page.evaluate(() => (document.querySelector('.screen.active') || {}).id)).toBe('album-app');
});

test('首页按返回：不拦截，允许玩家真的退出（v0.9.258）', async ({ page }) => {
  // 先访问同源的另一页，才有"上一页"可回
  await page.goto('/health.json');
  await enterGame(page);
  expect(await page.evaluate(() => window.__neonHistoryGuard.isArmed())).toBe(false);

  await page.goBack();
  await page.waitForTimeout(500);
  expect(page.url()).toContain('/health.json');
});

test('旁白选择弹窗开着时按返回：底层界面不被切走、弹窗不关、连按也不退出（v0.9.310）', async ({ page }) => {
  await enterGame(page);
  await page.evaluate(() => window.openApp('messages'));
  await page.waitForSelector('#messages-app.active', { timeout: 10000 });
  await page.evaluate(() => document.querySelector('[data-conv]').click());
  await page.waitForSelector('#chat-screen.active', { timeout: 10000 });
  // 触发一个阻塞式旁白选择（与引擎 choicePrompt 的 narrator 分支一致）
  await page.evaluate(() => window.__neonTest.engine.emit('choicePrompt', {
    convId: 'narrator',
    choice: { prompt: '旁白提问', options: [{ text: '选项一', effects: {} }, { text: '选项二', effects: {} }] },
  }));
  await page.waitForSelector('#narrator-choice-modal', { timeout: 10000 });

  await page.goBack();
  await page.waitForTimeout(400);
  // 修复前：弹窗底下的屏被偷偷点掉 [data-back]，chat-screen → messages-app（弹窗却还盖着）
  expect(await page.evaluate(() => (document.querySelector('.screen.active') || {}).id)).toBe('chat-screen');
  expect(await page.evaluate(() => !!document.getElementById('narrator-choice-modal'))).toBe(true);

  // 连按第二次返回：哨兵已补回，依旧留在原屏、弹窗还在、游戏没被离开
  await page.goBack();
  await page.waitForTimeout(400);
  expect(await page.evaluate(() => (document.querySelector('.screen.active') || {}).id)).toBe('chat-screen');
  expect(await page.evaluate(() => !!document.getElementById('narrator-choice-modal'))).toBe(true);
  expect(await page.evaluate(() => !!window.__neonTest)).toBe(true);

  // 选完后返回键恢复正常：弹窗消失 → 返回回到会话列表
  await page.evaluate(() => document.querySelector('[data-narrator-choice="0"]').click());
  await page.waitForFunction(() => !document.getElementById('narrator-choice-modal'), null, { timeout: 5000 });
  await page.goBack();
  await page.waitForTimeout(400);
  expect(await page.evaluate(() => (document.querySelector('.screen.active') || {}).id)).toBe('messages-app');
});

test('路线选择弹窗开着时连按返回：不离开游戏、弹窗不关、屏不变（v0.9.310）', async ({ page }) => {
  // 先访问同源另一页，才有「上一页」可回（修复前第二次返回会真的退回 /health.json）
  await page.goto('/health.json');
  await enterGame(page);
  // 真实路径：玩家原本在某个 App 里（历史里已有返回守护的哨兵），到点弹路线选择后会被 showScreen('home') 带回首页
  await page.evaluate(() => window.openApp('messages'));
  await page.waitForSelector('#messages-app.active', { timeout: 10000 });
  await page.evaluate(() => window.__neonTest.engine.emit('routeChoiceReady', {
    prompt: '选线',
    options: [{ route: 'shenyan', text: '沈砚线', hint: '' }, { route: 'luci', text: '陆迟线', hint: '' }],
  }));
  await page.waitForSelector('#route-choice-modal', { timeout: 10000 });

  await page.goBack();
  await page.waitForTimeout(400);
  expect(await page.evaluate(() => (document.querySelector('.screen.active') || {}).id)).toBe('home-screen');
  expect(await page.evaluate(() => !!document.getElementById('route-choice-modal'))).toBe(true);

  await page.goBack().catch(() => {});
  await page.waitForTimeout(400);
  expect(page.url()).toContain('/?debug=1');
  expect(await page.evaluate(() => !!window.__neonTest)).toBe(true);
  expect(await page.evaluate(() => !!document.getElementById('route-choice-modal'))).toBe(true);
});

test('主角档案编辑屏按返回：等价「取消」回档案页，再按返回回首页（v0.9.312）', async ({ page }) => {
  await enterGame(page);
  await page.evaluate(() => window.openApp('player'));
  await page.waitForSelector('#player-app.active', { timeout: 10000 });
  await page.click('#player-edit-btn');
  await page.waitForSelector('#player-edit-screen.active', { timeout: 10000 });

  // 修复前：第一次返回没反应（armed 变 false），第二次返回直接退出游戏
  await page.goBack();
  await page.waitForTimeout(400);
  expect(await page.evaluate(() => (document.querySelector('.screen.active') || {}).id)).toBe('player-app');
  expect(await page.evaluate(() => !!window.__neonTest)).toBe(true);

  // 哨兵已补回：再按返回才离开档案页回首页
  await page.goBack();
  await page.waitForTimeout(400);
  expect(await page.evaluate(() => (document.querySelector('.screen.active') || {}).id)).toBe('home-screen');
  expect(await page.evaluate(() => !!window.__neonTest)).toBe(true);
});

test('约会场景屏按返回：等价「先离开」回约会列表并释放本周名额（v0.9.312）', async ({ page }) => {
  await enterGame(page);
  await page.evaluate(() => window.openApp('dates'));
  await page.waitForSelector('#dates-app.active', { timeout: 10000 });
  await page.evaluate(() => document.querySelector('#dates-content [data-date]').click());
  await page.waitForSelector('#date-scene-screen.active', { timeout: 10000 });
  // 进行中的约会占用本周名额（engine._pendingDate）
  expect(await page.evaluate(() => !!(window.__neonTest.engine._pendingDate))).toBe(true);

  await page.goBack();
  await page.waitForTimeout(400);
  expect(await page.evaluate(() => (document.querySelector('.screen.active') || {}).id)).toBe('dates-app');
  expect(await page.evaluate(() => window.__neonTest.engine._pendingDate)).toBe(null);
  expect(await page.evaluate(() => !!window.__neonTest)).toBe(true);

  await page.goBack();
  await page.waitForTimeout(400);
  expect(await page.evaluate(() => (document.querySelector('.screen.active') || {}).id)).toBe('home-screen');
});

test('偶遇屏按返回：关闭偶遇回地图并清理待处理交互，不退出游戏（v0.9.312）', async ({ page }) => {
  await enterGame(page);
  const shown = await page.evaluate(() => {
    const e = window.__neonTest.engine;
    e.scheduleEvent('inv_shenyan_studio_scene');
    const enc = e.getPendingEncounter();
    if (!enc) return false;
    window.__neonTest.showEncounter(enc);
    return true;
  });
  expect(shown).toBe(true);
  await page.waitForSelector('#encounter-screen.active', { timeout: 10000 });
  expect(await page.evaluate(() => window.__neonTest.engine.getPendingInteractions().map((p) => p.type))).toContain('encounter');

  await page.goBack();
  await page.waitForTimeout(400);
  expect(await page.evaluate(() => (document.querySelector('.screen.active') || {}).id)).toBe('map-app');
  expect(await page.evaluate(() => window.__neonTest.engine.getPendingInteractions().map((p) => p.type))).not.toContain('encounter');
  expect(await page.evaluate(() => !!window.__neonTest)).toBe(true);

  await page.goBack();
  await page.waitForTimeout(400);
  expect(await page.evaluate(() => (document.querySelector('.screen.active') || {}).id)).toBe('home-screen');
});

test('阻塞场景（来电/梦境/闪回/带选项梦魇）按返回无效，连按不退出、Esc 也不切屏（v0.9.312）', async ({ page }) => {
  // 来电：接听/挂断是剧情选择
  await enterGame(page);
  await page.evaluate(() => window.__neonTest.engine.emit('incomingCall', {
    from: 'shenyan', name: '沈砚', script: [{ who: 'him', text: '喂' }], eventId: 'call_guard_probe',
  }));
  await page.waitForSelector('#incoming-call.active', { timeout: 10000 });
  await page.goBack();
  await page.waitForTimeout(400);
  expect(await page.evaluate(() => (document.querySelector('.screen.active') || {}).id)).toBe('incoming-call');
  expect(await page.evaluate(() => window.__neonHistoryGuard.isArmed())).toBe(true);
  await page.goBack().catch(() => {});
  await page.waitForTimeout(400);
  expect(await page.evaluate(() => (document.querySelector('.screen.active') || {}).id)).toBe('incoming-call');
  expect(await page.evaluate(() => !!window.__neonTest)).toBe(true);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => (document.querySelector('.screen.active') || {}).id)).toBe('incoming-call');

  // 梦境：选项必答（引擎每秒兜底会重开）
  await page.goto('/?debug=1');
  await enterGame(page);
  await page.evaluate(() => { const id = Object.keys(window.STORY.dreams)[0]; window.openDreamScreen(id, window.STORY.dreams[id]); });
  await page.waitForSelector('#dream-screen.active', { timeout: 10000 });
  await page.goBack();
  await page.waitForTimeout(400);
  expect(await page.evaluate(() => (document.querySelector('.screen.active') || {}).id)).toBe('dream-screen');
  expect(await page.evaluate(() => window.__neonHistoryGuard.isArmed())).toBe(true);
  await page.goBack().catch(() => {});
  await page.waitForTimeout(400);
  expect(await page.evaluate(() => (document.querySelector('.screen.active') || {}).id)).toBe('dream-screen');
  expect(await page.evaluate(() => !!window.__neonTest)).toBe(true);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => (document.querySelector('.screen.active') || {}).id)).toBe('dream-screen');

  // 闪回 / 带选项梦魇：backOne 明确拒绝（返回 false）、界面不动
  await page.goto('/?debug=1');
  await enterGame(page);
  const fb = await page.evaluate(() => {
    const fbs = window.STORY.flashbacks;
    const id = Object.keys(fbs)[0];
    window.showFlashback(id, fbs[id]);
    return { active: document.querySelector('.screen.active').id, back: window.__neonHistoryGuard.backOne() };
  });
  expect(fb.active).toBe('flashback-screen');
  expect(fb.back).toBe(false);

  const nm = await page.evaluate(() => {
    const nms = window.STORY.nightmares;
    // 找一个带 resolve 选项（没有「醒来」按钮）的梦魇
    const id = Object.keys(nms).find((k) => nms[k].resolve && nms[k].resolve.options && nms[k].resolve.options.length);
    if (!id) return null;
    window.openNightmareScreen(nms[id]);
    return { active: document.querySelector('.screen.active').id, back: window.__neonHistoryGuard.backOne() };
  });
  expect(nm).not.toBe(null);
  expect(nm.active).toBe('nightmare-screen');
  expect(nm.back).toBe(false);
});

test('结局屏按返回：回首页而不是退出，再按返回才真的退出（v0.9.312）', async ({ page }) => {
  await page.goto('/health.json');
  await enterGame(page);
  await page.evaluate(() => {
    const first = window.STORY.endings[Object.keys(window.STORY.endings)[0]];
    window.__neonTest.engine.emit('ending', first);
  });
  await page.waitForSelector('#ending-screen.active', { timeout: 10000 });

  await page.goBack();
  await page.waitForTimeout(400);
  expect(await page.evaluate(() => (document.querySelector('.screen.active') || {}).id)).toBe('home-screen');
  expect(await page.evaluate(() => !!window.__neonTest)).toBe(true);

  await page.goBack();
  await page.waitForTimeout(500);
  expect(page.url()).toContain('/health.json');
});

test('Esc 与返回键同口径：旁白弹窗开着时 Esc 不切底层屏，选完恢复正常（v0.9.312）', async ({ page }) => {
  await enterGame(page);
  await page.evaluate(() => window.openApp('messages'));
  await page.waitForSelector('#messages-app.active', { timeout: 10000 });
  await page.evaluate(() => document.querySelector('[data-conv]').click());
  await page.waitForSelector('#chat-screen.active', { timeout: 10000 });
  await page.evaluate(() => window.__neonTest.engine.emit('choicePrompt', {
    convId: 'narrator',
    choice: { prompt: '旁白提问', options: [{ text: '选项一', effects: {} }, { text: '选项二', effects: {} }] },
  }));
  await page.waitForSelector('#narrator-choice-modal', { timeout: 10000 });

  // 修复前：Esc 落到全局处理把底层 chat-screen 切到 messages-app（弹窗却还盖着）
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => (document.querySelector('.screen.active') || {}).id)).toBe('chat-screen');
  expect(await page.evaluate(() => !!document.getElementById('narrator-choice-modal'))).toBe(true);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => (document.querySelector('.screen.active') || {}).id)).toBe('chat-screen');

  // 选完后 Esc 恢复正常：聊天屏 → 会话列表
  await page.evaluate(() => document.querySelector('[data-narrator-choice="0"]').click());
  await page.waitForFunction(() => !document.getElementById('narrator-choice-modal'), null, { timeout: 5000 });
  await page.keyboard.press('Escape');
  await page.waitForTimeout(400);
  expect(await page.evaluate(() => (document.querySelector('.screen.active') || {}).id)).toBe('messages-app');
});

test('回到首页后再按返回直接退出，不再需要按两次（无幽灵历史条目，v0.9.312）', async ({ page }) => {
  await page.goto('/health.json');
  await enterGame(page);
  await page.evaluate(() => window.openApp('phone'));
  await page.waitForSelector('#phone-app.active', { timeout: 10000 });

  await page.goBack();
  await page.waitForTimeout(400);
  expect(await page.evaluate(() => (document.querySelector('.screen.active') || {}).id)).toBe('home-screen');

  // 修复前：这里会停在首页毫无反应（旧实现下完层后无条件补哨兵），要再按一次才退出
  await page.goBack();
  await page.waitForTimeout(500);
  expect(page.url()).toContain('/health.json');
});

test('回忆屏点 ✕ / 返回键 / Esc 回相册而不是落到未解锁的空出行页（v0.9.322）', async ({ page }) => {
  await page.goto('/?debug=1');
  await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine, null, { timeout: 20000 });
  await page.click('#lock-screen');
  await page.waitForSelector('#home-screen.active', { timeout: 10000 });
  const setup = await page.evaluate(() => {
    const e = window.__neonTest.engine;
    e.unlockPhoto('neon_city');
    e.emit('stateChange', e.state);
    return { day: e.state.day, mapUnlocked: window.__neonAppUnlock.compute(e.state).has('map') };
  });
  // day1 出行还没解锁：回忆从相册照片进入，关闭后应回相册，不能直落 map-app 绕过解锁
  expect(setup.day).toBe(1);
  expect(setup.mapUnlocked).toBe(false);

  const openMemory = async () => {
    await page.evaluate(() => window.openApp('album'));
    await page.waitForSelector('#album-app.active', { timeout: 10000 });
    await page.click('#album-grid [data-photo="neon_city"]');
    await page.waitForSelector('#photo-view.active', { timeout: 10000 });
    await page.click('#photo-view [data-memory="neon_city"]');
    await page.waitForSelector('#encounter-screen.active', { timeout: 10000 });
    expect(await page.locator('#encounter-title').textContent()).toContain('回忆 · 高架桥上的风');
  };

  // 路径一：右上角 ✕
  await openMemory();
  await page.click('#encounter-close');
  await page.waitForSelector('#album-app.active', { timeout: 5000 });
  expect(await page.evaluate(() => document.getElementById('map-app').classList.contains('active'))).toBe(false);
  expect(await page.evaluate(() => window.__neonAppUnlock.compute(window.__neonTest.engine.state).has('map'))).toBe(false);

  // 路径二：浏览器返回键 / 手势（历史守卫点同一个关闭按钮）
  await openMemory();
  await page.goBack();
  await page.waitForTimeout(400);
  expect(await page.evaluate(() => (document.querySelector('.screen.active') || {}).id)).toBe('album-app');
  expect(page.url()).toContain('/?debug=1');

  // 路径三：Esc
  await openMemory();
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => (document.querySelector('.screen.active') || {}).id)).toBe('album-app');
  expect(await page.evaluate(() => JSON.stringify(window.__neonTest.engine.state.resolvedMemories))).toBe('{}');
});

test('回忆 A 的延时回相册不会把 1.5 秒内新开的回忆 B 踢掉（v0.9.323）', async ({ page }) => {
  await page.goto('/?debug=1');
  await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine, null, { timeout: 20000 });
  await page.click('#lock-screen');
  await page.waitForSelector('#home-screen.active', { timeout: 10000 });
  await page.evaluate(() => {
    const e = window.__neonTest.engine;
    e.unlockPhoto('neon_city');
    e.unlockPhoto('rooftop_night');
    e.emit('stateChange', e.state);
  });
  await page.evaluate(() => window.openApp('album'));
  await page.waitForSelector('#album-app.active', { timeout: 10000 });
  await page.click('#album-grid [data-photo="neon_city"]');
  await page.waitForSelector('#photo-view.active', { timeout: 10000 });
  await page.click('#photo-view [data-memory="neon_city"]');
  await page.waitForSelector('#encounter-screen.active', { timeout: 5000 });
  expect(await page.locator('#encounter-title').textContent()).toContain('回忆 · 高架桥上的风');

  // 选完回忆 A 后立刻点 ✕ 回相册，再在 A 的 1500ms 延时回调触发前打开未解回忆 B
  await page.click('#encounter-options .dream-opt');
  const quick = await page.evaluate(() => {
    const q = s => document.querySelector(s);
    q('#encounter-close').click();
    q('#album-grid [data-photo="rooftop_night"]').click();
    q('#photo-view [data-memory="rooftop_night"]').click();
    return {
      active: (q('.screen.active') || {}).id,
      title: q('#encounter-title').textContent,
    };
  });
  expect(quick.active).toBe('encounter-screen');
  expect(quick.title).toContain('回忆 · 江屿的吉他');

  // 等过回忆 A 原本的 1500ms 延时：修复前会无条件 showScreen('album') 把回忆 B 踢掉
  await page.waitForTimeout(1700);
  const afterA = await page.evaluate(() => ({
    active: (document.querySelector('.screen.active') || {}).id,
    title: document.getElementById('encounter-title').textContent,
    resolved: JSON.stringify(window.__neonTest.engine.state.resolvedMemories),
  }));
  expect(afterA.active).toBe('encounter-screen');
  expect(afterA.title).toContain('回忆 · 江屿的吉他');
  expect(afterA.resolved).toBe('{"mem_neon_city":true}');

  // 选完回忆 B 后仍会在自己的 1500ms 后回到相册并记下 B 已解
  await page.click('#encounter-options .dream-opt');
  await page.waitForSelector('#album-app.active', { timeout: 5000 });
  expect(await page.evaluate(() => JSON.stringify(window.__neonTest.engine.state.resolvedMemories))).toBe('{"mem_neon_city":true,"mem_rooftop_night":true}');
});
