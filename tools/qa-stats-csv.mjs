/* global TextDecoder */
/* 0.9.56 统计 CSV 导出验收：
 * - 320×568 / 390×844 各导出一次，按钮不压内容、无横向溢出；
 * - CSV 首行固定表头、UTF-8 BOM、中文可解码、17 条结局；
 * - 只用 Node 内置模块 + 仓库已有 Playwright。
 */
import fs from 'node:fs';
import path from 'node:path';
import { startDistServer, launchBrowser, makeSaveContainer, seedContext, gotoAndOpen, closeAll, ROOT, ENDING_IDS } from './lib/perf-gate-harness.mjs';

const OUT = path.join(ROOT, 'qa-shots/stats-csv-0956');
fs.mkdirSync(OUT, { recursive: true });
const HEADER = '结局,时间,选择路径,次数';
const results = [];

function decodeCsv(buffer){
  return new TextDecoder('utf-8', { fatal: true }).decode(buffer);
}

function checkCsv(buffer){
  const issues = [];
  const bytes = Buffer.from(buffer);
  if(bytes[0] !== 0xEF || bytes[1] !== 0xBB || bytes[2] !== 0xBF) issues.push('缺少 UTF-8 BOM');
  let text = '';
  try { text = decodeCsv(bytes); } catch(error) { issues.push('UTF-8 解码失败：' + error.message); }
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).filter(Boolean);
  if(lines[0] !== HEADER) issues.push('首行表头不符：' + lines[0]);
  if(lines.length !== 18) issues.push(`数据行数 ${lines.length - 1}，应为 17`);
  if(!text.includes('未完的画作')) issues.push('缺少已解锁结局中文名');
  if(/\uFFFD/.test(text)) issues.push('存在替换字符（乱码）');
  const first = lines.find(line => line.startsWith('未完的画作,')) || '';
  if(!first) issues.push('缺少 shenyan_good 行');
  else if(!first.endsWith(',2')) issues.push('shenyan_good 次数不是 2：' + first);
  return { issues, lines, first };
}

const { server, baseUrl } = await startDistServer();
const browser = await launchBrowser();
try {
  for(const vp of [{name:'320x568', width:320, height:568}, {name:'390x844', width:390, height:844}]){
    const context = await browser.newContext({
      viewport: { width: vp.width, height: vp.height },
      deviceScaleFactor: 2,
      isMobile: true,
      hasTouch: true,
      serviceWorkers: 'block',
      acceptDownloads: true,
    });
    const container = makeSaveContainer(true, 12);
    // 固定一个已知次数：沈砚之 GOOD 落屏 2 次，其余各 1 次。
    container.slot1.state.endingGalleryCounts = {};
    ENDING_IDS.forEach(id => { container.slot1.state.endingGalleryCounts[id] = id === 'shenyan_good' ? 2 : 1; });
    await seedContext(context, container);
    const page = await context.newPage();
    const pageErrors = [];
    page.on('pageerror', error => pageErrors.push(String(error)));
    await gotoAndOpen(page, baseUrl, 'stats');
    await page.waitForSelector('#stats-export-csv', { timeout: 10000 });
    // 截图证据只留统计页，不把上线通知/成就弹层算进布局。
    await page.evaluate(() => {
      document.querySelectorAll('#toast,#notif-stack,.egg-notif,.ach-notif').forEach(el => { el.style.display = 'none'; });
    });

    const layout = await page.evaluate(() => {
      const button = document.querySelector('#stats-export-csv');
      const rect = button.getBoundingClientRect();
      const cards = [...document.querySelectorAll('#stats-content .aff-dim-card')].map(card => card.getBoundingClientRect());
      const overlap = cards.some(card => !(rect.right <= card.left || rect.left >= card.right || rect.bottom <= card.top || rect.top >= card.bottom));
      const content = document.querySelector('#stats-content');
      const doc = document.documentElement;
      return {
        button: { x: Math.round(rect.x), y: Math.round(rect.y), w: Math.round(rect.width), h: Math.round(rect.height) },
        overlap,
        docOverflow: Math.max(0, doc.scrollWidth - doc.clientWidth),
        contentOverflow: Math.max(0, content.scrollWidth - content.clientWidth),
        cards: cards.length,
        scrollHeight: content.scrollHeight,
        clientHeight: content.clientHeight,
      };
    });
    await page.screenshot({ path: path.join(OUT, `${vp.name}.png`), fullPage: true });

    const [download] = await Promise.all([
      page.waitForEvent('download', { timeout: 10000 }),
      page.click('#stats-export-csv'),
    ]);
    const stream = await download.createReadStream();
    const chunks = [];
    for await (const chunk of stream) chunks.push(chunk);
    const csv = Buffer.concat(chunks);
    const csvCheck = checkCsv(csv);

    const issues = [...pageErrors.map(e => 'pageerror: ' + e), ...csvCheck.issues];
    if(layout.overlap) issues.push('导出按钮与统计卡重叠');
    if(layout.docOverflow > 0) issues.push('document 横向溢出 ' + layout.docOverflow);
    if(layout.contentOverflow > 0) issues.push('stats-content 横向溢出 ' + layout.contentOverflow);
    results.push({ viewport: vp.name, layout, csv: { bytes: csv.length, first: csvCheck.first, lines: csvCheck.lines.slice(0, 3) }, issues, issueCount: issues.length });
    await context.close();
  }
} finally {
  await closeAll(browser, server);
}

const report = { createdAt: new Date().toISOString(), header: HEADER, results, totalIssues: results.reduce((n, r) => n + r.issueCount, 0) };
fs.writeFileSync(path.join(OUT, 'report.json'), JSON.stringify(report, null, 2));
for(const r of results){
  console.log(`${r.viewport}：按钮 ${r.layout.button.w}×${r.layout.button.h}，卡片 ${r.layout.cards} 张，重叠 ${r.layout.overlap ? '有' : '无'}，问题 ${r.issueCount}`);
  if(r.issues.length) r.issues.forEach(x => console.log('  - ' + x));
}
console.log(`[统计 CSV] 两视口问题合计 ${report.totalIssues}${report.totalIssues === 0 ? ' PASS' : ' FAIL'}`);
process.exit(report.totalIssues === 0 ? 0 : 1);
