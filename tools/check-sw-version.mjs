#!/usr/bin/env node
/* ===== SW 缓存版本一致性检查 =====
 * 读取 sw.js 里 CACHE_VERSION / CACHE_NAME 的缓存名，提取版本串，
 * 与 package.json 的 version 比对；不一致时打印两值与 sw.js 行号并 exit 1。
 *
 * 用法：
 *   node tools/check-sw-version.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SW_PATH = path.join(ROOT, 'sw.js');
const PACKAGE_PATH = path.join(ROOT, 'package.json');

function fail(message) {
  console.error(`✗ ${message}`);
  process.exit(1);
}

if (!fs.existsSync(SW_PATH)) fail('sw.js 不存在');
if (!fs.existsSync(PACKAGE_PATH)) fail('package.json 不存在');

const source = fs.readFileSync(SW_PATH, 'utf8');
const match = source.match(/^[ \t]*const\s+(CACHE_VERSION|CACHE_NAME)\s*=\s*(['"])([^'"]+)\2\s*;/m);
if (!match) fail('sw.js 中找不到 const CACHE_VERSION / CACHE_NAME 缓存名');

const constantName = match[1];
const cacheName = match[3];
const lineNumber = source.slice(0, match.index).split('\n').length;
const versionMatch = cacheName.match(/\d+\.\d+\.\d+/);
if (!versionMatch) {
  fail(`sw.js:${lineNumber} ${constantName}=${cacheName} 不包含 x.y.z 版本串`);
}

let packageVersion;
try {
  packageVersion = JSON.parse(fs.readFileSync(PACKAGE_PATH, 'utf8')).version;
} catch (err) {
  fail(`package.json 解析失败：${err.message}`);
}
if (!packageVersion) fail('package.json 缺少 version');

const cacheVersion = versionMatch[0];
if (cacheVersion !== packageVersion) {
  console.error('✗ SW 缓存版本不一致：');
  console.error(`  sw.js:${lineNumber} ${constantName}=${cacheName}（解析版本 ${cacheVersion}）`);
  console.error(`  package.json version=${packageVersion}`);
  process.exit(1);
}

console.log(`✓ SW 缓存版本一致：sw.js:${lineNumber} ${constantName}=${cacheName}（${cacheVersion}）= package.json ${packageVersion}`);
