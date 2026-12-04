#!/usr/bin/env node
/* ===== dist 静态预检服务器 =====
 * 目的：在本地用「近似静态托管」的方式检查构建产物，不启动 Node 账号服务。
 * 与根目录 test_server.js 的区别：这里不特判 /api/health 为 200，而是按 Cloudflare Pages
 * 的纯静态行为返回 404；同时读取 dist/_headers 应用安全头/缓存头，验证迁移前置文件。
 *
 * 用法：npm run build && node tools/static-preflight.mjs
 * 说明：这只是预检，不模拟 Cloudflare 全部行为（Functions、边缘缓存、DNS 均不在范围）。
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist');

function fail(message) {
  console.error(`✗ ${message}`);
  process.exit(1);
}

if (!fs.existsSync(DIST)) fail('dist 不存在，请先运行 npm run build');
for (const f of ['VERSION', 'index.html', '_headers', '_redirects', '404.html']) {
  if (!fs.existsSync(path.join(DIST, f))) fail(`dist/${f} 缺失，拒绝通过静态预检`);
}
const version = fs.readFileSync(path.join(ROOT, 'VERSION'), 'utf8').trim();
const distVersion = fs.readFileSync(path.join(DIST, 'VERSION'), 'utf8').trim();
if (distVersion !== version) fail(`dist/VERSION=${distVersion} 与根 VERSION=${version} 不一致`);

const distHtml = fs.readFileSync(path.join(DIST, 'index.html'), 'utf8');
const originMatch = distHtml.match(/property="og:url" content="([^"]+)"/);
if (!originMatch) fail('dist/index.html 缺少 og:url');
const siteOrigin = new URL(originMatch[1]).origin;

// 解析 Cloudflare Pages _headers：路径行顶格，header 行缩进，支持 /*、/foo、/foo/*。
function parseHeaders(file) {
  const rules = [];
  let current = null;
  for (const raw of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    if (!/^\s/.test(raw)) {
      current = { pattern: trimmed, headers: {} };
      rules.push(current);
      continue;
    }
    if (!current) fail(`_headers 出现无归属的 header：${raw}`);
    const idx = raw.indexOf(':');
    if (idx < 0) continue;
    current.headers[raw.slice(0, idx).trim()] = raw.slice(idx + 1).trim();
  }
  return rules;
}

const headerRules = parseHeaders(path.join(DIST, '_headers'));

// 解析 Cloudflare Pages _redirects，并在预检服务里按规则路由。
// 这样若有人误加 `/* /index.html 200`，/api/health 会真的变成 200 首页，下面的断言就会红。
function parseRedirects(file) {
  const rules = [];
  for (const raw of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const parts = trimmed.split(/\s+/);
    if (parts.length < 2) fail(`_redirects 规则不完整：${raw}`);
    const [from, to, status = '302'] = parts;
    if (!from.startsWith('/')) fail(`_redirects 来源必须以 / 开头：${raw}`);
    if (!['200', '301', '302', '303', '307', '308'].includes(status)) {
      fail(`_redirects 使用了不支持的状态码 ${status}（仅 200/301/302/303/307/308）：${raw}`);
    }
    rules.push({ from, to, status });
  }
  return rules;
}
const redirectRules = parseRedirects(path.join(DIST, '_redirects'));

// 只实现预检需要的 * 通配；Cloudflare 的 :splat 目标占位符一并支持。
function matchRedirect(pathname) {
  for (const rule of redirectRules) {
    const star = rule.from.indexOf('*');
    if (star < 0) {
      if (rule.from === pathname) return { rule, splat: '' };
      continue;
    }
    const prefix = rule.from.slice(0, star);
    const suffix = rule.from.slice(star + 1);
    if (pathname.startsWith(prefix) && pathname.endsWith(suffix)) {
      return { rule, splat: pathname.slice(prefix.length, pathname.length - suffix.length) };
    }
  }
  return null;
}

function matchesPattern(pattern, pathname) {
  if (pattern === '/*') return true;
  if (pattern.endsWith('/*')) return pathname.startsWith(pattern.slice(0, -1));
  return pathname === pattern;
}
function headersFor(pathname) {
  const candidates = pathname === '/' ? ['/', '/index.html'] : [pathname];
  const out = {};
  for (const rule of headerRules) {
    if (candidates.some((p) => matchesPattern(rule.pattern, p))) Object.assign(out, rule.headers);
  }
  return out;
}

const mime = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

function send(res, status, body, headers = {}) {
  const buf = Buffer.isBuffer(body) ? body : Buffer.from(body);
  res.writeHead(status, {
    'Content-Type': headers['Content-Type'] || 'text/html; charset=utf-8',
    'Content-Length': buf.length,
    ...headers,
  });
  res.end(buf);
}

function send404(res, pathname) {
  const page = fs.readFileSync(path.join(DIST, '404.html'));
  send(res, 404, page, {
    ...headersFor('/404.html'),
    'Content-Type': 'text/html; charset=utf-8',
    'X-Content-Type-Options': 'nosniff',
  });
}

const server = http.createServer((req, res) => {
  try {
    const url = new URL(req.url, 'http://127.0.0.1');
    let pathname;
    try {
      pathname = decodeURIComponent(url.pathname);
    } catch (_) {
      return send404(res, url.pathname);
    }
    // 先套 _redirects；200 rewrite 会继续走静态文件，3xx 直接返回 Location。
    const redirect = matchRedirect(pathname);
    if (redirect) {
      const dest = redirect.rule.to.replace(':splat', redirect.splat);
      if (redirect.rule.status === '200') {
        pathname = new URL(dest, 'http://127.0.0.1').pathname;
      } else {
        res.writeHead(Number(redirect.rule.status), {
          'Location': dest,
          'Cache-Control': 'no-store',
          'Content-Length': 0,
        });
        res.end();
        return;
      }
    }
    // 纯静态部署没有 API：明确 404，绝不返回首页 HTML 或 200 JSON。
    if (pathname === '/api' || pathname.startsWith('/api/')) return send404(res, pathname);
    // 下划线文件是托管配置，不应对外暴露。
    if (pathname === '/_headers' || pathname === '/_redirects') return send404(res, pathname);
    if (pathname === '/') pathname = '/index.html';

    const filePath = path.normalize(path.join(DIST, pathname));
    if (!filePath.startsWith(DIST + path.sep)) return send404(res, pathname);
    if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) return send404(res, pathname);

    const isHead = req.method === 'HEAD';
    const headers = headersFor(pathname);
    headers['Content-Type'] = mime[path.extname(filePath).toLowerCase()] || 'application/octet-stream';
    const body = fs.readFileSync(filePath);
    res.writeHead(200, { ...headers, 'Content-Length': body.length });
    res.end(isHead ? undefined : body);
  } catch (err) {
    console.error(err);
    send(res, 500, 'internal preflight error');
  }
});

await new Promise((resolve, reject) => {
  server.once('error', reject);
  server.listen(0, '127.0.0.1', resolve);
});
const base = `http://127.0.0.1:${server.address().port}`;
console.log(`静态预检服务：${base}（dist=${DIST}）`);

const failures = [];
function check(name, ok, detail = '') {
  if (ok) console.log(`✓ ${name}${detail ? `：${detail}` : ''}`);
  else {
    console.error(`✗ ${name}${detail ? `：${detail}` : ''}`);
    failures.push(name);
  }
}
async function get(pathname) {
  const res = await fetch(base + pathname, { redirect: 'manual' });
  return { res, body: await res.text() };
}

try {
  const home = await get('/');
  check('首页可开', home.res.status === 200 && home.body.includes('<title>霓虹心事'), `HTTP ${home.res.status}`);
  check('首页 no-cache', /no-cache/.test(home.res.headers.get('cache-control') || ''), home.res.headers.get('cache-control') || '缺失');

  const api = await get('/api/health');
  check('/api/health 明确 404', api.res.status === 404, `HTTP ${api.res.status}`);
  check('/api/health 不返回 200 JSON', !api.body.includes('"ok":true') && api.body.includes('这扇门后面没有房间'));

  const index = await get('/index.html');
  check('首页安全头', index.res.headers.get('x-frame-options') === 'DENY' && index.res.headers.get('x-content-type-options') === 'nosniff');
  check('首页 CSP frame-ancestors', (index.res.headers.get('content-security-policy') || '').includes("frame-ancestors 'none'"));

  const js = await get(`/bundle.js?v=${version}`);
  check('bundle 可命中', js.res.status === 200, `HTTP ${js.res.status}`);
  check('bundle 缓存头', (js.res.headers.get('cache-control') || '').includes('max-age=604800'), js.res.headers.get('cache-control') || '缺失');

  const css = await get(`/style.css?v=${version}`);
  check('style 可命中', css.res.status === 200, `HTTP ${css.res.status}`);
  check('style 缓存头', (css.res.headers.get('cache-control') || '').includes('max-age=604800'), css.res.headers.get('cache-control') || '缺失');

  const asset = await get('/assets/og-cover.jpg');
  check('OG 图可命中', asset.res.status === 200 && (asset.res.headers.get('content-type') || '').startsWith('image/'), `HTTP ${asset.res.status}`);
  check('OG 图缓存头', (asset.res.headers.get('cache-control') || '').includes('max-age=604800'), asset.res.headers.get('cache-control') || '缺失');

  const versionRes = await get('/VERSION');
  check('/VERSION 可读', versionRes.res.status === 200 && versionRes.body.trim() === version, versionRes.body.trim());
  check('/VERSION no-store', (versionRes.res.headers.get('cache-control') || '').includes('no-store'), versionRes.res.headers.get('cache-control') || '缺失');

  const missing = await get('/definitely-not-found');
  check('普通缺失路径 404', missing.res.status === 404 && missing.body.includes('这扇门后面没有房间'), `HTTP ${missing.res.status}`);

  const robots = await get('/robots.txt');
  check('robots 注入 SITE_ORIGIN', robots.body.includes(`Sitemap: ${siteOrigin}/sitemap.xml`));

  const sitemap = await get('/sitemap.xml');
  check('sitemap 注入 SITE_ORIGIN', sitemap.body.includes(`<loc>${siteOrigin}/</loc>`));

  const og = await get('/index.html');
  check('OG 使用 SITE_ORIGIN', og.body.includes(`content="${siteOrigin}/assets/og-cover.jpg"`) && og.body.includes(`content="${siteOrigin}/"`));

  // 三个对外索引文件必须同时满足：无构建占位符、无已废弃主机名。
  const OLD_SITE_HOST_RE = /(?:oh|uw|ue)\.sbbz\.tech/i;
  for (const [label, body] of [['OG', og.body], ['robots', robots.body], ['sitemap', sitemap.body]]) {
    check(`${label} 无 __SITE_ORIGIN__ 残留`, !body.includes('__SITE_ORIGIN__'));
    check(`${label} 无旧域名`, !OLD_SITE_HOST_RE.test(body));
  }

  const hiddenHeaders = await get('/_headers');
  const hiddenRedirects = await get('/_redirects');
  check('_headers 不作为资源暴露', hiddenHeaders.res.status === 404);
  check('_redirects 不作为资源暴露', hiddenRedirects.res.status === 404);

  console.log(`\nSITE_ORIGIN=${siteOrigin}`);
  console.log(`VERSION=${version}`);
} finally {
  server.close();
}

if (failures.length) {
  console.error(`\n静态预检失败 ${failures.length} 项：${failures.join('、')}`);
  process.exit(1);
}
console.log('\n静态预检通过：首页、API 404、缓存头、域名注入均符合预期。');
