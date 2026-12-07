#!/usr/bin/env node
/* ===== 上线前体检报告 =====
 * 串行跑 deploy:precheck（15 项，含监控配置自检、自动回滚、回滚入口、上一版预检）与发布差异 9 条明细，
 * 再补上快照大小/顶层 SHA，输出 release/report-<VERSION>.md。
 *
 * 用法：npm run release:report
 * 说明：报告是给人看的汇总；校验本身仍由 precheck 与 release-diff 负责。
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const VERSION = fs.readFileSync(path.join(ROOT, 'VERSION'), 'utf8').trim();
const SNAPSHOT_DIR = path.resolve(ROOT, process.env.RELEASE_SNAPSHOT_DIR || 'release');
const SNAPSHOT_ZIP = path.join(SNAPSHOT_DIR, `snapshot-${VERSION}.zip`);
const REPORT = path.join(ROOT, 'release', `report-${VERSION}.md`);
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'game1-release-report-'));
const PRECHECK_JSON = path.join(TMP, 'precheck.json');
const DIFF_JSON = path.join(TMP, 'release-diff.json');

const STEP_DEFS = [
  ['monitor-config', '监控配置自检（AIO supervisor，只读）'],
  ['lint', '代码规范（lint）'],
  ['version', '版本号全量一致性（check:version）'],
  ['sw-version', 'SW 缓存版本一致性（check:sw-version）'],
  ['csp-hash', 'CSP 内联脚本哈希一致性（check:csp-hash）'],
  ['cache-integrity', 'SW 预缓存完整性（check:cache-integrity）'],
  ['deploy-files', '部署文件与 index 缓存（check:deploy-files）'],
  ['static-preflight', '静态预检（含头一致性、缓存策略正向）'],
  ['headers-selftest', '头一致性负向自检'],
  ['snapshot-verify', '发布快照逐文件校验（release:verify）'],
  ['release-diff', '发布差异需上线 9 条（check:release-diff）'],
];

function run(command, args, options = {}) {
  return spawnSync(command, args, { cwd: ROOT, encoding: 'utf8', ...options });
}

function git(args) {
  const result = run('git', args);
  return result.status === 0 ? result.stdout.trim() : '';
}

function sha256(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function readJson(file) {
  if (!fs.existsSync(file)) return null;
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (_) {
    return null;
  }
}

function duration(ms) {
  return Number.isFinite(ms) ? `${(ms / 1000).toFixed(2)}s` : '-';
}

function rel(file) {
  return path.relative(ROOT, file) || file;
}

function resultLabel(status) {
  if (status === 'pass') return 'PASS';
  if (status === 'fail') return 'FAIL';
  if (status === 'skip') return 'SKIP';
  return 'MISSING';
}

function main() {
  console.log(`▶ 跑 deploy:precheck（15 项），VERSION=${VERSION}`);
  const precheckRun = run('npm', ['run', 'deploy:precheck'], {
    stdio: 'inherit',
    env: { ...process.env, PRECHECK_JSON },
  });
  const precheckExit = precheckRun.status;
  const precheck = readJson(PRECHECK_JSON);

  console.log('▶ 生成发布差异 9 条明细');
  const diffRun = run(process.execPath, ['tools/check-release-diff.mjs', '--json', DIFF_JSON]);
  if (diffRun.stdout) process.stdout.write(diffRun.stdout);
  if (diffRun.stderr) process.stderr.write(diffRun.stderr);
  const diff = readJson(DIFF_JSON);

  const stepMap = new Map((precheck?.steps || []).map(step => [step.id, step]));
  const steps = STEP_DEFS.map(([id, name]) => stepMap.get(id) || {
    id,
    name,
    status: 'missing',
    duration_ms: null,
  });

  let snapshotSize = null;
  let snapshotSha = '';
  if (fs.existsSync(SNAPSHOT_ZIP) && fs.statSync(SNAPSHOT_ZIP).isFile()) {
    snapshotSize = fs.statSync(SNAPSHOT_ZIP).size;
    snapshotSha = sha256(SNAPSHOT_ZIP);
  }

  const snapshotStep = steps.find(step => step.id === 'snapshot-verify');
  const diffItems = Array.isArray(diff?.items) ? diff.items : [];
  const diffOk = Boolean(diff?.ok) && diff?.passed === 9 && diff?.total === 9;
  const snapshotOk = snapshotSize !== null && snapshotStep?.status === 'pass';
  const allGreen = precheckExit === 0 && steps.every(step => step.status === 'pass') && snapshotOk && diffOk;

  const blockers = [];
  for (const step of steps) {
    if (step.id !== 'release-diff' && (step.status === 'fail' || step.status === 'missing')) {
      blockers.push(`${step.name}（${resultLabel(step.status)}）`);
    }
  }
  if (!snapshotOk) {
    if (snapshotSize === null) blockers.push(`快照缺失：${rel(SNAPSHOT_ZIP)}`);
    else if (snapshotStep?.status === 'skip') blockers.push('快照校验 SKIP');
  }
  if (!diffOk) blockers.push(`发布差异未全绿：${diff?.summary || '无 JSON 明细'}`);
  if (precheckExit !== 0 && blockers.length === 0) blockers.push(`precheck 退出码 ${precheckExit}`);

  const shortSha = git(['rev-parse', '--short=7', 'HEAD']) || '-';
  const fullSha = git(['rev-parse', 'HEAD']) || '-';
  const generatedAt = new Date().toISOString();
  const precheckSummary = precheck?.summary || (precheckExit === 0 ? 'PRECHECK OK' : `PRECHECK 退出码 ${precheckExit}`);
  const diffSummary = diff?.summary || (diffRun.status === 0 ? 'RELEASE DIFF OK: 9/9' : 'RELEASE DIFF 无明细');
  const statusText = allGreen ? '可上线' : '不可上线';

  const lines = [
    `# ${VERSION} 上线前体检单`,
    '',
    `**${statusText}**`,
    '',
    `- 版本：\`${VERSION}\``,
    `- commit：\`${shortSha}\`（\`${fullSha}\`）`,
    `- 生成时间：\`${generatedAt}\``,
    `- 预检：\`${precheckSummary}\``,
    `- 快照：\`${rel(SNAPSHOT_ZIP)}\`${snapshotSize === null ? '（缺失）' : `（${snapshotSize.toLocaleString('en-US')} B）`}`,
    `- 发布差异：\`${diffSummary}\``,
    '',
    `## ${precheck?.total ?? 13} 项 precheck`,
    '',
    '| # | 检查 | 结果 | 耗时 |',
    '|---:|---|---:|---:|',
    ...steps.map((step, index) => `| ${index + 1} | ${step.name} | ${resultLabel(step.status)} | ${duration(step.duration_ms)} |`),
    '',
    '## 快照',
    '',
    `- 路径：\`${rel(SNAPSHOT_ZIP)}\``,
    `- 大小：${snapshotSize === null ? '缺失' : `${snapshotSize.toLocaleString('en-US')} B`}`,
    `- 顶层 SHA-256：${snapshotSha ? `\`${snapshotSha}\`` : '缺失'}`,
    `- 逐文件校验：${resultLabel(snapshotStep?.status)}`,
    '',
    '## 发布差异 9 条',
    '',
    '| 状态 | commit | 条目 |',
    '|---|---|---|',
    ...(diffItems.length
      ? diffItems.map(item => `| ${item.ok ? '✅' : '❌'} | \`${item.id}\` | ${item.label} |`)
      : ['| ❓ | - | 未取得差异明细 |']),
    '',
    '## 结论',
    '',
    `- 结论：${statusText}`,
    `- 阻塞项：${blockers.length ? blockers.join('；') : '无'}`,
    `- 依据：precheck ${precheck?.passed ?? 0}/${precheck?.total ?? 13}，快照逐文件校验 ${resultLabel(snapshotStep?.status)}，发布差异 ${diff?.passed ?? 0}/9。`,
  ];

  fs.mkdirSync(path.dirname(REPORT), { recursive: true });
  fs.writeFileSync(REPORT, `${lines.join('\n')}\n`, 'utf8');
  console.log(`\n✓ 报告已生成：${rel(REPORT)}`);
  console.log(`  状态：${statusText}${blockers.length ? `；阻塞项：${blockers.join('；')}` : ''}`);

  if (!allGreen) process.exitCode = 1;
}

try {
  main();
} finally {
  fs.rmSync(TMP, { recursive: true, force: true });
}
