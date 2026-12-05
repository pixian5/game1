#!/usr/bin/env node
/* ===== CSP 内联脚本哈希一致性检查 =====
 * 解析 index.html 中所有可执行内联 <script>，按浏览器口径计算 SHA-256，
 * 与 CSP 的 script-src 中 sha256- 集合比对；缺失或多出都 exit 1。
 *
 * 非 JS 内联脚本（如 application/ld+json）不会被执行，不计入 CSP 校验。
 *
 * 用法：
 *   node tools/check-csp-hash.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HTML_PATH = path.join(ROOT, 'index.html');

const JS_TYPES = new Set([
  'application/ecmascript',
  'application/javascript',
  'application/x-ecmascript',
  'application/x-javascript',
  'text/ecmascript',
  'text/javascript',
  'text/javascript1.0',
  'text/javascript1.1',
  'text/javascript1.2',
  'text/javascript1.3',
  'text/javascript1.4',
  'text/javascript1.5',
  'text/jscript',
  'text/livescript',
  'text/x-ecmascript',
  'text/x-javascript',
]);

function fail(message) {
  console.error(`✗ ${message}`);
  process.exit(1);
}

function attrValue(attrs, name) {
  const re = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i');
  const match = attrs.match(re);
  return match ? (match[1] ?? match[2] ?? match[3]) : null;
}

function isExecutableInlineScript(attrs) {
  if (attrValue(attrs, 'src') !== null) return false;
  const type = attrValue(attrs, 'type');
  if (!type) return true; // 无 type 默认按 JavaScript 执行
  const mime = type.split(';')[0].trim().toLowerCase();
  return mime === 'module' || JS_TYPES.has(mime);
}

function lineOf(source, index) {
  return source.slice(0, index).split('\n').length;
}

function shortPreview(text) {
  return text.replace(/\s+/g, ' ').trim().slice(0, 48);
}

if (!fs.existsSync(HTML_PATH)) fail('index.html 不存在');
const html = fs.readFileSync(HTML_PATH, 'utf8');

// 1) 收集 CSP script-src 中声明的 sha256。
const cspHashes = new Set();
let scriptSrcFound = false;
for (const meta of html.matchAll(/<meta\b[^>]*>/gi)) {
  const attrs = meta[0];
  if ((attrValue(attrs, 'http-equiv') || '').toLowerCase() !== 'content-security-policy') continue;
  const content = attrValue(attrs, 'content');
  if (!content) continue;
  for (const directive of content.split(';')) {
    const tokens = directive.trim().split(/\s+/);
    if (!tokens.length || tokens[0].toLowerCase() !== 'script-src') continue;
    scriptSrcFound = true;
    for (const token of tokens.slice(1)) {
      const hash = token.replace(/^['"]|['"]$/g, '');
      if (/^sha256-[A-Za-z0-9+/=]+$/.test(hash)) cspHashes.add(hash);
    }
  }
}
if (!scriptSrcFound) fail('index.html 的 CSP 中找不到 script-src');

// 2) 计算所有可执行内联脚本的 sha256。
const inlineScripts = [];
let skippedNonJs = 0;
for (const match of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
  const attrs = match[1];
  if (!isExecutableInlineScript(attrs)) {
    if (attrValue(attrs, 'src') === null) skippedNonJs += 1;
    continue;
  }
  // HTML parser 会把 CRLF/CR 归一化为 LF，哈希要按归一化文本算。
  const code = match[2].replace(/\r\n?/g, '\n');
  const hash = `sha256-${createHash('sha256').update(code, 'utf8').digest('base64')}`;
  inlineScripts.push({
    hash,
    line: lineOf(html, match.index),
    preview: shortPreview(code),
  });
}

const inlineHashes = new Set(inlineScripts.map(item => item.hash));
const missing = inlineScripts.filter(item => !cspHashes.has(item.hash));
const extra = [...cspHashes].filter(hash => !inlineHashes.has(hash));

if (missing.length || extra.length) {
  console.error('✗ CSP 内联脚本哈希不一致：');
  if (missing.length) {
    console.error(`  缺失（${missing.length} 条脚本的哈希不在 CSP 中，浏览器会拦）：`);
    for (const item of missing) {
      console.error(`    - index.html:${item.line} ${item.hash}  ${item.preview}`);
    }
  }
  if (extra.length) {
    console.error(`  多余（CSP 中 ${extra.length} 个 sha256 没有对应内联脚本）：`);
    for (const hash of extra) console.error(`    - ${hash}`);
  }
  process.exit(1);
}

const skipped = skippedNonJs ? `；跳过 ${skippedNonJs} 条非 JS 内联脚本（如 JSON-LD）` : '';
console.log(`✓ CSP 内联脚本哈希一致：${inlineScripts.length} 条可执行脚本 / ${cspHashes.size} 个 sha256（index.html${skipped}）`);
