/* global performance */
/* ===== v0.9.55 硬门：冷启读档 P95 ≤ 800ms =====
 * 口径与 0.9.54 量化一致：
 *   - dist 产物、320×568、无头 Chromium、serviceWorkers=block；
 *   - 3 轮 × 10 个全新 browser context（空 HTTP 缓存）；
 *   - page.goto 后等到 engine.state.day===15（fixture 存档），计时含导航与 init 内 continueGame()；
 *   - 每轮取 P95（最近秩），3 轮最差值为门禁值。
 * 退出码 0 绿、1 红；失败时打印每个样本，便于定位。
 */
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { ROOT, startDistServer, launchBrowser, makeSaveContainer, seedContext, p95, closeAll } from './lib/perf-gate-harness.mjs';
import { checkFirstScreenBudget, printFirstScreenBudget } from './lib/first-screen-budget.mjs';

// v0.9.58：冷启测试前先锁首屏体积/请求数，任何超限直接失败，避免只测速度不锁预算。
const budget = checkFirstScreenBudget();
printFirstScreenBudget(budget);
if(!budget.pass) process.exit(1);

// v0.9.59：SW 更新一致性。正常路径校验 cache index/bundle 同版本；--selftest 额外注入旧 bundle，
// 检查必须抓到（抓不到或正常路径失败都让 gate 直接红）。
const swCheck = spawnSync(process.execPath, ['tools/sw-update-check.mjs', '--selftest'], {
  cwd: ROOT, encoding: 'utf8', timeout: 120000,
});
console.log(swCheck.stdout.trim());
if(swCheck.status !== 0){
  console.error(swCheck.stderr.trim());
  console.error('[SW 更新门] FAIL：正常路径未通过，或旧 bundle 负例未被识别');
  process.exit(1);
}
console.log('[SW 更新门] PASS：cache index/bundle 同版本，旧 bundle 负例被识别');

const THRESHOLD = 800;
const ROUNDS = 3;
const SAMPLES = 10;
const OUT = path.join(ROOT, 'qa-shots', 'perf-gate-0955', 'cold-load.json');
const { server, baseUrl } = await startDistServer();
const browser = await launchBrowser();
const container = makeSaveContainer(true, 15);
const results = [];

try {
  for(let round = 1; round <= ROUNDS; round++){
    const samples = [];
    for(let i = 0; i < SAMPLES; i++){
      const context = await browser.newContext({
        viewport: { width: 320, height: 568 },
        deviceScaleFactor: 1,
        isMobile: true,
        hasTouch: true,
        serviceWorkers: 'block',
      });
      await seedContext(context, container);
      const page = await context.newPage();
      await page.goto(baseUrl + '/index.html', { waitUntil: 'commit', timeout: 60000 });
      // 在页面内记录「导航开始 → 读档状态就绪」的时间，避免把 Playwright 的进程/IPC 开销算进产品指标。
      await page.waitForFunction(() => {
        if(window.__neonTest && window.__neonTest.engine && window.__neonTest.engine.state.day === 15){
          window.__coldReadyAt = performance.now();
          return true;
        }
        return false;
      }, null, { timeout: 60000, polling: 10 });
      samples.push(await page.evaluate(() => window.__coldReadyAt));
      await context.close();
    }
    results.push({ round, samples, p95: p95(samples), mean: samples.reduce((a, b) => a + b, 0) / samples.length });
  }
} finally {
  await closeAll(browser, server);
}

const all = results.flatMap(r => r.samples);
const worst = Math.max(...results.map(r => r.p95));
const mergedP95 = p95(all);
const report = {
  version: 0.955,
  thresholdMs: THRESHOLD,
  rounds: results,
  allSamples: all,
  mergedP95,
  worstRoundP95: worst,
  pass: worst <= THRESHOLD,
};
fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, JSON.stringify(report, null, 2) + '\n');
for(const r of results){
  console.log(`  第 ${r.round} 轮：P95 ${r.p95.toFixed(1)}ms，均值 ${r.mean.toFixed(1)}ms，样本 [${r.samples.join(', ')}]`);
}
console.log(`[性能门] 冷启读档 P95=${worst.toFixed(1)}ms（阈值 ${THRESHOLD}ms，30 样本合并 P95=${mergedP95.toFixed(1)}ms）${report.pass ? ' PASS' : ' FAIL'}`);
if(!report.pass) process.exitCode = 1;
