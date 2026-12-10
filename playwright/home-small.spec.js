const { test, expect } = require('@playwright/test');

// v0.9.127：320×568 矮屏主屏回归。
// 旧布局三行图标高到 520px，sticky dock 从 465px 起，压住第三行「设置」的下半截与文字；
// 现改为 max-height:640px 紧凑布局，要求初始主屏不滚动、dock 与全部图标无重叠，
// 并在 28 个 App 全解锁、滚到底时仍能完整点到最后一个「设置」。
test.describe('矮屏主屏布局（320×568）', () => {
  test.use({
    viewport: { width: 320, height: 568 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
  });

  async function enterHome(page) {
    await page.goto('/');
    await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine, null, { timeout: 20000 });
    await expect(page.locator('#lock-screen')).toHaveClass(/active/);
    await page.locator('#lock-screen').click();
    await expect(page.locator('#home-screen')).toHaveClass(/active/);
    // 等 screenIn .35s 与解锁动画结束，避免量到动画中间值。
    await page.waitForTimeout(500);
  }

  test('初始主屏：不滚动、dock 不压任何图标、设置可点', async ({ page }) => {
    await enterHome(page);

    const layout = await page.evaluate(() => {
      const home = document.querySelector('#home-screen');
      const dock = document.querySelector('.home-dock').getBoundingClientRect();
      const icons = [...document.querySelectorAll('#app-grid .app-icon')]
        .filter(el => !el.hidden)
        .map(el => {
          const r = el.getBoundingClientRect();
          return { app: el.dataset.app, top: r.top, bottom: r.bottom };
        });
      const settings = document.querySelector('.app-icon[data-app="settings"]').getBoundingClientRect();
      const hit = document.elementFromPoint(settings.left + settings.width / 2, settings.top + settings.height / 2);
      return {
        scrollHeight: home.scrollHeight,
        clientHeight: home.clientHeight,
        dockTop: dock.top,
        dockBottom: dock.bottom,
        viewportHeight: window.innerHeight,
        icons,
        settingsBottom: settings.bottom,
        hitApp: hit && hit.closest('.app-icon') ? hit.closest('.app-icon').dataset.app : null,
      };
    });

    // 紧凑布局必须让初始三行完整落在首屏内，不再需要先滚动才能看见「设置」。
    expect(layout.scrollHeight).toBeLessThanOrEqual(layout.clientHeight + 1);
    expect(layout.dockBottom).toBeLessThanOrEqual(layout.viewportHeight);
    expect(layout.dockTop).toBeGreaterThanOrEqual(layout.settingsBottom);

    const overlapping = layout.icons.filter(icon => icon.bottom > layout.dockTop && icon.top < layout.dockBottom);
    expect(overlapping, `与 dock 重叠的图标：${overlapping.map(i => i.app).join(',')}`).toEqual([]);
    expect(layout.hitApp).toBe('settings');

    await page.locator('.app-icon[data-app="settings"]').click();
    await expect(page.locator('#settings-app')).toHaveClass(/active/);
  });

  test('28 个 App 全解锁：滚到底后设置仍完整露出且可点', async ({ page }) => {
    await enterHome(page);

    const layout = await page.evaluate(() => {
      document.querySelectorAll('#app-grid .app-icon').forEach(el => { el.hidden = false; });
      const home = document.querySelector('#home-screen');
      home.scrollTop = home.scrollHeight;
      const dock = document.querySelector('.home-dock').getBoundingClientRect();
      const icons = [...document.querySelectorAll('#app-grid .app-icon')]
        .filter(el => !el.hidden)
        .map(el => {
          const r = el.getBoundingClientRect();
          return { app: el.dataset.app, top: r.top, bottom: r.bottom };
        });
      const settings = document.querySelector('.app-icon[data-app="settings"]').getBoundingClientRect();
      const hit = document.elementFromPoint(settings.left + settings.width / 2, settings.top + settings.height / 2);
      return {
        scrollTop: home.scrollTop,
        dockTop: dock.top,
        dockBottom: dock.bottom,
        icons,
        settingsBottom: settings.bottom,
        hitApp: hit && hit.closest('.app-icon') ? hit.closest('.app-icon').dataset.app : null,
      };
    });

    // 滚到底时 sticky dock 贴住底部，最后一行必须整体在它上方，不能只露出上半截。
    expect(layout.scrollTop).toBeGreaterThan(0);
    expect(layout.dockBottom).toBeLessThanOrEqual(568);
    expect(layout.settingsBottom).toBeLessThanOrEqual(layout.dockTop);
    const overlapping = layout.icons.filter(icon => icon.bottom > layout.dockTop && icon.top < layout.dockBottom);
    expect(overlapping, `与 dock 重叠的图标：${overlapping.map(i => i.app).join(',')}`).toEqual([]);
    expect(layout.hitApp).toBe('settings');

    await page.locator('.app-icon[data-app="settings"]').click();
    await expect(page.locator('#settings-app')).toHaveClass(/active/);
  });
});
