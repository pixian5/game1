/* ===== v0.9.55 硬门：320 图鉴+统计滚动合计 ≤ 900px =====
 * 只测 dist 产物，320×568，图鉴与统计各 3 次；两个状态都测：
 *   - all-seen：17 张图鉴全解锁（与 0.9.54 量化同 seed，纵向最长的是已解锁描述）；
 *   - all-locked：17 张全未解锁（验证剪影 + 解锁条件文案没有把页面撑高）。
 * 每页取 3 次 maxScroll 的均值，再相加；两个状态取较大值作为门禁值。
 */
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, startDistServer, launchBrowser, makeSaveContainer, seedContext, gotoAndOpen, closeAll } from './lib/perf-gate-harness.mjs';

const THRESHOLD = 900;
const RUNS = 3;
const OUT = path.join(ROOT, 'qa-shots', 'perf-gate-0955', 'layout-320.json');
const { server, baseUrl } = await startDistServer();
const browser = await launchBrowser();
const modes = [
  { id: 'all-seen', allSeen: true },
  { id: 'all-locked', allSeen: false },
];
const results = [];


try {
  for(const mode of modes){
    const runs = [];
    for(let i = 0; i < RUNS; i++){
      const context = await browser.newContext({
        viewport: { width: 320, height: 568 },
        deviceScaleFactor: 2,
        isMobile: true,
        hasTouch: true,
        serviceWorkers: 'block',
      });
      await seedContext(context, makeSaveContainer(mode.allSeen));
      const page = await context.newPage();
      await gotoAndOpen(page, baseUrl, 'endings');
      const endings = await page.evaluate(() => {
        const el = document.getElementById('endings-content');
        return { scrollHeight: el.scrollHeight, clientHeight: el.clientHeight, maxScroll: el.scrollHeight - el.clientHeight };
      });
      await page.evaluate(() => { window.renderStats(); window.showScreen('stats'); });
      await page.waitForTimeout(60);
      const stats = await page.evaluate(() => {
        const el = document.getElementById('stats-content');
        return { scrollHeight: el.scrollHeight, clientHeight: el.clientHeight, maxScroll: el.scrollHeight - el.clientHeight };
      });
      const unseen = await page.evaluate(() => document.querySelectorAll('#endings-content .ending-card.unseen').length);
      runs.push({ endings, stats, unseen });
      await context.close();
    }
    const avg = key => runs.reduce((sum, run) => sum + run[key].maxScroll, 0) / runs.length;
    results.push({
      mode: mode.id,
      runs,
      avgEndingsMaxScroll: avg('endings'),
      avgStatsMaxScroll: avg('stats'),
      avgTotal: avg('endings') + avg('stats'),
    });
  }
} finally {
  await closeAll(browser, server);
}

const worst = results.reduce((max, item) => Math.max(max, item.avgTotal), 0);
const report = {
  thresholdPx: THRESHOLD,
  results,
  worstAvgTotal: worst,
  pass: worst <= THRESHOLD,
};
fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, JSON.stringify(report, null, 2) + '\n');
for(const item of results){
  console.log(`  ${item.mode}：图鉴 ${item.avgEndingsMaxScroll.toFixed(1)}px + 统计 ${item.avgStatsMaxScroll.toFixed(1)}px = ${item.avgTotal.toFixed(1)}px（未解锁卡片 ${item.runs[0].unseen} 张）`);
}
console.log(`[性能门] 320 图鉴+统计滚动合计 ${worst.toFixed(1)}px（阈值 ${THRESHOLD}px）${report.pass ? ' PASS' : ' FAIL'}`);
if(!report.pass) process.exitCode = 1;
