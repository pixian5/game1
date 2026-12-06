#!/usr/bin/env node
/* ===== GitHub Pages SW 缓存头实证（netlog 版） =====
 * 目的：确认 ServiceWorkerRegistration.update() 请求 sw.js 时，
 *       浏览器是否真的回源；还是直接吃 GitHub Pages 的 max-age=600 缓存。
 *
 * 用法：
 *   node tools/sw-header-proof.mjs
 *   node tools/sw-header-proof.mjs --wait-expired 601
 *   node tools/sw-header-proof.mjs --url https://pixian5.github.io/game1/index.html
 *
 * 判据：
 *   - 请求头出现 Service-Worker: script 且 Cache-Control: max-age=0；
 *   - netlog 有 HTTP_TRANSACTION_SEND_REQUEST / 304 或 200，说明回源；
 *   - 若没有 SEND_REQUEST、只有 HTTP_CACHE_READ_DATA，才算直接命中缓存。
 *
 * 输出：
 *   HEADER PROOF | maxage 600 | sw-from-cache n | bypass y | verdict keep
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { launchBrowser } from './browser.mjs';

const args = parseArgs(process.argv.slice(2));
const URL = args.url || 'https://pixian5.github.io/game1/index.html';
const WAIT_EXPIRED = Math.max(0, Number(args.waitExpired) || 0);
const NETLOG = path.join(os.tmpdir(), `neon-sw-proof-${process.pid}.json`);

function parseArgs(argv) {
  const out = { url: '', waitExpired: 0 };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--url') out.url = argv[++i];
    else if (argv[i] === '--wait-expired') out.waitExpired = Number(argv[++i]) || 0;
  }
  return out;
}

function headerValue(headers, name) {
  if (!Array.isArray(headers)) return '';
  const hit = headers.find(h => String(h).toLowerCase().startsWith(String(name).toLowerCase() + ':'));
  return hit ? hit.slice(hit.indexOf(':') + 1).trim() : '';
}

function parseNetlog(file) {
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  const names = {};
  for (const [name, id] of Object.entries(raw.constants.logEventTypes || {})) names[id] = name;
  const events = raw.events || [];
  const requests = [];

  // Service Worker 脚本请求的发送头（同一请求可能由多个 source 记录，按 time+path 去重）。
  const seen = new Set();
  for (const e of events) {
    const p = e.params || {};
    const headers = p.headers;
    if (!Array.isArray(headers)) continue;
    if (!headers.some(h => String(h).toLowerCase() === 'service-worker: script')) continue;
    const pathValue = headerValue(headers, ':path');
    if (!pathValue.endsWith('/sw.js') && !pathValue.includes('/sw.js?')) continue;
    const key = `${e.time}|${pathValue}`;
    if (seen.has(key)) continue;
    seen.add(key);
    requests.push({
      id: e.source.id,
      time: Number(e.time),
      path: pathValue,
      requestHeaders: headers,
      network: false,
      cacheRead: false,
      status: 0,
      responseHeaders: [],
    });
  }

  for (const e of events) {
    const req = requests.find(r => r.id === e.source.id);
    if (!req) continue;
    const type = names[e.type] || String(e.type);
    if (type === 'HTTP_TRANSACTION_SEND_REQUEST') req.network = true;
    if (type === 'HTTP_TRANSACTION_READ_RESPONSE_HEADERS') {
      req.responseHeaders = e.params?.headers || [];
    }
    if (type === 'HTTP_CACHE_READ_DATA') req.cacheRead = true;
  }

  for (const req of requests) {
    const statusLine = req.responseHeaders.find(h => /^HTTP\/\d/i.test(String(h))) || '';
    req.status = Number((statusLine.match(/\s(\d{3})\s?/) || [])[1] || 0);
    req.cacheControl = headerValue(req.responseHeaders, 'cache-control');
    req.etag = headerValue(req.responseHeaders, 'etag');
    req.lastModified = headerValue(req.responseHeaders, 'last-modified');
  }
  return requests;
}

async function main() {
  const browser = await launchBrowser({
    headless: true,
    args: [
      '--no-sandbox',
      '--disable-dev-shm-usage',
      `--log-net-log=${NETLOG}`,
      '--net-log-capture-mode=IncludeSensitive',
    ],
  });
  const context = await browser.newContext({ serviceWorkers: 'allow', viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(String(e).slice(0, 200)));
  await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 120000 });
  await page.waitForSelector('#lock-screen.active', { visible: true, timeout: 30000 });
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.waitForFunction(() => !!(navigator.serviceWorker && navigator.serviceWorker.controller), null, { timeout: 30000 });
  await page.waitForTimeout(1500);

  await page.evaluate(async () => {
    const reg = await navigator.serviceWorker.getRegistration();
    if (reg) await reg.update();
  }).catch(err => errors.push(`fresh update: ${err.message}`));
  await page.waitForTimeout(2500);

  if (WAIT_EXPIRED > 0) {
    await page.waitForTimeout(WAIT_EXPIRED * 1000);
    await page.evaluate(async () => {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg) await reg.update();
    }).catch(err => errors.push(`expired update: ${err.message}`));
    await page.waitForTimeout(2500);
  }

  await browser.close().catch(() => {});
  const requests = parseNetlog(NETLOG);
  const maxAgeMatch = requests.map(r => r.cacheControl).find(Boolean)?.match(/max-age=(\d+)/i);
  const maxAge = maxAgeMatch ? Number(maxAgeMatch[1]) : 0;
  const updates = requests.filter(r => r.status === 200 || r.status === 304);
  // 第一次通常是页面注册；后面的才是 update()。有 --wait-expired 时最后一请求按 expired 计。
  const fresh = updates.length >= 2 ? updates[updates.length - (WAIT_EXPIRED > 0 ? 2 : 1)] : null;
  const expired = WAIT_EXPIRED > 0 ? updates[updates.length - 1] : null;
  const finalReq = expired || fresh || updates[updates.length - 1] || null;
  const fromCache = finalReq ? (!finalReq.network && finalReq.cacheRead) : null;
  const bypass = finalReq ? !!finalReq.network : null;
  const verdict = bypass ? 'keep' : 'migrate';
  const out = {
    url: URL,
    maxAge,
    waitExpired: WAIT_EXPIRED,
    fresh: fresh ? summarize(fresh) : null,
    expired: expired ? summarize(expired) : null,
    all: requests.map(summarize),
    errors,
    verdict,
  };
  console.log(JSON.stringify(out, null, 2));
  console.log(`\nHEADER PROOF | maxage ${maxAge} | sw-from-cache ${fromCache ? 'y' : 'n'} | bypass ${bypass ? 'y' : 'n'} | verdict ${verdict}`);
  fs.rmSync(NETLOG, { force: true });
}

function summarize(r) {
  return {
    status: r.status,
    cacheControl: r.cacheControl,
    etag: r.etag,
    lastModified: r.lastModified,
    network: r.network,
    cacheRead: r.cacheRead,
    fromCache: !r.network && r.cacheRead,
    requestCacheControl: headerValue(r.requestHeaders, 'cache-control'),
    ifNoneMatch: headerValue(r.requestHeaders, 'if-none-match'),
  };
}

main().catch(err => {
  console.error(`✗ HEADER PROOF 失败：${err && err.stack || err}`);
  process.exit(2);
});
