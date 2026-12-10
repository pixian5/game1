const { test, expect } = require('@playwright/test');

// v0.9.126：顶部通知横幅的避让回归。
// 背景：#notif-stack 固定 top:32px，而应用标题栏也从 32px 开始、高约 76px；
// 消息页收到推送时，标题、返回键和「全部已读」会被横幅盖住 5 秒，返回键点不到。
test.describe('通知横幅 · 避让应用标题栏', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('消息页通知贴在标题栏下方，返回主屏后回到状态栏', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('#lock-screen')).toHaveClass(/active/);
    await page.locator('#lock-screen').click();
    await expect(page.locator('#home-screen')).toHaveClass(/active/);

    await page.evaluate(() => {
      const e = window.__neonTest.engine;
      if (typeof e._clearAllTimers === 'function') e._clearAllTimers();
      document.querySelectorAll('#notif-stack .notif').forEach(n => n.remove());
      openApp('messages');
    });
    await expect(page.locator('#messages-app')).toHaveClass(/active/);
    // 等 0.35s 的切屏缩放动画结束，避免用动画中途的 rect 误判
    await page.waitForTimeout(450);

    // 手动弹一条，避免依赖开场定时链什么时候触发；先解除开场静默窗口
    await page.evaluate(() => { muteNotifs(0); showNotif('susu', '测试横幅'); });
    await expect(page.locator('#notif-stack .notif')).toHaveCount(1);
    // 等 0.4s 的横幅入场位移动画结束，再量最终位置
    await page.waitForTimeout(500);

    const layout = await page.evaluate(() => {
      const n = document.querySelector('#notif-stack .notif').getBoundingClientRect();
      const hEl = document.querySelector('#messages-app .app-header');
      const h = hEl.getBoundingClientRect();
      return {
        notifTop: Math.round(n.top),
        notifBottom: Math.round(n.bottom),
        headerBottom: Math.round(h.bottom),
        gap: Math.round(n.top - h.bottom),
      };
    });
    // 横幅完整落在标题栏下方，留 4px 间距（允许 1px 取整误差）
    expect(layout.gap).toBeGreaterThanOrEqual(3);
    expect(layout.gap).toBeLessThanOrEqual(5);
    expect(layout.notifTop).toBeGreaterThanOrEqual(layout.headerBottom);
    expect(layout.notifBottom).toBeLessThanOrEqual(844);

    // 返回键中心点必须还能点到自己，而不是被横幅拦截
    const backHit = await page.evaluate(() => {
      const b = document.querySelector('#messages-app .back-btn').getBoundingClientRect();
      const el = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
      return !!(el && el.closest('.back-btn'));
    });
    expect(backHit).toBe(true);

    // 返回主屏（主屏没有标题栏）后，横幅回到状态栏下方 32px
    await page.locator('#messages-app .back-btn').click();
    await expect(page.locator('#home-screen')).toHaveClass(/active/);
    await expect.poll(() => page.evaluate(() =>
      document.querySelector('#notif-stack').style.top
    )).toBe('32px');
  });
});
