const { test, expect } = require('@playwright/test');

// v0.9.41：PWA Service Worker 验收。
// 目的：防止后续发版把英文单包误加回 PRECACHE，或让首屏重新走网络。
// 运行方式：
//   npm run test:public-sw                 # 自动 build dist，并在临时端口跑本用例
//   PUBLIC_BASE=https://<线上域名> npx playwright test playwright/public-sw.spec.js --project=chromium
// 未设置 PUBLIC_BASE 时跳过，避免打到开发版分文件脚本（它没有 bundle）。
// v0.9.152：0.9.81 起 bundle 改为内容哈希文件名，用例不再写死 bundle.js，
//           改为从页面实际 script src 取文件名，并按 ignoreSearch 匹配带 ?v= 的请求。
const RAW_BASE = (process.env.PUBLIC_BASE || '').trim();
const ROOT = RAW_BASE.replace(/\/index\.html$/i, '').replace(/\/+$/, '');
const ENTRY = ROOT ? `${ROOT}/index.html` : '';

test.describe('PWA SW 缓存', () => {
  test.skip(!ENTRY, '未设置 PUBLIC_BASE；本地验收 dist 请用 npm run test:public-sw');
  test.skip(({ browserName }) => browserName !== 'chromium', 'SW 缓存断言只在 Chromium 运行');
  test.setTimeout(90000);
  test.use({ serviceWorkers: 'allow' });

  test('首次访问等 SW ready → reload：controller 存在、bundle 传输 0、英文包 0 请求', async ({ page }) => {
    const pageErrors = [];
    const enRequests = [];
    page.on('pageerror', error => pageErrors.push(String(error).slice(0, 300)));
    page.on('request', request => {
      if(request.url().includes('/i18n/en-US.bundle.js')) enRequests.push(request.url());
    });

    // 第一次访问：等页面可用，再等 SW 安装完成（不要求首个页面已被接管）。
    await page.goto(ENTRY, { waitUntil: 'load', timeout: 60000 });
    await expect(page.locator('#lock-screen')).toHaveClass(/active/, { timeout: 20000 });
    await page.evaluate(() => navigator.serviceWorker.ready);

    // 第二次访问：SW 应接管页面，bundle 由 Cache Storage 返回。
    await page.reload({ waitUntil: 'load', timeout: 60000 });
    await expect(page.locator('#lock-screen')).toHaveClass(/active/, { timeout: 20000 });
    await page.waitForFunction(() => !!(navigator.serviceWorker && navigator.serviceWorker.controller), null, { timeout: 20000 });

    const info = await page.evaluate(async () => {
      const versionMeta = document.querySelector('meta[name="version"]');
      const version = (versionMeta ? versionMeta.content : '').replace(/^v/i, '');
      const cacheName = version ? `neon-heart-v${version}` : '';
      const bundleScript = Array.from(document.querySelectorAll('script[src]'))
        .find(script => /(?:^|\/)bundle\.[^/]+\.js($|\?)/.test(script.getAttribute('src') || ''));
      const bundleSrc = bundleScript ? bundleScript.getAttribute('src') : '';
      const bundlePath = bundleSrc ? new URL(bundleSrc, location.href).pathname : '';
      const keys = await caches.keys();
      const cache = cacheName ? await caches.open(cacheName) : null;
      const read = async (path, ignoreSearch = false) => {
        if(!cache || !path) return null;
        const response = await cache.match(path, { ignoreSearch });
        if(!response) return null;
        const blob = await response.blob();
        return { status: response.status, size: blob.size };
      };
      const bundleEntries = performance.getEntriesByType('resource')
        .filter(entry => {
          const path = new URL(entry.name).pathname;
          return /\/bundle\.[^/]*\.js$/.test(path) && !path.includes('/i18n/');
        })
        .map(entry => ({
          name: entry.name,
          transferSize: entry.transferSize,
          decodedBodySize: entry.decodedBodySize,
          workerStart: entry.workerStart,
        }));
      return {
        version,
        controller: !!navigator.serviceWorker.controller,
        keys,
        cacheName,
        bundlePath,
        index: await read('./index.html'),
        bundle: await read(bundlePath, true),
        enCached: !!(cache && await cache.match('./i18n/en-US.bundle.js')),
        bundleEntries,
      };
    });

    expect(info.controller, 'reload 后 Service Worker 必须接管页面').toBe(true);
    expect(info.version, '页面 meta version 不能为空').not.toBe('');
    expect(info.bundlePath, '页面必须引用内容哈希 bundle').toMatch(/\/bundle\.[^/]+\.js$/);
    expect(info.keys, `Cache Storage 应只有当前版本缓存：${info.keys.join(',')}`).toContain(info.cacheName);
    expect(info.index, 'index.html 应已进入当前 SW 缓存').not.toBeNull();
    expect(info.bundle, `bundle（${info.bundlePath}）应已进入当前 SW 缓存`).not.toBeNull();
    expect(info.bundle.size, '缓存里的 bundle 大小应大于 0').toBeGreaterThan(0);
    expect(info.enCached, '英文单包不得进入 PRECACHE').toBe(false);

    expect(info.bundleEntries, 'reload 后应有且只有一条 bundle 资源计时').toHaveLength(1);
    expect(info.bundleEntries[0].workerStart, 'bundle 必须由 Service Worker 返回').toBeGreaterThan(0);
    expect(info.bundleEntries[0].transferSize, 'bundle 网络传输必须为 0').toBe(0);
    expect(info.bundleEntries[0].decodedBodySize, 'bundle 解码体积应大于 0').toBeGreaterThan(0);

    expect(enRequests, `中文首屏不得请求英文包：${enRequests.join(',')}`).toEqual([]);
    expect(pageErrors, `pageerror: ${pageErrors.join(' | ')}`).toEqual([]);
    console.log(`[public-sw] v${info.version} ${info.bundlePath} controller=${info.controller} bundle=${info.bundle.size}B transfer=0 enRequests=0`);
  });

  // v0.9.259：此前只验「缓存命中」，没验「真的断网还能玩」。
  // 玩家装成 PWA 之后在地铁里打开就是这个场景；而且上一版正是靠总闸才发现
  // 新脚本漏进 PRECACHE —— 那类漏配在联网时完全看不出来，只有离线才暴露。
  test('离线冷启动：断网重开仍能进游戏、进 App、按返回回到首页', async ({ page, context }) => {
    const pageErrors = [];
    page.on('pageerror', error => pageErrors.push(String(error).slice(0, 300)));

    // 1) 联网装好 SW 并让页面被接管
    await page.goto(ENTRY, { waitUntil: 'load', timeout: 60000 });
    await expect(page.locator('#lock-screen')).toHaveClass(/active/, { timeout: 20000 });
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.reload({ waitUntil: 'load', timeout: 60000 });
    await page.waitForFunction(() => !!(navigator.serviceWorker && navigator.serviceWorker.controller), null, { timeout: 20000 });

    // 2) 断网后重新加载：页面必须完全由 SW 缓存供给
    await context.setOffline(true);
    await page.reload({ waitUntil: 'load', timeout: 60000 });
    await expect(page.locator('#lock-screen')).toHaveClass(/active/, { timeout: 20000 });
    await expect(page.locator('#lock-screen')).toBeVisible();

    // 3) 离线状态下逐个打开首页所有 App：任何没进预缓存、也没被运行时缓存过的 chunk 都会在这里炸
    await page.click('#lock-screen');
    await expect(page.locator('#home-screen')).toHaveClass(/active/, { timeout: 10000 });
    const offlineApps = await page.evaluate(async () => {
      // 只遍历「可见」的图标：未解锁的 App 图标是 hidden 的，点了只会 toast「这个 App 还没上线」，
      // dist 版没有 debug 钩子可以一键全解锁，所以按可见性判断才是正确口径。
      const icons = [...document.querySelectorAll('#home-screen .app-icon[data-app]')]
        .filter((el) => !el.hidden && el.getClientRects().length > 0);
      const bad = [];
      for (const icon of icons) {
        const app = icon.dataset.app;
        window.showScreen('home');
        icon.click();
        await new Promise((r) => setTimeout(r, 260));
        const active = document.querySelector('.screen.active');
        if (!active || active.id === 'home-screen') {
          // 附带 toast 文案，便于区分「未解锁」与「真的加载失败」
          const toastEl = document.querySelector('.toast, #toast');
          bad.push(app + ':' + (toastEl ? toastEl.textContent.trim().slice(0, 20) : 'no-toast'));
        }
      }
      return { total: icons.length, bad };
    });
    expect(offlineApps.total, '首页可见 App 图标数量异常').toBeGreaterThan(4);
    expect(offlineApps.bad, `离线打不开的 App：${offlineApps.bad.join(',')}`).toEqual([]);

    // 4) 离线状态下返回守护也要工作（这条能抓到 00b_history_guard.js 漏进 PRECACHE 的情况）
    const guardLoaded = await page.evaluate(() => typeof window.__neonHistoryGuard);
    expect(guardLoaded, '返回守护脚本必须随离线缓存一起可用').toBe('object');
    await page.goBack();
    await page.waitForTimeout(500);
    expect(await page.evaluate(() => (document.querySelector('.screen.active') || {}).id)).toBe('home-screen');

    await context.setOffline(false);
    expect(pageErrors, `离线运行不得有 pageerror：${pageErrors.join(' | ')}`).toEqual([]);
    console.log(`[public-sw] 离线冷启动通过 guard=${guardLoaded}`);
  });
});
