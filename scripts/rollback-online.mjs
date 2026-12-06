#!/usr/bin/env node
// gh-pages 预览回滚：构建目标版本 → 生成 gh-pages 覆盖提交 → 推送 → 量测 Pages 生效与 SW 影响。
// 只用于预览站（pixian5.github.io/game1）；正式 Instabox 的回滚走 tools/release-chain.mjs。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { launchBrowser } from '../tools/browser.mjs';

const ROOT = path.resolve(new URL('..', import.meta.url).pathname);
const STARTED_AT = Date.now();
const DEFAULT_BASE = 'https://pixian5.github.io/game1/';
const DEFAULT_ORIGIN = 'https://neon.sbbz.tech';
const args = process.argv.slice(2);

function arg(name, fallback) {
  const eq = args.find((a) => a.startsWith(`${name}=`));
  if (eq) return eq.slice(name.length + 1);
  const i = args.indexOf(name);
  if (i >= 0 && args[i + 1] && !args[i + 1].startsWith('--')) return args[i + 1];
  return fallback;
}

function log(msg) {
  console.log(msg);
}

function fail(msg) {
  console.error(`ROLLBACK FAIL | ${msg}`);
  process.exit(1);
}

function run(cmd, argv, opts = {}) {
  const r = spawnSync(cmd, argv, {
    cwd: opts.cwd || ROOT,
    env: { ...process.env, ...(opts.env || {}) },
    encoding: 'utf8',
    timeout: opts.timeout || 180000,
  });
  if (r.error) fail(`${cmd} 启动失败：${r.error.message}`);
  if (r.status !== 0) {
    const out = `${r.stdout || ''}${r.stderr || ''}`.trim();
    fail(`${cmd} ${argv.join(' ')} 退出 ${r.status}\n${out.slice(-2000)}`);
  }
  if (opts.print) process.stdout.write(r.stdout || '');
  return (r.stdout || '').trim();
}

function cleanDirExceptGit(dir) {
  for (const name of fs.readdirSync(dir)) {
    if (name === '.git') continue;
    fs.rmSync(path.join(dir, name), { recursive: true, force: true });
  }
}

function findSourceCommit(target) {
  const override = arg('--source', '');
  if (override) {
    const v = run('git', ['show', `${override}:VERSION`]).trim();
    if (v !== target) fail(`--source ${override} 的 VERSION 是 ${v}，不是 ${target}`);
    return override;
  }
  const raw = run('git', ['log', '--all', '--format=%H', `-S${target}`, '--', 'VERSION']);
  for (const c of raw.split('\n').filter(Boolean)) {
    try {
      const hasPackage = spawnSync('git', ['cat-file', '-e', `${c}:package.json`], { cwd: ROOT }).status === 0;
      if (hasPackage && run('git', ['show', `${c}:VERSION`]).trim() === target) return c;
    } catch (_) { /* 继续找 */ }
  }
  fail(`找不到 VERSION=${target} 的源码提交，请传 --source <commit>`);
}

function buildTarget(target, source) {
  // 优先复用 release/<version>/site.tar.gz；没有就从源码提交构建。
  const releaseTar = path.join(ROOT, 'release', target, 'site.tar.gz');
  if (fs.existsSync(releaseTar)) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), `game1-release-${target}-`));
    run('tar', ['-xzf', releaseTar, '-C', tmp]);
    const nested = path.join(tmp, 'dist');
    const dist = fs.existsSync(path.join(nested, 'VERSION')) ? nested : tmp;
    if (!fs.existsSync(path.join(dist, 'VERSION'))) fail(`release 包没有 VERSION：${releaseTar}`);
    if (fs.readFileSync(path.join(dist, 'VERSION'), 'utf8').trim() !== target) fail(`release 包版本不是 ${target}`);
    log(`ROLLBACK BUILD | ${target} | 复用 ${path.relative(ROOT, releaseTar)}`);
    return { dist, worktree: tmp, source, reused: true };
  }

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), `game1-rb-${target}-`));
  run('git', ['worktree', 'add', '--detach', tmp, source], { cwd: ROOT });
  const nodeModules = path.join(ROOT, 'node_modules');
  if (!fs.existsSync(path.join(tmp, 'node_modules')) && fs.existsSync(nodeModules)) {
    fs.symlinkSync(nodeModules, path.join(tmp, 'node_modules'), 'dir');
  }
  const build = spawnSync('npm', ['run', 'build'], {
    cwd: tmp,
    env: { ...process.env, SITE_ORIGIN: arg('--site-origin', DEFAULT_ORIGIN) },
    encoding: 'utf8',
    timeout: 180000,
  });
  if (build.status !== 0) {
    const out = `${build.stdout || ''}${build.stderr || ''}`.trim();
    fail(`构建 ${target} 失败：\n${out.slice(-2000)}`);
  }
  const dist = path.join(tmp, 'dist');
  if (!fs.existsSync(path.join(dist, 'VERSION'))) fail(`构建后没有 dist/VERSION`);
  const built = fs.readFileSync(path.join(dist, 'VERSION'), 'utf8').trim();
  if (built !== target) fail(`构建出的版本是 ${built}，不是 ${target}`);
  log(`ROLLBACK BUILD | ${target} | 源码 ${source.slice(0, 7)} | ${fs.readdirSync(dist).length} 个顶层条目`);
  return { dist, worktree: tmp, source, reused: false };
}

function prepareGhPages(dist, target, source) {
  run('git', ['fetch', '--no-tags', 'github', 'gh-pages'], { cwd: ROOT });
  const remoteHead = run('git', ['rev-parse', 'FETCH_HEAD'], { cwd: ROOT });
  const pages = fs.mkdtempSync(path.join(os.tmpdir(), 'gh-pages-rb-'));
  run('git', ['worktree', 'add', '--detach', pages, remoteHead], { cwd: ROOT });
  cleanDirExceptGit(pages);
  fs.cpSync(dist, pages, { recursive: true });
  fs.writeFileSync(path.join(pages, '.nojekyll'), '');
  run('git', ['add', '-A'], { cwd: pages });
  const changed = spawnSync('git', ['diff', '--cached', '--quiet'], { cwd: pages, encoding: 'utf8' }).status !== 0;
  if (changed) {
    run('git', [
      '-c', 'user.name=github-actions[bot]',
      '-c', 'user.email=41898282+github-actions[bot]@users.noreply.github.com',
      'commit', '-m', `rollback: v${target} ${source.slice(0, 7)} 手动回滚演练`,
    ], { cwd: pages });
  }
  const newSha = run('git', ['rev-parse', 'HEAD'], { cwd: pages });
  log(`ROLLBACK PREP | gh-pages ${remoteHead.slice(0, 7)} → ${newSha.slice(0, 7)} | changed ${changed ? 'y' : 'n'}`);
  return { pages, remoteHead, newSha, changed };
}

async function readState(page) {
  return page.evaluate(async () => {
    const raw = document.querySelector('meta[name="version"]')?.content || '';
    let cachesList = [];
    try {
      cachesList = (await caches.keys()).filter((k) => k.startsWith('neon-heart-v'));
    } catch (_) { /* 没有 Cache Storage */ }
    let reg = null;
    try { reg = await navigator.serviceWorker.getRegistration(); } catch (_) { /* ignore */ }
    return {
      version: raw.replace(/^v/, ''),
      rawVersion: raw,
      caches: cachesList,
      controller: Boolean(navigator.serviceWorker.controller),
      controllerUrl: navigator.serviceWorker.controller?.scriptURL || '',
      activeState: reg?.active?.state || '',
    };
  });
}

async function warmPreview(browser, base) {
  const expected = arg('--pre', '');
  const context = await browser.newContext({ serviceWorkers: 'allow' });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(`${base}?warm=${Date.now()}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForTimeout(1200);
  // 等 SW 真正接管；否则“预热”只是有 cache、没有 controller，测不出首刷行为。
  await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller), null, { timeout: 15000 }).catch(() => {});
  let state = await readState(page);
  if (!state.controller) {
    await page.reload({ waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForTimeout(1000);
    state = await readState(page);
  }
  if (expected && state.version !== expected) fail(`预热版本是 ${state.version}，期望 ${expected}`);
  log(`ROLLBACK WARM | page ${state.version} | controller ${state.controller ? 'y' : 'n'} | cache ${state.caches.join(',') || 'none'}`);
  if (errors.length) log(`ROLLBACK WARM WARN | pageerror ${errors.length}: ${errors.slice(0, 2).join(' | ')}`);
  return { context, page, preState: state };
}

async function fetchVersion(base, target, timeoutMs = 120000) {
  // 0.9.62 等早期产物没有 health.json，用静态 /VERSION 作为回滚完成的判据。
  const start = Date.now();
  let last = '';
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`${base}VERSION?ts=${Date.now()}`, { cache: 'no-store' });
      const body = (await res.text()).trim();
      last = body;
      if (res.ok && body === target) {
        return { sec: (Date.now() - start) / 1000, json: { version: body, source: 'VERSION' } };
      }
    } catch (_) { /* Pages 构建中 */ }
    await new Promise((r) => setTimeout(r, 2000));
  }
  fail(`等待 VERSION=${target} 超时；最后响应：${String(last).slice(0, 200)}`);
}

async function fetchHealth(base, target, timeoutMs = 240000) {
  const start = Date.now();
  let last = '';
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`${base}health.json?ts=${Date.now()}`, { cache: 'no-store' });
      if (res.status === 404) {
        log('ROLLBACK HEALTH | health.json 404（旧版产物无此文件），改用 VERSION 判定');
        const version = await fetchVersion(base, target);
        return { sec: version.sec, json: { ...version.json, source: 'VERSION' } };
      }
      const body = await res.text();
      last = body;
      const json = JSON.parse(body);
      if (json.version === target) return { sec: (Date.now() - start) / 1000, json };
    } catch (_) { /* Pages 构建中 */ }
    await new Promise((r) => setTimeout(r, 2000));
  }
  fail(`等待 health.json=${target} 超时；最后响应：${last.slice(0, 500)}`);
}

async function checkIndex(base, target) {
  const res = await fetch(`${base}index.html?ts=${Date.now()}`, { cache: 'no-store' });
  const html = await res.text();
  const m = html.match(/<meta name="version" content="v?([^"]+)"/);
  return { version: m ? m[1] : '', status: res.status };
}

async function readStateSafe(page) {
  // SW 回滚自愈会调用 client.navigate()，当前 evaluate 的 execution context 会被销毁；
  // 这是预期行为，等新页面 domcontentloaded 后再读，不要把它当失败。
  let lastError = null;
  for (let i = 0; i < 12; i += 1) {
    try {
      await page.waitForLoadState('domcontentloaded', { timeout: 5000 }).catch(() => {});
      return await readState(page);
    } catch (err) {
      lastError = err;
      await page.waitForTimeout(300);
    }
  }
  throw lastError || new Error('读取页面状态失败');
}

async function checkSwAfterRollback(browser, warm, base, target, pushStart) {
  const page = warm.page;
  const reloadAt = async () => {
    try {
      await page.reload({ waitUntil: 'domcontentloaded', timeout: 60000 });
    } catch (err) {
      if (!/Execution context was destroyed|navigat|Target closed/i.test(String(err))) throw err;
    }
    await page.waitForTimeout(1200);
    return { state: await readStateSafe(page), sec: (Date.now() - pushStart) / 1000 };
  };
  const first = await reloadAt();
  const firstIsTarget = first.state.version === target;
  let swBlocks = !firstIsTarget;
  log(`ROLLBACK SW 1 | page ${first.state.version} | cache ${first.state.caches.join(',') || 'none'} | controller ${first.state.controller ? 'y' : 'n'} | ${first.sec.toFixed(1)}s`);
  if (firstIsTarget) {
    // 页面已经是目标版本；再等 2s 看它会不会被旧 SW 的 HTTP 缓存翻回去。
    await page.waitForTimeout(2000);
    const stableState = await readStateSafe(page);
    const stable = { state: stableState, sec: (Date.now() - pushStart) / 1000 };
    log(`ROLLBACK SW stable | page ${stableState.version} | cache ${stableState.caches.join(',') || 'none'} | controller ${stableState.controller ? 'y' : 'n'}`);
    return { first, second: stable, final: stable, swBlocks: stableState.version !== target };
  }

  // 旧 SW 可能先给 0.9.86 缓存，再后台换新；触发一次 update，再刷。
  if (first.state.version !== target || !first.state.caches.includes(`neon-heart-v${target}`)) {
    await page.evaluate(async () => {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg) await reg.update();
    }).catch(() => {});
    await page.waitForTimeout(3000);
  }
  const second = await reloadAt();
  log(`ROLLBACK SW 2 | page ${second.state.version} | cache ${second.state.caches.join(',') || 'none'} | controller ${second.state.controller ? 'y' : 'n'} | ${second.sec.toFixed(1)}s`);

  let final = second;
  if (final.state.version !== target) {
    await page.waitForTimeout(5000);
    final = await reloadAt();
    log(`ROLLBACK SW 3 | page ${final.state.version} | cache ${final.state.caches.join(',') || 'none'} | ${final.sec.toFixed(1)}s`);
  }
  if (final.state.version !== target) swBlocks = true;
  return { first, second, final, swBlocks };
}

async function coldCheck(browser, base, target) {
  const context = await browser.newContext({ serviceWorkers: 'allow' });
  const page = await context.newPage();
  await page.goto(`${base}?cold=${Date.now()}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForTimeout(1000);
  const state = await readState(page);
  await context.close();
  log(`ROLLBACK COLD | page ${state.version} | cache ${state.caches.join(',') || 'none'}`);
  return state;
}

async function main() {
  const target = arg('--target', '0.9.85');
  const base = arg('--base', DEFAULT_BASE).replace(/\/?$/, '/');
  const method = arg('--method', 'push');
  if (method !== 'push') fail(`当前只实现 push；收到 method=${method}`);

  const source = findSourceCommit(target);
  const built = buildTarget(target, source);
  const prepared = prepareGhPages(built.dist, target, source);

  let browser = null;
  let warm = null;
  try {
    browser = await launchBrowser({ headless: true });
    warm = await warmPreview(browser, base);
    const pushStart = Date.now();
    run('git', ['push', 'github', 'HEAD:gh-pages'], { cwd: prepared.pages, timeout: 120000 });
    const pushSec = (Date.now() - pushStart) / 1000;
    log(`ROLLBACK PUSH | ${prepared.remoteHead.slice(0, 7)} → ${prepared.newSha.slice(0, 7)} | ${pushSec.toFixed(1)}s`);

    const health = await fetchHealth(base, target);
    const healthSec = (Date.now() - pushStart) / 1000;
    const index = await checkIndex(base, target);
    log(`ROLLBACK DEPLOY | ${health.json.source === 'VERSION' ? 'VERSION' : 'health'} ${health.json.version} | index ${index.version || '?'} | ${healthSec.toFixed(1)}s`);

    const sw = await checkSwAfterRollback(browser, warm, base, target, pushStart);
    const cold = await coldCheck(browser, base, target);
    const finalSec = (Date.now() - STARTED_AT) / 1000;
    const pushToFinalSec = sw.final.sec;
    const verified = health.json.version === target && index.version === target && sw.final.state.version === target && cold.version === target;
    log(`ROLLBACK DRILL | method ${method} | time ${Math.round(finalSec)} | sw-blocks ${sw.swBlocks ? 'y' : 'n'} | verified ${verified ? 'y' : 'n'}`);
    const swSource = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
    const skipWaiting = /self\.skipWaiting\s*\(/.test(swSource);
    const claim = /self\.clients\.claim\s*\(/.test(swSource);
    const oneRefresh = sw.first.state.version === target && sw.final.state.version === target;
    const upgradeIntact = arg('--upgrade-intact', 'n') === 'y';
    log(`SW FIX | skip-waiting ${skipWaiting ? 'y' : 'n'} | claim ${claim ? 'y' : 'n'} | 1-refresh ${oneRefresh ? 'y' : 'n'} | time ${Math.round(finalSec)} | upgrade-intact ${upgradeIntact ? 'y' : 'n'}`);
    log(`ROLLBACK DETAIL | target ${target} | mode ${built.reused ? 'prebuilt' : 'build'} | source ${source.slice(0, 7)} | pre ${warm.preState.version}/${warm.preState.caches.join(',') || 'none'} | first ${sw.first.state.version} | final ${sw.final.state.version}/${sw.final.state.caches.join(',') || 'none'} | push-to-final ${pushToFinalSec.toFixed(1)}s | cold ${cold.version}`);

    if (!verified) process.exitCode = 1;
  } finally {
    await warm?.context.close().catch(() => {});
    await browser?.close().catch(() => {});
    run('git', ['worktree', 'remove', '--force', prepared.pages], { cwd: ROOT });
    if (built.reused) fs.rmSync(built.worktree, { recursive: true, force: true });
    else run('git', ['worktree', 'remove', '--force', built.worktree], { cwd: ROOT });
  }
}

main().catch((err) => fail(err?.stack || String(err)));
