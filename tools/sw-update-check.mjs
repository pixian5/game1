/* global Response */
/* ===== v0.9.59：SW 更新一致性 gate =====
 * 目标：证明新 SW 激活后，Cache Storage 里的 index 与 bundle 必须同版本；
 * 若旧 SW 仍返回旧 bundle（或新 cache 被旧 bundle 污染），检查必须失败。
 *
 * 正常模式：启动 dist 静态服务器 → 安装当前 SW → 校验 cache 名 / index 版本 / bundle 哈希；
 * --selftest：正常检查通过后，人为把旧 bundle 写进当前 cache，再断言检查能抓到（抓不到则退出 1）；
 * --negative-only：只跑污染场景并退出 1，用来留“负例确实让 gate 失败”的原始证据。
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { chromium } from 'playwright';
import { ROOT, startDistServer, launchBrowser, closeAll } from './lib/perf-gate-harness.mjs';

const VERSION = fs.readFileSync(path.join(ROOT, 'VERSION'), 'utf8').trim();
const CACHE_KEY = `neon-heart-v${VERSION}`;
const OUT = path.join(ROOT, 'qa-shots', 'sw-update-0959');
fs.mkdirSync(OUT, { recursive: true });
const mode = process.argv.includes('--selftest') ? 'selftest'
  : process.argv.includes('--negative-only') ? 'negative-only' : 'normal';

// 0.9.81：默认产物只有 hashed bundle；主包名从 dist/index.html 的 script 读取。
const distHtml = fs.readFileSync(path.join(ROOT, 'dist', 'index.html'), 'utf8');
const coreMatch = distHtml.match(/<script\b[^>]*\bsrc="(bundle\.[0-9a-f]{8}\.js)(?:\?[^"]*)?"/);
if (!coreMatch) throw new Error('dist/index.html 未找到 bundle.<sha8>.js');
const bundleName = coreMatch[1];
const diskBundle = fs.readFileSync(path.join(ROOT, 'dist', bundleName));
const diskBundleSha = crypto.createHash('sha256').update(diskBundle).digest('hex');

async function cacheState(page, bundleName){
  return page.evaluate(async ({ cacheKey, version, bundleName }) => {
    const keys = (await caches.keys()).sort();
    const cache = await caches.open(cacheKey);
    const indexRes = await cache.match('./index.html', { ignoreSearch: true });
    const bundleRes = await cache.match('./' + bundleName, { ignoreSearch: true });
    const indexText = indexRes ? await indexRes.text() : '';
    let bundleSha = null;
    let bundleBytes = 0;
    if(bundleRes){
      const buf = await bundleRes.arrayBuffer();
      bundleBytes = buf.byteLength;
      const digest = await crypto.subtle.digest('SHA-256', buf);
      bundleSha = [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('');
    }
    return {
      keys,
      cachePresent: keys.includes(cacheKey),
      indexVersion: (indexText.match(/<meta name="version" content="v([\d.]+)">/) || [])[1] || null,
      indexBundleVersion: (indexText.match(/bundle(?:\.[0-9a-f]{8})?\.js\?v=([\d.]+)/) || [])[1] || null,
      bundleSha,
      bundleBytes,
      controller: navigator.serviceWorker.controller ? navigator.serviceWorker.controller.scriptURL : null,
      pageMetaVersion: document.querySelector('meta[name="version"]')?.content || null,
      hasInlineCss: !!document.querySelector('style[data-inline-critical="1"]'),
      version,
    };
  }, { cacheKey: CACHE_KEY, version: VERSION, bundleName });
}

function judge(state, expectedSha = diskBundleSha){
  const errors = [];
  if(!state.cachePresent) errors.push(`缺少 cache ${CACHE_KEY}`);
  if(state.keys.some(k => k !== CACHE_KEY)) errors.push(`存在旧/额外 cache：${state.keys.filter(k => k !== CACHE_KEY).join(',')}`);
  if(state.indexVersion !== VERSION) errors.push(`cache index 版本 ${state.indexVersion} != ${VERSION}`);
  if(state.indexBundleVersion !== VERSION) errors.push(`cache index 引用 bundle ${state.indexBundleVersion} != ${VERSION}`);
  if(state.bundleSha !== expectedSha) errors.push(`cache bundle sha256 ${state.bundleSha} != 磁盘 ${expectedSha}`);
  if(state.pageMetaVersion !== 'v' + VERSION) errors.push(`页面 meta ${state.pageMetaVersion} != v${VERSION}`);
  if(!state.hasInlineCss) errors.push('页面缺少内联关键 CSS');
  return errors;
}

async function boot(){
  const { server, baseUrl } = await startDistServer({ compress: true });
  const browser = await launchBrowser();
  const context = await browser.newContext({ viewport: { width: 320, height: 568 }, serviceWorkers: 'allow' });
  const page = await context.newPage();
  await page.goto(baseUrl + '/index.html', { waitUntil: 'commit', timeout: 60000 });
  await page.evaluate(async () => { if(navigator.serviceWorker) await navigator.serviceWorker.ready; }).catch(()=>{});
  await page.waitForTimeout(800);
  await page.reload({ waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForTimeout(1000);
  return { server, browser, context, page, baseUrl };
}

const run = await boot();
let result = { version: VERSION, cacheKey: CACHE_KEY, diskBundleSha, diskBundleBytes: diskBundle.length };
try{
  result.bundleName = bundleName;
  result.state = await cacheState(run.page, bundleName);
  result.errors = judge(result.state);
  result.pass = result.errors.length === 0;

  if(mode === 'selftest' || mode === 'negative-only'){
    // 人为污染：当前版本 cache 里塞一个旧 bundle，模拟“旧 SW 激活后仍返回旧 bundle”。
    await run.page.evaluate(async ({ cacheKey, bundleName }) => {
      const cache = await caches.open(cacheKey);
      await cache.put('./' + bundleName, new Response('/* stale old bundle v0.9.58 */', {
        headers: { 'content-type': 'text/javascript; charset=utf-8' },
      }));
    }, { cacheKey: CACHE_KEY, bundleName });
    result.poisonedState = await cacheState(run.page, bundleName);
    result.poisonedErrors = judge(result.poisonedState);
    result.negativeDetected = result.poisonedErrors.length > 0;
  }

  if(mode === 'normal'){
    result.mode = 'normal';
    fs.writeFileSync(path.join(OUT, 'result.json'), JSON.stringify(result, null, 2) + '\n');
    console.log(JSON.stringify({ mode, pass: result.pass, errors: result.errors, state: result.state }, null, 2));
    if(!result.pass) process.exitCode = 1;
  }else if(mode === 'negative-only'){
    result.mode = 'negative-only';
    fs.writeFileSync(path.join(OUT, 'negative.json'), JSON.stringify(result, null, 2) + '\n');
    console.log(JSON.stringify({ mode, expectedFail: true, detected: result.negativeDetected, errors: result.poisonedErrors }, null, 2));
    // 负例脚本故意非 0：证明“旧 bundle”场景会让 gate 红灯。
    process.exitCode = 1;
  }else{
    result.mode = 'selftest';
    result.pass = result.pass && result.negativeDetected;
    fs.writeFileSync(path.join(OUT, 'selftest.json'), JSON.stringify(result, null, 2) + '\n');
    console.log(JSON.stringify({
      mode,
      normalPass: result.errors.length === 0,
      negativeDetected: result.negativeDetected,
      negativeErrors: result.poisonedErrors,
      pass: result.pass,
    }, null, 2));
    if(!result.pass) process.exitCode = 1;
  }
}catch(error){
  console.error('ERR', error);
  fs.writeFileSync(path.join(OUT, 'error.json'), JSON.stringify({ mode, error: String(error) }, null, 2) + '\n');
  process.exitCode = 1;
}finally{
  await closeAll(run.browser, run.server);
}
