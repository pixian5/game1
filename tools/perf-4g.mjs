/* global performance, PerformanceObserver */
/* ===== 4G 首屏测量（v0.9.36）=====
 * 用途：在 dist 产物上模拟 Fast 4G，跑 3 次全新上下文，记录 FCP、可交互、bundle 传输字节。
 * 说明：
 * - 静态服务对 HTML/JS/CSS 做 Brotli q11，模拟线上压缩后的传输体积；
 * - 4G 参数采用 Fast 4G：下行 4Mbps、上行 3Mbps、RTT 20ms；
 * - 「可交互」定义为 window.__neonTest.engine 就绪且 #lock-screen.active 可点；
 * - 每次使用全新 context 且禁用缓存，避免 Service Worker/缓存污染。
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// 本机 Playwright 内核不在 /opt 预装目录；未显式指定时回落到用户缓存目录。
process.env.PLAYWRIGHT_BROWSERS_PATH = process.env.PLAYWRIGHT_BROWSERS_PATH || path.join(os.homedir(), '.cache', 'ms-playwright');

// Playwright 可能指向 /opt 预装目录；显式找本机可执行文件，避免版本不匹配。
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
const ROOT = path.join(__dirname, '..', 'dist');
const PORT = Number(process.env.PERF_PORT || 4191);
const VERSION = fs.readFileSync(path.join(ROOT, 'VERSION'), 'utf8').trim();
const RUNS = 3;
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
      if(requestPath === '/api/health'){
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ service: 'neon-static', mode: 'static', version: VERSION }));
        return;
      }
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

async function runOnce(browser, index){
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true,
  });
  const page = await context.newPage();
  await page.addInitScript(() => {
    window.__perfMarks = { fcp: null, interactive: null };
    try {
      new window.PerformanceObserver(list => {
        for(const entry of list.getEntries()){
          if(entry.name === 'first-contentful-paint' && window.__perfMarks.fcp == null){
            window.__perfMarks.fcp = entry.startTime;
          }
        }
      }).observe({ type: 'paint', buffered: true });
    } catch(e) {}
    const timer = setInterval(() => {
      if(window.__perfMarks.interactive != null) return;
      if(window.__neonTest && window.__neonTest.engine && document.querySelector('#lock-screen.active')){
        window.__perfMarks.interactive = window.performance.now();
        clearInterval(timer);
      }
    }, 10);
  });
  const cdp = await context.newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
  await cdp.send('Network.emulateNetworkConditions', {
    offline: false,
    latency: 20,
    downloadThroughput: 4 * 1024 * 1024 / 8, // 4 Mbps
    uploadThroughput: 3 * 1024 * 1024 / 8,   // 3 Mbps
    connectionType: 'cellular4g',
  });
  const started = Date.now();
  await page.goto(`http://127.0.0.1:${PORT}/index.html`, { waitUntil: 'commit', timeout: 60000 });
  await page.waitForFunction(() => window.__perfMarks && window.__perfMarks.interactive != null, null, { timeout: 60000 });
  await page.waitForTimeout(300); // 等 paint/resource timing 落盘
  const data = await page.evaluate(() => {
    const paint = window.performance.getEntriesByType('paint').find(e => e.name === 'first-contentful-paint');
    const nav = window.performance.getEntriesByType('navigation')[0] || {};
    const bundle = window.performance.getEntriesByType('resource').find(e => /\/bundle\.js(\?|$)/.test(e.name)) || {};
    return {
      fcp: paint ? Math.round(paint.startTime) : null,
      interactive: Math.round(window.__perfMarks.interactive),
      domContentLoaded: Math.round(nav.domContentLoadedEventEnd || 0),
      load: Math.round(nav.loadEventEnd || 0),
      bundleTransfer: bundle.transferSize || 0,
      bundleEncoded: bundle.encodedBodySize || 0,
      bundleDecoded: bundle.decodedBodySize || 0,
      bundleDuration: Math.round(bundle.duration || 0),
    };
  });
  data.wall = Date.now() - started;
  data.run = index;
  await context.close();
  return data;
}

(async () => {
  const server = await serve();
  const browser = await chromium.launch({ headless: true, executablePath: findChromium(), args: ['--disable-gpu'] });
  const runs = [];
  try{
    for(let i = 1; i <= RUNS; i++) runs.push(await runOnce(browser, i));
  } finally {
    await browser.close();
    server.close();
  }
  const median = key => {
    const values = runs.map(r => r[key]).filter(v => typeof v === 'number' && v > 0).sort((a, b) => a - b);
    return values.length ? values[Math.floor(values.length / 2)] : null;
  };
  const result = {
    network: 'Fast 4G: 4Mbps down / 3Mbps up / RTT 20ms',
    viewport: '390x844',
    runs,
    median: {
      fcp: median('fcp'), interactive: median('interactive'),
      bundleTransfer: median('bundleTransfer'), bundleDecoded: median('bundleDecoded'),
    },
  };
  console.log(JSON.stringify(result, null, 2));
})().catch(error => { console.error(error); process.exit(1); });
