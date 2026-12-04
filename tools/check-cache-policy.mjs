#!/usr/bin/env node
/* global AbortSignal */
/* ===== 静态资源缓存策略断言 =====
 * 由 tools/static-preflight.mjs 在本地预检服务启动后调用，避免只靠人眼看 _headers。
 *
 * 断言：
 *   1) 所有 HTML 与 /VERSION 禁止强缓存：no-cache / no-store，或 max-age=0 + must-revalidate；
 *   2) 文件名带内容 hash 的静态资源：Cache-Control 必须含 immutable 且 max-age >= 30 天；
 *   3) _headers 里声明的静态路径必须能在 dist 中找到对应文件或非空目录。
 *
 * 用法：
 *   node tools/check-cache-policy.mjs --base http://127.0.0.1:8788
 *   node tools/check-cache-policy.mjs --selftest
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPT = fileURLToPath(import.meta.url);

export const MIN_HASHED_MAX_AGE = 30 * 24 * 60 * 60;

// 内容 hash 常见形式：app.abc12345.js、app-abc12345.css、asset.deadbeef.webp。
// 只认 8 位以上十六进制，避免把普通语义化文件名（如 story-en-translations-10.js）误判。
const HASHED_ASSET_RE = /(?:^|\/)[^/]*[.-][a-f0-9]{8,}(?:[.-][^/]+)?\.[a-z0-9]+$/i;

function listFiles(dir, prefix = '') {
  const out = [];
  for (const name of fs.readdirSync(dir)) {
    const full = path.join(dir, name);
    const rel = prefix ? `${prefix}/${name}` : name;
    if (fs.statSync(full).isDirectory()) out.push(...listFiles(full, rel));
    else out.push(rel);
  }
  return out;
}

export function parseCacheControl(value) {
  const directives = new Map();
  for (const part of String(value || '').split(',')) {
    const token = part.trim();
    if (!token) continue;
    const idx = token.indexOf('=');
    const name = (idx < 0 ? token : token.slice(0, idx)).trim().toLowerCase();
    const raw = idx < 0 ? '' : token.slice(idx + 1).trim().replace(/^"|"$/g, '');
    directives.set(name, raw);
  }
  return directives;
}

// no-store 比 no-cache 更严格，同样视为“禁止强缓存”。
export function isNoCache(value) {
  const cc = parseCacheControl(value);
  if (cc.has('no-cache') || cc.has('no-store')) return true;
  return cc.get('max-age') === '0' && cc.has('must-revalidate');
}

export function isImmutableLongCache(value) {
  const cc = parseCacheControl(value);
  if (!cc.has('immutable')) return false;
  if (cc.has('no-cache') || cc.has('no-store')) return false;
  const maxAge = Number(cc.get('max-age'));
  return Number.isFinite(maxAge) && maxAge >= MIN_HASHED_MAX_AGE;
}

export function parseHeaderRules(text) {
  const rules = [];
  let current = null;
  for (const raw of String(text || '').split(/\r?\n/)) {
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

function htmlPaths(distFiles) {
  return distFiles.filter(rel => rel.toLowerCase().endsWith('.html')).map(rel => `/${rel}`);
}

function checkHeaderPathCoverage(rules, distFiles) {
  const failures = [];
  const fileSet = new Set(distFiles);
  // /* 是全局安全头；/api/* 是静态站故意保留的虚拟 404 路由，不对应文件。
  const virtual = new Set(['/*', '/api/*']);

  for (const rule of rules) {
    if (virtual.has(rule.pattern)) continue;

    if (rule.pattern === '/') {
      if (!fileSet.has('index.html')) failures.push('_headers 路径 / 未匹配 dist 资源：index.html 不存在');
      continue;
    }

    if (rule.pattern.endsWith('/*')) {
      const prefix = rule.pattern.slice(1, -2);
      const hasFile = distFiles.some(rel => rel.startsWith(`${prefix}/`));
      if (!hasFile) failures.push(`_headers 路径 ${rule.pattern} 未匹配 dist 资源：目录 ${prefix}/ 不存在或为空`);
      continue;
    }

    if (rule.pattern.includes('*')) {
      failures.push(`_headers 路径 ${rule.pattern} 使用了不支持的星号位置`);
      continue;
    }

    const rel = rule.pattern.startsWith('/') ? rule.pattern.slice(1) : rule.pattern;
    if (!fileSet.has(rel)) failures.push(`_headers 路径 ${rule.pattern} 在 dist 中不存在`);
  }

  return failures;
}

async function fetchHeaders(base, pathname, timeoutMs) {
  const res = await fetch(`${base}${pathname}`, { redirect: 'manual', signal: AbortSignal.timeout(timeoutMs) });
  await res.text();
  return { status: res.status, cacheControl: res.headers.get('cache-control') || '' };
}

/**
 * 在已启动的本地预检服务上执行缓存策略检查。
 * @returns {{failures: string[], htmlPaths: string[], hashedPaths: string[], rules: object[]}}
 */
export async function checkCachePolicy({ base, dist = path.join(ROOT, 'dist'), timeoutMs = 5000 }) {
  const failures = [];
  const distFiles = listFiles(dist);
  const pages = ['/', ...htmlPaths(distFiles).filter(p => p !== '/index.html')];
  const hashedPaths = distFiles.filter(rel => HASHED_ASSET_RE.test(rel));

  for (const pathname of pages) {
    const result = await fetchHeaders(base, pathname, timeoutMs);
    if (result.status !== 200) {
      failures.push(`HTML 缓存策略 ${pathname}：HTTP ${result.status}，期望 200`);
    } else if (!isNoCache(result.cacheControl)) {
      failures.push(`HTML 缓存策略 ${pathname}：Cache-Control="${result.cacheControl || '缺失'}"，期望 no-cache 或 max-age=0, must-revalidate`);
    }
  }

  const versionResult = await fetchHeaders(base, '/VERSION', timeoutMs);
  if (versionResult.status !== 200) {
    failures.push(`/VERSION 缓存策略：HTTP ${versionResult.status}，期望 200`);
  } else if (!isNoCache(versionResult.cacheControl)) {
    failures.push(`/VERSION 缓存策略：Cache-Control="${versionResult.cacheControl || '缺失'}"，期望 no-cache 或 max-age=0, must-revalidate`);
  }

  for (const rel of hashedPaths) {
    const pathname = `/${rel}`;
    const result = await fetchHeaders(base, pathname, timeoutMs);
    if (result.status !== 200) {
      failures.push(`带 hash 资源 ${pathname}：HTTP ${result.status}，期望 200`);
    } else if (!isImmutableLongCache(result.cacheControl)) {
      failures.push(`带 hash 资源 ${pathname}：Cache-Control="${result.cacheControl || '缺失'}"，期望 immutable 且 max-age>=${MIN_HASHED_MAX_AGE}`);
    }
  }

  let rules = [];
  const headersPath = path.join(dist, '_headers');
  if (!fs.existsSync(headersPath)) {
    failures.push('_headers 缺失，无法校验路径覆盖');
  } else {
    try {
      rules = parseHeaderRules(fs.readFileSync(headersPath, 'utf8'));
      failures.push(...checkHeaderPathCoverage(rules, distFiles));
    } catch (err) {
      failures.push(`_headers 解析失败：${err.message}`);
    }
  }

  return { failures, htmlPaths: pages, hashedPaths, rules };
}

function runSelftest() {
  const failures = [];
  const expect = (name, ok, detail = '') => {
    if (ok) console.log(`✓ ${name}`);
    else {
      console.error(`✗ ${name}${detail ? `：${detail}` : ''}`);
      failures.push(name);
    }
  };

  // 负向：HTML 被改成 1 年强缓存必须判失败。
  expect('selftest：HTML max-age=31536000 被拒绝', !isNoCache('public, max-age=31536000'));
  expect('selftest：HTML no-cache 通过', isNoCache('no-cache'));
  expect('selftest：HTML max-age=0, must-revalidate 通过', isNoCache('public, max-age=0, must-revalidate'));
  expect('selftest：/VERSION no-store 通过', isNoCache('no-store'));
  // 负向：7 天缓存不能冒充 hashed 长缓存。
  expect('selftest：hashed 7 天缓存被拒绝', !isImmutableLongCache('public, max-age=604800, immutable'));
  expect('selftest：hashed 30 天 immutable 通过', isImmutableLongCache('public, max-age=2592000, immutable'));

  if (failures.length) {
    console.error(`\n缓存策略 selftest 失败 ${failures.length} 项`);
    process.exit(1);
  }
  console.log('\n缓存策略 selftest 通过：HTML 1 年缓存会被拒绝，hashed 7 天缓存会被拒绝。');
}

async function main() {
  if (process.argv.includes('--selftest')) {
    runSelftest();
    return;
  }
  const idx = process.argv.indexOf('--base');
  const base = idx >= 0 ? process.argv[idx + 1] : '';
  if (!base) {
    console.error('用法：node tools/check-cache-policy.mjs --base http://127.0.0.1:8788（或 --selftest）');
    process.exit(2);
  }
  const result = await checkCachePolicy({ base });
  if (result.failures.length) {
    for (const failure of result.failures) console.error(`✗ ${failure}`);
    console.error(`\n缓存策略检查失败 ${result.failures.length} 项。`);
    process.exit(1);
  }
  console.log(`✓ 缓存策略通过：HTML=${result.htmlPaths.length}，hashed=${result.hashedPaths.length}，_headers 路径=${result.rules.length}`);
}

if (path.resolve(process.argv[1] || '') === SCRIPT) {
  main().catch(err => {
    console.error(`✗ 缓存策略检查异常：${err.stack || err.message}`);
    process.exit(1);
  });
}
