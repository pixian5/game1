#!/usr/bin/env node
/* ===== 发版终检（release:ready） =====
 * 一条命令串完：precheck(--smoke) → 发布快照 → 快照逐文件校验 → 发布差异断言。
 * 任一步非 0 立即中断，并打印失败步骤；全绿才输出 RELEASE READY 总行。
 *
 * 用法：
 *   npm run release:ready
 *   npm run release:ready -- --base https://正式域名/
 *   npm run release:ready -- --base <url> --dir /tmp/game1-snapshot
 *
 * 默认 base 是 gh-pages 预览（0.9.86 当前只在这里验证）；
 * 正式发版必须显式传 --base 指向正式域名。
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const VERSION = fs.readFileSync(path.join(ROOT, 'VERSION'), 'utf8').trim();
const DEFAULT_BASE = 'https://pixian5.github.io/game1/';

function fail(message) {
  console.error(`\n✗ RELEASE READY FAIL: ${message}`);
  process.exit(1);
}

function parseArgs(argv) {
  let base = process.env.SMOKE_BASE || process.env.PREVIEW_BASE || DEFAULT_BASE;
  let snapshotDir = 'release';

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--base') {
      if (!argv[i + 1]) throw new Error('--base 缺少 URL');
      base = argv[i + 1];
      i += 1;
    } else if (arg.startsWith('--base=')) {
      base = arg.slice('--base='.length);
    } else if (arg === '--dir') {
      if (!argv[i + 1]) throw new Error('--dir 缺少快照目录');
      snapshotDir = argv[i + 1];
      i += 1;
    } else if (arg.startsWith('--dir=')) {
      snapshotDir = arg.slice('--dir='.length);
    } else if (arg === '--help' || arg === '-h') {
      console.log('用法：npm run release:ready [-- --base <url>] [--dir <快照目录>]');
      process.exit(0);
    } else {
      throw new Error(`未知参数：${arg}`);
    }
  }

  let parsed;
  try {
    parsed = new URL(base);
  } catch (_) {
    throw new Error(`--base 不是合法 URL：${base}`);
  }
  if (!/^https?:$/.test(parsed.protocol)) throw new Error('--base 只支持 http/https');
  if (!snapshotDir) throw new Error('--dir 不能为空');

  return { base: parsed.href, snapshotDir };
}

function run(command, args, env = {}) {
  return spawnSync(command, args, {
    cwd: ROOT,
    encoding: 'utf8',
    env: { ...process.env, ...env },
  });
}

function printOutput(result) {
  if (result.stdout) process.stdout.write(result.stdout);
  if (result.stderr) process.stderr.write(result.stderr);
}

function clean(text) {
  return String(text || '').replace(/\x1b\[[0-9;]*m/g, '');
}

function parseSmoke(output) {
  const match = clean(output).match(/SMOKE OK (\d+)\/(\d+)/);
  if (!match) throw new Error('precheck 输出里找不到 SMOKE OK x/y');
  return `${match[1]}/${match[2]}`;
}

function parseFiles(output) {
  const match = clean(output).match(/（(\d+) 个文件，/);
  if (!match) throw new Error('快照输出里找不到文件数');
  return Number(match[1]);
}

function parseVerify(output) {
  const match = clean(output).match(/SNAPSHOT VERIFY OK: (\d+)\/(\d+)/);
  if (!match) throw new Error('校验输出里找不到 SNAPSHOT VERIFY OK x/y');
  return `${match[1]}/${match[2]}`;
}

function parseDiff(output) {
  const match = clean(output).match(/RELEASE DIFF OK: (\d+)\/(\d+)/);
  if (!match) throw new Error('差异输出里找不到 RELEASE DIFF OK x/y');
  return `${match[1]}/${match[2]}`;
}

function main() {
  let options;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (err) {
    fail(err.message || String(err));
  }

  const steps = [
    {
      name: 'precheck(--smoke)',
      command: process.execPath,
      args: ['tools/deploy-precheck.mjs', '--smoke', '--base', options.base],
      parse: parseSmoke,
      resultKey: 'smoke',
    },
    {
      name: '发布快照',
      command: process.execPath,
      args: ['tools/release-snapshot.mjs', '--dir', options.snapshotDir, '--force'],
      parse: parseFiles,
      resultKey: 'files',
    },
    {
      name: '快照逐文件校验',
      command: process.execPath,
      args: ['tools/release-verify.mjs', '--dir', options.snapshotDir],
      parse: parseVerify,
      resultKey: 'verify',
    },
    {
      name: '发布差异 9 条',
      command: process.execPath,
      args: ['tools/check-release-diff.mjs'],
      parse: parseDiff,
      resultKey: 'diff',
    },
  ];

  const results = {};
  for (let i = 0; i < steps.length; i += 1) {
    const step = steps[i];
    console.log(`\n▶ [${i + 1}/${steps.length}] ${step.name}`);

    const result = run(step.command, step.args);
    printOutput(result);

    if (result.error) {
      fail(`${step.name} 启动失败：${result.error.message}`);
    }
    if (result.status !== 0) {
      const code = result.status === null ? `signal ${result.signal || 'unknown'}` : `退出码 ${result.status}`;
      fail(`${step.name} 未通过（${code}）`);
    }

    try {
      results[step.resultKey] = step.parse(`${result.stdout || ''}\n${result.stderr || ''}`);
    } catch (err) {
      fail(`${step.name} 结果无法解析：${err.message || err}`);
    }
  }

  console.log(`\nRELEASE READY | version ${VERSION} | files ${results.files} | smoke ${results.smoke} | diff ${results.diff}`);
}

try {
  main();
} catch (err) {
  fail(err.stack || err.message || String(err));
}
