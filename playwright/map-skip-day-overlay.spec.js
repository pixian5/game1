const { test, expect } = require('@playwright/test');

/* ===== v0.9.331：地图「等到明天」后时间推进遮罩必须收起 =====
 * 旧实现点击「等到明天」时先 showTimeAdvanceOverlay('一夜过去…')，随后只重新启用按钮和重绘地图，
 * 从未隐藏 #time-adv；advanceToNextDay 在多数日期不会排队 pendingTimeAdvances，
 * 于是全屏 z-index:190 的「一夜过去…」转圈遮罩永久盖住地图，真实玩家无法再点任何地点或返回。
 * 修法：800ms 后若没有引擎 pendingTimeAdvances 接管遮罩，就把本按钮铺的遮罩收起。
 */

async function boot(page){
  await page.goto('/?debug=1');
  await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine, null, { timeout: 20000 });
  try { await page.evaluate(() => localStorage.clear()); } catch(_) {}
  await page.click('#lock-screen');
  await page.waitForSelector('#home-screen.active', { timeout: 10000 });
}

// 进入第 2 天上午的地图屏（保证地图 App 已解锁且当天无强制剧情抢占）
async function openMapDay2(page){
  await page.evaluate(() => {
    const e = window.__neonTest.engine;
    e.state.day = 2;
    e.state.minute = 10 * 60;
    e.state.appsUnlocked = Object.fromEntries([...document.querySelectorAll('[data-app]')].map(el => [el.dataset.app, true]));
    e.emit('stateChange', e.state);
    window.openApp('map');
  });
  await page.waitForSelector('#map-app.active', { timeout: 5000 });
}

test('点「等到明天」后遮罩收起，地图不再被挡住且能正常返回（v0.9.331）', async ({ page }) => {
  await boot(page);
  await openMapDay2(page);
  await page.click('.map-skip-day');
  await expect(page.locator('#time-adv')).toBeHidden({ timeout: 3000 });
  const info = await page.evaluate(() => {
    const ta = document.getElementById('time-adv');
    const top = document.elementFromPoint(Math.round(innerWidth / 2), Math.round(innerHeight / 2));
    return {
      day: window.__neonTest.engine.state.day,
      pending: (window.__neonTest.engine.state.pendingTimeAdvances || []).length,
      hidden: ta.hidden,
      display: getComputedStyle(ta).display,
      overlayOnTop: !!(top && top.closest && top.closest('#time-adv')),
    };
  });
  expect(info.day).toBe(3);
  expect(info.pending).toBe(0);
  expect(info.hidden).toBe(true);
  expect(info.display).toBe('none');
  expect(info.overlayOnTop).toBe(false);
  // 真实点击返回按钮：若遮罩仍在会拦截命中，这里必须能回到首页
  await page.click('#map-app .back-btn');
  await expect(page.locator('#home-screen.active')).toBeVisible({ timeout: 3000 });
});

test('跨夜排队了引擎时间推进事件时遮罩由事件接管，结束后仍会收起（v0.9.331）', async ({ page }) => {
  await boot(page);
  await openMapDay2(page);
  await page.click('.map-skip-day');
  // 立刻排一个 1500ms 后执行的 advance_day，模拟 advanceToNextDay 跨小时触发的事件进度
  await page.evaluate(() => {
    const e = window.__neonTest.engine;
    e.story.events.__skip_day_pending_test = { type: 'advance_day', text: '测试过夜', hour: 8 };
    e._queueTimeAdvance('__skip_day_pending_test', 1500);
  });
  // 越过按钮自己的 800ms 收尾线，但仍在排队事件 1500ms 之前：遮罩不能被按钮提前收起
  await page.waitForTimeout(1000);
  const during = await page.evaluate(() => ({
    hidden: document.getElementById('time-adv').hidden,
    pending: (window.__neonTest.engine.state.pendingTimeAdvances || []).length,
  }));
  expect(during.pending).toBe(1);
  expect(during.hidden).toBe(false);
  // 排队事件执行时会 timeAdvanceEnd，遮罩必须最终隐藏
  await expect(page.locator('#time-adv')).toBeHidden({ timeout: 4000 });
  const after = await page.evaluate(() => ({
    pending: (window.__neonTest.engine.state.pendingTimeAdvances || []).length,
    day: window.__neonTest.engine.state.day,
  }));
  expect(after.pending).toBe(0);
  expect(after.day).toBe(4);
});
