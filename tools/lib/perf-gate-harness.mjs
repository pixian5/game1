/* ===== v0.9.55 性能硬门共用工具 =====
 * 只服务 tools/perf-gate-*.mjs：
 * - 起一个只读 dist 的临时静态服务器（不碰 4187 的源码测试服务器）；
 * - 找本机可用的 Chromium，避免 /opt 预装内核版本不匹配；
 * - 造一份 0.9.40 真实存档派生出的 localStorage 种子，图鉴可全解锁或全未解锁；
 * - 打开图鉴/统计 App 的最小公共步骤。
 * 不新增任何依赖：只使用 node 内置模块与仓库已有的 playwright。
 */
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(__dirname, '..', '..');
const DIST = path.join(ROOT, 'dist');
const VERSION = fs.readFileSync(path.join(DIST, 'VERSION'), 'utf8').trim();
const FIXTURE = path.join(ROOT, 'test/fixtures/saves/v0.9.40-shenyan.json');

export const ENDING_IDS = [
  'shenyan_good', 'shenyan_normal', 'shenyan_bad', 'shenyan_hidden',
  'luci_good', 'luci_normal', 'luci_bad', 'luci_hidden',
  'jiangyu_good', 'jiangyu_normal', 'jiangyu_bad', 'jiangyu_hidden',
  'solo_good', 'solo_normal', 'solo_bad', 'solo_hidden',
  'true_ending',
];
const ROUTE_OF = id => id.startsWith('shenyan') ? 'shenyan' : id.startsWith('luci') ? 'luci' : id.startsWith('jiangyu') ? 'jiangyu' : 'solo';

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp',
  '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8', '.xml': 'application/xml; charset=utf-8',
  '.woff2': 'font/woff2',
};

export async function startDistServer(options = {}){
  const compress = options.compress === true;
  const compressCache = new Map();
  const server = http.createServer((req, res) => {
    const requestPath = decodeURIComponent((req.url || '/').split('?')[0]);
    if(requestPath === '/api/health'){
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ service: 'neon-static', mode: 'static', version: VERSION }));
      return;
    }
    let rel = requestPath === '/' ? 'index.html' : requestPath.replace(/^\/+/, '');
    if(rel.endsWith('/')) rel += 'index.html';
    const file = path.resolve(DIST, rel);
    if(!file.startsWith(DIST + path.sep) && file !== path.join(DIST, 'index.html')){
      res.writeHead(403); res.end('Forbidden'); return;
    }
    fs.readFile(file, (error, buffer) => {
      if(error){ res.writeHead(404); res.end('Not found'); return; }
      const ext = path.extname(file).toLowerCase();
      const type = MIME[ext] || 'application/octet-stream';
      let body = buffer;
      const headers = { 'Content-Type': type, 'Cache-Control': 'no-store' };
      const canCompress = compress && ['.html', '.js', '.css', '.json', '.svg', '.txt', '.xml'].includes(ext)
        && /\bbr\b/.test(String(req.headers['accept-encoding'] || ''));
      if(canCompress){
        const key = `${file}|${buffer.length}`;
        let hit = compressCache.get(key);
        if(!hit){
          hit = zlib.brotliCompressSync(buffer, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11 } });
          compressCache.set(key, hit);
        }
        body = hit;
        headers['Content-Encoding'] = 'br';
        headers['Vary'] = 'Accept-Encoding';
      }
      headers['Content-Length'] = body.length;
      res.writeHead(200, headers);
      res.end(body);
    });
  });
  const port = await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve(server.address().port));
  });
  return { server, baseUrl: `http://127.0.0.1:${port}` };
}

export function findChromium(){
  const candidates = [
    process.env.PW_EXECUTABLE_PATH,
    '/usr/local/bin/chromium',
    ...(fs.existsSync(path.join(os.homedir(), '.cache', 'ms-playwright'))
      ? fs.readdirSync(path.join(os.homedir(), '.cache', 'ms-playwright'))
          .filter(name => /^chromium(_headless_shell)?-\d+$/.test(name))
          .sort().reverse()
          .flatMap(name => [
            path.join(os.homedir(), '.cache', 'ms-playwright', name, 'chrome-headless-shell-linux64', 'chrome-headless-shell'),
            path.join(os.homedir(), '.cache', 'ms-playwright', name, 'chrome-linux64', 'chrome'),
          ])
      : []),
  ].filter(Boolean);
  return candidates.find(file => fs.existsSync(file));
}

export async function launchBrowser(){
  const executablePath = findChromium();
  return chromium.launch({
    headless: true,
    executablePath,
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
  });
}

export function makeSaveContainer(allSeen, day = 12){
  const fixture = JSON.parse(fs.readFileSync(FIXTURE, 'utf8'));
  const save = JSON.parse(JSON.stringify(fixture));
  save.state.day = day;
  save.state.minute = 20 * 60;
  save.state.ended = false;
  save.state.afterEnding = false;
  save.state.endingGallerySeen = {};
  save.state.endingGalleryMeta = {};
  if(!allSeen){
    // 全未解锁截图不显示“当前走向预测”，否则顶部会提前露出某条结局的名称与描述。
    save.state.route = null;
    save.state.lastEndingId = null;
    save.state.pendingFinale = null;
  }
  if(allSeen){
    for(const id of ENDING_IDS){
      save.state.endingGallerySeen[id] = true;
      save.state.endingGalleryMeta[id] = {
        unlockedAt: '2026-12-01T12:00:00.000Z',
        routeId: ROUTE_OF(id),
      };
    }
  }
  return { slot1: save };
}

export async function seedContext(context, container){
  await context.addInitScript(({ data }) => {
    try {
      localStorage.setItem('neon_phone_saves', JSON.stringify(data));
      localStorage.setItem('neon_lang', 'zh-CN');
    } catch(_) {}
  }, { data: container });
}

export async function gotoAndOpen(page, baseUrl, app){
  await page.goto(baseUrl + '/index.html', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine, null, { timeout: 60000 });
  // v0.9.62：全量样式改为首帧后懒加载；布局门量的是完整样式，先强制加载并等 link onload。
  const hasFullStyles = await page.evaluate(() => {
    if(typeof window.__neonLoadStyles !== 'function') return false;
    window.__neonLoadStyles();
    return true;
  });
  if(hasFullStyles){
    await page.waitForFunction(() => !!document.querySelector('link[data-full-style-loaded="1"]'), null, { timeout: 15000 });
  }
  // v0.9.57：图鉴/统计已拆到 gallery chunk；gate 直接调用 renderXxx 前先确保 chunk 执行。
  await page.evaluate(async app => {
    if(window.__neonEnsureApp) await window.__neonEnsureApp(app);
  }, app);
  if(app === 'endings'){
    await page.evaluate(() => { window.renderEndings(); window.showScreen('endings'); });
  } else if(app === 'stats'){
    await page.evaluate(() => { window.renderStats(); window.showScreen('stats'); });
  }
  await page.waitForTimeout(100);
}

export function p95(values){
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil(sorted.length * 0.95) - 1)];
}

export async function closeAll(browser, server){
  try { if(browser) await browser.close(); } catch(_) {}
  try { if(server) await new Promise(resolve => server.close(resolve)); } catch(_) {}
}
