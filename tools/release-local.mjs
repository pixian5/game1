#!/usr/bin/env node
/* ===== 本机一键发布（v0.9.208） =====
 * 背景：2026-12-21 托管 CI 被删除后，push main 不再自动上线，发版必须在本机做四步：
 *   1) npm run build:release          构建 dist/ 与 release/<ver>/site.tar.gz
 *   2) 推 gh-pages 预览               否则 release 链第 1 步 drift 闸门（preview 必须等于目标版本）会挡
 *   3) 等预览站 VERSION 变成目标版本   Pages 构建有延迟（实测 1–2 分钟）
 *   4) ALLOW_INSTABOX_DEPLOY=1 npm run release:deploy -- --go
 * 以前这四步全靠手抄，gh-pages 那次推送没有脚本兜着，容易漏掉或抄错版本。
 *
 * 用法：
 *   node tools/release-local.mjs            # dry-run：只打印计划与当前各端版本
 *   node tools/release-local.mjs --go       # 真发（含预览推送与正式站发布）
 *   node tools/release-local.mjs --go --skip-preview   # 预览已是目标版本时跳过第 2/3 步
 *   node tools/release-local.mjs --go --force          # 线上已是同版本也重发（v0.9.229）
 *
 * --force 的用途：忘了先 commit 就发版时，dist/health.json 里记的是上一个提交号，
 * 事后补提交再重发一次就能让线上 commit 与源码一致（否则只能靠升版本号掩盖）。
 *
 * 退出码：0 成功；1 失败；2 参数/环境错误。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const VERSION = fs.readFileSync(path.join(ROOT, 'VERSION'), 'utf8').trim();
const DIST = path.join(ROOT, 'dist');
const GO = process.argv.includes('--go');
const SKIP_PREVIEW = process.argv.includes('--skip-preview');
const FORCE = process.argv.includes('--force');
const PREVIEW_BASE = process.env.PREVIEW_BASE || 'https://pixian5.github.io/game1/';
const PREVIEW_REPO = process.env.PREVIEW_REPO || 'git@github.com:pixian5/game1.git';
const PROD_BASE = process.env.PROD_BASE || 'https://8081-agqxoy6u363jxgfufg2onqxbm4.instabox.tech/';
const WAIT_MS = Number(process.env.PREVIEW_WAIT_MS || 300000);

function log(msg) { console.log(`[release-local] ${msg}`); }
function die(msg, code = 2) { console.error(`\n✗ release-local FAIL: ${msg}`); process.exit(code); }
function run(cmd, args, opts = {}) {
  const res = spawnSync(cmd, args, { cwd: ROOT, stdio: 'inherit', ...opts });
  if (res.status !== 0) die(`${cmd} ${args.join(' ')} 退出码 ${res.status}`, 1);
  return res;
}
async function fetchVersion(base) {
  try {
    const res = await fetch(new URL('VERSION', base), { headers: { 'cache-control': 'no-cache' } });
    if (!res.ok) return `HTTP ${res.status}`;
    return (await res.text()).trim();
  } catch (err) {
    return `ERR ${err.message}`;
  }
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

// ---- 0. 预检 ----
const online = await fetchVersion(PROD_BASE);
const preview = await fetchVersion(PREVIEW_BASE);
log(`目标版本 ${VERSION} | 线上 ${online} | 预览 ${preview}`);

if (!GO) {
  log('dry-run。真发请加 --go。计划：');
  log(`  1) npm run build:release`);
  if (!SKIP_PREVIEW) log(`  2) 推 dist/ 到 gh-pages（${PREVIEW_REPO}）并等 ${PREVIEW_BASE}VERSION = ${VERSION}`);
  log(`  3) ALLOW_INSTABOX_DEPLOY=1 npm run release:deploy -- --go`);
  process.exit(0);
}
if (online === VERSION) {
  if (!FORCE) {
    log(`线上已经是 ${VERSION}，无需发布（要按同版本重发加 --force）`);
    process.exit(0);
  }
  log(`线上已是 ${VERSION}，按 --force 重发（常用于对齐 health.json 里的 commit 号）`);
}

// ---- 1. 构建 ----
run('npm', ['run', 'build:release']);
if (!fs.existsSync(path.join(DIST, 'VERSION'))) die('构建后 dist/VERSION 不存在', 1);
const distVersion = fs.readFileSync(path.join(DIST, 'VERSION'), 'utf8').trim();
if (distVersion !== VERSION) die(`dist 版本 ${distVersion} 与 VERSION ${VERSION} 不一致`, 1);

// ---- 2/3. 预览 ----
if (SKIP_PREVIEW) {
  log('按 --skip-preview 跳过预览推送');
  if (preview !== VERSION) log(`⚠ 预览仍是 ${preview}，drift 闸门可能会挡`);
} else {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'neon-preview-'));
  log(`克隆 gh-pages 到 ${tmp}`);
  run('git', ['clone', '--depth=1', '--branch', 'gh-pages', PREVIEW_REPO, tmp], { cwd: os.tmpdir() });
  // 清空旧内容（保留 .git），再铺新的 dist
  for (const name of fs.readdirSync(tmp)) {
    if (name === '.git') continue;
    fs.rmSync(path.join(tmp, name), { recursive: true, force: true });
  }
  for (const name of fs.readdirSync(DIST)) {
    fs.cpSync(path.join(DIST, name), path.join(tmp, name), { recursive: true });
  }
  const add = spawnSync('git', ['add', '-A'], { cwd: tmp, stdio: 'inherit' });
  if (add.status !== 0) die('git add 失败', 1);
  const dirty = spawnSync('git', ['status', '--porcelain'], { cwd: tmp, encoding: 'utf8' });
  if (!dirty.stdout.trim()) {
    log('预览内容与目标版本一致，无需提交');
  } else {
    run('git', ['-c', 'user.name=release-local', '-c', 'user.email=release-local@local',
      'commit', '-q', '-m', `预览：发布 ${VERSION}`], { cwd: tmp });
    run('git', ['push', 'origin', 'HEAD:gh-pages'], { cwd: tmp });
    log('预览已推送，等待 Pages 构建…');
  }
  const deadline = Date.now() + WAIT_MS;
  let seen = preview;
  while (Date.now() < deadline) {
    seen = await fetchVersion(PREVIEW_BASE);
    if (seen === VERSION) break;
    await sleep(10000);
  }
  if (seen !== VERSION) die(`预览站 ${PREVIEW_BASE}VERSION 仍为 ${seen}（等待 ${Math.round(WAIT_MS / 1000)} 秒），未发布`, 1);
  log(`预览已是 ${VERSION}`);
}

// ---- 4. 正式站 ----
log('开始七步发布链（drift → gate → accept → upload → smoke → postcheck → rollback）');
run('npm', ['run', 'release:deploy', '--', '--go'], { env: { ...process.env, ALLOW_INSTABOX_DEPLOY: '1' } });

const after = await fetchVersion(PROD_BASE);
log(`线上现在 ${after}`);
if (after !== VERSION) die(`发布后线上版本 ${after} 与目标 ${VERSION} 不一致`, 1);
log(`✓ 完成：${VERSION} 已上线（预览 ${PREVIEW_BASE}、正式站 ${PROD_BASE}）`);
