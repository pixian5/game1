#!/usr/bin/env node
/* ===== 发布快照校验 =====
 * 解压 zip 到临时目录，按 release/sha256.txt 逐文件比对 SHA-256。
 * 文件缺失、哈希不符、路径越界或出现未登记文件都会失败。
 *
 * 用法：
 *   npm run release:verify -- release/snapshot-0.9.86.zip
 *   npm run release:verify -- release/snapshot-0.9.86.zip --sums release/sha256.txt
 *   npm run release:verify -- --dir /tmp/game1-snapshot
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_RELEASE_DIR = path.join(ROOT, 'release');
const DEFAULT_SUMS = path.join(DEFAULT_RELEASE_DIR, 'sha256.txt');
let tempDir = null;

function cleanup() {
  if (tempDir && fs.existsSync(tempDir)) fs.rmSync(tempDir, { recursive: true, force: true });
  tempDir = null;
}

function fail(message) {
  cleanup();
  console.error(`\n✗ SNAPSHOT VERIFY FAIL: ${message}`);
  process.exit(1);
}

function sha256(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function safeRelativePath(input) {
  const normalized = String(input || '').replace(/\\/g, '/').replace(/^\.\//, '');
  if (!normalized || path.posix.isAbsolute(normalized)) return null;
  const parts = normalized.split('/');
  if (parts.some(part => part === '..' || part === '')) return null;
  return normalized;
}

function listFiles(dir, prefix = '') {
  const out = [];
  for (const name of fs.readdirSync(dir).sort()) {
    const full = path.join(dir, name);
    const rel = prefix ? `${prefix}/${name}` : name;
    const stat = fs.lstatSync(full);
    if (stat.isSymbolicLink()) {
      out.push(rel);
    } else if (stat.isDirectory()) {
      out.push(...listFiles(full, rel));
    } else {
      out.push(rel);
    }
  }
  return out;
}

function readRootVersion() {
  const file = path.join(ROOT, 'VERSION');
  if (!fs.existsSync(file)) throw new Error('VERSION 不存在，无法从 --dir 推导快照名');
  const version = fs.readFileSync(file, 'utf8').trim();
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error(`VERSION 非法：${version}`);
  return version;
}

function parseArgs(argv) {
  let zipArg = '';
  let dirArg = '';
  let sumsArg = '';
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      console.log('用法：npm run release:verify -- <zip> [--sums release/sha256.txt]');
      console.log('      npm run release:verify -- --dir <快照目录> [--sums <sha256.txt>]');
      process.exit(0);
    } else if (arg === '--dir') {
      if (!argv[i + 1]) throw new Error('--dir 缺少快照目录');
      dirArg = path.resolve(process.cwd(), argv[i + 1]);
      i += 1;
    } else if (arg.startsWith('--dir=')) {
      const value = arg.slice('--dir='.length);
      if (!value) throw new Error('--dir 缺少快照目录');
      dirArg = path.resolve(process.cwd(), value);
    } else if (arg === '--sums') {
      if (!argv[i + 1]) throw new Error('--sums 缺少文件路径');
      sumsArg = path.resolve(process.cwd(), argv[i + 1]);
      i += 1;
    } else if (arg.startsWith('--sums=')) {
      const value = arg.slice('--sums='.length);
      if (!value) throw new Error('--sums 缺少文件路径');
      sumsArg = path.resolve(process.cwd(), value);
    } else if (!zipArg) {
      zipArg = arg;
    } else {
      throw new Error(`未知参数：${arg}`);
    }
  }
  if (!zipArg && !dirArg) throw new Error('缺少 zip 路径或 --dir');

  const zipPath = zipArg
    ? path.resolve(process.cwd(), zipArg)
    : path.join(dirArg, `snapshot-${readRootVersion()}.zip`);
  const sumsPath = sumsArg || (dirArg ? path.join(dirArg, 'sha256.txt') : DEFAULT_SUMS);
  return { zipPath, sumsPath };
}

function readSums(sumsPath) {
  if (!fs.existsSync(sumsPath)) fail(`sha256.txt 不存在：${sumsPath}`);
  const entries = [];
  for (const raw of fs.readFileSync(sumsPath, 'utf8').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const match = line.match(/^([0-9a-fA-F]{64})\s+\*?(.+)$/);
    if (!match) fail(`sha256.txt 行格式非法：${raw}`);
    const rel = safeRelativePath(match[2].trim());
    if (!rel) fail(`sha256.txt 含非法路径：${match[2]}`);
    entries.push({ expected: match[1].toLowerCase(), rel });
  }
  if (entries.length === 0) fail('sha256.txt 没有有效文件条目');
  return entries;
}

function checkZipEntries(zipPath) {
  const result = spawnSync('unzip', ['-Z1', zipPath], { encoding: 'utf8' });
  if (result.error || result.status !== 0) {
    fail(`读取 zip 目录失败（${result.error ? result.error.message : `退出码 ${result.status}`}）`);
  }
  for (const raw of result.stdout.split(/\r?\n/)) {
    if (!raw.trim()) continue;
    const rel = safeRelativePath(raw.replace(/\/$/, ''));
    if (!rel) fail(`zip 含非法路径：${raw}`);
  }
}

function main() {
  let options;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (err) {
    fail(`参数错误：${err.message}`);
  }

  if (!fs.existsSync(options.zipPath) || !fs.statSync(options.zipPath).isFile()) {
    fail(`zip 不存在：${options.zipPath}`);
  }
  const entries = readSums(options.sumsPath);
  checkZipEntries(options.zipPath);

  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'game1-snapshot-'));
  const unzip = spawnSync('unzip', ['-q', options.zipPath, '-d', tempDir], { stdio: 'inherit' });
  if (unzip.error || unzip.status !== 0) {
    fail(`解压失败（${unzip.error ? unzip.error.message : `退出码 ${unzip.status}`}）`);
  }

  const errors = [];
  let matched = 0;
  const expectedFiles = new Set(entries.map(entry => entry.rel));
  for (const entry of entries) {
    const full = path.join(tempDir, ...entry.rel.split('/'));
    if (!fs.existsSync(full)) {
      errors.push(`${entry.rel}：文件缺失`);
      continue;
    }
    const stat = fs.lstatSync(full);
    if (stat.isSymbolicLink()) {
      errors.push(`${entry.rel}：符号链接，拒绝校验`);
      continue;
    }
    if (!stat.isFile()) {
      errors.push(`${entry.rel}：不是普通文件`);
      continue;
    }
    const actual = sha256(full);
    if (actual !== entry.expected) {
      errors.push(`${entry.rel}：期望 ${entry.expected}，实际 ${actual}`);
    } else {
      matched += 1;
    }
  }

  for (const rel of listFiles(tempDir)) {
    if (!expectedFiles.has(rel)) errors.push(`${rel}：不在 sha256.txt 中`);
  }

  if (errors.length > 0) {
    console.error(`✗ SNAPSHOT VERIFY FAIL: ${matched}/${entries.length}`);
    for (const error of errors) console.error(`  - ${error}`);
    process.exit(1);
  }

  console.log(`SNAPSHOT VERIFY OK: ${matched}/${entries.length}`);
}

try {
  main();
} catch (err) {
  fail(err.stack || err.message || String(err));
}
