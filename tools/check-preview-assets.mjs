#!/usr/bin/env node
/* ===== 预览站静态资源 200 断言 =====
 * 用途：发布 workflow 在 Pages health 版本断言之后，检查入口 HTML 里
 * <script src> 与 <link href> 引用的本地资源是否全部可访问。
 *
 * 用法：
 *   node tools/check-preview-assets.mjs \
 *     --manifest release/0.9.77/manifest.json \
 *     --base https://pixian5.github.io/game1/
 *
 * 规则：
 *   - 从 manifest.site_root（默认 dist/）读取 index.html；
 *   - 只检查 script[src]、link[href]；
 *   - 绝对 URL（http/https/协议相对）与 /api/* 跳过并单独计数；
 *   - 本地路径按 base 解析，逐个发 HEAD，必须全部 200；
 *   - 任一非 200 打印“路径 状态”并以 1 退出。
 */
import fs from 'node:fs';
import path from 'node:path';

const DEFAULT_BASE = 'https://pixian5.github.io/game1/';
const DEFAULT_TIMEOUT_MS = 15000;

function parseArgs(argv) {
  const args = { manifest: '', base: process.env.PREVIEW_BASE_URL || DEFAULT_BASE, timeout: DEFAULT_TIMEOUT_MS };
  for (let i = 0; i < argv.length; i += 1) {
    const key = argv[i];
    if (key === '--manifest') args.manifest = argv[++i] || '';
    else if (key === '--base') args.base = argv[++i] || '';
    else if (key === '--timeout') args.timeout = Number(argv[++i]) || DEFAULT_TIMEOUT_MS;
  }
  return args;
}

function fail(lines) {
  for (const line of lines) console.error(line);
  process.exit(1);
}

function decodeHtml(value) {
  return String(value)
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
}

function attrsOf(tag) {
  const attrs = {};
  const re = /\b([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g;
  let m;
  while ((m = re.exec(tag))) {
    attrs[m[1].toLowerCase()] = decodeHtml(m[2] ?? m[3] ?? m[4] ?? '');
  }
  return attrs;
}

function extractRefs(html) {
  const refs = [];
  const tagRe = /<(script|link)\b[^>]*>/gi;
  let m;
  while ((m = tagRe.exec(html))) {
    const tagName = m[1].toLowerCase();
    const attrs = attrsOf(m[0]);
    const raw = tagName === 'script' ? attrs.src : attrs.href;
    if (!raw) continue;
    refs.push({ tag: tagName, raw: raw.trim() });
  }
  return refs;
}

function classify(raw) {
  if (!raw || raw.startsWith('#')) return { kind: 'skip' };
  if (/^(data|blob|mailto|tel|javascript):/i.test(raw)) return { kind: 'skip' };
  if (/^\/\/[^/]/.test(raw) || /^https?:\/\//i.test(raw)) return { kind: 'external' };
  if (/^\/?api\//i.test(raw)) return { kind: 'api' };
  return { kind: 'local' };
}

function normalizeBase(base) {
  return base.endsWith('/') ? base : `${base}/`;
}

const args = parseArgs(process.argv.slice(2));
if (!args.manifest) fail(['✗ 缺少 --manifest <release/版本/manifest.json>']);
if (!args.base) fail(['✗ 缺少 --base <预览基址>']);

const manifestPath = path.resolve(args.manifest);
if (!fs.existsSync(manifestPath)) fail([`✗ manifest 不存在：${manifestPath}`]);

let manifest;
try {
  manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
} catch (err) {
  fail([`✗ manifest 不是合法 JSON：${manifestPath}`, `  ${err.message}`]);
}

const siteRoot = manifest.site_root || 'dist/';
const entry = manifest.entry || 'index.html';
const entryPath = path.resolve(process.cwd(), siteRoot, entry);
if (!fs.existsSync(entryPath)) fail([`✗ 入口 HTML 不存在：${entryPath}`]);

const html = fs.readFileSync(entryPath, 'utf8');
const refs = extractRefs(html);
const base = normalizeBase(args.base);
let baseUrl;
try {
  baseUrl = new URL(base);
} catch {
  fail([`✗ 预览基址不是合法 URL：${args.base}`]);
}

const locals = new Map();
const external = new Set();
const api = new Set();
for (const ref of refs) {
  const kind = classify(ref.raw);
  if (kind.kind === 'external') external.add(ref.raw);
  else if (kind.kind === 'api') api.add(ref.raw);
  else if (kind.kind === 'local') {
    let url;
    try {
      url = new URL(ref.raw, baseUrl);
    } catch {
      fail([`✗ 无法解析本地资源：${ref.raw}`]);
    }
    locals.set(url.href, { raw: ref.raw, url });
  }
}

console.log(`入口 HTML：${entryPath}`);
console.log(`预览基址：${base}`);
console.log(`跳过：外链 ${external.size} 个，/api ${api.size} 个`);

let ok = 0;
const failures = [];
for (const { raw, url } of locals.values()) {
  let status = 'ERR';
  let error = '';
  try {
    const res = await fetch(url, {
      method: 'HEAD',
      redirect: 'follow',
      cache: 'no-store',
      signal: globalThis.AbortSignal.timeout(args.timeout),
      headers: { 'Cache-Control': 'no-cache' },
    });
    status = res.status;
  } catch (err) {
    error = err && err.message ? err.message : String(err);
  }
  const display = `${url.pathname}${url.search}`;
  if (status === 200) {
    ok += 1;
    console.log(`✓ ${display} 200`);
  } else {
    const suffix = error ? `（${error}）` : '';
    failures.push({ raw, display, status, suffix });
    console.error(`✗ ${display} ${status}${suffix}`);
  }
}

console.log(`资源统计：本地 ${locals.size} 个，200=${ok}，非200=${failures.length}，外链跳过 ${external.size}，/api 跳过 ${api.size}`);
if (failures.length) {
  console.error('非 200 列表：');
  for (const f of failures) console.error(`  ${f.display} ${f.status}${f.suffix}`);
  process.exit(1);
}
console.log('✓ 预览站静态资源全部 200');
