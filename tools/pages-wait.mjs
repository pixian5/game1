#!/usr/bin/env node
/* global AbortSignal */
/* ===== Pages 构建等待 + 一次空提交重触发（v0.9.140） =====
 * 背景：0.9.137 发布时 GitHub Pages「构建」本身瞬时失败，站点停在旧版；
 *       旧实现只会在发布 job 里空等 10×20 秒然后红掉整个发布。
 *       0.9.139 把这段逻辑内联进 workflow（等一轮 → 空提交重触发 → 再等一轮），
 *       但内联 bash 无法单测，只能等真实故障才知道对不对。
 *       0.9.140 把它抽成脚本：逻辑可用本地假 Pages 端点跑用例，
 *       重触发动作放到 tools/pages-retrigger.sh，可用 dry-run 检查。
 *
 * 判据：health.json 的 version 与 git_commit_short 同时等于发布包 manifest。
 * 语义：先等 attempts 次；没齐且还有重触发次数 → 执行重触发命令 → 再等一轮；
 *       两轮都不齐才 ::error:: + 退出 1（保持硬失败，不降级）。
 *
 * 用法：
 *   node tools/pages-wait.mjs --manifest release/0.9.140/manifest.json \
 *     --url https://pixian5.github.io/game1/health.json
 * 可选：--attempts（默认 10）、--interval-ms（默认 20000）、--retriggers（默认 1）、
 *       --retrigger-cmd（默认 "bash tools/pages-retrigger.sh"）、--timeout-ms（单次请求，默认 20000）。
 */
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (!a.startsWith('--')) continue;
    const key = a.slice(2);
    const next = argv[i + 1];
    if (next === undefined || next.startsWith('--')) {
      out[key] = 'true';
    } else {
      out[key] = next;
      i += 1;
    }
  }
  return out;
}

function num(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

const args = parseArgs(process.argv.slice(2));
const url = args.url || process.env.PAGES_ASSERT_URL || '';
const manifestPath = args.manifest || process.env.MANIFEST || '';
const attempts = num(args.attempts ?? process.env.PAGES_ASSERT_ATTEMPTS, 10);
const intervalMs = num(args['interval-ms'] ?? process.env.PAGES_ASSERT_INTERVAL_MS, 20000);
const retriggers = num(args.retriggers ?? process.env.PAGES_ASSERT_RETRIGGERS, 1);
const retriggerCmd = args['retrigger-cmd'] || process.env.PAGES_RETRIGGER_CMD || 'bash tools/pages-retrigger.sh';
const timeoutMs = num(args['timeout-ms'] ?? process.env.PAGES_ASSERT_TIMEOUT_MS, 20000);

if (!url || !manifestPath) {
  console.log('::error::pages-wait 需要 --manifest 与 --url');
  process.exit(2);
}

let manifest;
try {
  manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
} catch (e) {
  console.log(`::error::读取发布包 manifest 失败：${manifestPath}：${e.message}`);
  process.exit(2);
}
const expectedVersion = String(manifest.version || '');
const expectedCommit = String(manifest.git_commit_short || '');
if (!expectedVersion || !expectedCommit) {
  console.log(`::error::manifest 缺少 version 或 git_commit_short：${manifestPath}`);
  process.exit(2);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function readHealth() {
  const bust = `${url}${url.includes('?') ? '&' : '?'}ts=${Date.now()}`;
  try {
    const res = await fetch(bust, {
      cache: 'no-store',
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return { ok: false, body: '', version: '', commit: '' };
    const body = await res.text();
    let data = {};
    try {
      data = JSON.parse(body);
    } catch {
      return { ok: false, body, version: '', commit: '' };
    }
    return { ok: true, body, version: String(data.version || ''), commit: String(data.git_commit_short || '') };
  } catch {
    return { ok: false, body: '', version: '', commit: '' };
  }
}

async function waitWindow(round) {
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    console.log(`第 ${attempt}/${attempts} 次检查（第 ${round} 轮）：${url}`);
    const h = await readHealth();
    if (h.ok && h.body) {
      console.log(h.body.trim());
      if (h.version === expectedVersion && h.commit === expectedCommit) {
        console.log(`✓ Pages health.json 已对齐：version=${h.version}，commit=${h.commit}`);
        return true;
      }
      console.log(`未对齐：version=${h.version || '?'}，commit=${h.commit || '?'}；期望 ${expectedVersion} / ${expectedCommit}`);
    } else {
      console.log('health.json 暂不可读（可能是 Pages 尚未构建完成）');
    }
    if (attempt < attempts) await sleep(intervalMs);
  }
  return false;
}

const startedAt = Date.now();
let usedRetriggers = 0;
for (let round = 1; ; round += 1) {
  if (await waitWindow(round)) {
    console.log(`Pages 断言通过（用时 ${Math.round((Date.now() - startedAt) / 1000)}s，重触发 ${usedRetriggers} 次）`);
    process.exit(0);
  }
  if (usedRetriggers < retriggers) {
    usedRetriggers += 1;
    console.log(`Pages 未对齐，空提交重触发构建（第 ${usedRetriggers}/${retriggers} 次）：${retriggerCmd}`);
    const r = spawnSync('sh', ['-c', retriggerCmd], { stdio: 'inherit', env: process.env });
    if (r.error) {
      console.log(`::error::重触发命令执行失败：${r.error.message}`);
      process.exit(1);
    }
    if (r.status !== 0) {
      console.log(`::error::重触发命令退出码 ${r.status}：${retriggerCmd}`);
      process.exit(1);
    }
    continue;
  }
  console.log(`::error::Pages health.json ${round} 轮（每轮 ${attempts} 次、约 ${Math.round(intervalMs / 1000)} 秒）后仍未与发布包 manifest 对齐（期望 ${expectedVersion} / ${expectedCommit}，重触发 ${usedRetriggers} 次）`);
  process.exit(1);
}
