const { test, expect } = require('@playwright/test');

/* ===== 梦境卡死兜底（v0.9.236）=====
 * 缺陷：梦境只由 `dreamStart` 一次性事件驱动界面。那次事件若在界面未就绪或被别的弹层挡着时被吞掉，
 * 状态里 `activeDream` 会一直挂着，而 `#dream-screen` 从不 active：
 * 玩家在别处怎么点都没反应，主线永远不往下走。
 * 实测证据：江屿线 8 分钟跑测 `待交互=8 · 梦境=dream_day3 · 路线=(未选线) day10`，整局停在 day10。
 * 本用例验：直接摆一个「有 activeDream 但没有界面」的现场，1~2 秒内梦境界面必须自己弹出来；
 * 答完之后 activeDream 清空、界面回主屏。
 */

test('activeDream 挂着但界面没弹：兜底自动补弹梦境并可在答完后清空', async ({ page }) => {
  await page.goto('/?debug=1');
  await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine, null, { timeout: 20000 });
  await page.evaluate(() => { try { localStorage.clear(); } catch (_) {} });
  await page.click('#lock-screen');
  await page.waitForSelector('#home-screen.active', { timeout: 10000 });

  // 造「dreamStart 丢了」的现场：只写 state，不发事件
  const dreamId = await page.evaluate(() => {
    const e = window.__neonTest.engine;
    const id = Object.keys(e.story.dreams)[0];
    e.state.activeDream = id;
    e.state.resolvedDreams = {};
    window.showScreen('home');
    return id;
  });
  expect(dreamId, '剧情表里应至少有一个梦境').toBeTruthy();

  // 兜底每秒对一次账
  await expect(page.locator('#dream-screen.active'), '梦境界面必须在 2 秒内自动弹出')
    .toBeVisible({ timeout: 5000 });
  const title = await page.locator('#dream-title').textContent();
  expect((title || '').trim().length, '梦境标题要真的渲染出来').toBeGreaterThan(0);
  const opts = await page.locator('#dream-screen .dream-opt').count();
  expect(opts, '梦境选项要存在').toBeGreaterThan(0);

  // 答完：activeDream 清空，界面回主屏
  await page.locator('#dream-screen .dream-opt').first().click();
  await expect.poll(() => page.evaluate(() => window.__neonTest.engine.state.activeDream), {
    timeout: 8000, intervals: [300],
  }).toBeFalsy();
  await expect(page.locator('#dream-screen.active')).toHaveCount(0, { timeout: 8000 });
});

test('来电界面在时兜底不抢屏', async ({ page }) => {
  await page.goto('/?debug=1');
  await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine, null, { timeout: 20000 });
  await page.evaluate(() => { try { localStorage.clear(); } catch (_) {} });
  await page.click('#lock-screen');
  await page.waitForSelector('#home-screen.active', { timeout: 10000 });

  const res = await page.evaluate(async () => {
    const e = window.__neonTest.engine;
    e.state.activeDream = Object.keys(e.story.dreams)[0];
    const call = document.getElementById('incoming-call');
    call.classList.add('active');
    await new Promise((r) => setTimeout(r, 2000));
    const dreamActive = !!document.querySelector('#dream-screen.active');
    call.classList.remove('active');
    await new Promise((r) => setTimeout(r, 2000));
    return { dreamActiveDuringCall: dreamActive, dreamActiveAfter: !!document.querySelector('#dream-screen.active') };
  });

  expect(res.dreamActiveDuringCall, '来电时不能把梦境盖上去').toBe(false);
  expect(res.dreamActiveAfter, '来电结束后兜底要把梦境弹出来').toBe(true);
});

/* ===== v0.9.343：梦境兜底不得抢走照片大图 / 语音信箱抽屉 =====
 * 旧兜底用 `.overlay-screen.open` 判断“照片大图 / 语音信箱抽屉优先”，但全仓从未给任何元素加 `.open`：
 * 照片大图实际是 `#photo-view.screen.overlay-screen.active`，语音抽屉是 `#vm-overlay:not([hidden])`。
 * 结果 activeDream 挂着时，玩家点开照片或留言，最多 1 秒就被梦境兜底切走（抽屉还会被连带关闭）。
 */
test('照片大图打开时兜底不抢屏，关闭大图后再补弹梦境', async ({ page }) => {
  await page.goto('/?debug=1');
  await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine, null, { timeout: 20000 });
  await page.evaluate(() => { try { localStorage.clear(); } catch (_) {} });
  await page.click('#lock-screen');
  await page.waitForSelector('#home-screen.active', { timeout: 10000 });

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

  const dreamId = await page.evaluate(() => {
    const e = window.__neonTest.engine;
    const id = Object.keys(e.story.dreams)[0];
    delete e.state.resolvedDreams[id];
    e.state.activeDream = id;
    return id;
  });
  expect(dreamId).toBeTruthy();
  // 等过两轮 1 秒兜底：照片大图必须保持在前台
  await page.waitForTimeout(1700);
  expect(await page.locator('#photo-view').getAttribute('class')).toContain('active');
  expect(await page.locator('#dream-screen').getAttribute('class') || '').not.toContain('active');
  expect(await page.evaluate(() => window.__neonTest.engine.state.activeDream)).toBe(dreamId);

  // 关闭大图回相册后，兜底再把梦境补弹出来
  await page.locator('#photo-view .photo-close').click();
  await expect(page.locator('#dream-screen')).toHaveClass(/active/, { timeout: 5000 });
});

test('语音信箱抽屉打开时兜底不抢屏且抽屉不被关闭，关闭抽屉后再补弹梦境', async ({ page }) => {
  await page.goto('/?debug=1');
  await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine, null, { timeout: 20000 });
  await page.evaluate(() => { try { localStorage.clear(); } catch (_) {} });
  await page.click('#lock-screen');
  await page.waitForSelector('#home-screen.active', { timeout: 10000 });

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

  const dreamId = await page.evaluate(() => {
    const e = window.__neonTest.engine;
    const id = Object.keys(e.story.dreams)[0];
    delete e.state.resolvedDreams[id];
    e.state.activeDream = id;
    return id;
  });
  expect(dreamId).toBeTruthy();
  // 等过两轮 1 秒兜底：语音抽屉必须保持打开、电话页仍在前台
  await page.waitForTimeout(1700);
  await expect(page.locator('#vm-overlay')).toBeVisible();
  expect(await page.locator('#dream-screen').getAttribute('class') || '').not.toContain('active');
  expect(await page.evaluate(() => document.querySelector('.screen.active')?.id)).toBe('phone-app');

  // 关闭抽屉后，兜底再把梦境补弹出来
  await page.locator('[data-vm-close]').click();
  await expect(page.locator('#vm-overlay')).toBeHidden();
  await expect(page.locator('#dream-screen')).toHaveClass(/active/, { timeout: 5000 });
});
