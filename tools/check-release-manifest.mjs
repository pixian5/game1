#!/usr/bin/env node
/* ===== 发布包干净 HEAD 断言 =====
 * 用途：release job 在 build:release 之后、上传 artifact 之前，强制确认发布包
 * 不是从脏工作区打出来的，并且 manifest 记录的 commit 就是本次 CI 的 commit。
 *
 * 用法：
 *   node tools/check-release-manifest.mjs \
 *     --manifest release/0.9.72/manifest.json \
 *     --expected-sha "$(git rev-parse HEAD)"
 *
 * 规则：
 *   - manifest.git_dirty 必须是布尔 false；
 *   - manifest.git_commit_short 必须等于当前检出 HEAD（expected SHA）的前 7 位；
 *   - manifest.hashed_files 至少 1 条，且每个文件都能在 site.tar.gz 内找到；
 *   - manifest.bundle_sha8 必须是 8 位十六进制，并出现在 hashed_files 中；
 *   - 任一条不满足都退出 1，并同时打印 manifest 与期望两侧的值。
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

function parseArgs(argv) {
  const args = { manifest: '', expectedSha: '' };
  for (let i = 0; i < argv.length; i += 1) {
    const key = argv[i];
    if (key === '--manifest') args.manifest = argv[++i] || '';
    else if (key === '--expected-sha') args.expectedSha = argv[++i] || '';
  }
  return args;
}

function fail(lines) {
  for (const line of lines) console.error(line);
  process.exit(1);
}

const args = parseArgs(process.argv.slice(2));
if (!args.manifest) fail(['✗ 缺少 --manifest <release/版本/manifest.json>']);
if (!args.expectedSha) fail(['✗ 缺少 --expected-sha <40 位 commit>']);

const manifestPath = path.resolve(args.manifest);
if (!fs.existsSync(manifestPath)) fail([`✗ manifest 不存在：${manifestPath}`]);

let manifest;
try {
  manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
} catch (err) {
  fail([`✗ manifest 不是合法 JSON：${manifestPath}`, `  ${err.message}`]);
}

const expectedShort = String(args.expectedSha).slice(0, 7);
const actualDirty = manifest.git_dirty;
const actualShort = manifest.git_commit_short;

const problems = [];
if (actualDirty !== false) {
  problems.push(`✗ git_dirty 必须为布尔 false`);
  problems.push(`  两侧值：manifest.git_dirty=${JSON.stringify(actualDirty)} / 期望=false`);
}
if (actualShort !== expectedShort) {
  problems.push(`✗ git_commit_short 必须等于期望 SHA 前 7 位`);
  problems.push(`  两侧值：manifest.git_commit_short=${JSON.stringify(actualShort)} / 期望=${JSON.stringify(expectedShort)}`);
}

// 第 3 项：内容哈希文件必须至少 1 条，且真的在发布包 tar 内。
const hashedFiles = manifest.hashed_files;
const bundleSha8 = manifest.bundle_sha8;
if (!Array.isArray(hashedFiles) || hashedFiles.length < 1) {
  problems.push(`✗ 第 3 项 hashed_files 至少需要 1 条`);
  problems.push(`  实际：${JSON.stringify(hashedFiles)}`);
} else {
  if (!/^[0-9a-f]{8}$/.test(String(bundleSha8 || ''))) {
    problems.push(`✗ 第 3 项 bundle_sha8 必须是 8 位十六进制`);
    problems.push(`  实际：${JSON.stringify(bundleSha8)}`);
  } else if (!hashedFiles.includes(`bundle.${bundleSha8}.js`)) {
    problems.push(`✗ 第 3 项 hashed_files 缺少 bundle.${bundleSha8}.js`);
    problems.push(`  实际：${JSON.stringify(hashedFiles)}`);
  }

  const archivePath = path.resolve(path.dirname(manifestPath), manifest.archive || 'site.tar.gz');
  if (!fs.existsSync(archivePath)) {
    problems.push(`✗ 第 3 项发布包不存在：${archivePath}`);
  } else {
    const tar = spawnSync('tar', ['-tzf', archivePath], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    if (tar.status !== 0) {
      problems.push(`✗ 第 3 项无法读取发布包：${archivePath}`);
      problems.push(`  ${String(tar.stderr || '').trim() || `tar 退出码 ${tar.status}`}`);
    } else {
      const entries = new Set(String(tar.stdout || '')
        .split('\n')
        .map(line => line.trim().replace(/^\.\//, ''))
        .filter(Boolean));
      for (const file of hashedFiles) {
        if (typeof file !== 'string' || !file || file.startsWith('/') || file.includes('..')) {
          problems.push(`✗ 第 3 项 hashed_files 路径非法：${JSON.stringify(file)}`);
        } else if (!entries.has(file)) {
          problems.push(`✗ 第 3 项发布包内缺少 hashed 文件：${file}`);
        }
      }
    }
  }
}

if (problems.length) {
  problems.unshift(`✗ 发布包断言失败：${manifestPath}`);
  fail(problems);
}

console.log(`✓ 发布包干净：version=${manifest.version}，git_dirty=false，commit=${actualShort}`);
console.log(`✓ 第 3 项 hashed_files：${hashedFiles.length} 条，包内存在（${hashedFiles.join(', ')}）；bundle_sha8=${bundleSha8}`);
