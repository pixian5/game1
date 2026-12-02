/* global performance, PerformanceObserver */
/* ===== 低端机英文预取竞争测量（v0.9.42，v0.9.43 支持 4×+4G）=====
 * 场景：CPU throttle（默认 6×），冷启动时 localStorage.neon_lang=en-US，应用会在
 * requestIdleCallback 里预取英文包；同时在首屏后点一次 English，模拟玩家改语言。
 * 对照：同样 CPU throttle、纯中文冷启动，不预取英文包。
 * 可选 4G：PERF_NETWORK=4g（4Mbps 下行 / 3Mbps 上行 / RTT 20ms）。
 *
 * 关注指标：
 *   - 首屏可交互：DOMContentLoaded（DCL）时间，避免把静态锁屏 class 当成可交互；
 *   - requestIdleCallback：调度时间、真正执行时间、回调自身耗时；
 *   - 预取耗时：idle 回调开始 → 英文包 hasPack 可用的时间；
 *   - 最长 longtask：PerformanceObserver('longtask') 的最大 duration；
 *   - 预取是否阻塞首屏：pref DCL - base DCL，>200ms 视为不通过。
 *
 * 静态服务对 JS 做 Brotli q11；禁用缓存与 Service Worker，避免二次命中。
 * 用法：node tools/perf-en-prefetch-6x.mjs
 *       PERF_CPU_RATE=4 PERF_NETWORK=4g node tools/perf-en-prefetch-6x.mjs
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
process.env.PLAYWRIGHT_BROWSERS_PATH = process.env.PLAYWRIGHT_BROWSERS_PATH || path.join(os.homedir(), '.cache', 'ms-playwright');
const ROOT = path.join(__dirname, '..', 'dist');
const PORT = Number(process.env.PERF_PORT || 4194);
const RUNS = Number(process.env.PERF_RUNS || 3);
const CPU_RATE = Number(process.env.PERF_CPU_RATE || 6);
const NETWORK = (process.env.PERF_NETWORK || 'local').toLowerCase();
const IS_4G = NETWORK === '4g';
const BLOCK_BUDGET_MS = 200;

function findChromium(){
  const candidates = [
    process.env.PW_EXECUTABLE_PATH,
    ...(fs.existsSync(path.join(os.homedir(), '.cache', 'ms-playwright'))
      ? fs.readdirSync(path.join(os.homedir(), '.cache', 'ms-playwright'))
          .filter(name => /^chromium(_headless_shell)?-\d+$/.test(name))
          .sort().reverse()
          .flatMap(name => [
            path.join(os.homedir(), '.cache', 'ms-playwright', name, 'chrome-headless-shell-linux64', 'chrome-headless-shell'),
            path.join(os.homedir(), '.cache', 'ms-playwright', name, 'chrome-linux64', 'chrome'),
          ])
      : []),
    '/usr/local/bin/chromium',
  ].filter(Boolean);
  return candidates.find(file => fs.existsSync(file)) || undefined;
}

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.webp': 'image/webp', '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8', '.woff2': 'font/woff2',
};
const COMPRESSIBLE = new Set(['.html', '.js', '.css', '.json', '.svg', '.txt', '.xml']);

function serve(){
  return new Promise(resolve => {
    const server = http.createServer((req, res) => {
      const requestPath = decodeURIComponent((req.url || '/').split('?')[0]);
      const rel = requestPath === '/' ? 'index.html' : requestPath.replace(/^\/+/, '');
      const file = path.resolve(ROOT, rel);
      if(!file.startsWith(ROOT + path.sep) && file !== path.join(ROOT, 'index.html')){
        res.writeHead(403); res.end('Forbidden'); return;
      }
      fs.readFile(file, (error, buffer) => {
        if(error){ res.writeHead(404); res.end('Not found'); return; }
        const ext = path.extname(file).toLowerCase();
        let body = buffer;
        const headers = { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Cache-Control': 'no-store' };
        if(COMPRESSIBLE.has(ext) && /(^|,)\s*br\s*(,|$)/.test(req.headers['accept-encoding'] || '')){
          body = zlib.brotliCompressSync(buffer, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11 } });
          headers['Content-Encoding'] = 'br';
          headers['Vary'] = 'Accept-Encoding';
        }
        headers['Content-Length'] = body.length;
        res.writeHead(200, headers);
        res.end(body);
      });
    });
    server.listen(PORT, '127.0.0.1', () => resolve(server));
  });
}

async function runOnce(browser, enStored, index){
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true,
    serviceWorkers: 'block',
  });
  const page = await context.newPage();
  const pageErrors = [];
  const enRequests = [];
  page.on('pageerror', error => pageErrors.push(String(error).slice(0, 200)));
  page.on('request', request => {
    if(request.url().includes('en-US.bundle.js')) enRequests.push(request.url());
  });
  const cdp = await context.newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
  if(IS_4G){
    // 与 tools/perf-en-switch.mjs 保持同一档：4Mbps 下行 / 3Mbps 上行 / RTT 20ms。
    await cdp.send('Network.emulateNetworkConditions', {
      offline: false,
      latency: 20,
      downloadThroughput: 4 * 1024 * 1024 / 8,
      uploadThroughput: 3 * 1024 * 1024 / 8,
      connectionType: 'cellular4g',
    });
  }
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: CPU_RATE });

  await page.addInitScript(({ enStored }) => {
    try { localStorage.setItem('neon_lang', enStored ? 'en-US' : 'zh-CN'); } catch(_) {}
    const perf = window.__perf6x = {
      longtasks: [], idles: [], enResource: null, packAt: null, enAt: null,
      dclAt: null, langAtDcl: null, langAtPack: null, actionAt: null, alreadyEnAtClick: null,
    };

    // 记录所有 longtask；buffered 能拿到 addInitScript 之前的早期任务。
    try {
      new PerformanceObserver(list => {
        for(const entry of list.getEntries()) perf.longtasks.push({ start: entry.startTime, duration: entry.duration });
      }).observe({ type: 'longtask', buffered: true });
    } catch(_) {}

    try {
      new PerformanceObserver(list => {
        for(const entry of list.getEntries()){
          if(entry.name.includes('en-US.bundle.js')){
            perf.enResource = {
              start: entry.startTime, duration: entry.duration, end: entry.startTime + entry.duration,
              transferSize: entry.transferSize, decodedBodySize: entry.decodedBodySize,
            };
          }
        }
      }).observe({ type: 'resource', buffered: true });
    } catch(_) {}

    // requestIdleCallback 包一层：区分「何时调度」「何时真正执行」「回调自身多久」。
    const originalRic = window.requestIdleCallback;
    if(originalRic){
      window.requestIdleCallback = function(callback, options){
        const item = { scheduled: performance.now(), start: null, end: null };
        perf.idles.push(item);
        return originalRic.call(window, deadline => {
          item.start = performance.now();
          try { return callback(deadline); }
          finally { item.end = performance.now(); }
        }, options);
      };
    }

    const poll = setInterval(() => {
      if(perf.dclAt == null && (document.readyState === 'interactive' || document.readyState === 'complete')){
        perf.dclAt = performance.now();
        perf.langAtDcl = window.I18N ? window.I18N.getLang() : null;
      }
      if(window.I18N && window.I18N.hasPack && window.I18N.hasPack('en-US') && perf.packAt == null){
        perf.packAt = performance.now();
        perf.langAtPack = window.I18N.getLang();
      }
      if(window.I18N && window.I18N.getLang && window.I18N.getLang() === 'en-US' && perf.enAt == null){
        perf.enAt = performance.now();
      }
      if(perf.dclAt != null && perf.packAt != null && perf.enAt != null) clearInterval(poll);
    }, 5);
  }, { enStored });

  await page.goto(`http://127.0.0.1:${PORT}/index.html`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => window.__perf6x && window.__perf6x.dclAt != null, null, { timeout: 30000 });

  let actionAt = null;
  let alreadyEnAtClick = null;
  if(enStored){
    alreadyEnAtClick = await page.evaluate(() => window.I18N.getLang() === 'en-US');
    if(!alreadyEnAtClick){
      await page.evaluate(() => window.openApp('settings'));
      await page.waitForSelector('#settings-app.active', { timeout: 10000 });
      await page.evaluate(() => {
        window.__perf6x.actionAt = performance.now();
        const radio = document.querySelector('input[name="set-lang"][value="en-US"]');
        if(radio) radio.addEventListener('change', () => { window.__perf6x.actionAt = performance.now(); }, { capture: true });
      });
      // 如果自动预取先完成，check() 会因已选中而不触发 change；actionAt 仍保留点击前时间。
      await page.locator('input[name="set-lang"][value="en-US"]').check({ timeout: 10000 }).catch(() => {});
      actionAt = await page.evaluate(() => window.__perf6x.actionAt);
      await page.waitForFunction(() => window.I18N.getLang() === 'en-US', null, { timeout: 20000 }).catch(() => {});
    }
  }

  // 留足时间让 idle 预取、脚本求值和 longtask 结束。
  await page.waitForTimeout(2500);
  const data = await page.evaluate(() => {
    const perf = window.__perf6x;
    const longest = perf.longtasks.slice().sort((a, b) => b.duration - a.duration)[0] || null;
    const idle = perf.idles[0] || null;
    return {
      dclAt: perf.dclAt,
      langAtDcl: perf.langAtDcl,
      idleScheduled: idle ? idle.scheduled : null,
      idleStart: idle ? idle.start : null,
      idleEnd: idle ? idle.end : null,
      idleCallbackMs: idle && idle.start != null && idle.end != null ? idle.end - idle.start : null,
      idleWaitMs: idle && idle.start != null ? idle.start - idle.scheduled : null,
      prefetchActiveMs: perf.packAt != null && idle && idle.start != null ? perf.packAt - idle.start : null,
      enResource: perf.enResource,
      packAt: perf.packAt,
      enAt: perf.enAt,
      langAtPack: perf.langAtPack,
      actionAt: perf.actionAt,
      actionToEnMs: perf.actionAt != null && perf.enAt != null ? Math.max(0, perf.enAt - perf.actionAt) : null,
      longest,
      longtasks: perf.longtasks,
      lang: window.I18N.getLang(),
      hasEn: window.I18N.hasPack('en-US'),
    };
  });
  data.enStored = enStored;
  data.alreadyEnAtClick = alreadyEnAtClick;
  data.enRequests = enRequests.length;
  data.pageErrors = pageErrors;
  data.run = index;
  await context.close();
  return data;
}

function median(values){
  const nums = values.filter(v => typeof v === 'number' && Number.isFinite(v) && v >= 0).sort((a, b) => a - b);
  return nums.length ? Math.round(nums[Math.floor(nums.length / 2)]) : null;
}
function maxOf(values){
  const nums = values.filter(v => typeof v === 'number' && Number.isFinite(v));
  return nums.length ? Math.round(Math.max(...nums)) : null;
}

(async () => {
  const server = await serve();
  const browser = await chromium.launch({ headless: true, executablePath: findChromium(), args: ['--disable-gpu'] });
  const baseRuns = [];
  const prefRuns = [];
  try {
    // 预热一轮，降低首次读盘/字体缓存对 DCL 的影响；预热数据不计入中位数。
    await runOnce(browser, false, 0);
    await runOnce(browser, true, 0);
    for(let i = 1; i <= RUNS; i++){
      // 交替执行，避免服务器/系统缓存只偏向其中一种场景。
      baseRuns.push(await runOnce(browser, false, i));
      prefRuns.push(await runOnce(browser, true, i));
    }
  } finally {
    await browser.close();
    server.close();
  }

  const prefLongTasks = prefRuns.map(r => r.longest ? r.longest.duration : 0);
  const baseDcl = median(baseRuns.map(r => r.dclAt));
  const prefDcl = median(prefRuns.map(r => r.dclAt));
  const dclDelta = baseDcl != null && prefDcl != null ? Math.round(prefDcl - baseDcl) : null;
  const summary = {
    cpuThrottle: `${CPU_RATE}×`,
    network: IS_4G ? '4G: 4Mbps down / 3Mbps up / RTT 20ms' : 'local, no network throttle',
    baseDclMs: baseDcl,
    prefDclMs: prefDcl,
    dclDeltaMs: dclDelta,
    idleWaitMs: median(prefRuns.map(r => r.idleWaitMs)),
    idleCallbackMs: median(prefRuns.map(r => r.idleCallbackMs)),
    prefetchActiveMs: median(prefRuns.map(r => r.prefetchActiveMs)),
    enDurationMs: median(prefRuns.map(r => r.enResource && r.enResource.duration)),
    enTransferBytes: median(prefRuns.map(r => r.enResource && r.enResource.transferSize)),
    enDecodedBytes: median(prefRuns.map(r => r.enResource && r.enResource.decodedBodySize)),
    longestLongTaskMs: maxOf(prefLongTasks),
    longestLongTaskMedianMs: median(prefLongTasks),
    actionToEnMs: median(prefRuns.map(r => r.actionToEnMs)),
    blockBudgetMs: BLOCK_BUDGET_MS,
    blockPass: dclDelta != null ? dclDelta <= BLOCK_BUDGET_MS : null,
  };

  const payload = {
    cpuThrottle: `${CPU_RATE}×`,
    network: IS_4G ? 'local static server, Brotli q11, 4G: 4Mbps down / 3Mbps up / RTT 20ms' : 'local static server, Brotli q11, no network throttle',
    runs: { base: baseRuns, pref: prefRuns },
    summary,
  };
  console.log(JSON.stringify(payload, null, 2));

  // 供脚本/CI 读取的证据文件；dist 被 gitignore，tmp 不污染仓库。
  const out = path.join(os.tmpdir(), 'perf-en-prefetch-6x.json');
  fs.writeFileSync(out, JSON.stringify(payload, null, 2));
  if(summary.blockPass === false){
    console.error(`[perf-en-prefetch-6x] 预取使首屏 DCL 增加 ${dclDelta}ms，超过 ${BLOCK_BUDGET_MS}ms 预算`);
    process.exitCode = 2;
  }
})().catch(error => { console.error(error); process.exit(1); });
