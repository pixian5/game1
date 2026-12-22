#!/usr/bin/env node
/* ===== 版本漂移看板（release:drift） =====
 * 只读：读本地 package.json / git tag / gh-pages 预览 HTML / 线上 Instabox HTML。
 * 输出四个位置的版本、两两差异，以及“预览 vs 线上”的提交数与变更文件类型计数。
 * 漂移 exit 1，全部对齐 exit 0，方便直接接 CI。
 *
 * 版本提交口径：
 *   - 线上版本：在 VERSION 文件历史里找最后一次写入该版本号的提交；
 *   - 预览版本：优先读 gh-pages 部署提交里的 “deploy: vX.Y.Z <源码SHA>”，
 *     找不到时退回本地 HEAD 或版本号提交（输出会标注“近似”）。
 * 变更类型口径：按 git diff 的文件路径归类，不是按提交标题猜。
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { getSiteOrigin } from './site-origin.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MAX_BUFFER = 16 * 1024 * 1024;
const DEFAULT_PREVIEW = process.env.PREVIEW_BASE || 'https://pixian5.github.io/game1/';
const DEFAULT_ONLINE = process.env.PROD_BASE || `${getSiteOrigin()}/`;

function parseArgs(argv) {
  let preview = DEFAULT_PREVIEW;
  let online = DEFAULT_ONLINE;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--preview') {
      if (!argv[i + 1]) throw new Error('--preview 缺少 URL');
      preview = argv[i + 1];
      i += 1;
    } else if (arg.startsWith('--preview=')) {
      preview = arg.slice('--preview='.length);
    } else if (arg === '--base' || arg === '--online') {
      if (!argv[i + 1]) throw new Error(`${arg} 缺少 URL`);
      online = argv[i + 1];
      i += 1;
    } else if (arg.startsWith('--base=')) {
      online = arg.slice('--base='.length);
    } else if (arg.startsWith('--online=')) {
      online = arg.slice('--online='.length);
    } else if (arg === '--help' || arg === '-h') {
      console.log('用法：npm run release:drift [-- --preview <url>] [-- --base <url>]');
      console.log('只读：本地 package.json / git tag / gh-pages 预览 / Instabox 线上。');
      console.log('漂移 exit 1，对齐 exit 0。');
      process.exit(0);
    } else {
      throw new Error(`未知参数：${arg}`);
    }
  }

  return {
    preview: normalizeBase(preview),
    online: normalizeBase(online),
  };
}

function normalizeBase(input) {
  let url;
  try {
    url = new URL(input);
  } catch (_) {
    throw new Error(`不是合法 URL：${input}`);
  }
  if (!/^https?:$/.test(url.protocol)) throw new Error(`只支持 http/https：${input}`);
  if (!url.pathname.endsWith('/')) url.pathname += '/';
  return url.href;
}

function git(args, { allowFail = false } = {}) {
  const result = spawnSync('git', args, {
    cwd: ROOT,
    encoding: 'utf8',
    maxBuffer: MAX_BUFFER,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    if (allowFail) return null;
    throw new Error(`git ${args.join(' ')} 失败：${(result.stderr || '').trim()}`);
  }
  return (result.stdout || '').trim();
}

function gitRaw(args) {
  const result = spawnSync('git', args, {
    cwd: ROOT,
    encoding: 'utf8',
    maxBuffer: MAX_BUFFER,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`git ${args.join(' ')} 失败：${(result.stderr || '').trim()}`);
  return result.stdout || '';
}

function parseVersion(value) {
  const text = String(value || '').trim();
  const match = text.match(/^v?(\d+)\.(\d+)\.(\d+)$/);
  if (!match) return null;
  return {
    text: `${match[1]}.${match[2]}.${match[3]}`,
    parts: [Number(match[1]), Number(match[2]), Number(match[3])],
  };
}

function compareVersion(a, b) {
  for (let i = 0; i < 3; i += 1) {
    if (a.parts[i] !== b.parts[i]) return a.parts[i] > b.parts[i] ? 1 : -1;
  }
  return 0;
}

function patchDistance(a, b) {
  // 只有同一 major/minor 时，patch 差才有“差多少个版本”的意义。
  if (a.parts[0] !== b.parts[0] || a.parts[1] !== b.parts[1]) return null;
  return Math.abs(a.parts[2] - b.parts[2]);
}

function relation(a, b) {
  if (!a || !b) return 'n/a';
  const compared = compareVersion(a, b);
  if (compared === 0) return 'aligned';
  const distance = patchDistance(a, b);
  const delta = distance === null ? '?' : String(distance);
  return `${compared > 0 ? 'ahead' : 'behind'} ${delta}`;
}

function versionCommit(versionText) {
  // -S 会同时命中外版本“移除”的提交；再逐个看该提交的 VERSION 内容。
  const history = git(['log', '-S', versionText, '--format=%H', '--', 'VERSION'], { allowFail: true });
  for (const sha of (history || '').split('\n').filter(Boolean)) {
    const value = git(['show', `${sha}:VERSION`], { allowFail: true });
    if (parseVersion(value)?.text === versionText) return sha;
  }
  return null;
}

function isAncestor(sha, ref) {
  const result = spawnSync('git', ['merge-base', '--is-ancestor', sha, ref], {
    cwd: ROOT,
    encoding: 'utf8',
    maxBuffer: MAX_BUFFER,
  });
  return result.status === 0;
}

function previewSourceCommit(versionText) {
  // gh-pages 的部署提交会在 subject 里留下源码 SHA，例如：
  // deploy: v0.9.86 ec05c0e 自动发布预览
  const log = git(['log', '--all', '--format=%H%x09%s'], { allowFail: true }) || '';
  for (const line of log.split('\n')) {
    const tab = line.indexOf('\t');
    if (tab === -1) continue;
    const subject = line.slice(tab + 1);
    const match = subject.match(/deploy:\s*v?(\d+\.\d+\.\d+)\s+([0-9a-f]{7,40})\b/i);
    if (!match || match[1] !== versionText) continue;
    const full = git(['rev-parse', '--verify', `${match[2]}^{commit}`], { allowFail: true });
    if (full && isAncestor(full, 'HEAD')) {
      return { sha: full, source: 'gh-pages deploy' };
    }
  }

  if (versionText === localVersion) {
    return { sha: git(['rev-parse', 'HEAD']), source: 'local HEAD' };
  }
  const fallback = versionCommit(versionText);
  return fallback ? { sha: fallback, source: 'version bump（近似）' } : null;
}

// v0.9.231：GitHub Pages 与免费箱都会偶发 5xx/超时（2026-12-22 两次发布就被 preview 503 挡在漂移检查）。
// 只对「网络类/5xx」重试，404 之类确定性失败立刻抛，避免把真问题当抖动掩盖。
const sleepDrift = ms => new Promise(r => setTimeout(r, ms));
async function fetchRetry(url, attempts = 3, delayMs = 5000) {
  let lastError = null;
  for (let i = 1; i <= attempts; i++) {
    try {
      const response = await fetch(url, {
        redirect: 'follow',
        cache: 'no-store',
        headers: { 'cache-control': 'no-cache' },
        signal: globalThis.AbortSignal.timeout(20000),
      });
      if (response.status >= 500) throw new Error(`HTTP ${response.status}`);
      return response;
    } catch (error) {
      lastError = error;
      const transient = /HTTP 5\d\d|timeout|ETIMEDOUT|ECONN|ENOTFOUND|EAI_AGAIN|socket hang up|fetch failed/i.test(String(error && error.message));
      if (!transient || i === attempts) break;
      console.log(`  … 拉取失败（${error.message}），${delayMs / 1000} 秒后重试 ${i}/${attempts - 1}`);
      await sleepDrift(delayMs);
    }
  }
  throw lastError;
}

async function fetchPageVersion(base) {
  const pageUrl = new URL(base);
  pageUrl.searchParams.set('ts', String(Date.now()));
  const response = await fetchRetry(pageUrl);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);

  const html = await response.text();
  const metaTags = html.match(/<meta\b[^>]*>/gi) || [];
  for (const tag of metaTags) {
    if (!/name=["']version["']/i.test(tag)) continue;
    const content = tag.match(/content=["']([^"']+)["']/i);
    const parsed = parseVersion(content?.[1]);
    if (parsed) return { version: parsed.text, source: 'HTML meta' };
  }

  // 页面被 CDN 截断或 meta 丢失时，用同源 /VERSION 兜底。
  const versionUrl = new URL('VERSION', base);
  versionUrl.searchParams.set('ts', String(Date.now()));
  const versionResponse = await fetchRetry(versionUrl);
  if (!versionResponse.ok) throw new Error(`HTML 无 version，/VERSION HTTP ${versionResponse.status}`);
  const parsed = parseVersion(await versionResponse.text());
  if (!parsed) throw new Error('HTML 与 /VERSION 都没有可识别版本号');
  return { version: parsed.text, source: '/VERSION 兜底' };
}

function classify(file) {
  const normalized = file.replace(/^"|"$/g, '');
  if (normalized.startsWith('docs/')
    || normalized === 'README.md'
    || normalized === '文档索引.md'
    || normalized === 'AGENTS.md'
    || normalized.startsWith('经验/')) return 'docs';
  if (normalized.startsWith('.github/')) return 'ci';
  if (normalized.startsWith('tools/')
    || normalized.startsWith('release/')
    || normalized.startsWith('deploy/')
    || normalized === 'package.json'
    || normalized === 'package-lock.json'
    || normalized === 'VERSION') return 'release/tooling';
  if (normalized.startsWith('test/')
    || normalized.startsWith('playwright/')
    || normalized.startsWith('test_')
    || normalized === 'playwright.config.js') return 'test';
  const runtimeFiles = new Set([
    'index.html', 'style.css', 'audio.js', 'engine.js', 'engine_content.js',
    'engine_domains.js', 'engine_progress.js', 'engine_save.js', 'engine_social.js',
    'pwa.js', 'sw.js', 'manifest.json', 'manifest-en.json', 'privacy.html',
    'privacy-en.html', '404.html', '_headers', '_redirects', 'robots.txt',
    'sitemap.xml', 'types.js', 'save_migrations.js', 'interaction_queue.js',
  ]);
  if (normalized.startsWith('story/')
    || normalized.startsWith('ui/')
    || normalized.startsWith('i18n/')
    || normalized.startsWith('assets/')
    || runtimeFiles.has(normalized)) return 'runtime';
  return 'other';
}

function diffStats(fromSha, toSha) {
  if (!fromSha || !toSha) return null;
  const range = `${fromSha}..${toSha}`;
  const commits = Number(git(['rev-list', '--count', range]) || 0);
  const files = gitRaw(['diff', '--name-only', '-z', range]).split('\0').filter(Boolean);
  const statusText = git(['diff', '--name-status', '--no-renames', range], { allowFail: true }) || '';
  const status = { A: 0, M: 0, D: 0, R: 0, C: 0, other: 0 };
  for (const line of statusText.split('\n')) {
    if (!line.trim()) continue;
    const code = line.split('\t')[0]?.[0] || '';
    if (Object.hasOwn(status, code)) status[code] += 1;
    else status.other += 1;
  }
  const types = {
    runtime: 0,
    'release/tooling': 0,
    docs: 0,
    test: 0,
    ci: 0,
    other: 0,
  };
  for (const file of files) types[classify(file)] += 1;
  return { commits, files: files.length, status, types };
}

function formatTypeCounts(types) {
  return Object.entries(types)
    .filter(([, count]) => count > 0)
    .map(([name, count]) => `${name} ${count}`)
    .join(' | ');
}

function printPair(label, a, b, missing = '') {
  if (!a || !b) {
    console.log(`  ${label.padEnd(18)} n/a${missing ? `（${missing}）` : ''}`);
    return;
  }
  const distance = patchDistance(a, b);
  const suffix = distance === null ? '' : ` (${distance} patch)`;
  console.log(`  ${label.padEnd(18)} ${a.text} ${relation(a, b)} ${b.text}${suffix}`);
}

let localVersion = '';

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const packageVersion = parseVersion(pkg.version);
  if (!packageVersion) throw new Error(`package.json version 非法：${pkg.version}`);
  localVersion = packageVersion.text;

  const versionFile = parseVersion(fs.readFileSync(path.join(ROOT, 'VERSION'), 'utf8'));
  const distVersion = fs.existsSync(path.join(ROOT, 'dist/VERSION'))
    ? parseVersion(fs.readFileSync(path.join(ROOT, 'dist/VERSION'), 'utf8'))
    : null;

  const tagRaw = (git([
    'for-each-ref',
    '--sort=-creatordate',
    '--format=%(refname:short)',
    'refs/tags',
  ], { allowFail: true }) || '').split('\n').filter(Boolean)[0] || '';
  const tagVersion = parseVersion(tagRaw);

  let preview = null;
  let previewError = '';
  try {
    preview = await fetchPageVersion(options.preview);
  } catch (err) {
    previewError = err.message || String(err);
  }

  let online = null;
  let onlineError = '';
  try {
    online = await fetchPageVersion(options.online);
  } catch (err) {
    onlineError = err.message || String(err);
  }

  const previewVersion = parseVersion(preview?.version);
  const onlineVersion = parseVersion(online?.version);
  const previewCommit = previewVersion ? previewSourceCommit(previewVersion.text) : null;
  const onlineSha = onlineVersion ? versionCommit(onlineVersion.text) : null;
  const onlineCommit = onlineSha ? { sha: onlineSha, source: 'VERSION 历史' } : null;
  const previewOnline = previewVersion && onlineVersion
    ? (previewVersion.text === onlineVersion.text
      ? { commits: 0, files: 0, status: { A: 0, M: 0, D: 0, R: 0, C: 0, other: 0 }, types: { runtime: 0, 'release/tooling': 0, docs: 0, test: 0, ci: 0, other: 0 } }
      : diffStats(onlineSha, previewCommit?.sha))
    : null;

  const localHealthy = Boolean(versionFile && versionFile.text === packageVersion.text)
    && (!distVersion || distVersion.text === packageVersion.text);
  const tagMismatch = Boolean(tagVersion && tagVersion.text !== packageVersion.text);
  const drift = !localHealthy
    || !previewVersion
    || !onlineVersion
    || compareVersion(packageVersion, previewVersion) !== 0
    || compareVersion(previewVersion, onlineVersion) !== 0
    || tagMismatch;

  console.log('VERSION DRIFT 看板（只读） | local package.json / git tag / gh-pages / Instabox');
  console.log('\n四个位置：');
  console.log(`  local              ${packageVersion.text.padEnd(8)} package.json`);
  console.log(`  tag                ${(tagRaw || 'none').padEnd(8)} ${tagRaw ? 'git 最新 tag' : 'git tag（仓库没有 tag）'}`);
  console.log(`  preview            ${(preview?.version || '?').padEnd(8)} ${options.preview}${preview ? `（${preview.source}）` : ''}`);
  console.log(`  online             ${(online?.version || '?').padEnd(8)} ${options.online}${online ? `（${online.source}）` : ''}`);

  console.log('\n本地一致性：');
  console.log(`  package.json ${packageVersion.text} | VERSION ${versionFile?.text || '?'} | dist/VERSION ${distVersion?.text || '无'} | ${localHealthy ? 'ok' : 'mismatch'}`);
  if (tagRaw && !tagVersion) console.log(`  ⚠ git tag ${tagRaw} 不是 semver，无法参与差异比较`);
  if (!tagRaw) console.log('  ⚠ 仓库没有 git tag；tag 位置显示 none，不参与版本漂移判定');
  if (previewError) console.log(`  ✗ preview 拉取失败：${previewError}`);
  if (onlineError) console.log(`  ✗ online 拉取失败：${onlineError}`);

  console.log('\n两两差异：');
  printPair('local vs tag', packageVersion, tagVersion, tagRaw ? 'tag 非 semver' : '无 tag');
  printPair('local vs preview', packageVersion, previewVersion);
  printPair('local vs online', packageVersion, onlineVersion);
  printPair('tag vs preview', tagVersion, previewVersion, tagRaw ? 'tag 非 semver' : '无 tag');
  printPair('tag vs online', tagVersion, onlineVersion, tagRaw ? 'tag 非 semver' : '无 tag');
  printPair('preview vs online', previewVersion, onlineVersion);

  console.log('\npreview vs online：');
  if (previewOnline) {
    console.log(`  commits ${previewOnline.commits} | files ${previewOnline.files} | A ${previewOnline.status.A} M ${previewOnline.status.M} D ${previewOnline.status.D}`);
    console.log(`  types ${formatTypeCounts(previewOnline.types) || 'none'}`);
    if (previewVersion?.text === onlineVersion?.text) {
      console.log('  same version；按版本口径 commit 计 0（不追同一版本内的隐藏差异）');
    } else {
      console.log(`  online commit ${onlineCommit?.sha?.slice(0, 7) || '?'}（${onlineCommit ? 'VERSION 历史' : '未找到'}）→ preview commit ${previewCommit?.sha?.slice(0, 7) || '?'}（${previewCommit?.source || '未找到'}）`);
    }
  } else {
    console.log('  n/a（缺版本或提交边界）');
  }

  const behind = previewVersion && onlineVersion ? patchDistance(previewVersion, onlineVersion) : null;
  console.log(`\nVERSION DRIFT | local ${packageVersion.text} | preview ${previewVersion?.text || '?'} | online ${onlineVersion?.text || '?'} | behind ${behind === null ? '?' : behind} | state ${drift ? 'DRIFT' : 'ALIGNED'}`);
  if (drift) process.exitCode = 1;
}

main().catch((err) => {
  console.error(`\n✗ VERSION DRIFT FAIL: ${err.stack || err.message || err}`);
  process.exit(1);
});
