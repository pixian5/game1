const { test, expect } = require('@playwright/test');

// v0.9.123：消息页标题栏「全部已读」的可见性回归。
// 背景：该按钮自 v0.9.6 起没有任何 CSS，实际渲染成浏览器原生白色方钮；
// 而且没有未读时按钮仍然可点，点了只弹「没有未读消息」，是个死控件。
test.describe('消息页标题栏 · 全部已读', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('有未读时是胶囊按钮，点完清空未读并自动隐藏', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('#lock-screen')).toHaveClass(/active/);
    await page.locator('#lock-screen').click();
    await expect(page.locator('#home-screen')).toHaveClass(/active/);

    // 关掉入场通知与序章定时事件，避免横幅盖住标题栏拦截点击、或新消息不断加未读
    await page.evaluate(() => {
      const e = window.__neonTest.engine;
      if (typeof e._clearAllTimers === 'function') e._clearAllTimers();
      if (typeof muteNotifs === 'function') muteNotifs(60000);
      document.querySelectorAll('#notif-stack .notif').forEach(n => n.remove());
      const s = e.state;
      s.conversations.susu.unread = 3;
      s.conversations.susu.messages = [{ from: 'susu', text: '测试未读消息', time: '22:30', ts: Date.now() }];
      renderConvList();
      updateBadges();
    });
    await page.evaluate(() => openApp('messages'));

    const btn = page.locator('#mark-all-read');
    await expect(btn).toBeVisible();
    // 徽标挂在主屏图标上，进消息页后主屏不可见，所以查 hidden 属性而不是可见性
    const badge = await page.evaluate(() => {
      const b = document.getElementById('badge-messages');
      return { hidden: b.hidden, text: b.textContent };
    });
    expect(badge.hidden).toBe(false);
    expect(Number(badge.text)).toBeGreaterThan(0);

    // 不能再是浏览器原生按钮：无圆角/灰底/黑字都算回归
    const style = await btn.evaluate(el => {
      const cs = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      const header = el.closest('.app-header').getBoundingClientRect();
      return {
        radius: cs.borderRadius,
        bg: cs.backgroundColor,
        color: cs.color,
        rightGap: Math.round(header.right - r.right),
        width: Math.round(r.width),
        height: Math.round(r.height)
      };
    });
    expect(style.radius).toBe('999px');
    expect(style.bg).not.toBe('rgb(239, 239, 239)');
    expect(style.bg).not.toBe('rgba(0, 0, 0, 0)');
    expect(style.height).toBeGreaterThanOrEqual(26);
    expect(style.width).toBeGreaterThan(40);
    // 靠右对齐，右侧只留 header 的 16px 内边距（允许 1px 取整误差）
    expect(Math.abs(style.rightGap - 16)).toBeLessThanOrEqual(1);

    await btn.click();
    await expect.poll(() => page.evaluate(() => {
      const s = window.__neonTest.engine.state;
      const conv = Object.values(s.conversations).reduce((n, c) => n + (c.unread || 0), 0);
      const groups = Object.values(s.groups || {}).reduce((n, g) => n + (g.unread || 0), 0);
      return { total: conv + groups, dots: document.querySelectorAll('.conv-unread').length };
    })).toEqual({ total: 0, dots: 0 });
    await expect(btn).toBeHidden();
    const badgeAfter = await page.evaluate(() => document.getElementById('badge-messages').hidden);
    expect(badgeAfter).toBe(true);
  });

  test('没有未读时按钮一开始就不出现', async ({ page }) => {
    await page.goto('/');
    await page.locator('#lock-screen').click();
    await page.evaluate(() => {
      const e = window.__neonTest.engine;
      if (typeof e._clearAllTimers === 'function') e._clearAllTimers();
      if (typeof muteNotifs === 'function') muteNotifs(60000);
      document.querySelectorAll('#notif-stack .notif').forEach(n => n.remove());
      Object.values(e.state.conversations).forEach(c => { c.unread = 0; });
      Object.values(e.state.groups || {}).forEach(g => { g.unread = 0; });
      renderConvList();
      updateBadges();
      openApp('messages');
    });
    await expect(page.locator('#messages-app')).toHaveClass(/active/);
    await expect(page.locator('#mark-all-read')).toBeHidden();
  });
});
