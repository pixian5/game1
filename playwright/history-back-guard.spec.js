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
