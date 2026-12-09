/* 0.9.58 SW 版本切换验收：同一个持久化 Chrome profile，先装 0.9.57 旧 SW，再部署 0.9.58，
 * 验证新 SW 激活、旧 cache 删除、index/bundle 版本一致；支持 PHASE=before|after。
 * 用法：PHASE=before node tools/sw-switch-0958.mjs
 *       （部署 0.9.58）
 *       PHASE=after  node tools/sw-switch-0958.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { getSiteOrigin } from './site-origin.mjs'; // 站址唯一入口：SITE_ORIGIN > site.config.json

// 站点地址：PUBLIC_BASE 优先，否则读 site.config.json（不再写死 8081）
let BASE;
try {
  BASE = (process.env.PUBLIC_BASE || getSiteOrigin()).replace(/\/$/, '');
} catch (err) {
  console.error(`无法确定站点地址：${err.message}（可设 PUBLIC_BASE，或检查 site.config.json）`);
  process.exit(1);
}
const PROFILE = process.env.SW_PROFILE || '/tmp/nh-sw-profile-0958';
const PHASE = process.env.PHASE || 'before';
const FROM = process.env.SW_FROM || '0.9.58';
const TARGET = process.env.SW_TARGET || fs.readFileSync(path.join(process.cwd(), 'VERSION'), 'utf8').trim();
const OUT = path.join(process.cwd(), process.env.SW_OUT || 'qa-shots/sw-switch-0959');
fs.mkdirSync(OUT, { recursive: true });

function findChromium(){
  const cache = path.join(process.env.HOME || '', '.cache', 'ms-playwright');
  const candidates = [];
  if(fs.existsSync(cache)){
    fs.readdirSync(cache).filter(n => /^chromium(_headless_shell)?-\d+$/.test(n)).sort().reverse().forEach(n => {
      candidates.push(path.join(cache, n, 'chrome-headless-shell-linux64', 'chrome-headless-shell'));
      candidates.push(path.join(cache, n, 'chrome-linux64', 'chrome'));
    });
  }
  candidates.push('/usr/local/bin/chromium');
  return candidates.find(f => f && fs.existsSync(f));
}
async function sleep(ms){ return new Promise(r => setTimeout(r, ms)); }

async function snapshot(page){
  return page.evaluate(async () => {
    const keys = (await caches.keys()).sort();
    const entries = {};
    const indexVersions = {};
    for(const key of keys){
      const cache = await caches.open(key);
      const requests = await cache.keys();
      entries[key] = requests.map(r => new URL(r.url).pathname).sort();
      const hit = await cache.match('./index.html', { ignoreSearch: true });
      if(hit){
        const text = await hit.text();
        const m = text.match(/<meta name="version" content="v([\d.]+)">/);
        indexVersions[key] = m ? m[1] : 'unknown';
      }
    }
    return {
      keys,
      entries,
      indexVersions,
      controller: navigator.serviceWorker.controller ? navigator.serviceWorker.controller.scriptURL : null,
      metaVersion: document.querySelector('meta[name="version"]')?.content || null,
      title: document.title,
    };
  });
}
async function cacheIndexVersion(page, key){
  return page.evaluate(async (cacheKey) => {
    const cache = await caches.open(cacheKey);
    const hit = await cache.match('./index.html', { ignoreSearch: true });
    if(!hit) return null;
    const text = await hit.text();
    const m = text.match(/<meta name="version" content="v([\d.]+)">/);
    return m ? m[1] : 'unknown';
  }, key);
}

const browser = await chromium.launchPersistentContext(PROFILE, {
  headless: true,
  executablePath: findChromium(),
  args: ['--no-sandbox', '--disable-dev-shm-usage'],
  viewport: { width: 320, height: 568 },
  deviceScaleFactor: 2,
  isMobile: true,
  hasTouch: true,
});
const page = await browser.newPage();
const errors = [];
try{
  await page.goto(BASE + '/index.html', { waitUntil: 'commit', timeout: 90000 });
  await page.waitForFunction(() => document.querySelector('#lock-screen.active') && !document.querySelector('#lock-continue-btn')?.hidden, null, { timeout: 90000 }).catch(()=>{});
  await page.evaluate(async () => { if(navigator.serviceWorker) await navigator.serviceWorker.ready; }).catch(()=>{});
  await page.waitForTimeout(800);
  // 首次注册后刷新一次，确保受 SW 控制。
  await page.reload({ waitUntil: 'domcontentloaded', timeout: 90000 }).catch(()=>{});
  await page.waitForTimeout(1000);

  if(PHASE === 'before'){
    const snap = await snapshot(page);
    const report = { phase: PHASE, at: new Date().toISOString(), url: BASE, ...snap };
    fs.writeFileSync(path.join(OUT, 'before.json'), JSON.stringify(report, null, 2) + '\n');
    console.log(JSON.stringify(report, null, 2));
    if(!snap.keys.some(k => k.endsWith('v' + FROM))) throw new Error('未发现 neon-heart-v' + FROM + ' 缓存');
    if(snap.metaVersion !== 'v' + FROM) throw new Error('部署前页面 metaVersion 不是 v' + FROM + '：' + snap.metaVersion);
    if(snap.controller == null) throw new Error('部署前页面未被 SW 控制');
  }else{
    // 等新 SW 激活并清理旧 cache；最多 45s。
    let snap = null;
    for(let i = 0; i < 90; i++){
      await page.waitForTimeout(500);
      snap = await snapshot(page);
      if(snap.keys.includes('neon-heart-v' + TARGET) && !snap.keys.includes('neon-heart-v' + FROM)) break;
      if(i % 10 === 0){
        await page.evaluate(async () => {
          const reg = await navigator.serviceWorker.getRegistration();
          if(reg) await reg.update();
        }).catch(()=>{});
      }
    }
    const beforeReload = snap;
    // 强刷：绕过 HTTP 缓存，但仍让 SW 接管，验证不会出现“新页面配旧 bundle”。
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Network.enable');
    await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
    await page.reload({ waitUntil: 'domcontentloaded', timeout: 90000 });
    await page.waitForTimeout(1200);
    const afterReload = await snapshot(page);
    const cachedIndexVersion = afterReload.keys.includes('neon-heart-v' + TARGET)
      ? await cacheIndexVersion(page, 'neon-heart-v' + TARGET)
      : null;
    const report = {
      phase: PHASE, at: new Date().toISOString(), url: BASE,
      beforeReload, afterReload, cachedIndexVersion,
      pass: afterReload.keys.includes('neon-heart-v' + TARGET)
        && !afterReload.keys.includes('neon-heart-v' + FROM)
        && afterReload.metaVersion === 'v' + TARGET
        && cachedIndexVersion === TARGET
        && afterReload.controller != null,
    };
    fs.writeFileSync(path.join(OUT, 'after.json'), JSON.stringify(report, null, 2) + '\n');
    console.log(JSON.stringify(report, null, 2));
    if(!report.pass) throw new Error('SW 切换验收失败');
  }
}catch(error){
  errors.push(String(error));
  fs.writeFileSync(path.join(OUT, PHASE + '-error.json'), JSON.stringify({ phase: PHASE, errors }, null, 2) + '\n');
  console.error('ERR:', error);
  process.exitCode = 1;
}finally{
  await browser.close().catch(()=>{});
}
if(errors.length) process.exit(1);
