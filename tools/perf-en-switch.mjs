/* global performance */
/* ===== 英文译包懒加载切换测量（v0.9.39）=====
 * 在 dist 产物上模拟 Fast 4G（4Mbps 下行 / 3Mbps 上行 / RTT 20ms），跑 3 次全新上下文：
 *   1. 中文首屏不请求英文包；
 *   2. 从设置点「English」到 I18N.getLang() 变为 en-US 的耗时；
 *   3. 英文单包的网络传输字节与资源 timing。
 * 静态服务对 JS 做 Brotli q11，贴近线上压缩；禁用缓存与 Service Worker，避免二次命中。
 * 用法：node tools/perf-en-switch.mjs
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
const PORT = Number(process.env.PERF_PORT || 4192);
const VERSION = fs.readFileSync(path.join(ROOT, 'VERSION'), 'utf8').trim();
const RUNS = 3;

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
  await cdp.send('Network.emulateNetworkConditions', {
    offline: false,
    latency: 20,
    downloadThroughput: 4 * 1024 * 1024 / 8,
    uploadThroughput: 3 * 1024 * 1024 / 8,
    connectionType: 'cellular4g',
  });

  await page.goto(`http://127.0.0.1:${PORT}/index.html`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine, null, { timeout: 60000 });
  // 等首屏 load 完成再切语言：真实玩家通常先看到主屏，不会在首屏图片还在下载时点设置。
  // 这也避免把首屏资源竞争算进切换耗时。
  await page.waitForLoadState('load', { timeout: 60000 }).catch(() => {});
  await page.waitForTimeout(400);
  const before = await page.evaluate(() => ({
    lang: window.I18N.getLang(),
    hasEn: window.I18N.hasPack('en-US'),
  }));
  if(before.lang !== 'zh-CN' || before.hasEn) throw new Error('首屏不是纯中文：' + JSON.stringify(before));
  if(enRequests.length) throw new Error('首屏提前请求了英文包');

  await page.evaluate(() => window.openApp('settings'));
  await page.waitForFunction(() => document.querySelector('#settings-app.active'));
  // 从真实的 change 事件起算，避免把 Playwright 的点击前检查算进用户等待。
  await page.evaluate(() => {
    const radio = document.querySelector('input[name="set-lang"][value="en-US"]');
    radio.addEventListener('change', () => { window.__switchStart = performance.now(); }, { capture: true });
    window.addEventListener('i18nchange', () => { window.__switchEnd = performance.now(); }, { once: true });
  });
  await page.locator('input[name="set-lang"][value="en-US"]').check();
  await page.waitForFunction(() => window.I18N.getLang() === 'en-US', null, { timeout: 30000 });
  const data = await page.evaluate(() => {
    const entry = performance.getEntriesByType('resource').find(e => /en-US\.bundle\.js/.test(e.name)) || {};
    return {
      switchMs: Math.round((window.__switchEnd || performance.now()) - window.__switchStart),
      lang: window.I18N.getLang(),
      enEntries: performance.getEntriesByType('resource').filter(e => /en-US\.bundle\.js/.test(e.name)).length,
      enTransfer: entry.transferSize || 0,
      enEncoded: entry.encodedBodySize || 0,
      enDecoded: entry.decodedBodySize || 0,
      enDuration: Math.round(entry.duration || 0),
    };
  });
  data.requests = enRequests.length;
  data.pageErrors = pageErrors;
  data.run = index;
  await context.close();
  return data;
}

(async () => {
  const server = await serve();
  const browser = await chromium.launch({ headless: true, executablePath: findChromium(), args: ['--disable-gpu'] });
  const runs = [];
  try {
    for(let i = 1; i <= RUNS; i++) runs.push(await runOnce(browser, i));
  } finally {
    await browser.close();
    server.close();
  }
  const median = key => {
    const values = runs.map(r => r[key]).filter(v => typeof v === 'number' && v > 0).sort((a, b) => a - b);
    return values.length ? values[Math.floor(values.length / 2)] : null;
  };
  console.log(JSON.stringify({
    network: 'Fast 4G: 4Mbps down / 3Mbps up / RTT 20ms',
    viewport: '390x844',
    runs,
    median: {
      switchMs: median('switchMs'),
      enTransfer: median('enTransfer'),
      enEncoded: median('enEncoded'),
      enDecoded: median('enDecoded'),
      enDuration: median('enDuration'),
    },
  }, null, 2));
})().catch(error => { console.error(error); process.exit(1); });
