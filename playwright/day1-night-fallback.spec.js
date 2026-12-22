const { test, expect } = require('@playwright/test');

/* ===== 第一天夜间兜底（v0.9.233）=====
 * 缺陷：序章回复链（intro_reply_* → dream_day1_evt → day2_morning）只要丢一环，
 * 玩家就永久停在 day1 22:30——地图（map）解锁要求 day>=2，时间推进又只能靠出行，
 * 于是既走不掉也等不到明天，整局作废。
 * 实测证据：tools/full_play.mjs --route=jiangyu 一轮里连出 13 次「空窗期 day1 22:30」，
 * 60 多轮无任何推进；同参数另两轮正常，说明是链丢环的间歇问题。
 * 本用例直接把状态摆到「第一天入夜 + 主线空闲」，等自检定时器（10 秒）补派，验能进第二天。
 */

test('第一天入夜且主线空闲：10 秒内自愈，梦境补派并推进到第二天', async ({ page }) => {
  await page.goto('/?debug=1');
  await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine, null, { timeout: 20000 });
  await page.evaluate(() => { try { localStorage.clear(); } catch (_) {} });
  await page.click('#lock-screen');
  await page.waitForSelector('#home-screen.active', { timeout: 10000 });

  // 造「序章链丢环」的现场：第一天 22:30，队列全空，梦也没做过
  await page.evaluate(() => {
    const e = window.__neonTest.engine;
    e.state.day = 1;
    e.state.minute = 22 * 60 + 30;
    e.state.pendingEventDispatches = [];
    e.state.pendingMessages = [];
    e.state.pendingInteractions = [];
    Object.values(e.state.conversations || {}).forEach(c => { if (c) c.pendingChoice = null; });
    Object.values(e.state.groups || {}).forEach(g => { if (g) g.pendingChoice = null; });
    e.state.resolvedDreams = {};
    e.state.activeDream = null;
    e.state.flags = e.state.flags || {};
    delete e.state.flags.day1_night_fallback;
    window.showScreen('home');
  });

  // 定时器 10 秒一跳，给足一轮余量
  await expect.poll(async () => page.evaluate(() => {
    const e = window.__neonTest.engine;
    return { flag: !!e.state.flags.day1_night_fallback, dream: !!e.state.activeDream };
  }), { timeout: 20000, intervals: [500] }).toEqual({ flag: true, dream: true });

  // 梦境屏要真的弹出来（玩家看得见，否则等于没补）
  await expect(page.locator('#dream-screen.active')).toBeVisible({ timeout: 10000 });

  // 选一个梦境选项 → 之后应推进到第二天
  await page.locator('#dream-screen .dream-opt').first().click();
  await expect.poll(async () => page.evaluate(() => window.__neonTest.engine.state.day), {
    timeout: 20000, intervals: [500],
  }).toBe(2);
});

test('白天或主线仍在跑时不自作主张补派', async ({ page }) => {
  await page.goto('/?debug=1');
  await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine, null, { timeout: 20000 });
  await page.evaluate(() => { try { localStorage.clear(); } catch (_) {} });
  await page.click('#lock-screen');
  await page.waitForSelector('#home-screen.active', { timeout: 10000 });

  const res = await page.evaluate(() => {
    const e = window.__neonTest.engine;
    const out = {};
    // 白天
    e.state.day = 1; e.state.minute = 12 * 60;
    e.state.flags = {}; e.state.activeDream = null;
    out.daytime = e._ensureDay1NightFallback();
    // 入夜但主线有待派发事件
    e.state.minute = 22 * 60 + 40;
    e.state.pendingEventDispatches = [{ id: 'x', eventId: 'intro_susu', dueAt: Date.now() + 9999 }];
    out.busy = e._ensureDay1NightFallback();
    out.flagAfterBusy = !!e.state.flags.day1_night_fallback;
    return out;
  });

  expect(res.daytime).toBe(false);
  expect(res.busy).toBe(false);
  expect(res.flagAfterBusy).toBe(false);
});
