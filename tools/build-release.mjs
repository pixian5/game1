#!/usr/bin/env node
/* ===== 可核对发布包 =====
 * 用法：npm run build:release
 *       npm run build:release -- --dry-run   # 只列出备份/发布包预期文件清单，不写文件
 *
 * 流程：
 *   1) 强制执行 npm run deploy:precheck；失败直接退出，不创建任何 release 文件；
 *   2) 把 dist/ 打包成 release/<版本>/site.tar.gz（归档内是 dist 根目录的内容）；
 *   3) 生成 manifest.json（版本、git commit、文件数、总字节、构建时间、归档校验值）；
 *   4) 生成 SHA256SUMS，可用 `cd release/<版本> && sha256sum -c SHA256SUMS` 核对。
 *
 * v0.9.218：打包前先重建 dist（npm run build）。此前本工具「不自动 build」，直接封存现成 dist，
 *   于是 dist 只要落后一次构建，发布包里就是旧代码、health.json 的 git_commit 还停在旧提交
 *   （2026-12-21 实测：dist 建于 23:13 的 114ad99，而源码已提交到 fd9a886，线上 health 因此记错提交）。
 *   现在顺序是：重建 dist → deploy:precheck（校验的是刚构建出的 dist）→ 打包。
 *   --skip-build 可沿用现成 dist（仅供离线排查，不用于发布）。
 * 约束：dist/VERSION 与 package.json 不一致时仍由 deploy:precheck 拦截，避免把错误版本封进发布包。
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist');
const RELEASE_ROOT = path.join(ROOT, 'release');
const DRY_RUN = process.argv.includes('--dry-run');
const SKIP_BUILD = process.argv.includes('--skip-build');

let tempDir = null;

function cleanupTemp() {
  if (tempDir && fs.existsSync(tempDir)) {
    fs.rmSync(tempDir, { recursive: true, force: true });
    tempDir = null;
  }
}

function fail(message) {
  cleanupTemp();
  console.error(`\n✗ 发布包生成失败：${message}`);
  process.exit(1);
}

function readText(file) {
  return fs.readFileSync(path.join(ROOT, file), 'utf8').trim();
}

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

function sha256(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function gitOutput(args) {
  const result = spawnSync('git', args, { cwd: ROOT, encoding: 'utf8' });
  if (result.status !== 0) return null;
  return result.stdout.trim();
}

// 重建 dist，保证发布包与当前源码 / 当前提交一一对应
function runBuild() {
  if (SKIP_BUILD) {
    console.log('▶ 按 --skip-build 沿用现成 dist（仅限离线排查，不要用于发布）');
    return;
  }
  console.log('▶ 重建 dist（npm run build）');
  const result = spawnSync('npm', ['run', 'build'], { cwd: ROOT, stdio: 'inherit' });
  if (result.status !== 0) {
    const reason = result.status === null ? `signal ${result.signal || 'unknown'}` : `退出码 ${result.status}`;
    fail(`dist 重建失败（${reason}）`);
  }
  console.log('✓ dist 已按当前源码重建');
}

function runPrecheck() {
  console.log('▶ 部署前总检（强制；失败不生成发布包）');
  const result = spawnSync('npm', ['run', 'deploy:precheck'], { cwd: ROOT, stdio: 'inherit' });
  if (result.status !== 0) {
    const reason = result.status === null ? `signal ${result.signal || 'unknown'}` : `退出码 ${result.status}`;
    fail(`deploy:precheck 未通过（${reason}）`);
  }
  console.log('✓ 部署前总检通过，开始生成发布包');
}

function main() {
  if (!fs.existsSync(DIST)) fail('dist 不存在，请先运行 npm run build');
  const version = readText('VERSION');
  if (!/^\d+\.\d+\.\d+$/.test(version)) fail(`VERSION 非法：${version}`);

  // v0.9.266：重建 dist 必须排在「读 dist 清单 / 校验 dist 版本」之前。
  // 原来是先校验 dist/VERSION 再 runBuild()，于是刚 bump 完版本、dist 里还是上一版时，
  // 第一次 npm run build:release 必失败（dist/VERSION=旧 与 VERSION=新 不一致），
  // 只有先跑过总闸（性能门会重建 dist）的人才能过——顺序错了，报错信息还把锅甩给 dist。
  // dry 模式按 CI 口径不重建，只验证现成 dist 的清单，所以保留前置校验。
  if (!DRY_RUN) runBuild();

  const distVersion = readText('dist/VERSION');
  if (distVersion !== version) fail(`dist/VERSION=${distVersion} 与 VERSION=${version} 不一致`);

  const files = listFiles(DIST);
  const totalBytes = files.reduce((sum, rel) => sum + fs.statSync(path.join(DIST, rel)).size, 0);
  const hashedFiles = files.filter(rel => /^bundle\.[0-9a-f]{8}\.js$/.test(rel));
  if (hashedFiles.length !== 1) fail(`dist 内容哈希 bundle 数量异常：期望 1，实际 ${hashedFiles.length}（${hashedFiles.join(', ') || '无'}）`);
  const bundleSha8 = hashedFiles[0].slice('bundle.'.length, -'.js'.length);

  // CI dry：不执行 precheck、不写 release/，只验证备份脚本能列出预期文件清单。
  if (DRY_RUN) {
    const critical = ['VERSION', 'index.html', 'sw.js', 'style.css', 'health.json', '_headers', '_redirects', '404.html'];
    const present = critical.filter(rel => files.includes(rel));
    console.log(`BACKUP MANIFEST DRY | version ${version} | files ${files.length} | bytes ${totalBytes} | hashed ${hashedFiles.length} | critical ${present.length}/${critical.length} | mode ci-dry`);
    for (const rel of files) console.log(`  ${rel} / ${fs.statSync(path.join(DIST, rel)).size}`);
    const missing = critical.filter(rel => !files.includes(rel));
    if (missing.length) fail(`备份清单缺少关键文件：${missing.join(', ')}`);
    console.log('说明：CI 口径，仅验证清单；不代表线上 0.9.62 备份存在。');
    return;
  }
  // dist 已在 main() 开头重建过（v0.9.266 修顺序），这里只做总检；dry 模式不跑，避免 CI 重复 precheck。
  runPrecheck();

  const commit = gitOutput(['rev-parse', 'HEAD']) || 'unknown';
  const shortCommit = gitOutput(['rev-parse', '--short=7', 'HEAD']) || 'unknown';
  const dirty = gitOutput(['status', '--porcelain']);
  const buildTime = new Date().toISOString();

  fs.mkdirSync(RELEASE_ROOT, { recursive: true });
  tempDir = path.join(RELEASE_ROOT, `.tmp-${process.pid}-${Date.now()}`);
  fs.mkdirSync(tempDir, { recursive: true });

  const archiveName = 'site.tar.gz';
  const archivePath = path.join(tempDir, archiveName);
  console.log(`▶ 打包 dist（${files.length} 个文件，${totalBytes} 字节）`);
  const tar = spawnSync('tar', ['-czf', archivePath, '-C', DIST, '.'], { cwd: ROOT, stdio: 'inherit' });
  if (tar.status !== 0) {
    fail(`tar 打包失败（${tar.status === null ? `signal ${tar.signal || 'unknown'}` : `退出码 ${tar.status}`}）`);
  }

  const archiveBytes = fs.statSync(archivePath).size;
  const archiveSha = sha256(archivePath);

  const manifest = {
    version,
    git_commit: commit,
    git_commit_short: shortCommit,
    git_dirty: dirty !== null && dirty.length > 0,
    hashed_files: hashedFiles,
    bundle_sha8: bundleSha8,
    file_count: files.length,
    total_bytes: totalBytes,
    build_time: buildTime,
    archive: archiveName,
    archive_bytes: archiveBytes,
    archive_sha256: archiveSha,
    site_root: 'dist/',
  };
  const manifestPath = path.join(tempDir, 'manifest.json');
  fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  const manifestSha = sha256(manifestPath);

  const sums = [
    `${archiveSha}  ${archiveName}`,
    `${manifestSha}  manifest.json`,
  ].join('\n') + '\n';
  fs.writeFileSync(path.join(tempDir, 'SHA256SUMS'), sums, 'utf8');

  const finalDir = path.join(RELEASE_ROOT, version);
  if (fs.existsSync(finalDir)) fs.rmSync(finalDir, { recursive: true, force: true });
  fs.renameSync(tempDir, finalDir);
  tempDir = null;

  console.log(`✓ release/${version}/${archiveName}（${archiveBytes} 字节，sha256=${archiveSha}）`);
  console.log(`✓ release/${version}/manifest.json（版本 ${version}，commit ${shortCommit}，${files.length} 个文件，${totalBytes} 字节）`);
  console.log(`✓ hashed_files=${hashedFiles.length}：${hashedFiles.join(', ')}（bundle_sha8=${bundleSha8}）`);
  console.log(`✓ release/${version}/SHA256SUMS`);
  console.log(`\n核对：cd release/${version} && sha256sum -c SHA256SUMS`);
}

try {
  main();
} catch (err) {
  fail(err.stack || err.message || String(err));
}
