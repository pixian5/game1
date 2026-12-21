// v0.9.205：没去过天台的玩家也能拿到选线（否则 day13 之后永远没有结局）
// 缺陷现场：state.route 永远为 null → 主线/日常/最终抉择全被路线过滤掉 →
// 天数照涨、没有结局（tools/full_play.mjs 实测 day21 仍然 endings=[]）。
const { test, expect } = require('@playwright/test');

test.describe('选线兜底（v0.9.205）', () => {
  test('到 finaleGate 还没选线时，选线弹窗会自己出现，选完 route 落定', async ({ page }) => {
    await page.goto('/?debug=1');
    await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine, null, { timeout: 20000 });
    await page.evaluate(() => { try { localStorage.clear(); } catch (_) {} });
    await page.click('#lock-screen');
    await page.waitForSelector('#home-screen.active', { timeout: 10000 });

    // 造出现场：跳到 finaleGate 当天，路线为空，且从未递过选线
    const gate = await page.evaluate(() => {
      const e = window.__neonTest.engine;
      e.state.day = Number(e.story.finaleGate || 13);
      e.state.minute = 9 * 60;
      e.state.route = null;
      e.state.ended = false;
      e.state.flags.route_choice_offered = 0;
      e.checkTimeEvents();
      return { route: e.state.route, offered: e.state.flags.route_choice_offered };
    });
    expect(gate.route).toBeNull();
    expect(gate.offered).toBe(1);

    // 选线界面必须自己出现（玩家不用先跑去天台）
    const modal = page.locator('#route-choice-modal');
    await expect(modal).toBeVisible({ timeout: 8000 });

    // 选一条线 → route 落定，弹窗关闭
    await modal.locator('button[data-route]').first().click();
    const after = await page.evaluate(() => ({ route: window.__neonTest.engine.state.route }));
    expect(after.route).toBeTruthy();
    expect(after.route).not.toBe('solo');
    await expect(modal).toHaveCount(0);
  });
});
