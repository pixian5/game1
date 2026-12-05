#!/usr/bin/env node
/* global AbortSignal, Request, Response */
/* ===== 本地部署 / 回滚演练 =====
 * 目的：不碰 Cloudflare，只用 release/<版本>/site.tar.gz 在临时目录起一个
 *       近似 Pages 的静态服务，按部署清单验证发布包本身和回滚包。
 *
 * 覆盖：
 *   1. SHA256SUMS + manifest 与归档字节校验；
 *   2. tar 解压到 mkdtemp 临时目录；
 *   3. 随机端口静态服务，应用 _headers / _redirects；
 *   4. /api/health 直接执行仓库里的 functions/api/health.js（Cloudflare Pages Functions 在部署时提供，不在 dist 包里）；
 *   5. /VERSION、首页、privacy.html 的缓存头，以及未知路径 /api/* 的 404 行为；
 *   6. 部署 0.9.71 → 回滚 0.9.70 的顺序演练与耗时。
 *
 * 用法：
 *   node tools/rehearse-deploy.mjs
 *   node tools/rehearse-deploy.mjs --from-dir <根目录>
 *     # 根目录下放版本子目录，例如 <根>/0.9.72/、<根>/0.9.70/，
 *     # 每个子目录都必须有 site.tar.gz、manifest.json、SHA256SUMS。
 *   node tools/rehearse-deploy.mjs --keep   # 保留临时解压目录，便于排查
 *
 * 说明：这是本地演练，不模拟 DNS、Cloudflare 边缘缓存、D1 或真实 Pages 发布。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HEALTH_FUNCTION = path.join(ROOT, 'functions', 'api', 'health.js');
const KEEP = process.argv.includes('--keep');

function failStartup(message) {
  console.error(`✗ ${message}`);
  process.exit(2);
}

function compareVersionsDesc(a, b) {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i += 1) {
    const diff = (pb[i] || 0) - (pa[i] || 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

// --from-dir 让 CI 复用下载下来的 artifact，而不是在 CI 里重新 build。
// 约定根目录下是版本子目录，避免把运行时临时路径硬编码进脚本。
let RELEASE_ROOT = path.join(ROOT, 'release');
let CASES = [
  { label: '部署演练', version: '0.9.71' },
  { label: '回滚演练', version: '0.9.70' },
];
const fromDirIndex = process.argv.indexOf('--from-dir');
if (fromDirIndex >= 0) {
  const value = process.argv[fromDirIndex + 1];
  if (!value || value.startsWith('--')) failStartup('--from-dir 需要目录参数');
  const fromDir = path.resolve(process.cwd(), value);
  if (!fs.existsSync(fromDir) || !fs.statSync(fromDir).isDirectory()) {
    failStartup(`--from-dir 目录不存在或不是目录：${fromDir}`);
  }
  const packageDirs = fs.readdirSync(fromDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .filter((name) => fs.existsSync(path.join(fromDir, name, 'site.tar.gz')))
    .map((version) => ({ version, label: version === '0.9.70' ? '回滚演练' : '部署演练' }))
    .sort((a, b) => compareVersionsDesc(a.version, b.version));
  if (packageDirs.length !== 2) {
    failStartup(`--from-dir 需要恰好 2 个发布包子目录（当前 ${packageDirs.length} 个）：${fromDir}`);
  }
  RELEASE_ROOT = fromDir;
  CASES = packageDirs.map(({ version }) => ({
    label: version === packageDirs[0].version ? '部署演练' : '回滚演练',
    version,
  }));
  // 最新版本必须是部署，另一个是回滚；上面的排序已保证，保留显式标签便于日志阅读。
  CASES[0].label = '部署演练';
  CASES[1].label = '回滚演练';
} else {
  // 本地默认仍用当前 VERSION + 固定回滚基线 0.9.70。
  const currentVersion = fs.readFileSync(path.join(ROOT, 'VERSION'), 'utf8').trim();
  CASES = [
    { label: '部署演练', version: currentVersion },
    { label: '回滚演练', version: '0.9.70' },
  ];
}

const failures = [];
const results = [];

function nowMs() {
  return Number(process.hrtime.bigint() / 1000000n);
}

function log(message = '') {
  console.log(message);
}

function check(label, detailedStep, ok, detail = '') {
  if (ok) {
    log(`  ✓ ${label}${detail ? `：${detail}` : ''}`);
    return true;
  }
  const message = `${detailedStep}：${label}${detail ? `（${detail}）` : ''}`;
  failures.push({ caseLabel: currentCase?.label || '前置检查', step: detailedStep, message });
  log(`  ✗ ${message}`);
  return false;
}

let currentCase = null;

function sha256File(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function readText(file) {
  return fs.readFileSync(file, 'utf8');
}

function verifySums(packageDir) {
  const sumsPath = path.join(packageDir, 'SHA256SUMS');
  if (!fs.existsSync(sumsPath)) throw new Error('SHA256SUMS 缺失');
  const lines = readText(sumsPath).split(/\r?\n/).filter(Boolean);
  if (!lines.length) throw new Error('SHA256SUMS 为空');

  const checked = [];
  for (const line of lines) {
    const match = line.trim().match(/^([a-f0-9]{64})\s+\*?(.+)$/i);
    if (!match) throw new Error(`无法解析 SHA256SUMS 行：${line}`);
    const [, expected, name] = match;
    const file = path.join(packageDir, name);
    if (!fs.existsSync(file)) throw new Error(`SHA256SUMS 指向的文件不存在：${name}`);
    const actual = sha256File(file);
    if (actual !== expected.toLowerCase()) {
      throw new Error(`${name} SHA256 不一致：期望 ${expected}，实际 ${actual}`);
    }
    checked.push(name);
  }
  return checked;
}

function verifyManifest(packageDir, expectedVersion) {
  const manifestPath = path.join(packageDir, 'manifest.json');
  if (!fs.existsSync(manifestPath)) throw new Error('manifest.json 缺失');
  const manifest = JSON.parse(readText(manifestPath));
  if (manifest.version !== expectedVersion) {
    throw new Error(`manifest.version=${manifest.version}，期望 ${expectedVersion}`);
  }
  if (manifest.archive !== 'site.tar.gz') {
    throw new Error(`manifest.archive=${manifest.archive}，期望 site.tar.gz`);
  }
  const archivePath = path.join(packageDir, manifest.archive);
  if (!fs.existsSync(archivePath)) throw new Error(`${manifest.archive} 缺失`);
  const archiveBytes = fs.statSync(archivePath).size;
  if (manifest.archive_bytes !== archiveBytes) {
    throw new Error(`manifest.archive_bytes=${manifest.archive_bytes}，实际 ${archiveBytes}`);
  }
  const archiveSha = sha256File(archivePath);
  if (manifest.archive_sha256 !== archiveSha) {
    throw new Error(`manifest.archive_sha256 与实际归档不一致`);
  }
  return { manifest, archiveBytes, archiveSha };
}

function extractArchive(archivePath, targetDir) {
  const result = spawnSync('tar', ['-xzf', archivePath, '-C', targetDir], {
    encoding: 'utf8',
    stdio: 'pipe',
  });
  if (result.error) throw new Error(`tar 启动失败：${result.error.message}`);
  if (result.status !== 0) {
    throw new Error(`tar 解压失败（退出码 ${result.status}）：${(result.stderr || '').trim()}`);
  }
}

function parseHeaders(file) {
  const rules = [];
  let current = null;
  for (const raw of readText(file).split(/\r?\n/)) {
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    if (!/^\s/.test(raw)) {
      current = { pattern: trimmed, headers: {} };
      rules.push(current);
      continue;
    }
    if (!current) throw new Error(`_headers 出现无归属的 header：${raw}`);
    const idx = raw.indexOf(':');
    if (idx < 0) continue;
    current.headers[raw.slice(0, idx).trim().toLowerCase()] = raw.slice(idx + 1).trim();
  }
  return rules;
}

function parseRedirects(file) {
  const rules = [];
  for (const raw of readText(file).split(/\r?\n/)) {
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const parts = trimmed.split(/\s+/);
    if (parts.length < 2) throw new Error(`_redirects 规则不完整：${raw}`);
    const [from, to, status = '302'] = parts;
    if (!from.startsWith('/')) throw new Error(`_redirects 来源必须以 / 开头：${raw}`);
    if (!['200', '301', '302', '303', '307', '308'].includes(status)) {
      throw new Error(`_redirects 使用了不支持的状态码 ${status}：${raw}`);
    }
    rules.push({ from, to, status });
  }
  return rules;
}

function matchesPattern(pattern, pathname) {
  if (pattern === '/*') return true;
  if (pattern.endsWith('/*')) return pathname.startsWith(pattern.slice(0, -1));
  return pathname === pattern;
}

function headersFor(rules, pathname) {
  const candidates = pathname === '/' ? ['/', '/index.html'] : [pathname];
  const out = {};
  for (const rule of rules) {
    if (candidates.some((candidate) => matchesPattern(rule.pattern, candidate))) {
      Object.assign(out, rule.headers);
    }
  }
  return out;
}

function matchRedirect(rules, pathname) {
  for (const rule of rules) {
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

async function loadHealthHandler() {
  if (!fs.existsSync(HEALTH_FUNCTION)) throw new Error('functions/api/health.js 缺失');
  const source = readText(HEALTH_FUNCTION);
  const { code } = esbuild.transformSync(source, {
    loader: 'js',
    format: 'cjs',
    target: 'node20',
    platform: 'node',
  });
  const mod = { exports: {} };
  new Function('module', 'exports', code)(mod, mod.exports);
  const handler = mod.exports.onRequestGet;
  if (typeof handler !== 'function') throw new Error('functions/api/health.js 未导出 onRequestGet');
  return handler;
}

function mimeFor(file) {
  const map = {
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
  return map[path.extname(file).toLowerCase()] || 'application/octet-stream';
}

function send(res, status, body, headers = {}, method = 'GET') {
  const buf = Buffer.isBuffer(body) ? body : Buffer.from(body);
  res.writeHead(status, {
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Length': buf.length,
    ...headers,
  });
  res.end(method === 'HEAD' ? undefined : buf);
}

async function startStaticServer(rootDir, healthHandler, version) {
  const headerRules = parseHeaders(path.join(rootDir, '_headers'));
  const redirectRules = parseRedirects(path.join(rootDir, '_redirects'));
  const notFoundBody = fs.readFileSync(path.join(rootDir, '404.html'));

  const server = http.createServer(async (req, res) => {
    try {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        return send(res, 405, 'method not allowed', { 'Content-Type': 'text/plain; charset=utf-8' }, req.method);
      }

      const url = new URL(req.url, 'http://127.0.0.1');
      let pathname;
      try {
        pathname = decodeURIComponent(url.pathname);
      } catch (_) {
        return send404(res, url.pathname);
      }

      function send404(targetPath) {
        const headers = {
          ...headersFor(headerRules, '/404.html'),
          ...headersFor(headerRules, targetPath),
          'Content-Type': 'text/html; charset=utf-8',
        };
        return send(res, 404, notFoundBody, headers, req.method);
      }

      // Pages Functions 先于静态资源与 _redirects 执行。
      if (pathname === '/api/health') {
        const response = await healthHandler({
          request: new Request(`http://rehearsal.local${pathname}`, { method: req.method }),
          env: {
            ASSETS: {
              fetch: async () => new Response(version, {
                status: 200,
                headers: { 'Content-Type': 'text/plain' },
              }),
            },
          },
        });
        const body = await response.text();
        const headers = Object.fromEntries(response.headers);
        headers['Content-Type'] = 'application/json; charset=utf-8';
        return send(res, response.status, body, headers, req.method);
      }

      const redirect = matchRedirect(redirectRules, pathname);
      if (redirect) {
        const dest = redirect.rule.to.replace(':splat', redirect.splat);
        if (redirect.rule.status === '200') {
          pathname = new URL(dest, 'http://127.0.0.1').pathname;
        } else {
          res.writeHead(Number(redirect.rule.status), {
            Location: dest,
            'Cache-Control': 'no-store',
            'Content-Length': 0,
          });
          res.end();
          return;
        }
      }

      // 静态站没有账号服务；除 /api/health 外必须明确 404，不能落入 SPA 首页。
      if (pathname === '/api' || pathname.startsWith('/api/')) return send404(pathname);
      if (pathname === '/_headers' || pathname === '/_redirects') return send404(pathname);
      if (pathname === '/') pathname = '/index.html';

      const filePath = path.resolve(rootDir, `.${pathname}`);
      if (filePath !== rootDir && !filePath.startsWith(`${rootDir}${path.sep}`)) {
        return send404(pathname);
      }
      if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) return send404(pathname);

      const headers = headersFor(headerRules, pathname);
      headers['Content-Type'] = mimeFor(filePath);
      return send(res, 200, fs.readFileSync(filePath), headers, req.method);
    } catch (err) {
      log(`  ! 本地服务异常：${err.stack || err.message}`);
      if (!res.headersSent) {
        send(res, 500, 'rehearsal server error', { 'Content-Type': 'text/plain; charset=utf-8' });
      } else {
        res.end();
      }
    }
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  return {
    server,
    base: `http://127.0.0.1:${server.address().port}`,
    headerRules,
    redirectRules,
  };
}

async function closeServer(server) {
  await new Promise((resolve) => server.close(resolve));
}

async function get(base, pathname, timeoutMs = 5000) {
  const started = nowMs();
  const res = await fetch(`${base}${pathname}`, {
    redirect: 'manual',
    signal: AbortSignal.timeout(timeoutMs),
  });
  const body = await res.text();
  return { status: res.status, headers: res.headers, body, ms: nowMs() - started };
}

function header(res, name) {
  return res.headers.get(name) || '';
}

function hasSecurityHeaders(res) {
  const expected = [
    ['strict-transport-security', 'max-age=31536000'],
    ['x-content-type-options', 'nosniff'],
    ['referrer-policy', 'strict-origin-when-cross-origin'],
    ['x-frame-options', 'DENY'],
    ['content-security-policy', "frame-ancestors 'none'"],
    ['permissions-policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=()'],
    ['x-robots-tag', 'noindex'],
  ];
  return expected.every(([name, value]) => header(res, name).toLowerCase() === value.toLowerCase());
}

async function verifyRunningRelease(serverInfo, expectedVersion) {
  const { base, headerRules, redirectRules } = serverInfo;
  const timings = {};
  const verifyStarted = nowMs();
  let started = nowMs();

  const version = await get(base, '/VERSION');
  timings.versionMs = nowMs() - started;
  check('/VERSION 可读取且版本正确', '验证 /VERSION', version.status === 200 && version.body.trim() === expectedVersion,
    `HTTP ${version.status}，body=${JSON.stringify(version.body.trim())}`);
  check('/VERSION Cache-Control=no-store', '验证 /VERSION 缓存头', /no-store/i.test(header(version, 'cache-control')),
    header(version, 'cache-control') || '缺失');

  started = nowMs();
  const home = await get(base, '/');
  timings.homeMs = nowMs() - started;
  check('首页可打开', '验证首页', home.status === 200 && home.body.includes('<title>霓虹心事'),
    `HTTP ${home.status}`);
  check('首页 Cache-Control=no-cache', '验证首页缓存头', /no-cache/i.test(header(home, 'cache-control')),
    header(home, 'cache-control') || '缺失');

  started = nowMs();
  const privacy = await get(base, '/privacy.html');
  timings.privacyMs = nowMs() - started;
  check('/privacy.html 可打开', '验证隐私页', privacy.status === 200 && (privacy.body.includes('隐私') || privacy.body.toLowerCase().includes('privacy')),
    `HTTP ${privacy.status}`);
  check('/privacy.html Cache-Control=no-cache', '验证隐私页缓存头', /no-cache/i.test(header(privacy, 'cache-control')),
    header(privacy, 'cache-control') || '缺失');

  started = nowMs();
  // 0.9.81：新包用 hashed bundle；0.9.70 回滚 fixture 仍是 legacy bundle.js。
  const coreMatch = home.body.match(/bundle(?:\.[0-9a-f]{8})?\.js/);
  const coreName = coreMatch ? coreMatch[0] : 'bundle.js';
  const asset = await get(base, `/${coreName}?v=${expectedVersion}`);
  timings.bundleMs = nowMs() - started;
  check(`${coreName} 可加载（页面可用）`, '验证页面资源', asset.status === 200 && asset.body.length > 0,
    `HTTP ${asset.status}，${asset.body.length} bytes`);
  const assetCache = header(asset, 'cache-control');
  const expectedCache = /^bundle\.[0-9a-f]{8}\.js$/.test(coreName) ? /immutable/i.test(assetCache) && /max-age=31536000/i.test(assetCache) : /max-age=604800/i.test(assetCache);
  check(`${coreName} Cache-Control 符合预期`, '验证资源缓存头', expectedCache, assetCache || '缺失');

  // _redirects 当前没有规则；验证的是它“不把未知路径兜底成首页”的约束。
  started = nowMs();
  const missing = await get(base, '/definitely-not-found');
  const apiMissing = await get(base, '/api/account/sessions');
  timings.redirectsMs = nowMs() - started;
  check('_redirects 生效：未知路径为 404', '验证 _redirects', missing.status === 404 && missing.body.includes('这扇门后面没有房间'),
    `HTTP ${missing.status}，规则 ${redirectRules.length} 条`);
  check('_redirects 生效：/api/* 不回落首页', '验证 _redirects', apiMissing.status === 404 && !apiMissing.body.includes('<title>霓虹心事'),
    `HTTP ${apiMissing.status}`);
  check('/api/* 404 带 noindex + no-store', '验证 /api/* 404 头',
    /noindex/i.test(header(apiMissing, 'x-robots-tag')) && /no-store/i.test(header(apiMissing, 'cache-control')),
    `${header(apiMissing, 'x-robots-tag') || '缺失'} / ${header(apiMissing, 'cache-control') || '缺失'}`);
  check('_headers 不作为资源暴露', '验证隐藏配置', (await get(base, '/_headers')).status === 404);
  check('_redirects 不作为资源暴露', '验证隐藏配置', (await get(base, '/_redirects')).status === 404);

  started = nowMs();
  const health = await get(base, '/api/health');
  timings.healthMs = nowMs() - started;
  let healthJson = null;
  try { healthJson = JSON.parse(health.body); } catch (_) {}
  check('/api/health 返回 200 JSON', '验证 /api/health',
    health.status === 200 && !!healthJson, `HTTP ${health.status}`);
  check('/api/health 是静态模式', '验证 /api/health',
    healthJson?.service === 'neon-static' && healthJson?.mode === 'static',
    healthJson ? `service=${healthJson.service} mode=${healthJson.mode}` : '无法解析 JSON');
  check('/api/health 版本与发布包一致', '验证 /api/health',
    healthJson?.version === expectedVersion, healthJson?.version || '缺失');
  check('/api/health Cache-Control=no-store', '验证 /api/health 缓存头',
    /no-store/i.test(header(health, 'cache-control')), header(health, 'cache-control') || '缺失');
  check('/api/health 7 个安全头一致', '验证 /api/health 安全头', hasSecurityHeaders(health));
  check('/api/health 不返回首页 HTML', '验证 /api/health', !health.body.includes('<title>霓虹心事'));

  timings.verifyMs = nowMs() - verifyStarted;
  return { timings, counts: { headerRules: headerRules.length, redirectRules: redirectRules.length } };
}

async function rehearseCase(healthHandler, { label, version }) {
  currentCase = { label, version };
  const packageDir = path.join(RELEASE_ROOT, version);
  const archivePath = path.join(packageDir, 'site.tar.gz');
  const startedAll = nowMs();
  const timings = {};
  let tempDir = null;
  let serverInfo = null;

  log(`\n=== ${label}：${version} ===`);
  try {
    let started = nowMs();
    const sums = verifySums(packageDir);
    const { manifest, archiveBytes, archiveSha } = verifyManifest(packageDir, version);
    timings.packageMs = nowMs() - started;
    check('SHA256SUMS 自校验通过', '包校验', true, `${sums.join('、')}`);
    check('manifest 与归档字节/SHA 一致', '包校验', true,
      `${archiveBytes} bytes / ${archiveSha.slice(0, 12)}…`);
    if (manifest.git_dirty) {
      log(`  ! manifest.git_dirty=true（本地包按 release/${version} 原样演练）`);
    }

    started = nowMs();
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), `rehearse-${version}-`));
    extractArchive(archivePath, tempDir);
    timings.extractMs = nowMs() - started;
    for (const file of ['index.html', 'privacy.html', '404.html', 'VERSION', '_headers', '_redirects']) {
      if (!fs.existsSync(path.join(tempDir, file))) {
        check(`解压后缺少 ${file}`, '解压', false);
      }
    }
    check('tar 解压完成且关键文件齐全', '解压', true, tempDir);

    started = nowMs();
    serverInfo = await startStaticServer(tempDir, healthHandler, version);
    timings.serverMs = nowMs() - started;
    check('随机端口本地服务启动', '启动服务', true, serverInfo.base);
    check('_headers 规则可解析', '启动服务', serverInfo.headerRules.length > 0, `${serverInfo.headerRules.length} 条`);
    check('_redirects 规则可解析', '启动服务', true, `${serverInfo.redirectRules.length} 条`);

    started = nowMs();
    await verifyRunningRelease(serverInfo, version);
    timings.verifyMs = nowMs() - started;
    timings.totalMs = nowMs() - startedAll;
    results.push({ label, version, timings, ok: !failures.some((failure) => failure.caseLabel === label) });
    log(`  耗时：包校验 ${timings.packageMs}ms / 解压 ${timings.extractMs}ms / 启动 ${timings.serverMs}ms / 验证 ${timings.verifyMs}ms / 合计 ${timings.totalMs}ms`);
    return true;
  } catch (err) {
    timings.totalMs = nowMs() - startedAll;
    failures.push({ caseLabel: label, step: '演练异常', message: err.message });
    log(`  ✗ 演练异常：${err.message}`);
    results.push({ label, version, timings, ok: false });
    return false;
  } finally {
    if (serverInfo) await closeServer(serverInfo.server);
    if (tempDir && !KEEP) fs.rmSync(tempDir, { recursive: true, force: true });
    if (tempDir && KEEP) log(`  保留临时目录：${tempDir}`);
    currentCase = null;
  }
}

async function main() {
  log('本地部署 / 回滚演练（不部署、不碰 Cloudflare、不改 DNS）');
  for (const item of CASES) {
    const dir = path.join(RELEASE_ROOT, item.version);
    if (!fs.existsSync(path.join(dir, 'site.tar.gz'))) {
      failures.push({ caseLabel: item.label, step: '前置检查', message: `缺少 ${dir}/site.tar.gz` });
      log(`\n=== ${item.label}：${item.version} ===`);
      log(`  ✗ 前置检查：缺少 ${dir}/site.tar.gz`);
    }
  }
  if (failures.length) {
    log('\n✗ 演练未开始：发布包不齐');
    process.exit(1);
  }

  const healthHandler = await loadHealthHandler();
  for (const item of CASES) {
    await rehearseCase(healthHandler, item);
  }

  log('\n=== 汇总 ===');
  for (const result of results) {
    const t = result.timings;
    log(`${result.label}（${result.version}）：包校验 ${t.packageMs ?? '-'}ms / 解压 ${t.extractMs ?? '-'}ms / 启动 ${t.serverMs ?? '-'}ms / 验证 ${t.verifyMs ?? '-'}ms / 合计 ${t.totalMs ?? '-'}ms`);
  }
  if (failures.length) {
    log(`\n✗ 演练失败 ${failures.length} 项：`);
    for (const failure of failures) log(`  - [${failure.caseLabel}] ${failure.step}：${failure.message}`);
    process.exit(1);
  }
  log(`\n✓ 演练通过：${CASES[0].version} 部署验证、${CASES[1].version} 回滚验证均成功`);
}

main().catch((err) => {
  log(`\n✗ 演练脚本异常：${err.stack || err.message}`);
  process.exit(1);
});
