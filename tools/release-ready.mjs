#!/usr/bin/env node
/* ===== 发版门禁 / 发布后验收（release:gate / release:accept） =====
 * 把原来的 release:ready 拆成两段，避免“发布后才终检”的假门禁：
 *
 *   release:gate    纯本地，不含任何线上 URL：
 *                   重建快照 → precheck（15 项，不含 smoke；含监控配置自检、自动回滚、回滚入口、强制回滚、上一版预检）→ 快照逐文件校验 → 发布差异断言
 *                   任一步失败立即退出 1，workflow 的发布步骤不会执行。
 *
 *   release:accept  发布后对线上 base 跑 smoke：
 *                   smoke 6 项（首页/版本/health/SW/CSS/bundle）
 *
 *   release:ready   已迁到 tools/release-final.mjs（就绪终检：gate → dry-run/verdict → 备份 → 回滚 dry）
 *                   本脚本仍保留 --phase all 兼容旧调用：gate + accept。
 *
 * 用法：
 *   npm run release:gate
 *   npm run release:accept -- --base https://正式域名/
 *   node tools/release-ready.mjs --phase all --base https://正式域名/
 *   npm run release:gate -- --dir /tmp/game1-snapshot
 *
 * 说明：gate 先重建快照，再跑 precheck；这样 precheck 内置的 snapshot-verify
 * 校验的是本次新快照，而不是上一次残留的快照。
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const VERSION = fs.readFileSync(path.join(ROOT, 'VERSION'), 'utf8').trim();
const DEFAULT_BASE = 'https://pixian5.github.io/game1/';
const PHASES = new Set(['gate', 'accept', 'all']);

const LABELS = {
  gate: 'RELEASE GATE',
  accept: 'RELEASE ACCEPT',
  all: 'RELEASE READY',
};

let currentPhase = 'all';

function fail(message) {
  console.error(`\n✗ ${LABELS[currentPhase]} FAIL: ${message}`);
  process.exit(1);
}

function parseArgs(argv) {
  let phase = 'all';
  let base = process.env.SMOKE_BASE || process.env.PREVIEW_BASE || DEFAULT_BASE;
  let snapshotDir = 'release';

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--phase') {
      if (!argv[i + 1]) throw new Error('--phase 缺少 gate/accept/all');
      phase = argv[i + 1];
      i += 1;
    } else if (arg.startsWith('--phase=')) {
      phase = arg.slice('--phase='.length);
    } else if (arg === '--base') {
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
      console.log('用法：npm run release:gate | release:accept [-- --base <url>] | node tools/release-ready.mjs --phase all [--base <url>]');
      console.log('可选：--phase gate|accept|all，--dir <快照目录>');
      process.exit(0);
    } else {
      throw new Error(`未知参数：${arg}`);
    }
  }

  if (!PHASES.has(phase)) throw new Error(`--phase 只支持 gate/accept/all，收到：${phase}`);

  let parsed;
  try {
    parsed = new URL(base);
  } catch (_) {
    throw new Error(`--base 不是合法 URL：${base}`);
  }
  if (!/^https?:$/.test(parsed.protocol)) throw new Error('--base 只支持 http/https');
  if (!snapshotDir) throw new Error('--dir 不能为空');

  return { phase, base: parsed.href, snapshotDir };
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
  if (!match) throw new Error('输出里找不到 SMOKE OK x/y');
  return `${match[1]}/${match[2]}`;
}

function parseFiles(output) {
  const match = clean(output).match(/（(\d+) 个文件，/);
  if (!match) throw new Error('快照输出里找不到文件数');
  return Number(match[1]);
}

function parsePrecheck(output) {
  const match = clean(output).match(/PRECHECK (\d+)\/(\d+) OK/);
  if (!match) throw new Error('precheck 输出里找不到 PRECHECK x/y OK');
  return `${match[1]}/${match[2]}`;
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

function runSteps(steps) {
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
  return results;
}

function gateSteps(options) {
  return [
    {
      name: '重建发布快照',
      command: process.execPath,
      args: ['tools/release-snapshot.mjs', '--dir', options.snapshotDir, '--force'],
      parse: parseFiles,
      resultKey: 'files',
    },
    {
      name: '部署前总检（precheck，无线上）',
      command: process.execPath,
      args: ['tools/deploy-precheck.mjs'],
      parse: parsePrecheck,
      resultKey: 'precheck',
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
}

function acceptSteps(options) {
  return [
    {
      name: '部署后冒烟（smoke）',
      command: process.execPath,
      args: ['tools/smoke.mjs', '--base', options.base],
      parse: parseSmoke,
      resultKey: 'smoke',
    },
  ];
}

function runGate(options) {
  // 仅用于本地/CI 负例验证：确认 gate 失败时 workflow 会跳过发布步骤。
  if (process.env.RELEASE_GATE_FORCE_FAIL === '1' || process.env.RELEASE_GATE_FORCE_FAIL === 'true') {
    fail('已设置 RELEASE_GATE_FORCE_FAIL（仅测试，强制门禁失败）');
  }

  const results = runSteps(gateSteps(options));
  console.log(`\nRELEASE GATE OK | version ${VERSION} | files ${results.files} | precheck ${results.precheck} | verify ${results.verify} | diff ${results.diff}`);
}

// v0.9.234：accept 阶段补网络类重试。
// 0.9.233 发布连挂两次，全部栽在预览/正式托管的瞬时抖动上：
//   ① 首页 HTTP 503；② /health.json 读超时（The operation was aborted due to timeout）。
// 验收只有一次机会，一次抖动就整轮中止、还得重跑 gate，代价过大。
// 现在只对网络类失败（HTTP 5xx / 000 / 超时 / 连接类）退避重试 3 次，间隔 10 秒；
// HTTP 4xx、冒烟断言不符这类真实问题第一次就失败，不用重试掩盖缺陷。
function sleepSync(ms) {
  try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); } catch (_) {}
}

function smokeAcceptWithRetry(base) {
  const MAX_TRIES = 3;
  const GAP_MS = 10000;
  let lastOutput = '';
  for (let attempt = 1; attempt <= MAX_TRIES; attempt += 1) {
    if (attempt > 1) {
      console.log(`ACCEPT RETRY | 第 ${attempt}/${MAX_TRIES} 次（上一轮属网络类失败，等 ${GAP_MS / 1000}s 再试）`);
      sleepSync(GAP_MS);
    }
    console.log(`\n▶ [1/1] 部署后冒烟（smoke）`);
    const result = run(process.execPath, ['tools/smoke.mjs', '--base', base]);
    printOutput(result);
    lastOutput = `${result.stdout || ''}\n${result.stderr || ''}`;
    const transient = /HTTP 5\d\d|HTTP 000|timeout|ETIMEDOUT|ECONN|ENOTFOUND|EAI_AGAIN|socket hang up|请求失败/i.test(lastOutput);
    const isHttp4xx = /HTTP 4\d\d/.test(lastOutput);
    if (result.status === 0 && !result.error) {
      try {
        return parseSmoke(lastOutput);
      } catch (error) {
        fail(`部署后冒烟（smoke） 结果无法解析：${error.message || error}`);
      }
    }
    if (!transient || isHttp4xx || attempt === MAX_TRIES) {
      if (result.error) fail(`部署后冒烟（smoke） 启动失败：${result.error.message}`);
      fail(`部署后冒烟（smoke） 未通过（退出码 ${result.status}）`);
    }
  }
  fail(`部署后冒烟（smoke） 连续 ${MAX_TRIES} 次网络类失败`);
  return lastOutput;
}

function runAccept(options) {
  const smokeResult = smokeAcceptWithRetry(options.base);
  console.log(`\nRELEASE ACCEPT OK | version ${VERSION} | smoke ${smokeResult} | base ${options.base}`);
}

function main() {
  let options;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (err) {
    fail(err.message || String(err));
  }

  currentPhase = options.phase;

  if (options.phase === 'gate') {
    runGate(options);
    return;
  }
  if (options.phase === 'accept') {
    runAccept(options);
    return;
  }

  // all：兼容旧入口；先本地门禁，再线上验收。新 release:ready 在 tools/release-final.mjs。
  const gateResults = runSteps(gateSteps(options));
  console.log(`\nRELEASE GATE OK | version ${VERSION} | files ${gateResults.files} | precheck ${gateResults.precheck} | verify ${gateResults.verify} | diff ${gateResults.diff}`);
  const acceptResults = runSteps(acceptSteps(options));
  console.log(`\nRELEASE READY | version ${VERSION} | files ${gateResults.files} | precheck ${gateResults.precheck} | smoke ${acceptResults.smoke} | diff ${gateResults.diff}`);
}

try {
  main();
} catch (err) {
  fail(err.stack || err.message || String(err));
}
