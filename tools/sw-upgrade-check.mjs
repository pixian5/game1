#!/usr/bin/env node
/* global getComputedStyle */
/* ===== 老用户升级演练：0.9.62（构建产物含 legacy bundle）→ 当前版本 =====
 * 目的：不是只看新访客，而是模拟一个已经装过 0.9.62 SW 的浏览器，在同一
 *       浏览器上下文、同一 origin 下切到当前发布产物，观察升级链路。
 *
 * 关键约束：Service Worker 按 origin + scope 隔离，换端口就不是同一个注册。
 *           因此这里让旧服务和新服务先后监听同一个端口：旧服务跑完、关闭，
 *           新服务在同一端口启动；浏览器上下文不新建。
 *
 * 旧产物默认取 release/0.9.62/site.tar.gz（0.9.62 构建产物，含 bundle.js）；
 * 也可用 --old-tgz 指定其他旧包，或用 --old-dir 直接指向已构建目录。
 * 新产物默认取 dist/（当前版本，默认无 legacy bundle.js）。
 *
 * 用法：
 *   node tools/sw-upgrade-check.mjs                 # 默认跑 2 遍
 *   node tools/sw-upgrade-check.mjs --runs 1
 *   node tools/sw-upgrade-check.mjs --old-tgz path/to/site.tar.gz --new-dir dist
 *   node tools/sw-upgrade-check.mjs --old-dir path/to/old/dist --runs 2
 *   node tools/sw-upgrade-check.mjs --rollback --runs 2   # 先 0.9.82，再回滚到 0.9.62
 *
 * 退出码：0 = 两次都无异常；1 = 至少一项异常；2 = 前置条件/启动失败。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { launchBrowser } from './browser.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_OLD_TGZ = path.join(ROOT, 'release', '0.9.62', 'site.tar.gz');
const DEFAULT_NEW_DIR = path.join(ROOT, 'dist');
const args = parseArgs(process.argv.slice(2));
const RUNS = Math.max(1, Math.min(5, Number(args.runs) || 2));

function parseArgs(argv) {
  const out = {
    runs: 2,
    oldTgz: process.env.SW_UPGRADE_OLD_TGZ || DEFAULT_OLD_TGZ,
    oldDir: process.env.SW_UPGRADE_OLD_DIR || '',
    newDir: process.env.SW_UPGRADE_NEW_DIR || DEFAULT_NEW_DIR,
    rollback: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--runs') out.runs = Number(argv[++i]) || out.runs;
    else if (argv[i] === '--old-tgz') out.oldTgz = path.resolve(argv[++i] || '');
    else if (argv[i] === '--old-dir') out.oldDir = path.resolve(argv[++i] || '');
    else if (argv[i] === '--new-dir') out.newDir = path.resolve(argv[++i] || '');
    else if (argv[i] === '--rollback') out.rollback = true;
  }
  return out;
}

function fail(message) {
  console.error(`✗ ${message}`);
  process.exit(2);
}

function readVersion(dir) {
  const file = path.join(dir, 'VERSION');
  if (!fs.existsSync(file)) fail(`缺少 ${file}`);
  return fs.readFileSync(file, 'utf8').trim();
}

function cacheNameFromSw(dir) {
  const source = fs.readFileSync(path.join(dir, 'sw.js'), 'utf8');
  const match = source.match(/CACHE_VERSION\s*=\s*['"]([^'"]+)['"]/);
  if (!match) fail(`${dir}/sw.js 未找到 CACHE_VERSION`);
  return match[1];
}

// 版本比较：只比较数字段，和 sw.js 里的 compareCacheVersion 保持一致。
function compareVersion(a, b) {
  const pa = String(a).split('.').map(n => parseInt(n, 10) || 0);
  const pb = String(b).split('.').map(n => parseInt(n, 10) || 0);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i += 1) {
    const x = pa[i] || 0;
    const y = pb[i] || 0;
    if (x !== y) return x - y;
  }
  return 0;
}

// 新 SW 的目标侧接管门槛：旧版 >= 这个版本时，新 SW 会主动 client.navigate(_sw_switch)。
// 旧版低于门槛（例如 0.9.62）不会触发导航，测试可以安全地轮询 cache。
function targetSideMinFromSw(dir) {
  const source = fs.readFileSync(path.join(dir, 'sw.js'), 'utf8');
  const match = source.match(/TARGET_SIDE_MIN\s*=\s*['"]([^'"]+)['"]/);
  return match ? match[1] : '0.9.86';
}

// 页面状态读取可能正好撞上 takeover 导航；失败后短暂等待再取一次。
async function safePageState(page) {
  try {
    return await pageState(page);
  } catch (_) {
    await page.waitForTimeout(500).catch(() => {});
    return pageState(page).catch(() => null);
  }
}

function hashedBundleFromIndex(dir, required = true) {
  const html = fs.readFileSync(path.join(dir, 'index.html'), 'utf8');
  const match = html.match(/<script\b[^>]*\bsrc="(bundle\.[0-9a-f]{8}\.js)(?:\?[^"]*)?"/);
  if (!match) {
    if (required) fail(`${dir}/index.html 未找到 bundle.<sha8>.js`);
    return null;
  }
  return match[1];
}

function precacheCount(dir) {
  const source = fs.readFileSync(path.join(dir, 'sw.js'), 'utf8');
  const match = source.match(/const PRECACHE\s*=\s*\[([\s\S]*?)\];/);
  if (!match) fail(`${dir}/sw.js 未找到 PRECACHE`);
  return (match[1].match(/['"][^'"]+['"]/g) || []).length;
}

function extractOldPackage(tgz) {
  if (!fs.existsSync(tgz)) fail(`旧发布包不存在：${tgz}（需要 0.9.62 构建产物 site.tar.gz）`);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'neon-sw-upgrade-'));
  const tar = spawnSync('tar', ['-xzf', tgz, '-C', dir], { encoding: 'utf8' });
  if (tar.status !== 0) fail(`解压旧发布包失败：${tar.stderr || tar.stdout}`);
  for (const f of ['index.html', 'sw.js', 'VERSION', 'bundle.js']) {
    if (!fs.existsSync(path.join(dir, f))) fail(`旧发布包缺少 ${f}：${tgz}`);
  }
  return dir;
}

function mimeOf(file) {
  const ext = path.extname(file).toLowerCase();
  return ({
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.mjs': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.webmanifest': 'application/manifest+json; charset=utf-8',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.svg': 'image/svg+xml',
    '.ico': 'image/x-icon',
    '.txt': 'text/plain; charset=utf-8',
    '.xml': 'application/xml; charset=utf-8',
  })[ext] || 'application/octet-stream';
}

// 同一端口先后启动两个静态根，保证 SW 的 origin 不变。
async function startStatic(root, port, phase) {
  const log = [];
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    let pathname = decodeURIComponent(url.pathname);
    if (pathname === '/') pathname = '/index.html';
    if (pathname === '/favicon.ico') {
      res.writeHead(204, { 'Cache-Control': 'no-store' });
      res.end();
      log.push({ at: Date.now(), phase, method: req.method, path: pathname, search: url.search, status: 204 });
      return;
    }
    const file = path.resolve(root, `.${pathname}`);
    if (file !== root && !file.startsWith(root + path.sep)) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Forbidden');
      log.push({ at: Date.now(), phase, method: req.method, path: pathname, search: url.search, status: 403 });
      return;
    }
    fs.readFile(file, (err, data) => {
      if (err) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Not found');
        log.push({ at: Date.now(), phase, method: req.method, path: pathname, search: url.search, status: 404 });
        return;
      }
      const headers = {
        'Content-Type': mimeOf(file),
        'Cache-Control': /(?:^|\/)(?:index\.html|sw\.js)$/.test(pathname) ? 'no-store' : 'public, max-age=600',
        'Service-Worker-Allowed': '/',
      };
      res.writeHead(200, headers);
      if (req.method === 'HEAD') res.end();
      else res.end(data);
      log.push({ at: Date.now(), phase, method: req.method, path: pathname, search: url.search, status: 200 });
    });
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });
  const actualPort = server.address().port;
  return { server, port: actualPort, base: `http://127.0.0.1:${actualPort}`, root, phase, log };
}

async function stopStatic(service) {
  if (!service) return;
  await new Promise(resolve => {
    if (typeof service.server.closeAllConnections === 'function') service.server.closeAllConnections();
    service.server.close(() => resolve());
  });
}

async function waitFor(fn, { timeout = 30000, interval = 100, label = '条件' } = {}) {
  const started = Date.now();
  let lastError = '';
  while (Date.now() - started < timeout) {
    try {
      const value = await fn();
      if (value) return { value, elapsedMs: Date.now() - started };
    } catch (err) {
      lastError = String(err && err.message || err).slice(0, 300);
    }
    await new Promise(resolve => setTimeout(resolve, interval));
  }
  throw new Error(`等待超时（${label}，${timeout}ms）${lastError ? `：${lastError}` : ''}`);
}

async function pageState(page) {
  return page.evaluate(async () => {
    const version = (document.querySelector('meta[name="version"]')?.content || '').replace(/^v/i, '');
    const keys = (await caches.keys()).sort();
    const cacheName = version ? `neon-heart-v${version}` : '';
    let cached = [];
    if (cacheName && keys.includes(cacheName)) {
      const cache = await caches.open(cacheName);
      cached = (await cache.keys()).map(r => new URL(r.url).pathname).sort();
    }
    return {
      version,
      title: document.title,
      keys,
      cacheName,
      cached,
      controller: navigator.serviceWorker && navigator.serviceWorker.controller ? navigator.serviceWorker.controller.scriptURL : null,
      lockVisible: !!document.querySelector('#lock-screen.active'),
      lockDisplay: (() => { const el = document.querySelector('#lock-screen'); return el ? getComputedStyle(el).display : null; })(),
    };
  });
}

function legacyPaths(list) {
  return list.filter(p => /(?:^|\/)bundle\.js$/.test(p));
}

function countRequests(log, phase, pathname) {
  return log.filter(x => x.phase === phase && x.path === pathname);
}

async function runOnce(runNo, oldRoot, oldVersion, newRoot, newVersion) {
  const oldSw = fs.readFileSync(path.join(oldRoot, 'sw.js'), 'utf8');
  const newSw = fs.readFileSync(path.join(newRoot, 'sw.js'), 'utf8');
  const oldCacheName = cacheNameFromSw(oldRoot);
  const newCacheName = cacheNameFromSw(newRoot);
  const oldHashed = hashedBundleFromIndex(oldRoot, false);
  const newHashed = hashedBundleFromIndex(newRoot);
  const oldPrecacheCount = precacheCount(oldRoot);
  const newPrecacheCount = precacheCount(newRoot);
  const oldLegacyInPrecache = oldSw.includes("'./bundle.js'");
  const newLegacyInPrecache = newSw.includes("'./bundle.js'");
  const oldHasRollbackGuard = oldSw.includes('higherVersionCaches');
  const newHasRollbackGuard = newSw.includes('higherVersionCaches');
  const oldHasProbe = fs.readFileSync(path.join(oldRoot, 'index.html'), 'utf8').includes('nh-sw-rollback-reload');
  const newHasProbe = fs.readFileSync(path.join(newRoot, 'index.html'), 'utf8').includes('nh-sw-rollback-reload');
  // 0.9.86+ 的旧版会触发新 SW 的目标侧接管，测试不能再用高频 page.evaluate 轮询。
  const targetSideMin = targetSideMinFromSw(newRoot);
  const expectAutoSwitch = compareVersion(oldVersion, targetSideMin) >= 0;

  const oldSvc = await startStatic(oldRoot, 0, 'old');
  const fixedPort = oldSvc.port;
  const browser = await launchBrowser();
  const context = await browser.newContext({ serviceWorkers: 'allow', viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  const phase = { value: 'old' };
  const pageErrors = [];
  const badResponses = [];
  const requestFailures = [];
  page.on('pageerror', err => pageErrors.push(String(err).slice(0, 240)));
  page.on('response', res => {
    if (res.status() >= 400) badResponses.push({ phase: phase.value, status: res.status(), url: res.url() });
  });
  page.on('requestfailed', req => requestFailures.push({ phase: phase.value, url: req.url(), error: req.failure()?.errorText || '' }));

  let newSvc = null;
  const result = {
    run: runNo, oldVersion, newVersion, oldCacheName, newCacheName, oldHashed, newHashed,
    oldPrecacheCount, newPrecacheCount,
    oldLegacyInPrecache, newLegacyInPrecache, oldHasRollbackGuard, newHasRollbackGuard, oldHasProbe, newHasProbe,
    oldState: null, firstAfterSwitch: null, afterUpdate: null, finalState: null,
    oldLegacyRequests: [], newLegacyRequests: [], badResponses, pageErrors, requestFailures,
    takeoverMs: null, oldCacheCleared: null, indexUpdated: null, legacyAfterSwitch: null,
    targetSideMin, expectAutoSwitch, autoSwitched: false,
    anomalies: [], suggestions: [],
  };

  try {
    // 1) 旧版：安装旧 SW、缓存旧 bundle.js，确认控制权。
    await page.goto(`${oldSvc.base}/index.html?old=${Date.now()}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForSelector('#lock-screen.active', { visible: true, timeout: 30000 });
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.waitForFunction(() => !!(navigator.serviceWorker && navigator.serviceWorker.controller), null, { timeout: 30000 });
    await waitFor(async () => {
      const state = await pageState(page);
      const hasLegacy = legacyPaths(state.cached).length > 0;
      const hasOldHashed = oldHashed && state.cached.some(p => p.endsWith(`/${oldHashed}`));
      return state.keys.includes(oldCacheName) && (hasLegacy || hasOldHashed) ? state : null;
    }, { label: `旧 SW 缓存 ${oldCacheName} 与旧入口`, timeout: 30000 });
    result.oldState = await pageState(page);
    result.oldLegacyRequests = countRequests(oldSvc.log, 'old', '/bundle.js').map(x => ({ status: x.status, method: x.method }));
    result.oldServerRequests = oldSvc.log
      .filter(x => ['/sw.js', '/index.html', '/bundle.js'].includes(x.path))
      .map(x => ({ at: x.at, path: x.path, status: x.status }));

    // 2) 同一端口切到新版；浏览器上下文不新建，旧 SW 仍在控制。
    await stopStatic(oldSvc);
    phase.value = 'upgrade';
    newSvc = await startStatic(newRoot, fixedPort, 'new');
    const switchAt = Date.now();
    await page.goto(`${newSvc.base}/index.html?upgrade=${Date.now()}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
    result.firstAfterSwitch = await pageState(page);

    // 主动触发一次更新检查；不依赖浏览器恰好在导航时检查。
    // 旧版 >= TARGET_SIDE_MIN 时，新 SW 会主动 client.navigate(_sw_switch)；
    // 自动接管只轮询 page.url()（本地状态），不再用 page.evaluate 轮询 cache，避免阻塞导航。
    await page.evaluate(async () => {
      const registration = await navigator.serviceWorker.getRegistration();
      if (registration) await registration.update();
    }).catch(() => {});
    result.autoSwitched = expectAutoSwitch ? await waitFor(() => {
      try {
        return new URL(page.url()).searchParams.get('_sw_switch') === newVersion ? true : null;
      } catch (_) {
        return null;
      }
    }, { label: `_sw_switch=${newVersion} 导航`, timeout: 20000 }).then(() => true).catch(() => false) : false;
    if (result.autoSwitched) {
      // 导航已 commit，等首屏锁屏出现后再读 cache；不再连续 evaluate。
      await page.waitForLoadState('domcontentloaded', { timeout: 15000 }).catch(() => {});
      await page.waitForSelector('#lock-screen.active', { visible: true, timeout: 15000 }).catch(() => {});
    } else if (!expectAutoSwitch) {
      // 低于门槛的旧版不会自动导航，沿用原来的 cache 轮询。
      await waitFor(async () => {
        const keys = await page.evaluate(() => caches.keys());
        return keys.includes(newCacheName) && !keys.includes(oldCacheName) ? keys : null;
      }, { label: `新 SW 接管并清理 ${oldCacheName}`, timeout: 30000 }).catch(() => null);
    } else {
      // 门槛以上却没看到导航：不再轮询（轮询会阻塞导航），留给后面记 anomaly。
      await page.waitForTimeout(1000).catch(() => {});
    }
    result.takeoverMs = Date.now() - switchAt;
    result.afterUpdate = await safePageState(page);

    // 3) 重新导航，确认新 index 不再被旧 SW 的缓存卡住。
    await page.reload({ waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForSelector('#lock-screen.active', { visible: true, timeout: 30000 });
    result.finalState = await pageState(page);
    result.newLegacyRequests = countRequests(newSvc.log, 'new', '/bundle.js').map(x => ({ status: x.status, method: x.method }));
    result.oldCacheCleared = !result.finalState.keys.includes(oldCacheName);
    result.indexUpdated = result.finalState.version === newVersion;
    result.legacyAfterSwitch = result.newLegacyRequests.length > 0;

    if (!result.indexUpdated) result.anomalies.push('升级后最终 index 版本仍不是新版，疑似被旧 SW 缓存卡住');
    if (expectAutoSwitch && !result.autoSwitched) result.anomalies.push(`未观察到 _sw_switch 自动接管导航（旧版 ${oldVersion} >= TARGET_SIDE_MIN ${targetSideMin}）`);
    if (!result.oldCacheCleared) result.anomalies.push(`旧缓存 ${oldCacheName} 未被清理`);
    if (newLegacyInPrecache) result.anomalies.push('新版 SW 的 PRECACHE 仍包含 ./bundle.js');
    if (!result.finalState.cached.some(p => p.endsWith(`/${newHashed}`))) result.anomalies.push(`新版 SW 缓存缺少 hashed ${newHashed}`);
    if (result.legacyAfterSwitch) result.anomalies.push(`切换后仍请求 /bundle.js（${result.newLegacyRequests.length} 次）`);
    if (oldLegacyInPrecache && result.oldLegacyRequests.length === 0) result.anomalies.push('旧版 SW 没有请求 /bundle.js，旧缓存未建立');
    if (result.oldLegacyRequests.some(x => x.status !== 200)) result.anomalies.push('旧版 /bundle.js 未返回 200');
    if (!result.finalState.lockVisible) result.anomalies.push('升级后首屏锁屏不可见（疑似白屏）');
    if (badResponses.length) result.anomalies.push(`升级过程出现 ${badResponses.length} 个 4xx/5xx`);
    if (requestFailures.length) result.anomalies.push(`升级过程出现 ${requestFailures.length} 个请求失败`);
    if (pageErrors.length) result.anomalies.push(`升级过程出现 ${pageErrors.length} 个页面错误`);

    if (!result.indexUpdated) result.suggestions.push('保留旧 SW 的 navigation 网络兜底，或确认新 SW skipWaiting/clients.claim 在导航前完成；先不要删旧 index 缓存。');
    if (expectAutoSwitch && !result.autoSwitched) result.suggestions.push('确认新 SW activate 没有 await client.navigate（会与激活互等），并确认 switchClients 在 clients.claim 后触发；测试侧不要用 page.evaluate 轮询 cache。');
    if (!result.oldCacheCleared) result.suggestions.push('在 activate 中删除除当前 CACHE_VERSION 外的所有 cache，并确认 skipWaiting 后 clients.claim 生效。');
    if (newLegacyInPrecache) result.suggestions.push('从新版 SW 的 PRECACHE 移除 legacy ./bundle.js；先从构建注入处删除，避免源码与 dist 不一致。');
    if (!result.finalState.cached.some(p => p.endsWith(`/${newHashed}`))) result.suggestions.push('确认新 SW 的 PRECACHE 指向 dist/index.html 当前的 hashed 文件名。');
    if (result.legacyAfterSwitch) result.suggestions.push('给 /bundle.js 保留一个短期兼容响应，或让旧 SW 的 precache 先完成再切换发布；不要直接让升级请求 404。');
    if (badResponses.length) result.suggestions.push('先比对 index 里的 hashed 名与 dist/gh-pages 实际文件，确认不是构建/发布不同步。');
    if (pageErrors.length) result.suggestions.push('抓 pageerror 的首条堆栈，确认不是旧 chunk 与新 index 混用。');
  } finally {
    await context.close().catch(() => {});
    await browser.close().catch(() => {});
    await stopStatic(newSvc).catch(() => {});
    if (result.oldState && result.firstAfterSwitch && result.finalState) {
      result.summary = {
        oldVersion: result.oldState.version,
        firstAfterSwitchVersion: result.firstAfterSwitch.version,
        finalVersion: result.finalState.version,
        oldCacheName,
        newCacheName,
        oldLegacyRequests: result.oldLegacyRequests,
        newLegacyRequests: result.newLegacyRequests,
        takeoverMs: result.takeoverMs,
        expectAutoSwitch: result.expectAutoSwitch,
        autoSwitched: result.autoSwitched,
        lockVisibleFinal: result.finalState.lockVisible,
        oldCacheCleared: result.oldCacheCleared,
        indexUpdated: result.indexUpdated,
      };
    }
  }
  return result;
}

async function runRollbackOnce(runNo, oldRoot, oldVersion, newRoot, newVersion) {
  const oldSw = fs.readFileSync(path.join(oldRoot, 'sw.js'), 'utf8');
  const newSw = fs.readFileSync(path.join(newRoot, 'sw.js'), 'utf8');
  const oldCacheName = cacheNameFromSw(oldRoot);
  const newCacheName = cacheNameFromSw(newRoot);
  const oldHashed = hashedBundleFromIndex(oldRoot, false);
  const newHashed = hashedBundleFromIndex(newRoot);
  const oldPrecacheCount = precacheCount(oldRoot);
  const newPrecacheCount = precacheCount(newRoot);
  const oldLegacyInPrecache = oldSw.includes("'./bundle.js'");
  const newLegacyInPrecache = newSw.includes("'./bundle.js'");
  const oldHasRollbackGuard = oldSw.includes('higherVersionCaches');
  const newHasRollbackGuard = newSw.includes('higherVersionCaches');
  const oldHasProbe = fs.readFileSync(path.join(oldRoot, 'index.html'), 'utf8').includes('nh-sw-rollback-reload');
  const newHasProbe = fs.readFileSync(path.join(newRoot, 'index.html'), 'utf8').includes('nh-sw-rollback-reload');

  // 回滚演练先从新版开始：0.9.82 安装并控制页面，缓存 hashed bundle。
  const newSvc = await startStatic(newRoot, 0, 'new');
  const fixedPort = newSvc.port;
  const browser = await launchBrowser();
  const context = await browser.newContext({ serviceWorkers: 'allow', viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  const navigations = [];
  page.on('framenavigated', frame => {
    if (frame === page.mainFrame()) navigations.push(Date.now());
  });
  const phase = { value: 'new' };
  const pageErrors = [];
  const badResponses = [];
  const requestFailures = [];
  page.on('pageerror', err => pageErrors.push(String(err).slice(0, 240)));
  page.on('response', res => {
    if (res.status() >= 400) badResponses.push({ phase: phase.value, status: res.status(), url: res.url() });
  });
  page.on('requestfailed', req => requestFailures.push({ phase: phase.value, url: req.url(), error: req.failure()?.errorText || '' }));

  let oldSvc = null;
  const result = {
    run: runNo, oldVersion, newVersion, oldCacheName, newCacheName, oldHashed, newHashed,
    oldPrecacheCount, newPrecacheCount,
    oldLegacyInPrecache, newLegacyInPrecache, oldHasRollbackGuard, newHasRollbackGuard, oldHasProbe, newHasProbe,
    newState: null, firstAfterSwitch: null, afterUpdate: null, firstVisitState: null, finalState: null,
    firstVisitReloads: null,
    firstVisitMs: null, switchAt: null, timeline: [], oldServerRequests: [],
    newLegacyRequests: [], oldLegacyRequests: [], badResponses, pageErrors, requestFailures,
    takeoverMs: null, newCacheCleared: null, oldCachePresent: null,
    indexRolledBack: null, oldLegacyCached: null,
    anomalies: [], suggestions: [],
  };

  try {
    // 1) 新版：安装 0.9.82 SW，确认新缓存和 hashed bundle 已建立。
    await page.goto(`${newSvc.base}/index.html?rollback-new=${Date.now()}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForSelector('#lock-screen.active', { visible: true, timeout: 30000 });
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.waitForFunction(() => !!(navigator.serviceWorker && navigator.serviceWorker.controller), null, { timeout: 30000 });
    await waitFor(async () => {
      const state = await pageState(page);
      return state.keys.includes(newCacheName) && state.cached.some(p => p.endsWith(`/${newHashed}`)) ? state : null;
    }, { label: `新版 SW 缓存 ${newCacheName} 与 hashed ${newHashed}`, timeout: 30000 });
    result.newState = await pageState(page);
    result.newLegacyRequests = countRequests(newSvc.log, 'new', '/bundle.js').map(x => ({ status: x.status, method: x.method }));

    // 2) 同一端口切回旧版：不新建浏览器上下文，模拟发布回滚后的第一次访问。
    await stopStatic(newSvc);
    phase.value = 'rollback';
    oldSvc = await startStatic(oldRoot, fixedPort, 'old');
    const switchAt = Date.now();
    result.switchAt = switchAt;
    result.timeline.push({ at: switchAt, label: '切回旧版静态根' });
    const navBaseline = navigations.length;
    await page.goto(`${oldSvc.base}/index.html?rollback=${Date.now()}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
    result.firstAfterSwitch = await pageState(page);
    result.timeline.push({ at: Date.now(), label: `首访返回：${result.firstAfterSwitch.version}` });

    // 主动触发更新检查，不能依赖浏览器恰好在导航时发现 sw.js 变了。
    result.timeline.push({ at: Date.now(), label: '开始 registration.update()' });
    await page.evaluate(async () => {
      const registration = await navigator.serviceWorker.getRegistration();
      if (registration) await registration.update();
    }).catch(() => {});
    result.timeline.push({ at: Date.now(), label: 'registration.update() 返回' });
    try {
      await waitFor(async () => {
        const keys = await page.evaluate(() => caches.keys());
        return keys.includes(oldCacheName) && !keys.includes(newCacheName) ? keys : null;
      }, { label: `旧 SW 接管并清理 ${newCacheName}`, timeout: 30000 });
      result.takeoverMs = Date.now() - switchAt;
      result.timeline.push({ at: Date.now(), label: `旧 SW 接管完成：${result.takeoverMs} ms` });
    } catch (err) {
      // 不能把“新 SW 占着不换”吞成异常堆栈：保留现场，让结果表明确写出真实风险。
      result.takeoverMs = null;
      result.timeline.push({ at: Date.now(), label: '旧 SW 接管超时' });
      result.anomalies.push(`旧 SW 未接管：${String(err && err.message || err).slice(0, 240)}`);
      result.suggestions.push('回滚前确认旧版 sw.js 的 CACHE_VERSION/字节内容确实变化；检查旧版 install/activate 是否失败，不能只靠浏览器自动更新。');
    }
    // 含探针的包会在版本错配时自行重载一次；给它一个短暂窗口，不能只看刷新后的结果。
    const probeWaitMs = (oldHasProbe || newHasProbe) ? 6000 : 1200;
    const probeWaitLabel = (oldHasProbe || newHasProbe) ? `探针重载到旧版 ${oldVersion}` : '无探针，等待旧 SW 接管';
    try {
      await waitFor(async () => {
        const state = await pageState(page).catch(() => null);
        return state && state.version === oldVersion ? state : null;
      }, { timeout: probeWaitMs, label: probeWaitLabel });
      result.timeline.push({ at: Date.now(), label: `探针重载到旧版：${oldVersion}` });
    } catch (err) {
      result.timeline.push({ at: Date.now(), label: `探针等待结束（${err.message.slice(0, 80)}）` });
    }
    result.afterUpdate = await pageState(page);
    result.firstVisitState = result.afterUpdate;
    result.firstVisitMs = Date.now() - switchAt;
    result.firstVisitReloads = Math.max(0, navigations.length - navBaseline - 1);
    result.timeline.push({ at: Date.now(), label: `首访自动重载：${result.firstVisitReloads} 次` });
    result.timeline.push({ at: Date.now(), label: `接管后未刷新首访：${result.firstVisitState.version}` });

    // 3) 重新导航，确认回滚后的首屏来自旧缓存，且没有请求旧版不存在的资源。
    await page.reload({ waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForSelector('#lock-screen.active', { visible: true, timeout: 30000 });
    result.finalState = await pageState(page);
    result.oldLegacyRequests = countRequests(oldSvc.log, 'old', '/bundle.js').map(x => ({ status: x.status, method: x.method }));
    result.newCacheCleared = !result.finalState.keys.includes(newCacheName);
    result.oldCachePresent = result.finalState.keys.includes(oldCacheName);
    result.indexRolledBack = result.finalState.version === oldVersion;
    result.oldLegacyCached = legacyPaths(result.finalState.cached).length > 0;

    if (result.firstVisitState?.version !== oldVersion) {
      result.anomalies.push(`回滚后首访最终 index 仍为 ${result.firstVisitState?.version || '未知'}（期望 ${oldVersion}）；旧 SW 已接管但页面 DOM 未切换`);
    }
    if (result.oldHasProbe || result.newHasProbe) {
      if (result.firstVisitReloads !== 1) {
        result.anomalies.push(`含探针回滚首访自动重载 ${result.firstVisitReloads} 次（期望恰好 1 次）`);
      }
    }
    if (!result.indexRolledBack) result.anomalies.push(`回滚后刷新后 index 不是 ${oldVersion}，疑似新 SW 占位或旧 SW 未接管`);
    if (!result.newCacheCleared) result.anomalies.push(`回滚后新缓存 ${newCacheName} 仍残留`);
    if (!result.oldCachePresent) result.anomalies.push(`回滚后旧缓存 ${oldCacheName} 未建立`);
    if (result.oldLegacyInPrecache && !result.oldLegacyCached) result.anomalies.push('回滚后旧缓存缺少 legacy bundle.js');
    if (result.oldLegacyInPrecache && result.oldLegacyRequests.length === 0) result.anomalies.push('回滚后旧 SW 没有请求 /bundle.js，旧缓存未建立');
    if (result.oldLegacyRequests.some(x => x.status !== 200)) result.anomalies.push('回滚后 /bundle.js 未返回 200');
    if (!result.finalState.lockVisible) result.anomalies.push('回滚后首屏锁屏不可见（疑似白屏）');
    if (badResponses.length) result.anomalies.push(`回滚过程出现 ${badResponses.length} 个 4xx/5xx`);
    if (requestFailures.length) result.anomalies.push(`回滚过程出现 ${requestFailures.length} 个请求失败`);
    if (pageErrors.length) result.anomalies.push(`回滚过程出现 ${pageErrors.length} 个页面错误`);

    if (!result.indexRolledBack) result.suggestions.push('回滚前先确认旧版 sw.js 的字节内容与当前 SW 不同；否则浏览器不会触发更新，旧版不会接管。');
    if (!result.newCacheCleared) result.suggestions.push('检查旧版 activate 是否删除除自身 CACHE_VERSION 外的 cache；旧版也必须具备清理逻辑。');
    if (!result.oldCachePresent || !result.oldLegacyCached) result.suggestions.push('回滚包必须是完整的 0.9.62 构建产物，至少包含 index.html、sw.js、bundle.js、chunks、assets。');
    if (result.oldLegacyRequests.some(x => x.status !== 200)) result.suggestions.push('回滚发布时确认 /bundle.js 和 chunks 全部可访问，旧 SW 的 cache.addAll 不能有 404。');
    if (!result.finalState.lockVisible) result.suggestions.push('检查旧 index 的锁屏节点是否被新 SW 的旧缓存卡住，或回滚发布是否漏了 index.html。');
  } finally {
    await context.close().catch(() => {});
    await browser.close().catch(() => {});
    await stopStatic(oldSvc).catch(() => {});
    await stopStatic(newSvc).catch(() => {});
    if (result.newState && result.firstAfterSwitch && result.finalState) {
      result.summary = {
        fromVersion: result.newState.version,
        toVersion: result.finalState.version,
        firstAfterSwitchVersion: result.firstAfterSwitch.version,
        oldCacheName,
        newCacheName,
        oldLegacyRequests: result.oldLegacyRequests,
        newLegacyRequests: result.newLegacyRequests,
        takeoverMs: result.takeoverMs,
        lockVisibleFinal: result.finalState.lockVisible,
        newCacheCleared: result.newCacheCleared,
        oldCachePresent: result.oldCachePresent,
        indexRolledBack: result.indexRolledBack,
      };
    }
  }
  return result;
}

function printTable(result) {
  const legacyOld = result.oldLegacyRequests.length
    ? `${result.oldLegacyRequests.length} 次（${result.oldLegacyRequests.map(x => x.status).join(',')}）`
    : '0 次';
  const legacyNew = result.newLegacyRequests.length
    ? `${result.newLegacyRequests.length} 次（${result.newLegacyRequests.map(x => x.status).join(',')}）`
    : '0 次';
  const oldCacheAfter = result.finalState ? (result.finalState.keys.includes(result.oldCacheName) ? '仍存在' : '已清理') : '未知';
  const rows = [
    ['旧 SW 请求 /bundle.js', legacyOld, legacyNew, result.anomalies.includes('旧版 SW 没有请求 /bundle.js，旧缓存未建立') ? '是' : '否'],
    ['PRECACHE 项数', String(result.oldPrecacheCount), String(result.newPrecacheCount), '否'],
    ['PRECACHE legacy', result.oldLegacyInPrecache ? '有' : '无', result.newLegacyInPrecache ? '有' : '无', result.newLegacyInPrecache ? '是' : '否'],
    ['新版缓存 hashed', '—', result.finalState?.cached?.some(p => p.endsWith(`/${result.newHashed}`)) ? '存在' : '缺失', result.finalState?.cached?.some(p => p.endsWith(`/${result.newHashed}`)) ? '否' : '是'],
    ['新版 SW 接管', '—', result.takeoverMs == null ? '未接管' : `${result.takeoverMs} ms`, result.takeoverMs == null ? '是' : '否'],
    ['自动接管导航', result.expectAutoSwitch ? `期望（>= ${result.targetSideMin}）` : `不适用（< ${result.targetSideMin}）`, result.expectAutoSwitch ? (result.autoSwitched ? '_sw_switch 已触发' : '未触发') : '—', result.expectAutoSwitch && !result.autoSwitched ? '是' : '否'],
    ['旧缓存名', result.oldCacheName, `${result.newCacheName}（旧缓存${oldCacheAfter}）`, result.oldCacheCleared ? '否' : '是'],
    ['首屏锁屏', result.oldState?.lockVisible ? '可见' : '不可见', result.finalState?.lockVisible ? '可见' : '不可见', result.finalState?.lockVisible ? '否' : '是'],
    ['index.html 版本', result.oldState?.version || '未知', `${result.finalState?.version || '未知'}（升级首访 ${result.firstAfterSwitch?.version || '未知'}）`, result.indexUpdated ? '否' : '是'],
    ['资源 4xx/5xx', '0', String(result.badResponses.length), result.badResponses.length ? '是' : '否'],
    ['页面错误/请求失败', '0', `${result.pageErrors.length}/${result.requestFailures.length}`, result.pageErrors.length || result.requestFailures.length ? '是' : '否'],
  ];
  console.log(`\n=== 第 ${result.run} 次：${result.oldVersion} → ${result.newVersion} ===`);
  console.log('检查项 | 旧版 | 升级后 | 是否异常');
  console.log('---|---|---|---');
  for (const row of rows) console.log(`${row[0]} | ${row[1]} | ${row[2]} | ${row[3]}`);
  if (result.anomalies.length) {
    console.log('异常明细：');
    for (const item of result.anomalies) console.log(`- ${item}`);
    if (result.suggestions.length) {
      console.log('最小修法建议（本轮不改代码）：');
      for (const item of result.suggestions) console.log(`- ${item}`);
    }
  } else {
    console.log('异常：无');
  }
}

function printRollbackTable(result) {
  const newLegacy = result.newLegacyRequests.length
    ? `${result.newLegacyRequests.length} 次（${result.newLegacyRequests.map(x => x.status).join(',')}）`
    : '0 次';
  const oldLegacy = result.oldLegacyRequests.length
    ? `${result.oldLegacyRequests.length} 次（${result.oldLegacyRequests.map(x => x.status).join(',')}）`
    : '0 次';
  const newCacheAfter = result.finalState
    ? (result.finalState.keys.includes(result.newCacheName) ? '仍存在' : '已清理')
    : '未知';
  const oldCacheAfter = result.finalState
    ? (result.finalState.keys.includes(result.oldCacheName) ? '已建立' : '缺失')
    : '未知';
  const takeover = result.oldCachePresent && result.newCacheCleared
    ? '旧 SW 接管，新缓存清理'
    : '未接管/新缓存残留';
  const rows = [
    ['回滚前 index', result.newState?.version || '未知', '—', '否'],
    ['回滚后 index（刷新后）', '—', `${result.finalState?.version || '未知'}（首访 ${result.firstAfterSwitch?.version || '未知'}）`, result.indexRolledBack ? '否' : '是'],
    ['首访最终 index（旧 SW 接管后）', '—', result.firstVisitState?.version || '未知', result.firstVisitState?.version === result.oldVersion ? '否' : '是'],
    ['首访自动重载', '—', result.firstVisitReloads == null ? '未知' : `${result.firstVisitReloads} 次`, (result.oldHasProbe || result.newHasProbe) && result.firstVisitReloads !== 1 ? '是' : '否'],
    ['旧 SW 接管', '—', takeover, result.oldCachePresent && result.newCacheCleared ? '否' : '是'],
    [`${result.newCacheName} 缓存`, result.newState ? '有' : '未知', newCacheAfter, result.newCacheCleared ? '否' : '是'],
    [`${result.oldCacheName} 缓存`, '—', oldCacheAfter, result.oldCachePresent ? '否' : '是'],
    ['新版阶段 /bundle.js', newLegacy, '—', '否'],
    ['旧版阶段 /bundle.js', '—', result.oldLegacyInPrecache ? oldLegacy : '不适用', result.oldLegacyInPrecache && result.oldLegacyRequests.some(x => x.status !== 200) ? '是' : '否'],
    ['PRECACHE 项数（旧 / 新）', String(result.oldPrecacheCount), String(result.newPrecacheCount), '否'],
    ['旧版缓存 legacy', result.oldLegacyInPrecache ? '有' : '无', result.oldLegacyInPrecache ? (result.oldLegacyCached ? '已缓存' : '缺失') : '不适用', result.oldLegacyInPrecache && !result.oldLegacyCached ? '是' : '否'],
    ['旧 SW 接管耗时', '—', result.takeoverMs == null ? '未接管' : `${result.takeoverMs} ms`, result.takeoverMs == null ? '是' : '否'],
    ['首访耗时（切回→接管后）', '—', result.firstVisitMs == null ? '未知' : `${result.firstVisitMs} ms`, result.firstVisitState?.version === result.oldVersion ? '否' : '是'],
    ['首屏锁屏', result.newState?.lockVisible ? '可见' : '不可见', result.finalState?.lockVisible ? '可见' : '不可见', result.finalState?.lockVisible ? '否' : '是'],
    ['资源 4xx/5xx', '0', String(result.badResponses.length), result.badResponses.length ? '是' : '否'],
    ['页面错误/请求失败', '0', `${result.pageErrors.length}/${result.requestFailures.length}`, result.pageErrors.length || result.requestFailures.length ? '是' : '否'],
  ];
  console.log(`\n=== 第 ${result.run} 次回滚：${result.newVersion} → ${result.oldVersion} ===`);
  console.log(`旧版 SW 含回退保护：${result.oldHasRollbackGuard ? '有' : '无'}；新版：${result.newHasRollbackGuard ? '有' : '无'}`);
  console.log(`旧版页面探针：${result.oldHasProbe ? '有' : '无'}；新版页面探针：${result.newHasProbe ? '有' : '无'}`);
  console.log('检查项 | 回滚前 | 回滚后 | 是否异常');
  console.log('---|---|---|---');
  for (const row of rows) console.log(`${row[0]} | ${row[1]} | ${row[2]} | ${row[3]}`);
  if (result.firstVisitState?.version !== result.oldVersion && result.switchAt) {
    console.log('首访时间线（相对切回旧版服务器，ms）：');
    for (const item of result.timeline) console.log(`- +${Math.max(0, item.at - result.switchAt)} ms：${item.label}`);
    if (result.oldServerRequests.length) {
      console.log(`旧版静态服务器命中（相对切回，ms）：`);
      for (const item of result.oldServerRequests) console.log(`- +${Math.max(0, item.at - result.switchAt)} ms：${item.path} ${item.status}`);
    } else {
      console.log('旧版静态服务器命中：无（首访完全由新 SW 缓存提供）');
    }
  }
  if (result.anomalies.length) {
    console.log('异常明细：');
    for (const item of result.anomalies) console.log(`- ${item}`);
    if (result.suggestions.length) {
      console.log('最小修法建议（本轮不改业务代码）：');
      for (const item of result.suggestions) console.log(`- ${item}`);
    }
  } else {
    console.log('异常：无');
  }
}

const oldRoot = args.oldDir ? args.oldDir : extractOldPackage(args.oldTgz);
if (!fs.existsSync(oldRoot)) fail(`旧产物目录不存在：${oldRoot}`);
for (const f of ['index.html', 'sw.js', 'VERSION']) {
  if (!fs.existsSync(path.join(oldRoot, f))) fail(`旧产物缺少 ${f}：${oldRoot}`);
}
if (!fs.existsSync(path.join(oldRoot, 'bundle.js')) && !hashedBundleFromIndex(oldRoot, false)) {
  fail(`旧产物既没有 legacy bundle.js，也没有 bundle.<sha8>.js：${oldRoot}`);
}
const oldVersion = readVersion(oldRoot);
const newVersion = readVersion(args.newDir);
if (oldVersion === newVersion) fail(`旧/新版本相同（${oldVersion}），无法演练升级`);
for (const f of ['index.html', 'sw.js', 'VERSION']) if (!fs.existsSync(path.join(args.newDir, f))) fail(`新产物缺少 ${f}：${args.newDir}`);
console.log(`旧版：${oldVersion}（${args.oldDir || args.oldTgz}）`);
console.log(`新版：${newVersion}（${args.newDir}）`);
console.log(`模式：${args.rollback ? `回滚 ${newVersion} → ${oldVersion}` : `升级 ${oldVersion} → ${newVersion}`}`);
console.log(`运行次数：${RUNS}`);

const results = [];
for (let i = 1; i <= RUNS; i += 1) {
  const result = args.rollback
    ? await runRollbackOnce(i, oldRoot, oldVersion, args.newDir, newVersion)
    : await runOnce(i, oldRoot, oldVersion, args.newDir, newVersion);
  results.push(result);
  if (args.rollback) printRollbackTable(result);
  else printTable(result);
}

const anomalies = results.reduce((sum, r) => sum + r.anomalies.length, 0);
console.log(`\n总结：${results.length} 次${args.rollback ? '回滚' : '升级'}演练，异常 ${anomalies} 项；${anomalies ? '存在异常，见上表最小修法建议。' : '全部通过。'}`);
if (!args.oldDir) fs.rmSync(oldRoot, { recursive: true, force: true });
process.exitCode = anomalies ? 1 : 0;
