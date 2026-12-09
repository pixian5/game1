/* global AbortSignal, performance, getComputedStyle */
/* 0.9.56：公网首访冷启读档 P95。
 * 口径对齐本机 perf-gate-cold：
 * - 320×568，3 轮 ×10 个全新 browser context；
 * - 每个 context 预置同一份 day=15 存档；serviceWorkers=block、HTTP 缓存禁用；
 * - 计时用页面内 performance.now()，从导航开始到「锁屏继续按钮可见」；
 * - 生产页没有 __neonTest，用锁屏 UI 作为读档完成的可观测点；
 * - 超时单独计入 errors，绝不当样本；P95 取每轮最近秩，3 轮最差为门禁值。
 */
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { ROOT, makeSaveContainer } from './lib/perf-gate-harness.mjs';
import { getSiteOrigin } from './site-origin.mjs';

const BASE = (process.env.PUBLIC_BASE || getSiteOrigin()).replace(/\/$/, '');
const URL = BASE + '/index.html';
const OUT = path.join(ROOT, process.env.PERF_OUT || 'qa-shots/perf-public-0957');
const ROUNDS = Number(process.env.PERF_ROUNDS || 3);
const PER_ROUND = Number(process.env.PERF_SAMPLES || 10);
const THRESHOLD = Number(process.env.PERF_THRESHOLD || 800);
fs.mkdirSync(OUT, { recursive: true });

function findChromium(){
  const candidates = [process.env.PW_EXECUTABLE_PATH];
  const cache = path.join(process.env.HOME || '', '.cache', 'ms-playwright');
  if(fs.existsSync(cache)){
    fs.readdirSync(cache).filter(n => /^chromium(_headless_shell)?-\d+$/.test(n)).sort().reverse().forEach(n => {
      candidates.push(path.join(cache, n, 'chrome-headless-shell-linux64', 'chrome-headless-shell'));
      candidates.push(path.join(cache, n, 'chrome-linux64', 'chrome'));
    });
  }
  candidates.push('/usr/local/bin/chromium');
  return candidates.find(f => f && fs.existsSync(f));
}
function p95(values){
  const sorted = [...values].sort((a,b)=>a-b);
  return sorted[Math.max(0, Math.ceil(sorted.length * 0.95) - 1)];
}
function round1(n){ return Math.round(n * 10) / 10; }

async function getJson(url){
  try{
    const res = await fetch(url, { signal: AbortSignal.timeout(20000) });
    return { status: res.status, body: await res.text() };
  }catch(error){ return { status: 0, error: String(error) }; }
}

const browser = await chromium.launch({ headless: true, executablePath: findChromium(), args: ['--no-sandbox', '--disable-dev-shm-usage'] });
const container = makeSaveContainer(true, 15);
const rounds = [];
const errors = [];
try{
  for(let round = 1; round <= ROUNDS; round++){
    const samples = [];
    for(let i = 1; i <= PER_ROUND; i++){
      const context = await browser.newContext({
        viewport: { width: 320, height: 568 },
        deviceScaleFactor: 2,
        isMobile: true,
        hasTouch: true,
        serviceWorkers: 'block',
      });
      try{
        await context.addInitScript(({ data }) => {
          try{
            localStorage.setItem('neon_phone_saves', JSON.stringify(data));
            localStorage.setItem('neon_lang', 'zh-CN');
          }catch(_){}
          // 页面脚本执行前挂观察器：锁屏继续按钮可见 = 存档已被 continueGame 读入并刷新 UI。
          window.__coldMarks = { ready: null, startedAt: performance.now() };
          const timer = setInterval(() => {
            const lock = document.querySelector('#lock-screen.active');
            const btn = document.querySelector('#lock-continue-btn');
            if(!lock || !btn || btn.hidden || getComputedStyle(btn).display === 'none') return;
            window.__coldMarks.ready = performance.now();
            clearInterval(timer);
          }, 10);
        }, { data: container });
        const page = await context.newPage();
        const cdp = await context.newCDPSession(page);
        await cdp.send('Network.enable');
        await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
        const started = Date.now();
        await page.goto(URL, { waitUntil: 'commit', timeout: 90000 });
        await page.waitForFunction(() => window.__coldMarks && window.__coldMarks.ready != null, null, { timeout: 90000 });
        const ready = await page.evaluate(() => window.__coldMarks.ready);
        if(!Number.isFinite(ready)) throw new Error('ready 不是有限数');
        samples.push({ ms: round1(ready), wallMs: Date.now() - started });
      }catch(error){
        // 超时/网络错误不是数据：单独记录，不参与 P95。
        errors.push({ round, sample: i, error: String(error), url: URL });
      }finally{
        await context.close().catch(()=>{});
      }
    }
    const p = samples.length ? p95(samples.map(s => s.ms)) : null;
    rounds.push({ round, samples: samples.map(s => s.ms), count: samples.length, p95: p });
    console.log(`第 ${round} 轮：有效 ${samples.length}/${PER_ROUND}，P95 ${p == null ? 'N/A' : p + 'ms'}`);
  }
}finally{
  await browser.close();
}

const validRounds = rounds.filter(r => r.p95 != null);
const worstP95 = validRounds.length ? Math.max(...validRounds.map(r => r.p95)) : null;
const allSamples = validRounds.flatMap(r => r.samples);
const mergedP95 = allSamples.length ? p95(allSamples) : null;
const pass = validRounds.length === ROUNDS && errors.length === 0 && worstP95 != null && worstP95 <= THRESHOLD;
const report = {
  createdAt: new Date().toISOString(),
  url: URL,
  viewport: '320x568',
  rounds: ROUNDS,
  perRound: PER_ROUND,
  thresholdMs: THRESHOLD,
  version: await getJson(BASE + '/VERSION'),
  health: await getJson(BASE + '/api/health'),
  data: rounds,
  errors,
  mergedP95,
  worstRoundP95: worstP95,
  pass,
  note: '生产页无 __neonTest，完成点取锁屏继续按钮可见；errors 中的超时/网络错误不参与 P95。',
};
fs.writeFileSync(path.join(OUT, 'cold-load-public.json'), JSON.stringify(report, null, 2));
console.log(`[公网冷启] 最差轮 P95 ${worstP95 == null ? 'N/A' : worstP95 + 'ms'}，30 样本合并 P95 ${mergedP95 == null ? 'N/A' : mergedP95 + 'ms'}，阈值 ${THRESHOLD}ms，errors ${errors.length}`);
console.log(`[公网冷启] ${pass ? 'PASS' : 'FAIL'}；版本 ${report.version.body || report.version.error || 'N/A'}`);
process.exit(pass ? 0 : 1);
