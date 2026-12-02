const { test, expect } = require('@playwright/test');

// v0.9.41：公网 PWA Service Worker 验收。
// 目的：防止后续发版把英文单包误加回 PRECACHE，或让首屏重新走网络。
// 运行方式：
//   PUBLIC_BASE=https://<线上域名> npx playwright test playwright/public-sw.spec.js --project=chromium
// 未设置 PUBLIC_BASE 时跳过，避免本地 test:browser 误打公网。
const RAW_BASE = (process.env.PUBLIC_BASE || '').trim();
const ROOT = RAW_BASE.replace(/\/index\.html$/i, '').replace(/\/+$/, '');
const ENTRY = ROOT ? `${ROOT}/index.html` : '';

test.describe('公网 PWA SW 缓存', () => {
  test.skip(!ENTRY, '未设置 PUBLIC_BASE，跳过公网 SW 用例');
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
      const keys = await caches.keys();
      const cache = cacheName ? await caches.open(cacheName) : null;
      const read = async path => {
        if(!cache) return null;
        const response = await cache.match(path);
        if(!response) return null;
        const blob = await response.blob();
        return { status: response.status, size: blob.size };
      };
      const bundleEntries = performance.getEntriesByType('resource')
        .filter(entry => entry.name.includes('/bundle.js'))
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
        index: await read('./index.html'),
        bundle: await read('./bundle.js'),
        enCached: !!(cache && await cache.match('./i18n/en-US.bundle.js')),
        bundleEntries,
      };
    });

    expect(info.controller, 'reload 后 Service Worker 必须接管页面').toBe(true);
    expect(info.version, '页面 meta version 不能为空').not.toBe('');
    expect(info.keys, `Cache Storage 应只有当前版本缓存：${info.keys.join(',')}`).toContain(info.cacheName);
    expect(info.index, 'index.html 应已进入当前 SW 缓存').not.toBeNull();
    expect(info.bundle, 'bundle.js 应已进入当前 SW 缓存').not.toBeNull();
    expect(info.bundle.size, '缓存里的 bundle 大小应大于 0').toBeGreaterThan(0);
    expect(info.enCached, '英文单包不得进入 PRECACHE').toBe(false);

    expect(info.bundleEntries, 'reload 后应有且只有一条 bundle 资源计时').toHaveLength(1);
    expect(info.bundleEntries[0].workerStart, 'bundle 必须由 Service Worker 返回').toBeGreaterThan(0);
    expect(info.bundleEntries[0].transferSize, 'bundle 网络传输必须为 0').toBe(0);
    expect(info.bundleEntries[0].decodedBodySize, 'bundle 解码体积应大于 0').toBeGreaterThan(0);

    expect(enRequests, `中文首屏不得请求英文包：${enRequests.join(',')}`).toEqual([]);
    expect(pageErrors, `pageerror: ${pageErrors.join(' | ')}`).toEqual([]);
    console.log(`[public-sw] v${info.version} controller=${info.controller} bundle=${info.bundle.size}B transfer=0 enRequests=0`);
  });
});
