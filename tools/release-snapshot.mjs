#!/usr/bin/env node
/* ===== 发布快照 =====
 * 把当前 dist/ 打包成 release/snapshot-<VERSION>.zip，
 * 并在 release/sha256.txt 写入 dist 内每个文件的 SHA-256（相对路径）。
 *
 * 默认拒绝覆盖已有快照；需要覆盖时显式加 --force。
 *
 * 用法：
 *   npm run release:snapshot
 *   npm run release:snapshot -- --dir /tmp/game1-snapshot
 *   npm run release:snapshot -- --force
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist');
const DEFAULT_RELEASE_DIR = path.join(ROOT, 'release');
let tempZip = null;
let tempSums = null;

function displayPath(file) {
  const rel = path.relative(ROOT, file);
  return rel && !rel.startsWith('..') ? rel : file;
}

function cleanup() {
  for (const file of [tempZip, tempSums]) {
    if (file && fs.existsSync(file)) fs.rmSync(file, { force: true });
  }
  tempZip = null;
  tempSums = null;
}

function fail(message) {
  cleanup();
  console.error(`\n✗ 发布快照生成失败：${message}`);
  process.exit(1);
}

function readText(file) {
  return fs.readFileSync(path.join(ROOT, file), 'utf8').trim();
}

function listFiles(dir, prefix = '') {
  const out = [];
  for (const name of fs.readdirSync(dir).sort()) {
    const full = path.join(dir, name);
    const rel = prefix ? `${prefix}/${name}` : name;
    if (fs.statSync(full).isDirectory()) out.push(...listFiles(full, rel));
    else out.push(rel);
  }
  return out;
}

function sha256(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function parseArgs(argv) {
  let force = false;
  let outputDir = DEFAULT_RELEASE_DIR;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--force') {
      force = true;
    } else if (arg === '--dir') {
      if (!argv[i + 1]) throw new Error('--dir 缺少输出目录');
      outputDir = path.resolve(process.cwd(), argv[i + 1]);
      i += 1;
    } else if (arg.startsWith('--dir=')) {
      const value = arg.slice('--dir='.length);
      if (!value) throw new Error('--dir 缺少输出目录');
      outputDir = path.resolve(process.cwd(), value);
    } else if (arg === '--help' || arg === '-h') {
      console.log('用法：npm run release:snapshot [-- --dir <输出目录>] [--force]');
      process.exit(0);
    } else {
      throw new Error(`未知参数：${arg}`);
    }
  }
  return { force, outputDir };
}

function main() {
  let options;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (err) {
    fail(`参数错误：${err.message}`);
  }

  if (!fs.existsSync(DIST) || !fs.statSync(DIST).isDirectory()) {
    fail('dist 不存在，请先运行 npm run build');
  }

  const version = readText('VERSION');
  if (!/^\d+\.\d+\.\d+$/.test(version)) fail(`VERSION 非法：${version}`);
  const distVersion = readText('dist/VERSION');
  if (distVersion !== version) fail(`dist/VERSION=${distVersion} 与 VERSION=${version} 不一致，请先重新构建`);

  const targetZip = path.join(options.outputDir, `snapshot-${version}.zip`);
  if (fs.existsSync(targetZip) && !options.force) {
    fail(`快照已存在：${displayPath(targetZip)}；如需覆盖加 --force`);
  }

  const files = listFiles(DIST);
  if (files.length === 0) fail('dist 没有文件，拒绝生成空快照');

  const zipCheck = spawnSync('zip', ['-v'], { encoding: 'utf8' });
  if (zipCheck.error || zipCheck.status !== 0) {
    fail('系统缺少 zip 命令，无法生成快照');
  }

  fs.mkdirSync(options.outputDir, { recursive: true });
  tempZip = path.join(options.outputDir, `.snapshot-${version}-${process.pid}.zip`);
  const zip = spawnSync('zip', ['-X', '-q', tempZip, ...files], {
    cwd: DIST,
    stdio: 'inherit',
  });
  if (zip.error || zip.status !== 0) {
    fail(`zip 打包失败（${zip.error ? zip.error.message : `退出码 ${zip.status}`}）`);
  }
  if (!fs.existsSync(tempZip)) fail('zip 未生成目标文件');

  const zipBytes = fs.statSync(tempZip).size;
  const zipSha = sha256(tempZip);

  const sums = files.map(rel => `${sha256(path.join(DIST, rel))}  ${rel}`).join('\n') + '\n';
  tempSums = path.join(options.outputDir, `.sha256-${version}-${process.pid}.txt`);
  fs.writeFileSync(tempSums, sums, 'utf8');

  if (options.force && fs.existsSync(targetZip)) fs.rmSync(targetZip, { force: true });
  fs.renameSync(tempZip, targetZip);
  tempZip = null;
  const targetSums = path.join(options.outputDir, 'sha256.txt');
  if (fs.existsSync(targetSums)) fs.rmSync(targetSums, { force: true });
  fs.renameSync(tempSums, targetSums);
  tempSums = null;

  console.log(`✓ ${displayPath(targetZip)}（${files.length} 个文件，${zipBytes} 字节）`);
  console.log(`✓ zip sha256=${zipSha}`);
  console.log(`✓ ${displayPath(targetSums)}（${files.length} 条逐文件 SHA-256，路径相对 dist）`);
  console.log(`\n核对：cd ${displayPath(DIST)} && sha256sum -c ${path.relative(DIST, targetSums)}`);
}

try {
  main();
} catch (err) {
  fail(err.stack || err.message || String(err));
}
