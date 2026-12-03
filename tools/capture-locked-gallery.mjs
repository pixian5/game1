/* ===== v0.9.55：图鉴未解锁态两视口截图与问题计数 =====
 * 17 张全未解锁（fresh 派生存档），320×568 与 390×844 各截一张；
 * 问题定义：横向溢出、头部遮挡、卡片自身溢出、剪影缺失、解锁条件缺失、页面脚本错误。
 * 退出码 0 表示问题数 0；1 表示至少一项问题。
 */
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, startDistServer, launchBrowser, makeSaveContainer, seedContext, gotoAndOpen, closeAll } from './lib/perf-gate-harness.mjs';

const OUT_DIR = path.join(ROOT, 'qa-shots', 'locked-gallery-0955');
fs.mkdirSync(OUT_DIR, { recursive: true });
const viewports = [
  { id: '320x568', width: 320, height: 568 },
  { id: '390x844', width: 390, height: 844 },
];
const { server, baseUrl } = await startDistServer();
const browser = await launchBrowser();
const report = [];

try {
  for(const viewport of viewports){
    const context = await browser.newContext({
      viewport: { width: viewport.width, height: viewport.height },
      deviceScaleFactor: 2,
      isMobile: true,
      hasTouch: true,
      serviceWorkers: 'block',
    });
    await seedContext(context, makeSaveContainer(false));
    const page = await context.newPage();
    const pageErrors = [];
    page.on('pageerror', error => pageErrors.push(String(error && error.message || error)));
    await gotoAndOpen(page, baseUrl, 'endings');
    // 截图模式：隐藏通知与 toast，避免遮挡第一行卡片；不影响布局与问题计数。
    await page.addStyleTag({ content: '#toast, #notif-stack, .egg-notif, .ach-notif { display: none !important; }' });
    await page.waitForTimeout(150);
    const data = await page.evaluate(() => {
      const content = document.getElementById('endings-content');
      content.scrollTop = 0;
      const area = content.getBoundingClientRect();
      const header = document.querySelector('#endings-app .app-header');
      const headerRect = header ? header.getBoundingClientRect() : null;
      const cards = [...content.querySelectorAll('.ending-card')];
      const unseen = cards.filter(card => card.classList.contains('unseen'));
      const issues = [];
      if(document.documentElement.scrollWidth > window.innerWidth + 1) issues.push('document-horizontal-overflow');
      if(content.scrollWidth > content.clientWidth + 1) issues.push('content-horizontal-overflow');
      if(headerRect && headerRect.bottom > area.top + 1) issues.push('header-overlaps-content');
      if(unseen.some(card => !card.querySelector('.ending-card-silhouette'))) issues.push('silhouette-missing');
      if(unseen.some(card => !card.querySelector('.ending-card-unlock'))) issues.push('unlock-condition-missing');
      cards.forEach((card, index) => {
        const rect = card.getBoundingClientRect();
        if(rect.left < area.left - 1 || rect.right > area.right + 1) issues.push(`card-${index}-horizontal-overflow`);
        if(card.scrollWidth > card.clientWidth + 1) issues.push(`card-${index}-content-overflow`);
      });
      return {
        unseenCards: unseen.length,
        totalCards: cards.length,
        issues,
        contentScrollHeight: content.scrollHeight,
        contentClientHeight: content.clientHeight,
      };
    });
    const file = path.join(OUT_DIR, `${viewport.id}-locked.png`);
    await page.screenshot({ path: file });
    report.push({
      viewport: viewport.id,
      ...data,
      pageErrors,
      issueCount: data.issues.length + pageErrors.length,
      screenshot: path.relative(ROOT, file),
    });
    await context.close();
  }
} finally {
  await closeAll(browser, server);
}

fs.writeFileSync(path.join(OUT_DIR, 'report.json'), JSON.stringify(report, null, 2) + '\n');
let totalIssues = 0;
for(const item of report){
  totalIssues += item.issueCount;
  console.log(`  ${item.viewport}：未解锁 ${item.unseenCards}/${item.totalCards} 张，问题 ${item.issueCount}，截图 ${item.screenshot}`);
  if(item.issueCount) console.log('    ' + [...item.issues, ...item.pageErrors].join(', '));
}
console.log(`[截图] 两视口问题合计 ${totalIssues}${totalIssues === 0 ? ' PASS' : ' FAIL'}`);
if(totalIssues !== 0) process.exitCode = 1;
