const { test, expect } = require('@playwright/test');

/* ===== 结局之后时间必须冻住（v0.9.203）=====
 * 缺陷：引擎注释一直写着「ended=true → 不能推进」，但 advanceTime / advanceToNextDay 都没有 ended 闸门。
 * 结局屏退回主屏后仍能点地图「出发」，小时与天数一路涨、事件又全被 `if(state.ended) return` 拦住。
 * 实测证据：tools/full_play.mjs 20 分钟，shenyan_hidden 在 day13 结算，之后涨到 day28，消息数冻在 165。
 * 本用例验：结局状态下点「出发」→ 出提示、天数/时间不变、地点不变。
 */

test('结局后点「出发」：提示去结局图鉴，时间与地点都不动（v0.9.203）', async ({ page }) => {
  await page.goto('/?debug=1');
  await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine, null, { timeout: 20000 });
  await page.evaluate(() => { try { localStorage.clear(); } catch (_) {} });
  await page.click('#lock-screen');
  await page.waitForSelector('#home-screen.active', { timeout: 10000 });

  // 造一个“已经走过结局”的存档状态
  await page.evaluate(() => {
    const e = window.__neonTest.engine;
    e.state.ended = true;
    e.state.afterEnding = false;
    e.state.lastEndingId = 'shenyan_hidden';
    e.state.day = 13;
    e.state.minute = 10 * 60;
    e.state.route = 'shenyan';
    window.showScreen('home');
    window.openApp('map');
  });
  await page.waitForSelector('#map-app.active', { timeout: 10000 });

  const before = await page.evaluate(() => {
    const e = window.__neonTest.engine;
    return { day: e.state.day, minute: e.state.minute, loc: e.state.currentLocation };
  });

  // 点一个不是当前地点的可点项
  const clicked = await page.evaluate(() => {
    const items = [...document.querySelectorAll('#map-list .map-item:not(.locked)')];
    const target = items.find(el => !el.classList.contains('current'));
    if (!target) return false;
    target.click();
    return true;
  });
  expect(clicked).toBe(true);
  await page.waitForTimeout(400);

  const after = await page.evaluate(() => {
    const e = window.__neonTest.engine;
    const toast = document.getElementById('toast');
    return {
      day: e.state.day,
      minute: e.state.minute,
      loc: e.state.currentLocation,
      toast: (toast && toast.textContent || '').trim(),
      toastVisible: !!(toast && toast.offsetParent)
    };
  });

  expect(after.day, '结局后天数不许再涨').toBe(before.day);
  expect(after.minute, '结局后时间不许再走').toBe(before.minute);
  expect(after.loc, '结局后不许再换地点').toBe(before.loc);
  expect(after.toastVisible).toBe(true);
  expect(after.toast).toContain('结局');
});
