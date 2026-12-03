/* ===== 0.9.57 慢网首屏门：3G Fast / 4G，各 3 轮冷启 =====
 * 口径：
 * - 只测 dist 产物；静态服务对 HTML/JS/CSS 做 Brotli q11，等价线上压缩链路；
 * - 每个样本全新 BrowserContext + setCacheDisabled(true) + serviceWorkers:'block'，不预热；
 * - 可交互 = window.__neonTest.engine 就绪且 #lock-screen 处于 active；
 * - 3G Fast：下行 1.6Mbps / 上行 750kbps / RTT 150ms；4G：4Mbps / 3Mbps / 20ms；
 * - 每档 3 轮 × 5 个冷启样本，P95 取 15 个样本的第 95 百分位（保守口径）。
 * 输出：qa-shots/perf-network-0957/network.json，并打印 P95。
 */
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, startDistServer, launchBrowser, makeSaveContainer, seedContext, closeAll } from './lib/perf-gate-harness.mjs';

const OUT = path.join(ROOT, process.env.PERF_OUT || 'qa-shots/perf-network-0957/network.json');
const ALLOW_SW = process.env.PERF_SW === 'allow';
const PROFILES = [
  { id: '3g-fast', label: '3G Fast', latency: 150, downMbps: 1.6, upMbps: 0.75, target: 4000 },
  { id: '4g', label: '4G', latency: 20, downMbps: 4, upMbps: 3, target: 1500 },
];
const ROUNDS = 3;
const PER_ROUND = 5;
const VIEWPORT = { width: 390, height: 844 };

function p95(values){
  const sorted = [...values].filter(v => Number.isFinite(v)).sort((a, b) => a - b);
  if(!sorted.length) return null;
  return sorted[Math.max(0, Math.ceil(sorted.length * 0.95) - 1)];
}
function median(values){
  const sorted = [...values].filter(v => Number.isFinite(v)).sort((a, b) => a - b);
  if(!sorted.length) return null;
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

async function oneRun(browser, baseUrl, profile, round, index){
  const context = await browser.newContext({
    viewport: VIEWPORT, deviceScaleFactor: 2, isMobile: true, hasTouch: true,
    serviceWorkers: ALLOW_SW ? 'allow' : 'block',
  });
  await seedContext(context, makeSaveContainer(true));
  const page = await context.newPage();
  await page.addInitScript(() => {
    window.__perfMarks = { fcp: null, interactive: null };
    try {
      new window.PerformanceObserver(list => {
        for(const entry of list.getEntries()){
          if(entry.name === 'first-contentful-paint' && window.__perfMarks.fcp == null) window.__perfMarks.fcp = entry.startTime;
        }
      }).observe({ type: 'paint', buffered: true });
    } catch(_) {}
    const timer = setInterval(() => {
      if(window.__perfMarks.interactive != null) return;
      if(window.__neonTest?.engine && document.querySelector('#lock-screen.active')){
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
    latency: profile.latency,
    downloadThroughput: profile.downMbps * 1024 * 1024 / 8,
    uploadThroughput: profile.upMbps * 1024 * 1024 / 8,
    connectionType: profile.id === '3g-fast' ? 'cellular3g' : 'cellular4g',
  });
  const started = Date.now();
  await page.goto(`${baseUrl}/index.html`, { waitUntil: 'commit', timeout: 60000 });
  await page.waitForFunction(() => window.__perfMarks?.interactive != null, null, { timeout: 60000 });
  await page.waitForTimeout(250);
  const data = await page.evaluate(() => {
    const entries = window.performance.getEntriesByType('resource');
    const pick = pattern => entries.find(e => pattern.test(e.name)) || {};
    const bundle = pick(/\/bundle\.js(\?|$)/);
    const index = pick(/\/index\.html(\?|$)/);
    const style = pick(/\/style\.css(\?|$)/);
    const nav = window.performance.getEntriesByType('navigation')[0] || {};
    const scripts = entries.filter(e => /\/chunks\//.test(e.name));
    return {
      fcp: Math.round(window.__perfMarks.fcp || 0),
      interactive: Math.round(window.__perfMarks.interactive),
      domContentLoaded: Math.round(nav.domContentLoadedEventEnd || 0),
      load: Math.round(nav.loadEventEnd || 0),
      bundleTransfer: bundle.transferSize || 0,
      bundleEncoded: bundle.encodedBodySize || 0,
      bundleDecoded: bundle.decodedBodySize || 0,
      indexTransfer: index.transferSize || 0,
      styleTransfer: style.transferSize || 0,
      initialScriptRequests: entries.filter(e => /\/bundle\.js(\?|$)/.test(e.name)).length,
      chunkRequestsBeforeInteractive: scripts.length,
      firstScreenEncoded: (bundle.encodedBodySize || 0) + (index.encodedBodySize || 0) + (style.encodedBodySize || 0),
      firstScreenResourceRequests: entries.length,
    };
  });
  data.round = round;
  data.run = index;
  data.wall = Date.now() - started;
  await context.close();
  return data;
}

const { server, baseUrl } = await startDistServer({ compress: true });
const browser = await launchBrowser();
const report = { version: fs.readFileSync(path.join(ROOT, 'VERSION'), 'utf8').trim(), viewport: VIEWPORT, rounds: ROUNDS, perRound: PER_ROUND, profiles: [], pass: true };
try {
  for(const profile of PROFILES){
    const samples = [];
    const rounds = [];
    for(let round = 1; round <= ROUNDS; round++){
      const batch = [];
      for(let i = 1; i <= PER_ROUND; i++) batch.push(await oneRun(browser, baseUrl, profile, round, i));
      samples.push(...batch);
      rounds.push({
        round,
        p95: p95(batch.map(x => x.interactive)),
        median: median(batch.map(x => x.interactive)),
        samples: batch.map(x => x.interactive),
      });
    }
    const interactive = samples.map(x => x.interactive);
    const result = {
      id: profile.id,
      label: profile.label,
      network: { latencyMs: profile.latency, downMbps: profile.downMbps, upMbps: profile.upMbps },
      targetP95: profile.target,
      runs: samples,
      rounds,
      p95: p95(interactive),
      median: median(interactive),
      min: Math.min(...interactive),
      max: Math.max(...interactive),
      fcpP95: p95(samples.map(x => x.fcp)),
      bundleTransferMedian: median(samples.map(x => x.bundleTransfer)),
      firstScreenEncodedMedian: median(samples.map(x => x.firstScreenEncoded)),
      initialScriptRequests: Math.max(...samples.map(x => x.initialScriptRequests)),
      chunkRequestsBeforeInteractive: Math.max(...samples.map(x => x.chunkRequestsBeforeInteractive)),
      firstScreenResourceRequests: Math.max(...samples.map(x => x.firstScreenResourceRequests)),
      pass: p95(interactive) <= profile.target,
    };
    if(!result.pass) report.pass = false;
    report.profiles.push(result);
  }
} finally {
  await closeAll(browser, server);
}
fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, JSON.stringify(report, null, 2) + '\n');
for(const r of report.profiles){
  console.log(`[${r.label}] P95 ${r.p95}ms（目标 ≤${r.targetP95}） median ${r.median}ms；bundle传输中位 ${(r.bundleTransferMedian/1024).toFixed(1)}KB；首屏编码 ${(r.firstScreenEncodedMedian/1024).toFixed(1)}KB；首屏脚本请求 ${r.initialScriptRequests}；首屏资源请求 ${r.firstScreenResourceRequests}`);
  console.log(`  各轮 P95：${r.rounds.map(x => x.p95).join(' / ')}ms；样本：${r.runs.map(x => x.interactive).join(', ')}`);
}
console.log(`[慢网门] ${report.pass ? 'PASS' : 'FAIL'}；报告 ${OUT}`);
if(!report.pass) process.exitCode = 1;
