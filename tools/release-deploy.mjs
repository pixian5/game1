#!/usr/bin/env node
/* ===== 发布预演（release:deploy --dry-run） =====
 * 只读：读本地 dist / 快照 / 0.9.62 回滚包，最多 GET 一次正式站 /VERSION。
 * 不写线上、不推 gh-pages、不改文件；输出这次发布的影响面。
 *
 * 用法：
 *   npm run release:deploy -- --dry-run
 *   npm run release:deploy -- --dry-run --base https://正式域名/
 *   npm run release:deploy -- --rollback 0.9.62   # 只打印回滚计划，不执行
 *   npm run release:rollback -- --go              # 真正执行回滚（默认 dry）
 *
 * 输出总行：
 *   RELEASE DRYRUN | files <n> | bytes <n> | from <ver> | to <ver> | rollback <cmd>
 *   RELEASE VERDICT | risk <low/med/high> | add <n> | del <n> | bytes +<pct>% | big <n> | go/no-go
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { getSiteOrigin } from './site-origin.mjs'; // 站址唯一入口：SITE_ORIGIN > site.config.json

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const VERSION = fs.readFileSync(path.join(ROOT, 'VERSION'), 'utf8').trim();
const DIST = path.join(ROOT, 'dist');
const SNAPSHOT = path.join(ROOT, 'release', `snapshot-${VERSION}.zip`);
const ROLLBACK_VERSION = '0.9.62';
const ROLLBACK_PACKAGE = path.join(ROOT, 'release', ROLLBACK_VERSION, 'site.tar.gz');
const BASELINE_MANIFEST = path.join(ROOT, 'test', 'fixtures', 'releases', ROLLBACK_VERSION, 'files.json');
// 正式站地址：PROD_BASE 优先，否则读 site.config.json（不再写死 8081）
let DEFAULT_BASE;
try {
  DEFAULT_BASE = process.env.PROD_BASE || getSiteOrigin();
} catch (err) {
  fail(`无法确定正式站地址：${err.message}（可设 PROD_BASE，或检查 site.config.json）`);
}

// 发布判定阈值：新增白名单、删除白名单、单文件上限、总字节增幅上限。
const SINGLE_FILE_LIMIT = 500 * 1024;
const TOTAL_GROWTH_LIMIT_PCT = 20;
const EXPECTED_ADDITIONS = new Set(['_headers', '_redirects', '404.html', 'health.json']);
const EXPECTED_BUNDLE_RE = /^bundle\.[0-9a-f]{8}\.js$/;

function fail(message) {
  console.error(`\n✗ RELEASE DRYRUN FAIL: ${message}`);
  process.exit(1);
}

function parseArgs(argv) {
  let base = DEFAULT_BASE;
  let dryRun = false;
  let rollback = '';
  let ci = false;
  let fromOverride = process.env.FROM_VERSION || '';

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--dry-run') {
      dryRun = true;
    } else if (arg === '--base') {
      if (!argv[i + 1]) throw new Error('--base 缺少 URL');
      base = argv[i + 1];
      i += 1;
    } else if (arg.startsWith('--base=')) {
      base = arg.slice('--base='.length);
    } else if (arg === '--from') {
      if (!argv[i + 1]) throw new Error('--from 缺少版本');
      fromOverride = argv[i + 1];
      i += 1;
    } else if (arg.startsWith('--from=')) {
      fromOverride = arg.slice('--from='.length);
    } else if (arg === '--rollback') {
      if (!argv[i + 1]) throw new Error('--rollback 缺少版本');
      rollback = argv[i + 1];
      i += 1;
    } else if (arg === '--ci') {
      ci = true;
    } else if (arg === '--help' || arg === '-h') {
      console.log('用法：npm run release:deploy -- --dry-run [--base <url>] [--from <ver>]');
      console.log('回滚计划：npm run release:deploy -- --rollback 0.9.62（CI 加 --ci）');
      process.exit(0);
    } else {
      throw new Error(`未知参数：${arg}（当前只支持 --dry-run / --rollback）`);
    }
  }

  let parsed;
  try {
    parsed = new URL(base);
  } catch (_) {
    throw new Error(`--base 不是合法 URL：${base}`);
  }
  if (!/^https?:$/.test(parsed.protocol)) throw new Error('--base 只支持 http/https');
  if (!dryRun && !rollback) throw new Error('必须显式加 --dry-run（或 --rollback <版本>）');
  if (fromOverride && !/^\d+\.\d+\.\d+$/.test(fromOverride)) throw new Error(`--from 非法：${fromOverride}`);
  if (rollback && !/^\d+\.\d+\.\d+$/.test(rollback)) throw new Error(`--rollback 版本非法：${rollback}`);

  return { base: parsed.href, dryRun, rollback, fromOverride, ci };
}

function walk(dir, base = dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(full, base, out);
    } else {
      out.push({
        rel: path.relative(base, full).split(path.sep).join('/'),
        bytes: fs.statSync(full).size,
      });
    }
  }
  return out;
}

function sha256(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function zipEntries(file) {
  const out = execFileSync('unzip', ['-Z1', file], { encoding: 'utf8' });
  return out.split('\n').map(s => s.trim()).filter(Boolean);
}

function tarFileEntries(file) {
  if (!fs.existsSync(file)) return null;
  const out = execFileSync('tar', ['-tvzf', file], { encoding: 'utf8' });
  return out.split('\n')
    .map((line) => {
      // 例：-rw-r--r-- user/user 4166 2026-12-05 11:57 ./sw.js
      const match = line.match(/^\S+\s+\S+\s+(\d+)\s+\S+\s+\S+\s+(.+)$/);
      if (!match) return null;
      const rel = match[2].replace(/^\.\//, '').trim();
      if (!rel || rel.endsWith('/')) return null;
      return { rel, bytes: Number(match[1]) };
    })
    .filter(Boolean);
}

async function fetchText(url) {
  const res = await fetch(url, {
    headers: { 'cache-control': 'no-cache' },
    signal: globalThis.AbortSignal.timeout(20000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.text()).trim();
}

async function getFromVersion(base, override) {
  if (override) return override;
  const url = new URL('VERSION', base);
  url.searchParams.set('ts', String(Date.now()));
  try {
    const text = await fetchText(url);
    if (!/^\d+\.\d+\.\d+$/.test(text)) throw new Error(`返回不是版本号：${text.slice(0, 40)}`);
    return text;
  } catch (err) {
    throw new Error(`读取正式站 /VERSION 失败：${err.message}；可加 --from <版本> 跳过线上读取`);
  }
}

function printRollbackPlan(version, base, ci = false) {
  const pkg = path.join(ROOT, 'release', version, 'site.tar.gz');
  const exists = fs.existsSync(pkg);
  if (ci) {
    console.log(`ROLLBACK PLAN | version ${version} | mode ci-dry | package ${path.relative(ROOT, pkg)} | exists ${exists ? 'yes' : 'no'} | target ${base}`);
    console.log('说明：CI 口径只验证回滚路径与版本参数；真实备份未入库，不读取线上备份。');
    return;
  }
  if (!exists) fail(`回滚包不存在：${pkg}`);
  const bytes = fs.statSync(pkg).size;
  console.log(`ROLLBACK PLAN | version ${version} | package ${path.relative(ROOT, pkg)} | bytes ${bytes} | target ${base}`);
  console.log('说明：本命令只打印计划，不写线上；真回滚跑 npm run release:rollback -- --go（自动选 Instabox 最近的目标版本备份）。');
}

async function main() {
  let options;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (err) {
    fail(err.message || String(err));
  }

  if (options.rollback) {
    printRollbackPlan(options.rollback, options.base, options.ci);
    return;
  }

  if (!fs.existsSync(DIST)) fail('dist 不存在，请先运行 npm run build');
  const distVersion = fs.readFileSync(path.join(DIST, 'VERSION'), 'utf8').trim();
  if (distVersion !== VERSION) fail(`dist/VERSION=${distVersion} 与 VERSION=${VERSION} 不一致`);

  const files = walk(DIST).sort((a, b) => a.rel.localeCompare(b.rel));
  const sourceBytes = files.reduce((sum, f) => sum + f.bytes, 0);
  if (!fs.existsSync(SNAPSHOT)) fail(`快照不存在：${path.relative(ROOT, SNAPSHOT)}；先跑 npm run release:gate`);
  const snapshotBytes = fs.statSync(SNAPSHOT).size;
  const entries = zipEntries(SNAPSHOT);
  if (entries.length !== files.length) {
    fail(`快照 ${entries.length} 个条目，与 dist ${files.length} 个文件不一致`);
  }
  const missing = files.filter(f => !entries.includes(f.rel)).map(f => f.rel);
  if (missing.length) fail(`快照缺少 dist 文件：${missing.slice(0, 5).join(', ')}`);

  const from = await getFromVersion(options.base, options.fromOverride);

  // CI 没有线上备份包：允许回退到已入库的 0.9.62 文件清单（dry 口径）。
  let baselineEntries = tarFileEntries(ROLLBACK_PACKAGE);
  let baselineSource = `release/${ROLLBACK_VERSION}/site.tar.gz`;
  if (!baselineEntries && fs.existsSync(BASELINE_MANIFEST)) {
    try {
      const manifest = JSON.parse(fs.readFileSync(BASELINE_MANIFEST, 'utf8'));
      if (manifest.version === ROLLBACK_VERSION && Array.isArray(manifest.files)) {
        baselineEntries = manifest.files.map(file => ({ rel: file.path, bytes: file.bytes }));
        baselineSource = `test/fixtures/releases/${ROLLBACK_VERSION}/files.json（CI dry 清单，非备份包）`;
      }
    } catch (_) {
      baselineEntries = null;
    }
  }
  const baseline = baselineEntries ? baselineEntries.map(entry => entry.rel) : null;
  const baselineBytes = baselineEntries
    ? baselineEntries.reduce((sum, entry) => sum + entry.bytes, 0)
    : 0;
  const baseSet = new Set(baseline || []);
  const currentSet = new Set(files.map(f => f.rel));
  const added = baseline ? files.filter(f => !baseSet.has(f.rel)) : [];
  const removed = baseline ? [...baseSet].filter(p => !currentSet.has(p)) : [];

  console.log('RELEASE DRYRUN（只读，不写线上）');
  console.log(`目标：production ${options.base}`);
  console.log(`版本：${from} → ${VERSION}`);
  console.log(`候选：dist ${files.length} 文件 / ${sourceBytes} B；快照 ${path.relative(ROOT, SNAPSHOT)} ${snapshotBytes} B / sha256=${sha256(SNAPSHOT)}`);
  if (baseline) {
    console.log(`基线：${baselineSource} ${baseline.length} 文件；新增 ${added.length}、删除 ${removed.length}、同名保留 ${currentSet.size - added.length}`);
    if (added.length) console.log(`新增文件：${added.map(f => f.rel).join(', ')}`);
    if (removed.length) console.log(`删除文件：${removed.join(', ')}`);
  } else {
    console.log(`基线：${baselineSource} 不存在，跳过路径级影响对比`);
  }
  console.log('文件清单（路径 / 字节）：');
  for (const file of files) console.log(`  ${file.rel} / ${file.bytes}`);

  // 发布判定：所有阈值都通过才给 go；任一越界直接 high / no-go。
  const bigFiles = files.filter(file => file.bytes > SINGLE_FILE_LIMIT);
  const unexpectedAdds = added.filter(file => (
    !EXPECTED_ADDITIONS.has(file.rel) && !EXPECTED_BUNDLE_RE.test(file.rel)
  ));
  const unexpectedDeletes = removed.filter(rel => rel !== 'bundle.js');
  const byteDelta = baselineEntries ? sourceBytes - baselineBytes : null;
  const bytePct = baselineEntries && baselineBytes > 0
    ? (byteDelta / baselineBytes) * 100
    : null;
  const bytePctLabel = bytePct === null
    ? 'n/a'
    : `${bytePct >= 0 ? '+' : ''}${bytePct.toFixed(2)}%`;

  const reasons = [];
  const largestFile = files.length
    ? files.reduce((max, file) => (file.bytes > max.bytes ? file : max), files[0])
    : { rel: 'n/a', bytes: 0 };
  if (baselineEntries === null) {
    reasons.push(`基线包不存在：${path.relative(ROOT, ROLLBACK_PACKAGE)}，无法判定新增/删除/字节增幅`);
  } else {
    if (unexpectedAdds.length) {
      reasons.push(`新增白名单外：${unexpectedAdds.map(file => file.rel).join(', ')}`);
    }
    if (unexpectedDeletes.length) {
      reasons.push(`删除超出 bundle.js：${unexpectedDeletes.join(', ')}`);
    }
    if (bigFiles.length) {
      reasons.push(`单文件超过 500KB：${bigFiles.map(file => `${file.rel}(${file.bytes} B)`).join(', ')}`);
    }
    if (bytePct === null) {
      reasons.push('基线字节为 0，无法计算总字节增幅');
    } else if (bytePct > TOTAL_GROWTH_LIMIT_PCT) {
      reasons.push(`总字节增幅 ${bytePctLabel} 超过 ${TOTAL_GROWTH_LIMIT_PCT}%`);
    }
  }

  const risk = reasons.length ? 'high' : 'low';
  const verdict = risk === 'low' ? 'go' : 'no-go';
  console.log(`\n判定依据：新增白名单 ${unexpectedAdds.length ? `越界 ${unexpectedAdds.length}` : 'OK'}；删除 ${unexpectedDeletes.length ? `越界 ${unexpectedDeletes.length}` : '仅 bundle.js/无删除'}；单文件 >500KB ${bigFiles.length}（最大 ${largestFile.rel} ${largestFile.bytes} B）；总字节 ${bytePctLabel}（基线解压后 ${baselineBytes} B，候选 ${sourceBytes} B）`);
  if (reasons.length) {
    console.log('风险原因：');
    for (const reason of reasons) console.log(`  - ${reason}`);
  }

  const rollback = `npm run release:deploy -- --rollback ${from}`;
  console.log(`\nRELEASE DRYRUN | files ${files.length} | bytes ${snapshotBytes} | from ${from} | to ${VERSION} | rollback ${rollback}`);
  console.log(`RELEASE VERDICT | risk ${risk} | add ${added.length} | del ${removed.length} | bytes ${bytePctLabel} | big ${bigFiles.length} | ${verdict}`);
}

main().catch(err => fail(err.stack || err.message || String(err)));
