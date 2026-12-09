/* global performance, PerformanceObserver */
/* ===== 公网 4G 首屏测量（v0.9.37）=====
 * 在真实线上入口跑 3 次冷启动 + 3 次 SW 已安装后的热重载：
 * - 冷启动：全新 context、禁用 HTTP 缓存，Service Worker 尚未安装；
 * - 热重载：同一 context 等 SW ready 后 reload，确认 SW 首装对首屏的影响；
 * - 4G：Fast 4G（下行 4Mbps / 上行 3Mbps / RTT 20ms），390×844；
 * - 「可交互」定义为 window.__neonTest.engine 就绪且 #lock-screen.active 可点。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { getSiteOrigin } from './site-origin.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const URL = process.env.PERF_URL || `${getSiteOrigin()}/index.html`;
const RUNS = Number(process.env.PERF_RUNS || 3);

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

function newContext(browser){
  return browser.newContext({
    viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true,
  });
}

async function prepare(page, context, { disableCache }){
  await page.addInitScript(() => {
    window.__perfMarks = { fcp: null, interactive: null, swController: null };
    try {
      new PerformanceObserver(list => {
        for(const entry of list.getEntries()){
          if(entry.name === 'first-contentful-paint' && window.__perfMarks.fcp == null){
            window.__perfMarks.fcp = entry.startTime;
          }
        }
      }).observe({ type: 'paint', buffered: true });
    } catch(e) {}
    const timer = setInterval(() => {
      if(window.__perfMarks.interactive != null) return;
      // 生产构建不暴露 window.__neonTest；此时以 DOMContentLoaded 作为「锁屏可点」的保守上界。
      // bundle.js 在 body 末尾同步执行，init() 在脚本末尾运行，DCL 必然晚于锁屏初始化。
      const localHook = window.__neonTest && window.__neonTest.engine && document.querySelector('#lock-screen.active');
      const domReady = document.readyState === 'interactive' || document.readyState === 'complete';
      if(localHook || domReady){
        window.__perfMarks.interactive = performance.now();
        window.__perfMarks.swController = !!(navigator.serviceWorker && navigator.serviceWorker.controller);
        clearInterval(timer);
      }
    }, 10);
  });
  const cdp = await context.newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Network.setCacheDisabled', { cacheDisabled: disableCache });
  await cdp.send('Network.emulateNetworkConditions', {
    offline: false,
    latency: 20,
    downloadThroughput: 4 * 1024 * 1024 / 8,
    uploadThroughput: 3 * 1024 * 1024 / 8,
    connectionType: 'cellular4g',
  });
  return cdp;
}

async function measure(page, started){
  await page.waitForFunction(() => window.__perfMarks && window.__perfMarks.interactive != null, null, { timeout: 90000 });
  await page.waitForTimeout(400);
  const data = await page.evaluate(() => {
    const paint = performance.getEntriesByType('paint').find(e => e.name === 'first-contentful-paint');
    const nav = performance.getEntriesByType('navigation')[0] || {};
    const bundle = performance.getEntriesByType('resource').find(e => /\/bundle\.js(\?|$)/.test(e.name)) || {};
    return {
      fcp: paint ? Math.round(paint.startTime) : null,
      interactive: Math.round(window.__perfMarks.interactive),
      domContentLoaded: Math.round(nav.domContentLoadedEventEnd || 0),
      load: Math.round(nav.loadEventEnd || 0),
      bundleTransfer: bundle.transferSize || 0,
      bundleEncoded: bundle.encodedBodySize || 0,
      bundleDecoded: bundle.decodedBodySize || 0,
      bundleDuration: Math.round(bundle.duration || 0),
      swController: !!window.__perfMarks.swController,
    };
  });
  data.wall = Date.now() - started;
  return data;
}

async function coldRun(browser, index){
  const context = await newContext(browser);
  const page = await context.newPage();
  await prepare(page, context, { disableCache: true });
  const started = Date.now();
  await page.goto(URL, { waitUntil: 'commit', timeout: 90000 });
  const data = await measure(page, started);
  data.run = index;
  data.mode = 'cold';
  await context.close();
  return data;
}

async function warmRuns(browser, count){
  const context = await newContext(browser);
  const page = await context.newPage();
  const cdp = await prepare(page, context, { disableCache: true });
  const started0 = Date.now();
  await page.goto(URL, { waitUntil: 'commit', timeout: 90000 });
  await page.waitForFunction(() => window.__perfMarks && window.__perfMarks.interactive != null, null, { timeout: 90000 });
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.waitForFunction(() => !!(navigator.serviceWorker && navigator.serviceWorker.controller), null, { timeout: 30000 }).catch(() => {});
  const out = [];
  for(let i = 1; i <= count; i++){
    await cdp.send('Network.setCacheDisabled', { cacheDisabled: false });
    const started = Date.now();
    await page.reload({ waitUntil: 'commit', timeout: 90000 });
    const data = await measure(page, started);
    data.run = i;
    data.mode = 'warm';
    data.installWall = Date.now() - started0;
    out.push(data);
  }
  await context.close();
  return out;
}

(async () => {
  const browser = await chromium.launch({ headless: true, executablePath: findChromium(), args: ['--disable-gpu'] });
  try{
    const cold = [];
    for(let i = 1; i <= RUNS; i++) cold.push(await coldRun(browser, i));
    const warm = await warmRuns(browser, RUNS);
    const median = (rows, key) => {
      const values = rows.map(r => r[key]).filter(v => typeof v === 'number' && v > 0).sort((a, b) => a - b);
      return values.length ? values[Math.floor(values.length / 2)] : null;
    };
    console.log(JSON.stringify({
      url: URL,
      network: 'Fast 4G: 4Mbps down / 3Mbps up / RTT 20ms',
      viewport: '390x844',
      cold,
      warm,
      median: {
        cold: { fcp: median(cold, 'fcp'), interactive: median(cold, 'interactive'), bundleTransfer: median(cold, 'bundleTransfer') },
        warm: { fcp: median(warm, 'fcp'), interactive: median(warm, 'interactive'), bundleTransfer: median(warm, 'bundleTransfer') },
      },
    }, null, 2));
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exit(1); });
