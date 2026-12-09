const { test, expect } = require('@playwright/test');

// v0.9.48：SW 更新提示的三条行为用例。
// 用假 serviceWorker 注册对象，不真的装 SW，避免测试依赖当前线上/本地缓存状态。
// 断言三件事：
//   1) 发现 waiting worker 时出现“发现新版本”提示；
//   2) 只提示，不刷新页面（页面标记还在、URL 不变）；
//   3) 同一标签页一小时内重复 resume 只检查一次。
test.describe('SW 更新提示（v0.9.48）', () => {
  test.skip(({ browserName }) => browserName !== 'chromium', '只在 Chromium 验证 SW 更新行为');
  test.use({ serviceWorkers: 'block' });

  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      const listeners = {};
      const workerListeners = {};
      const fire = (map, type, event = {}) => (map[type] || []).forEach(fn => fn(event));
      const registration = {
        waiting: null,
        installing: null,
        addEventListener(type, fn){ (listeners[type] ||= []).push(fn); },
        async update(){
          window.__swUpdateCalls = (window.__swUpdateCalls || 0) + 1;
          if(!window.__swProvideUpdate) return;
          const worker = {
            state: 'installing',
            addEventListener(type, fn){ (workerListeners[type] ||= []).push(fn); },
          };
          registration.installing = worker;
          fire(listeners, 'updatefound');
          worker.state = 'installed';
          registration.waiting = worker;
          fire(workerListeners, 'statechange');
        },
      };
      const sw = {
        controller: { state: 'activated' },
        addEventListener(){},
        async register(){
          window.__swRegistered = true;
          return registration;
        },
        ready: Promise.resolve(registration),
      };
      Object.defineProperty(navigator, 'serviceWorker', { configurable: true, get: () => sw });
      window.__fakeSwRegistration = registration;
      window.__swProvideUpdate = false;
      window.__swUpdateCalls = 0;
      window.__swPrompted = false;
      window.addEventListener('nh-sw-update-available', () => { window.__swPrompted = true; });
      try { sessionStorage.clear(); } catch(_) {}
    });
    await page.goto('/');
    await page.waitForFunction(() => window.__swRegistered === true && !!window.__fakeSwRegistration);
    // load 分支自己会 update 一次并写下节流戳（v0.9.87 起），先等它落地，
    // 再把计数与节流清零，模拟「距上次检查已过一小时」的 resume 场景。
    await page.waitForFunction(() => window.__swUpdateCalls >= 1);
    await page.evaluate(() => {
      window.__neonSwTest.resetThrottle();
      window.__swUpdateCalls = 0;
    });
  });

  test('发现新版本：出现提示且更新检查只发一次', async ({ page }) => {
    await page.evaluate(() => {
      window.__swProvideUpdate = true;
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await page.waitForFunction(() => window.__swPrompted === true);
    await expect(page.locator('#toast')).toContainText('发现新版本');
    await expect(page.locator('#toast')).toBeVisible();
    expect(await page.evaluate(() => window.__swUpdateCalls)).toBe(1);
  });

  test('只提示不强制刷新：页面标记不丢、URL 不变', async ({ page }) => {
    await page.evaluate(() => {
      window.__pageMarker = 'still-here';
      window.__swProvideUpdate = true;
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await page.waitForFunction(() => window.__swPrompted === true);
    const state = await page.evaluate(() => ({
      marker: window.__pageMarker,
      url: location.href,
      navType: performance.getEntriesByType('navigation')[0]?.type || '',
    }));
    expect(state.marker).toBe('still-here');
    expect(state.url).toContain('127.0.0.1:4187');
    expect(state.navType).not.toBe('reload');
  });

  test('每小时去重：连续 resume 只检查一次', async ({ page }) => {
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await page.waitForFunction(() => window.__swUpdateCalls === 1);
    await page.evaluate(() => {
      document.dispatchEvent(new Event('visibilitychange'));
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await page.waitForTimeout(150);
    expect(await page.evaluate(() => window.__swUpdateCalls)).toBe(1);
    expect(await page.evaluate(() => sessionStorage.getItem('nh-sw-last-check'))).toBeTruthy();
  });
});
