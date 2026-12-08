#!/usr/bin/env node
/* ===== 部署前总检 =====
 * 一条命令串起：监控配置自检（有 AIO supervisor 时）→ lint → 版本一致性
 * （package/VERSION/dist/Functions）→ 静态预检（含头一致性正向）→ 头一致性负向自检。
 *
 * 用法：npm run build && npm run deploy:precheck
 *       npm run deploy:precheck -- --smoke --base https://example.com/game1/
 * 环境变量：RELEASE_SNAPSHOT_DIR 指定快照目录（默认 release/；CI 指向临时目录）。
 *          SMOKE_BASE 也可提供 --base 的默认值。
 *          MONITOR_SUPERVISORD_CONF 指定 supervisor 配置（默认 /opt/gem/supervisord.conf）。
 *          MONITOR_CONFIG_REQUIRED=1 强制要求监控配置自检（生产发布链会设置）。
 * 说明：precheck 不自动 build，避免把 dist/VERSION 的负向测试“修好”；
 * 部署前必须先 build，确保 dist 来自当前源码。
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const packageJson = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const packageVersion = packageJson.version;
const snapshotDir = path.resolve(ROOT, process.env.RELEASE_SNAPSHOT_DIR || 'release');
const monitorConfigPath = process.env.MONITOR_SUPERVISORD_CONF || '/opt/gem/supervisord.conf';
const monitorConfigRequired = process.env.MONITOR_CONFIG_REQUIRED === '1';
const snapshotZip = path.join(snapshotDir, `snapshot-${packageVersion}.zip`);
const failures = [];
const cliArgs = process.argv.slice(2);
let smokeRequested = false;
let smokeBase = process.env.SMOKE_BASE || '';

for (let i = 0; i < cliArgs.length; i += 1) {
  const arg = cliArgs[i];
  if (arg === '--smoke') {
    smokeRequested = true;
  } else if (arg === '--base') {
    if (!cliArgs[i + 1]) {
      console.error('✗ --base 缺少 URL');
      process.exit(1);
    }
    smokeBase = cliArgs[i + 1];
    i += 1;
  } else if (arg.startsWith('--base=')) {
    smokeBase = arg.slice('--base='.length);
  } else if (arg === '--help' || arg === '-h') {
    console.log('用法：npm run deploy:precheck [-- --smoke --base <url>]');
    process.exit(0);
  } else {
    console.error(`✗ 未知参数：${arg}`);
    process.exit(1);
  }
}

if (smokeRequested && !smokeBase) {
  console.error('✗ --smoke 需要 --base <url> 或环境变量 SMOKE_BASE');
  process.exit(1);
}

function readVersion(file) {
  const full = path.join(ROOT, file);
  if (!fs.existsSync(full)) return null;
  return fs.readFileSync(full, 'utf8').trim();
}

function fail(message) {
  console.error(`✗ ${message}`);
}

// 0) 部署清单与最新进度文档必须存在且非空；缺文档直接失败。
const docsProblems = [];
const checklistPath = path.join(ROOT, 'docs', '部署清单.md');
if (!fs.existsSync(checklistPath)) {
  docsProblems.push('docs/部署清单.md 缺失');
} else if (fs.statSync(checklistPath).size === 0) {
  docsProblems.push('docs/部署清单.md 为空');
}

let latestProgress = null;
const docsDir = path.join(ROOT, 'docs');
if (!fs.existsSync(docsDir)) {
  docsProblems.push('docs/ 目录缺失');
} else {
  const progressFiles = fs.readdirSync(docsDir)
    .filter(name => /^\d{8}-\d{4}-当前开发进度-.+\.md$/.test(name))
    .sort();
  latestProgress = progressFiles.at(-1) || null;
  if (!latestProgress) {
    docsProblems.push('docs/ 下没有“当前开发进度”文档');
  } else {
    const progressPath = path.join(docsDir, latestProgress);
    if (fs.statSync(progressPath).size === 0) docsProblems.push(`docs/${latestProgress} 为空`);
  }
}

if (docsProblems.length) {
  for (const problem of docsProblems) fail(`部署文档检查：${problem}`);
  console.error(`\n✗ 部署前总检失败 ${docsProblems.length} 项：部署文档`);
  process.exit(1);
}

console.log(`✓ 部署文档存在：docs/部署清单.md、docs/${latestProgress}`);

// 1) package.json / 根 VERSION / dist/VERSION 三处必须一致。
const rootVersion = readVersion('VERSION');
const distVersion = readVersion('dist/VERSION');
const versionProblems = [];
if (!rootVersion) versionProblems.push('根 VERSION 缺失');
else if (rootVersion !== packageVersion) versionProblems.push(`VERSION=${rootVersion}，package.json=${packageVersion}`);
if (!distVersion) versionProblems.push('dist/VERSION 缺失（先运行 npm run build）');
else if (distVersion !== packageVersion) versionProblems.push(`dist/VERSION=${distVersion}，package.json=${packageVersion}`);

// 2) Functions 不能硬编码一个和 package 不一致的版本；health 必须从 /VERSION 读取。
const functionsDir = path.join(ROOT, 'functions');
let healthReadsVersion = false;
if (!fs.existsSync(functionsDir)) {
  versionProblems.push('functions/ 目录缺失');
} else {
  const files = fs.readdirSync(functionsDir, { recursive: true })
    .filter(name => String(name).endsWith('.js'));
  for (const rel of files) {
    const relPosix = String(rel).split(path.sep).join('/');
    const source = fs.readFileSync(path.join(functionsDir, rel), 'utf8');
    if (relPosix === 'api/health.js' && source.includes("new URL('/VERSION'")) {
      healthReadsVersion = true;
    }
    for (const match of source.matchAll(/version\s*:\s*['"](\d+\.\d+\.\d+)['"]/g)) {
      if (match[1] !== packageVersion) {
        versionProblems.push(`Functions/${rel} 硬编码 version=${match[1]}，package.json=${packageVersion}`);
      }
    }
  }
  if (!healthReadsVersion) versionProblems.push('Functions health 未通过 /VERSION 读取版本（不能保证与 package 一致）');
}

if (versionProblems.length) {
  for (const problem of versionProblems) fail(`版本不一致：${problem}`);
  console.error(`\n✗ 部署前总检失败 ${versionProblems.length} 项：版本一致性`);
  process.exit(1);
}

console.log(`✓ 版本一致：package.json = VERSION = dist/VERSION = ${packageVersion}`);
console.log('✓ Functions health 通过 /VERSION 动态读取版本，未硬编码版本');

// 3) 串行执行；任一失败都记录，最后统一非 0 退出。
const steps = [
  {
    id: 'monitor-config',
    name: '监控配置自检（AIO supervisor，只读）',
    command: 'bash',
    args: ['scripts/check-live-monitor-config.sh', '--quiet'],
    skipIf: () => !monitorConfigRequired && !fs.existsSync(monitorConfigPath),
    skipReason: `缺少 ${monitorConfigPath}，非 AIO supervisor 环境（生产发布设 MONITOR_CONFIG_REQUIRED=1 强制）`,
  },
  { id: 'lint', name: '代码规范（lint）', command: 'npm', args: ['run', 'lint'] },
  { id: 'release-auto-rollback', name: '发布自动回滚负例（release:auto-rollback:test）', command: 'npm', args: ['run', 'release:auto-rollback:test'] },
  { id: 'release-retry', name: '发布重试边界（release:retry:test）', command: 'npm', args: ['run', 'release:retry:test'] },
  { id: 'release-rollback', name: '回滚入口兼容（release:rollback:test）', command: 'npm', args: ['run', 'release:rollback:test'] },
  { id: 'release-force', name: '应急回滚强制预检（release:force:test）', command: 'npm', args: ['run', 'release:force:test'] },
  { id: 'release-previous-rollback', name: '上一版回滚预检（release:previous-rollback:test）', command: 'npm', args: ['run', 'release:previous-rollback:test'] },
  { id: 'version', name: '版本号全量一致性（check:version）', command: 'npm', args: ['run', 'check:version'] },
  { id: 'sw-version', name: 'SW 缓存版本一致性（check:sw-version）', command: 'npm', args: ['run', 'check:sw-version'] },
  { id: 'csp-hash', name: 'CSP 内联脚本哈希一致性（check:csp-hash）', command: 'npm', args: ['run', 'check:csp-hash'] },
  { id: 'cache-integrity', name: 'SW 预缓存完整性（check:cache-integrity）', command: 'npm', args: ['run', 'check:cache-integrity'] },
  { id: 'deploy-files', name: '部署文件与 index 缓存（check:deploy-files）', command: 'npm', args: ['run', 'check:deploy-files'] },
  { id: 'static-preflight', name: '静态预检（含头一致性、缓存策略正向）', command: 'npm', args: ['run', 'check:static-preflight'] },
  { id: 'headers-selftest', name: '头一致性负向自检', command: process.execPath, args: ['tools/check-headers-parity.mjs', '--selftest'] },
  {
    id: 'snapshot-verify',
    name: '发布快照逐文件校验（release:verify）',
    command: process.execPath,
    args: ['tools/release-verify.mjs', '--dir', snapshotDir],
    skipIfMissing: snapshotZip,
  },
  { id: 'release-diff', name: '发布差异需上线 9 条（check:release-diff）', command: process.execPath, args: ['tools/check-release-diff.mjs'] },
];

// 可选项：默认不跑；显式 --smoke 才对部署后的站点做冒烟。
if (smokeRequested) {
  steps.push({
    id: 'smoke',
    name: '部署后冒烟（smoke）',
    command: process.execPath,
    args: ['tools/smoke.mjs', '--base', smokeBase],
  });
}

const stepResults = [];
for (const step of steps) {
  console.log(`\n▶ ${step.name}`);
  if (step.skipIf && step.skipIf()) {
    const reason = typeof step.skipReason === 'function' ? step.skipReason() : step.skipReason;
    stepResults.push({ id: step.id, name: step.name, status: 'skip', durationMs: 0 });
    console.log(`SKIP ${step.name}：${reason || '条件不满足'}`);
    continue;
  }
  if (step.skipIfMissing && !fs.existsSync(step.skipIfMissing)) {
    stepResults.push({ id: step.id, name: step.name, status: 'skip', durationMs: 0 });
    console.log(`SKIP ${step.name}：快照不存在 ${path.relative(ROOT, step.skipIfMissing)}`);
    continue;
  }

  const startedAt = process.hrtime.bigint();
  const result = spawnSync(step.command, step.args, { cwd: ROOT, stdio: 'inherit' });
  const durationMs = Number(process.hrtime.bigint() - startedAt) / 1e6;
  const ok = result.status === 0;
  stepResults.push({ id: step.id, name: step.name, status: ok ? 'pass' : 'fail', durationMs });
  if (ok) {
    console.log(`✓ ${step.name}`);
  } else {
    failures.push(step.name);
    const code = result.status === null ? `signal ${result.signal || 'unknown'}` : `退出码 ${result.status}`;
    fail(`${step.name} 失败（${code}）`);
  }
}

// 一行总表：固定前缀 + 通过数 + 每项耗时，便于日志/CI 直接 grep。
// SKIP 不计失败，但通过数只算真正执行的步骤，并在汇总行单独标注；分母始终是步骤总数。
const timingLine = stepResults
  .map(item => `${item.id} ${item.status === 'skip' ? 'SKIP' : `${(item.durationMs / 1000).toFixed(2)}s`}`)
  .join(' | ');
const passed = stepResults.filter(item => item.status === 'pass').length;
const skipped = stepResults.filter(item => item.status === 'skip').map(item => item.name);
const summaryBase = failures.length
  ? `PRECHECK ${passed}/${steps.length} FAIL: ${failures.join('、')}`
  : `PRECHECK ${passed}/${steps.length} OK`;
const summary = skipped.length ? `${summaryBase} (${skipped.length} SKIP: ${skipped.join('、')})` : summaryBase;

function writeStructuredReport() {
  const target = process.env.PRECHECK_JSON;
  if (!target) return;
  const payload = {
    version: packageVersion,
    generated_at: new Date().toISOString(),
    summary,
    passed,
    total: steps.length,
    failures,
    skipped,
    steps: stepResults.map(item => ({
      id: item.id,
      name: item.name,
      status: item.status,
      duration_ms: Math.round(item.durationMs),
    })),
  };
  try {
    const full = path.resolve(target);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  } catch (err) {
    console.error(`⚠ 无法写 PRECHECK_JSON：${err.message || err}`);
  }
}

writeStructuredReport();

if (failures.length) {
  console.error(`\n✗ 部署前总检失败 ${failures.length} 项：${failures.join('、')}`);
  console.log(`${summary} | ${timingLine}`);
  process.exit(1);
}

console.log(`\n${summary} | ${timingLine}`);
