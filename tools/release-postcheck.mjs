#!/usr/bin/env node
/* ===== 发布后自检（release:postcheck）=====
 * 把「发布后人工逐条 curl」固化成一条命令，5 项一次跑完：
 *   1 /VERSION 与本地 VERSION 一致
 *   2 /health.json 的 version 一致，且带 commit / built_at
 *   3 /index.html 里引用的 bundle 名与站点实际文件对得上，且能 200 取到
 *   4 （--smoke）跑 scripts/online-smoke.mjs，要求 5/5
 *   5 汇总一行 POSTCHECK 结论，失败 exit 1
 *
 * 只读，不写线上。所有请求自带 2 次重试（5s 间隔）：该站对部分网络偶发 30s 无响应，
 * 0.9.194/0.9.195 两次发布都在这上面栽过，自检本身不能再被抖动带偏。
 *
 * 用法：
 *   node tools/release-postcheck.mjs                      # 默认取 site.config.json 的 origin
 *   node tools/release-postcheck.mjs --base https://.../  # 指定站点
 *   node tools/release-postcheck.mjs --base ... --smoke   # 追加 UI 冒烟
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { getSiteOrigin } from './site-origin.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LOCAL_VERSION = fs.readFileSync(path.join(ROOT, 'VERSION'), 'utf8').trim();
const RETRIES = 2;
const RETRY_DELAY_MS = 5000;
const TIMEOUT_MS = 30000;

function parseArgs(argv) {
  let base = process.env.PROD_BASE || `${getSiteOrigin()}/`;
  let smoke = false;
  let expectVersion = LOCAL_VERSION;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--base') { base = argv[i + 1]; i += 1; }
    else if (arg.startsWith('--base=')) base = arg.slice('--base='.length);
    else if (arg === '--smoke') smoke = true;
    else if (arg === '--expect') { expectVersion = argv[i + 1]; i += 1; }
    else if (arg.startsWith('--expect=')) expectVersion = arg.slice('--expect='.length);
    else if (arg === '--help' || arg === '-h') { console.log('用法：node tools/release-postcheck.mjs [--base <url>] [--expect <版本>] [--smoke]'); process.exit(0); }
    else throw new Error(`未知参数：${arg}`);
  }
  if (!base.endsWith('/')) base += '/';
  return { base: new URL(base).href, smoke, expectVersion };
}

async function fetchText(url) {
  let lastError = null;
  for (let attempt = 0; attempt <= RETRIES; attempt += 1) {
    try {
      // 手写超时用 Promise.race：仓库 eslint 的 globals 里没有 AbortSignal/AbortController，直接写会 no-undef。
      let timer = null;
      const guard = new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`timeout ${TIMEOUT_MS}ms`)), TIMEOUT_MS);
        if (timer.unref) timer.unref();
      });
      let response;
      try {
        response = await Promise.race([fetch(url, { cache: 'no-store' }), guard]);
      } finally {
        if (timer) clearTimeout(timer);
      }
      const text = await response.text();
      return { status: response.status, text };
    } catch (error) {
      lastError = error;
      if (attempt < RETRIES) {
        console.log(`  ! ${url} 第 ${attempt + 1} 次失败（${error.name || 'Error'}），${RETRY_DELAY_MS / 1000}s 后重试`);
        await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
      }
    }
  }
  throw new Error(`${url} 取不到：${lastError && lastError.message}`);
}

const problems = [];
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function check(ok, label, detail = '') {
  console.log(`  ${ok ? '✓' : '✗'} ${label}${detail ? ` | ${detail}` : ''}`);
  if (!ok) problems.push(`${label}${detail ? ` | ${detail}` : ''}`);
  return ok;
}

async function main() {
  const { base, smoke, expectVersion } = parseArgs(process.argv.slice(2));
  console.log(`POSTCHECK 发布后自检（只读） | ${base} | expect ${expectVersion}`);

  // 1) /VERSION
  const versionRes = await fetchText(new URL('VERSION', base).href);
  const onlineVersion = versionRes.text.trim();
  check(versionRes.status === 200 && onlineVersion === expectVersion, '/VERSION 一致', `online ${onlineVersion} / status ${versionRes.status}`);

  // 2) /health.json
  let health = null;
  try {
    const healthRes = await fetchText(new URL('health.json', base).href);
    health = JSON.parse(healthRes.text);
    const ok = healthRes.status === 200 && String(health.version) === expectVersion && !!health.git_commit_short && !!health.built_at;
    check(ok, '/health.json 一致', `version ${health.version} / commit ${health.git_commit_short} / built ${health.built_at}`);
  } catch (error) {
    check(false, '/health.json 可解析', error.message);
  }

  // 3) index 引用的 bundle 必须存在且能取到
  const indexRes = await fetchText(base);
  check(indexRes.status === 200 && indexRes.text.length > 10000, '/index.html 可取', `status ${indexRes.status} / ${indexRes.text.length} B`);
  const bundleMatch = indexRes.text.match(/bundle[^"' <>]*\.js/);
  if (!bundleMatch) {
    check(false, 'index 引用 bundle', '未找到 bundle.*.js');
  } else {
    const bundleName = bundleMatch[0];
    const bundleRes = await fetchText(new URL(bundleName, base).href);
    check(bundleRes.status === 200 && bundleRes.text.length > 50000, `bundle 可取：${bundleName}`, `status ${bundleRes.status} / ${bundleRes.text.length} B`);
    // index 里的 ?v= 参数必须与线上版本一致，防止「页面版本没跟上」
    const quoted = indexRes.text.includes(`${bundleName}?v=${onlineVersion}`);
    check(quoted, 'index 版本参数一致', `${bundleName}?v=${onlineVersion}`);
  }

  // 4) 可选 UI 冒烟
  // v0.9.199：这个站对部分网络会偶发单个请求 30s 超时（文档也记过），第一次 smoke 红了不代表产物有问题。
  // 失败后等 3 秒重跑一次，只有两次都红才算失败；日志里明确写“重试”。
  let smokeLine = 'skipped';
  if (smoke) {
    const runSmoke = () => spawnSync(
      process.execPath,
      [path.join(ROOT, 'scripts', 'online-smoke.mjs'), '--base', base, '--settle-ms', '2000'],
      { encoding: 'utf8', timeout: 300000 }
    );
    const tailOf = (run) => `${run.stdout || ''}${run.stderr || ''}`.trim().split('\n').slice(-3).join(' / ');
    // v0.9.204：这家边缘网关对「同一出口连续突发请求」很敏感——postcheck 自己刚打完 4 个 HTTP 检查，
    // 紧接着起 chromium 往往首轮就 ERR_TIMED_OUT，而隔 45 秒以上单独跑同一条冒烟必绿（实测 0.9.203 轮）。
    // 所以先让链路冷一下，再把重试间隔从 3 秒放宽到 10 秒。
    await delay(5000);
    let run = runSmoke();
    if (run.status !== 0) {
      console.log('  · smoke 首次失败，10 秒后重试一次（边缘网关对突发请求敏感，间隔后单独跑必绿）');
      await delay(10000);
      run = runSmoke();
    }
    const tail = tailOf(run);
    console.log(`  · smoke: ${tail}`);
    smokeLine = run.status === 0 ? 'pass' : 'fail';
    check(run.status === 0, 'UI 冒烟 5/5', tail);
  }

  const verdict = problems.length ? 'fail' : 'pass';
  console.log(`\nPOSTCHECK | ver ${onlineVersion || '?'} | health ${health ? health.version : '?'} | smoke ${smokeLine} | fail ${problems.length} | verdict ${verdict}`);
  if (problems.length) {
    for (const item of problems) console.log(`  - ${item}`);
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(`\n✗ POSTCHECK FAIL: ${error.stack || error.message || error}`);
  process.exit(1);
});
