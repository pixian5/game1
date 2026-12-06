#!/usr/bin/env node
/* ===== 存量旧 SW + 新版本已发：页面 load 只 update 一次，首刷到哪版 =====
 * 依赖 dist/ 当前 0.9.87 产物：
 *   - 旧站点：dist/ 原样（0.9.87）；
 *   - 新站点：复制一份并把版本号改成 0.9.88（只改版本字段，用于触发 SW 更新）。
 * 本地静态服务器同时模拟 GitHub Pages 的 Cache-Control: max-age=600。
 *
 * 步骤：
 *   1) 先加载 0.9.87，让旧 SW 接管并缓存；
 *   2) 服务器切到 0.9.88（页面不刷新）；
 *   3) 只 page.reload() 一次，不手动 reg.update()；
 *   4) 记录首刷立即版本、最终版本、切版后 sw.js 是否真的回源、新 SW 是否自动导航。
 *
 * 输出：
 *   STALE PROOF | old 0.9.87 | reload 1 | first v0.9.87 | final v0.9.88 | sw-fetch y | bypass y | time 3.1
 */
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { launchBrowser } from './browser.mjs';

const ROOT = process.cwd();
const DIST = path.join(ROOT, 'dist');
const OLD = fs.mkdtempSync(path.join(os.tmpdir(), 'sw-stale-old-'));
const NEW = fs.mkdtempSync(path.join(os.tmpdir(), 'sw-stale-new-'));
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
};

function patchVersion(dir, from, to) {
  const patch = (rel) => {
    const file = path.join(dir, rel);
    if (!fs.existsSync(file)) return;
    const oldText = fs.readFileSync(file, 'utf8');
    const newText = oldText.split(from).join(to);
    if (newText !== oldText) fs.writeFileSync(file, newText);
  };
  patch('VERSION');
  patch('health.json');
  patch('index.html');
  patch('sw.js');
}

async function startServer() {
  let root = OLD;
  const swRequests = [];
  const server = http.createServer((req, res) => {
    if (req.url === '/__switch') {
      root = NEW;
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end('0.9.88');
      return;
    }
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    if (url.pathname === '/api/health') {
      const health = JSON.parse(fs.readFileSync(path.join(root, 'health.json'), 'utf8'));
      res.writeHead(200, { 'Content-Type': MIME['.json'], 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(health));
      return;
    }
    let rel = decodeURIComponent(url.pathname);
    if (rel === '/' || rel.endsWith('/')) rel += 'index.html';
    rel = rel.replace(/^\/+/, '');
    const file = path.resolve(root, rel);
    if (!file.startsWith(root + path.sep)) {
      res.writeHead(403); res.end('Forbidden'); return;
    }
    fs.readFile(file, (err, buffer) => {
      if (err) { res.writeHead(404); res.end('Not found'); return; }
      const ext = path.extname(file).toLowerCase();
      const etag = `"${crypto.createHash('sha1').update(buffer).digest('hex').slice(0, 12)}"`;
      const headers = {
        'Content-Type': MIME[ext] || 'application/octet-stream',
        'Cache-Control': 'max-age=600',
        'ETag': etag,
        'Last-Modified': new Date(fs.statSync(file).mtimeMs).toUTCString(),
      };
      const record = {
        at: Date.now(),
        path: url.pathname + url.search,
        cacheControl: req.headers['cache-control'] || '',
        ifNoneMatch: req.headers['if-none-match'] || '',
        status: 200,
        bodyHash: crypto.createHash('sha256').update(buffer).digest('hex').slice(0, 16),
      };
      if (req.headers['if-none-match'] === etag) {
        record.status = 304;
        record.bodyHash = '';
        res.writeHead(304, headers);
        res.end();
      } else {
        res.writeHead(200, headers);
        res.end(buffer);
      }
      if (url.pathname.endsWith('/sw.js')) swRequests.push(record);
    });
  });
  const port = await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve(server.address().port));
  });
  return { server, baseUrl: `http://127.0.0.1:${port}`, swRequests };
}

async function pageVersion(page) {
  return page.evaluate(() => document.querySelector('meta[name="version"]')?.content || '').catch(() => '');
}

async function main() {
  if (!fs.existsSync(path.join(DIST, 'index.html'))) throw new Error('缺少 dist，请先 npm run build');
  fs.cpSync(DIST, OLD, { recursive: true });
  fs.cpSync(DIST, NEW, { recursive: true });
  const oldVersion = fs.readFileSync(path.join(OLD, 'VERSION'), 'utf8').trim();
  patchVersion(NEW, oldVersion, '0.9.88');
  const newVersion = '0.9.88';

  const { server, baseUrl, swRequests } = await startServer();
  const browser = await launchBrowser({ headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  const context = await browser.newContext({ serviceWorkers: 'allow', viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  const loads = [];
  page.on('load', async () => {
    try { loads.push({ at: Date.now(), version: await pageVersion(page) }); } catch (_) {}
  });

  let result = { oldVersion, newVersion, firstVersion: '', finalVersion: '', loads, swRequests: [], time: 0, errors: [] };
  try {
    await page.goto(baseUrl + '/index.html', { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForSelector('#lock-screen.active', { visible: true, timeout: 30000 });
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.waitForFunction(() => !!(navigator.serviceWorker && navigator.serviceWorker.controller), null, { timeout: 30000 });
    await page.waitForTimeout(1200);
    const before = await pageVersion(page);

    // 服务器切到 0.9.88；页面仍由旧 SW 控制，不刷新、不手动 update。
    await fetch(baseUrl + '/__switch');
    const t0 = Date.now();
    // 只发生这一次用户侧 reload；页面 load 中的 pwa.js 会 update 一次。
    await page.reload({ waitUntil: 'domcontentloaded', timeout: 30000 }).catch(err => {
      result.errors.push(`reload: ${err.message}`);
    });
    result.firstVersion = await pageVersion(page);
    await page.waitForFunction(
      v => document.querySelector('meta[name="version"]')?.content === v,
      `v${newVersion}`,
      { timeout: 15000 }
    ).catch(err => result.errors.push(`wait final: ${err.message}`));
    await page.waitForTimeout(800);
    result.finalVersion = await pageVersion(page);
    result.beforeVersion = before;
    result.time = ((Date.now() - t0) / 1000).toFixed(1);
    result.controller = await page.evaluate(() => navigator.serviceWorker.controller?.scriptURL || '');
    result.swRequests = swRequests.map(r => ({ ...r, afterSwitch: r.at >= t0 }));
    const after = swRequests.filter(r => r.at >= t0);
    result.swFetch = after.length > 0;
    result.swNewBody = after.some(r => r.bodyHash);
    result.swFromCache = !result.swFetch;
    result.bypass = result.swFetch && result.swNewBody;
    result.switchNav = result.finalVersion === `v${newVersion}`;
  } finally {
    await browser.close().catch(() => {});
    await new Promise(resolve => server.close(resolve));
  }

  const line = `STALE PROOF | old ${oldVersion} | reload 1 | first ${result.firstVersion || '?'} | final ${result.finalVersion || '?'} | sw-fetch ${result.swFetch ? 'y' : 'n'} | bypass ${result.bypass ? 'y' : 'n'} | time ${result.time}`;
  console.log(JSON.stringify({ ...result, line }, null, 2));
  console.log('\n' + line);
  if (!result.bypass || !result.switchNav) process.exitCode = 1;
}

main().catch(err => {
  console.error(`✗ STALE PROOF 失败：${err && err.stack || err}`);
  process.exit(2);
});
