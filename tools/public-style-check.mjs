#!/usr/bin/env node
/* ===== 公网样式一致性 + SW 旧缓存清理校验 =====
 * 背景：v0.9.45 手工部署漏传 style.css，服务器补齐后，已有用户的旧 SW 仍可能
 *       从 neon-heart-v0.9.45 里返回旧样式；只看服务器 md5 无法证明玩家看到的是新 CSS。
 * 本脚本做两段校验：
 *   1) SW 预热前：直接走网络取 style.css，记 md5，并确认含 .lock-health；
 *   2) SW 预热后：先在同源页面写入一份伪造的旧版本缓存，再进首页让新 SW 安装/激活，
 *      检查旧缓存被删、当前缓存里的 style.css 与本地 md5 一致，并在锁屏上实测提示条样式。
 * 用法：
 *   PUBLIC_BASE=https://<域名> EXPECTED_VERSION=0.9.46 \
 *   EXPECTED_STYLE_MD5=<md5> npm run check:public-style
 * 未传 EXPECTED_STYLE_MD5 时读取本地 dist/style.css（发版机上的期望值）。
 */
/* global Response, getComputedStyle, TextEncoder */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { launchBrowser } from './browser.mjs';

const RAW_BASE = (process.env.PUBLIC_BASE || process.env.BASE || '').trim();
if(!RAW_BASE){
  console.error('缺少 PUBLIC_BASE（公网入口，例如 https://xxx.instabox.tech）');
  process.exit(2);
}
const BASE = RAW_BASE.replace(/\/index\.html$/i, '').replace(/\/+$/, '');
const EXPECTED_VERSION = (process.env.EXPECTED_VERSION || fs.readFileSync(path.join(process.cwd(), 'VERSION'), 'utf8')).trim().replace(/^v/i, '');
const LOCAL_STYLE = path.join(process.cwd(), 'dist', 'style.css');
const EXPECTED_MD5 = (process.env.EXPECTED_STYLE_MD5 || (fs.existsSync(LOCAL_STYLE)
  ? crypto.createHash('md5').update(fs.readFileSync(LOCAL_STYLE)).digest('hex')
  : '')).toLowerCase();

const failures = [];
const must = (cond, msg) => { if(!cond) failures.push(msg); };
const md5 = buf => crypto.createHash('md5').update(buf).digest('hex');

// SW 预热前：网络层拿到的 CSS 必须已经是新版本。
async function fetchStyleBeforeWarm(){
  const url = `${BASE}/style.css?style_probe=${Date.now()}`;
  const res = await fetch(url, { cache: 'no-store', headers: { 'cache-control': 'no-cache' } });
  must(res.ok, `预热前 style.css HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  const text = buf.toString('utf8');
  const got = md5(buf);
  return { url, status: res.status, bytes: buf.length, md5: got, hasLockHealth: text.includes('.lock-health') };
}

const before = await fetchStyleBeforeWarm();
must(before.md5 === EXPECTED_MD5, `预热前 style.css md5 ${before.md5} != 期望 ${EXPECTED_MD5}`);
must(before.hasLockHealth, '预热前 style.css 不含 .lock-health');

const browser = await launchBrowser({ headless: true });
const context = await browser.newContext({ serviceWorkers: 'allow', viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
const page = await context.newPage();
const pageErrors = [];
const badResponses = [];
page.on('pageerror', e => pageErrors.push(String(e).slice(0, 300)));
page.on('response', r => { if(r.status() >= 400) badResponses.push(`${r.status()} ${r.url()}`); });

try {
  // 在无 SW 的隐私页上预置旧缓存，模拟老用户机器上的 neon-heart-v0.9.45。
  await page.goto(`${BASE}/privacy.html?seed_old_cache=${Date.now()}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  const seeded = await page.evaluate(async () => {
    const oldName = 'neon-heart-v0.9.45';
    const old = await caches.open(oldName);
    await old.put('./style.css', new Response('/* OLD v0.9.45 STYLE — MUST BE DELETED */', { headers: { 'content-type': 'text/css' } }));
    return { keys: await caches.keys(), oldHasStyle: !!(await old.match('./style.css')) };
  });
  must(seeded.oldHasStyle, '未能写入伪造的旧缓存 style.css');

  // 首次进首页：新 SW 安装并 skipWaiting；再 reload 确保页面被 controller 接管。
  await page.goto(`${BASE}/index.html?sw_warm=${Date.now()}`, { waitUntil: 'load', timeout: 60000 });
  await page.waitForSelector('#lock-screen.active', { timeout: 30000 });
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.waitForFunction(() => !!(navigator.serviceWorker && navigator.serviceWorker.controller), null, { timeout: 30000 })
    .catch(async () => { await page.reload({ waitUntil: 'load', timeout: 60000 }); });
  await page.waitForSelector('#lock-screen.active', { timeout: 30000 });
  await page.waitForFunction(() => !!(navigator.serviceWorker && navigator.serviceWorker.controller), null, { timeout: 30000 });

  const info = await page.evaluate(async () => {
    const version = (document.querySelector('meta[name="version"]')?.content || '').replace(/^v/i, '');
    const cacheName = `neon-heart-v${version}`;
    const keys = await caches.keys();
    const cache = await caches.open(cacheName);
    const readText = async path => {
      const res = await cache.match(path);
      return res ? await res.text() : null;
    };
    const styleText = await readText('./style.css');
    const indexText = await readText('./index.html');
    const bundleRes = await cache.match('./bundle.js');
    const bundleBlob = bundleRes ? await bundleRes.blob() : null;

    // 锁屏坏档提示条实测：去掉 hidden，读计算样式与横向溢出。
    const notice = document.getElementById('save-health-notice');
    const textEl = document.getElementById('save-health-text');
    if(textEl) textEl.textContent = '存档损坏，已进入安全模式（样式自检）';
    if(notice) notice.hidden = false;
    const cs = notice ? getComputedStyle(notice) : null;
    const rect = notice ? notice.getBoundingClientRect() : null;
    const styleProbe = cs ? {
      display: cs.display,
      backgroundColor: cs.backgroundColor,
      borderTopWidth: cs.borderTopWidth,
      borderTopColor: cs.borderTopColor,
      borderRadius: cs.borderTopLeftRadius,
      color: cs.color,
      fontSize: cs.fontSize,
      width: rect ? Math.round(rect.width) : 0,
      height: rect ? Math.round(rect.height) : 0,
      overflowX: notice ? notice.scrollWidth - notice.clientWidth : 0,
    } : null;

    return {
      version,
      cacheName,
      keys,
      oldCacheExists: keys.includes('neon-heart-v0.9.45'),
      styleText,
      styleBytes: styleText ? new TextEncoder().encode(styleText).length : 0,
      indexBytes: indexText ? new TextEncoder().encode(indexText).length : 0,
      bundleBytes: bundleBlob ? bundleBlob.size : 0,
      enCached: !!(await cache.match('./i18n/en-US.bundle.js')),
      styleProbe,
      controlled: !!navigator.serviceWorker.controller,
    };
  });

  const afterMd5 = info.styleText ? md5(Buffer.from(info.styleText, 'utf8')) : null;
  const after = {
    cacheName: info.cacheName,
    keys: info.keys,
    oldCacheExists: info.oldCacheExists,
    styleMd5: afterMd5,
    styleBytes: info.styleBytes,
    hasLockHealth: !!info.styleText && info.styleText.includes('.lock-health'),
    indexBytes: info.indexBytes,
    bundleBytes: info.bundleBytes,
    enCached: info.enCached,
    styleProbe: info.styleProbe,
  };

  must(info.version === EXPECTED_VERSION, `页面版本 ${info.version} != 期望 ${EXPECTED_VERSION}`);
  must(info.cacheName === `neon-heart-v${EXPECTED_VERSION}`, `SW 缓存名 ${info.cacheName} 不是 neon-heart-v${EXPECTED_VERSION}`);
  must(!info.oldCacheExists, '旧缓存 neon-heart-v0.9.45 未被清除');
  must(afterMd5 === EXPECTED_MD5, `预热后缓存 style.css md5 ${afterMd5} != 期望 ${EXPECTED_MD5}`);
  must(after.hasLockHealth, '缓存 style.css 不含 .lock-health');
  must(after.bundleBytes > 0, '缓存 bundle.js 为空');
  must(!after.enCached, '英文包不得进入 PRECACHE');
  must(info.controlled, 'reload 后页面未被 Service Worker 接管');
  const probe = info.styleProbe;
  must(probe, '锁屏坏档提示条不存在');
  if(probe){
    must(probe.display !== 'none', '锁屏坏档提示条仍为 display:none');
    must(/rgba?\(255,\s*92,\s*120/.test(probe.backgroundColor), `提示条背景色未命中新样式：${probe.backgroundColor}`);
    must(probe.borderTopWidth === '1px', `提示条边框宽度异常：${probe.borderTopWidth}`);
    must(probe.borderRadius === '12px', `提示条圆角异常：${probe.borderRadius}`);
    must(probe.fontSize === '12px', `提示条字号异常：${probe.fontSize}`);
    must(probe.width > 0 && probe.height > 0, '提示条尺寸为 0');
    must(probe.overflowX <= 1, `提示条横向溢出 ${probe.overflowX}px`);
  }
  must(pageErrors.length === 0, `pageerror: ${pageErrors.join(' | ')}`);
  must(badResponses.length === 0, `HTTP >=400: ${badResponses.join(' | ')}`);

  const report = {
    base: BASE,
    expectedVersion: EXPECTED_VERSION,
    expectedStyleMd5: EXPECTED_MD5,
    beforeWarm: before,
    afterWarm: after,
    pageErrors,
    badResponses,
    ok: failures.length === 0,
  };
  fs.mkdirSync(path.join(process.cwd(), 'qa-shots'), { recursive: true });
  fs.writeFileSync(path.join(process.cwd(), 'qa-shots', 'public-style-check.json'), JSON.stringify(report, null, 2));
  await page.screenshot({ path: path.join(process.cwd(), 'qa-shots', 'public-style-lock-health.png') });
  console.log(JSON.stringify(report, null, 2));
} finally {
  await browser.close();
}

if(failures.length){
  console.error('\nFAIL:');
  for(const f of failures) console.error(' - ' + f);
  process.exit(1);
}
console.log(`\nPASS: v${EXPECTED_VERSION} style md5=${EXPECTED_MD5} 预热前后一致，旧缓存已清，锁屏提示条样式正确`);
