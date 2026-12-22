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
