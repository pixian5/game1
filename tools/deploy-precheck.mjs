#!/usr/bin/env node
/* ===== 部署前总检 =====
 * 一条命令串起：lint → 版本一致性（package/VERSION/dist/Functions）→ 静态预检
 * （含头一致性正向）→ 头一致性负向自检。
 *
 * 用法：npm run build && npm run deploy:precheck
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
const failures = [];

function readVersion(file) {
  const full = path.join(ROOT, file);
  if (!fs.existsSync(full)) return null;
  return fs.readFileSync(full, 'utf8').trim();
}

function fail(message) {
  console.error(`✗ ${message}`);
}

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
    const source = fs.readFileSync(path.join(functionsDir, rel), 'utf8');
    if (rel.endsWith(path.join('api', 'health.js')) && source.includes("new URL('/VERSION'")) {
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
  { name: '代码规范（lint）', command: 'npm', args: ['run', 'lint'] },
  { name: '版本号全量一致性（check:version）', command: 'npm', args: ['run', 'check:version'] },
  { name: '静态预检（含头一致性正向）', command: 'npm', args: ['run', 'check:static-preflight'] },
  { name: '头一致性负向自检', command: process.execPath, args: ['tools/check-headers-parity.mjs', '--selftest'] },
];

for (const step of steps) {
  console.log(`\n▶ ${step.name}`);
  const result = spawnSync(step.command, step.args, { cwd: ROOT, stdio: 'inherit' });
  if (result.status === 0) {
    console.log(`✓ ${step.name}`);
  } else {
    failures.push(step.name);
    const code = result.status === null ? `signal ${result.signal || 'unknown'}` : `退出码 ${result.status}`;
    fail(`${step.name} 失败（${code}）`);
  }
}

if (failures.length) {
  console.error(`\n✗ 部署前总检失败 ${failures.length} 项：${failures.join('、')}`);
  process.exit(1);
}

console.log(`\n✓ 部署前总检通过：${steps.length}/${steps.length}`);
