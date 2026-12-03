/* ===== v0.9.55 硬门：320×568 图鉴首屏完整可见卡片 ≥ 4 =====
 * “完整可见”按卡片矩形的 top/bottom 都落在 #endings-content 的可视矩形内计算；
 * 同时测 17 张全解锁与 17 张全未解锁，取较小值作为门禁值，避免剪影/条件文案把首屏挤到 3 张。
 */
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, startDistServer, launchBrowser, makeSaveContainer, seedContext, gotoAndOpen, closeAll } from './lib/perf-gate-harness.mjs';

const THRESHOLD = 4;
const RUNS = 3;
const OUT = path.join(ROOT, 'qa-shots', 'perf-gate-0955', 'first-screen-cards.json');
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
      const data = await page.evaluate(() => {
        const content = document.getElementById('endings-content');
        content.scrollTop = 0;
        const area = content.getBoundingClientRect();
        const cards = [...content.querySelectorAll('.ending-card')];
        const fullyVisible = cards.filter(card => {
          const rect = card.getBoundingClientRect();
          return rect.top >= area.top - 1 && rect.bottom <= area.bottom + 1;
        });
        const unseen = cards.filter(card => card.classList.contains('unseen'));
        const invalidLocked = unseen.filter(card => !card.querySelector('.ending-card-silhouette') || !card.querySelector('.ending-card-unlock')).length;
        return {
          totalCards: cards.length,
          unseenCards: unseen.length,
          invalidLocked,
          fullyVisible: fullyVisible.length,
          contentTop: area.top,
          contentBottom: area.bottom,
        };
      });
      runs.push(data);
      await context.close();
    }
    results.push({
      mode: mode.id,
      runs,
      minFullyVisible: Math.min(...runs.map(run => run.fullyVisible)),
      unseenCards: runs[0].unseenCards,
      invalidLocked: Math.max(...runs.map(run => run.invalidLocked)),
    });
  }
} finally {
  await closeAll(browser, server);
}

const worst = results.reduce((min, item) => Math.min(min, item.minFullyVisible), Infinity);
const invalidLocked = results.reduce((max, item) => Math.max(max, item.invalidLocked), 0);
const lockedMode = results.find(item => item.mode === 'all-locked');
const pass = worst >= THRESHOLD && invalidLocked === 0 && lockedMode?.unseenCards === 17;
const report = {
  threshold: THRESHOLD,
  results,
  worstFullyVisible: worst,
  invalidLocked,
  pass,
};
fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, JSON.stringify(report, null, 2) + '\n');
for(const item of results){
  console.log(`  ${item.mode}：首屏完整可见 ${item.minFullyVisible} 张（三次 ${item.runs.map(run => run.fullyVisible).join('/')}），未解锁 ${item.unseenCards} 张 / 共 ${item.runs[0].totalCards} 张，缺剪影/条件 ${item.invalidLocked} 张`);
}
console.log(`[性能门] 320 首屏完整可见卡片 ${worst} 张（阈值 ≥${THRESHOLD}），未解锁卡缺剪影/条件 ${invalidLocked} 张，全未解锁 17 张 ${lockedMode?.unseenCards === 17 ? 'PASS' : 'FAIL'}`);
if(pass) console.log('[性能门] PASS'); else console.log('[性能门] FAIL');
if(!report.pass) process.exitCode = 1;
