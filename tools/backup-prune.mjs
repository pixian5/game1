#!/usr/bin/env node
/* ===== 站点备份清理（release:backup:prune） =====
 * 默认 dry：只读扫描 Instabox 备份，列出将删的候选、总字节、引用检查与保留守卫。
 * 只有 --go 才真删；--soft 只搬进 trash，不 rm。
 *
 * 多保留点（v0.9.92 起）：
 *   - current：能恢复 target 的 root 全量；target 默认线上版本，发版后第一份备份可能还没生成。
 *   - previous：低于 target 的最高版本 root 全量，作为上一版回滚点。
 *   - required：0.9.62 救命全量，硬保护，任何情况下都不能进候选。
 *   - explicit：--keep-version 额外指定要留的版本，可重复。
 *   - unsure：嵌套 full 且带旧私钥的包默认原地保留，除非显式 --no-keep-unsure。
 *   - 候选：除以上保留点外的全部备份（旧全量、thin、坏包）。
 *
 * 引用拦截：scripts/tools/.github/package.json 出现候选文件名直接拦；docs 只有出现
 * rm/mv/unlink/truncate/shred 这类破坏性命令才拦，普通历史日志不再误伤。
 *
 * 用法：
 *   npm run release:backup:prune                         # dry
 *   npm run release:backup:prune -- --soft               # 搬到 backup-trash-YYYYMMDD-HHMMSS
 *   npm run release:backup:prune -- --soft --trash my-trash
 *   npm run release:backup:prune -- --go                 # 真删（危险，默认不跑）
 *   npm run release:backup:prune -- --keep-version 0.9.87
 *   npm run release:backup:prune -- --self-test
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const REMOTE = '/data/neon-heart';
const DATA = `${REMOTE}/data`;
const BOX = process.env.INSTABOX_BOX || 'm_agqxoy6u363jxgfufg2onqxbm4';
const SDK_PATH = process.env.INSTABOX_SDK || '/home/user/instabox-cli/node_modules/@insforge/instabox-sdk';
const REQUIRED_KEEP = 'site-backup-before-v0.9.87-20261206153909.tgz';
const REQUIRED_ARCHIVE = 'backup-archive-20261206.tar';
const REQUIRED_MANIFEST = 'backup-archive-20261206.sha256';
const REQUIRED_FILES = [REQUIRED_KEEP, REQUIRED_ARCHIVE, REQUIRED_MANIFEST];

// 不确定项：嵌套 full 且带旧 .backup/id_ed25519 私钥。按结构识别，避免在 tools/ 里硬编码文件名触发引用拦截。
function isUnsure(row) {
  return row.cls === 'full' && row.nested > 0 && row.secret > 0;
}

function sh(value) {
  return `'${String(value).replace(/'/g, `'\\''`)}'`;
}

function parseVersion(value) {
  return String(value).split('.').map(part => Number(part));
}

function compareVersion(a, b) {
  const left = parseVersion(a);
  const right = parseVersion(b);
  for (let i = 0; i < 3; i += 1) {
    if (left[i] !== right[i]) return left[i] - right[i];
  }
  return 0;
}

function parseArgs(argv) {
  let go = false;
  let target = '';
  let selfTest = false;
  let soft = false;
  let keepUnsure = true;
  let trash = '';
  const keepVersions = [];
  const validVersion = value => /^\d+\.\d+\.\d+$/.test(value);
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--go') go = true;
    else if (arg === '--dry-run') go = false;
    else if (arg === '--self-test') selfTest = true;
    else if (arg === '--soft') soft = true;
    else if (arg === '--no-keep-unsure') keepUnsure = false;
    else if (arg === '--target') {
      target = argv[i + 1] || '';
      i += 1;
    } else if (arg.startsWith('--target=')) {
      target = arg.slice('--target='.length);
    } else if (arg === '--keep-version') {
      const value = argv[i + 1] || '';
      if (!validVersion(value)) throw new Error(`--keep-version 版本非法：${value || 'empty'}`);
      keepVersions.push(value);
      i += 1;
    } else if (arg.startsWith('--keep-version=')) {
      const value = arg.slice('--keep-version='.length);
      if (!validVersion(value)) throw new Error(`--keep-version 版本非法：${value || 'empty'}`);
      keepVersions.push(value);
    } else if (arg === '--trash') {
      trash = argv[i + 1] || '';
      i += 1;
    } else if (arg.startsWith('--trash=')) {
      trash = arg.slice('--trash='.length);
    } else if (arg === '--help' || arg === '-h') {
      console.log('用法：npm run release:backup:prune [-- --target <版本>] [--soft|--go] [--keep-version <版本>] [--no-keep-unsure] [--trash <目录名>] [--self-test]');
      console.log('默认 dry：只读扫描并列候选；--soft 搬到 trash；--go 才真删。');
      console.log('默认保留：target 当前全量（如有）+ 上一版全量 + 0.9.62 救命包 + 嵌套带私钥 unsure。');
      console.log('--keep-version 可重复，用于额外保留指定版本；--trash 只配 --soft，目录名只能是单段。');
      process.exit(0);
    } else {
      throw new Error(`未知参数：${arg}`);
    }
  }
  if (target && !validVersion(target)) throw new Error(`--target 版本非法：${target}`);
  if (soft && go) throw new Error('--soft 与 --go 不能同时使用');
  if (trash && !soft) throw new Error('--trash 只能与 --soft 一起使用');
  if (trash && (!/^[A-Za-z0-9._-]+$/.test(trash) || trash === '.' || trash === '..')) {
    throw new Error(`--trash 目录名非法：${trash}`);
  }
  return { go, target, selfTest, soft, keepUnsure, keepVersions, trash };
}

function resolveApiKey() {
  if (process.env.INSTABOX_API_KEY) return process.env.INSTABOX_API_KEY;
  for (const file of ['/home/user/instabox-run.js', '/home/user/.zcode/AGENTS.md']) {
    try {
      const match = fs.readFileSync(file, 'utf8').match(/ibk_[a-z0-9]+/);
      if (match) return match[0];
    } catch (_) {}
  }
  return '';
}

async function connectSandbox() {
  const apiKey = resolveApiKey();
  if (!apiKey) throw new Error('缺少 INSTABOX_API_KEY（也不在本机辅助脚本里）');
  let Sandbox;
  try {
    ({ Sandbox } = createRequire(import.meta.url)(SDK_PATH));
  } catch (error) {
    throw new Error(`找不到 Instabox SDK（${SDK_PATH}）：${error.message}`);
  }
  return Sandbox.connect(BOX, { apiKey });
}

function makeRemote(sb) {
  return async function remote(command, timeoutMs = 300000) {
    try {
      const result = await sb.commands.run(command, { timeoutMs });
      const code = result?.exitCode ?? result?.status ?? 1;
      const output = `${result?.stdout || ''}${result.stderr ? `\n${result.stderr}` : ''}`.trim();
      return { code, output };
    } catch (error) {
      // SDK 在非零退出时抛 CommandExitError；把 stdout/stderr 带回来，便于 dry 诊断。
      if (error && error.exitCode !== undefined) {
        const output = `${error.stdout || ''}${error.stderr ? `\n${error.stderr}` : ''}`.trim();
        return { code: error.exitCode, output };
      }
      throw error;
    }
  };
}

// 短命令：只读线上版本号 + 备份文件名清单，避免一次性长会话被平台回收（503/lease lost）。
function listScript() {
  return `set -u
cd ${sh(DATA)} || exit 1
printf 'ONLINE|%s\\n' "$(cat ${sh(`${REMOTE}/VERSION`)} 2>/dev/null | tr -d '\\r\\n')"
for f in site-backup-before-v*.tgz; do
  [ -e "$f" ] || continue
  printf 'FILE|%s\\n' "$f"
done`;
}

// 分批深解析：每批只处理传入的若干备份包，单批命令时长控制在平台租约以内；只读：ls/stat/gzip -t/tar -tzf/tar -xOf。
function batchScanScript(files) {
  const listed = files.map(name => sh(name)).join(' ');
  return `set -u
cd ${sh(DATA)} || exit 1
for f in ${listed}; do
  [ -e "$f" ] || continue
  size=$(stat -c %s "$f")
  sha=$(sha256sum "$f" | awk '{print $1}')
  mtime=$(TZ=Asia/Shanghai date -d "@$(stat -c %Y "$f")" '+%Y-%m-%d %H:%M:%S')
  gz=bad
  if gzip -t "$f" >/dev/null 2>&1; then gz=ok; fi
  list=$(tar -tzf "$f" 2>/dev/null); tarcode=$?
  entries=$(printf '%s\\n' "$list" | sed '/^$/d' | wc -l)
  if [ "$tarcode" -eq 0 ]; then tarok=ok; else tarok=bad; fi
  vpath=$(printf '%s\\n' "$list" | grep -E '(^|/)VERSION$' | head -1 || true)
  if [ -n "$vpath" ]; then
    ver=$(tar -xOf "$f" "$vpath" 2>/dev/null || true)
    ver=$(printf '%s' "$ver" | tr -d '\\r\\n')
  else
    ver=none
  fi
  [ -n "$ver" ] || ver=none
  server=$(printf '%s\\n' "$list" | grep -cE '(^|/)server/' || true)
  index=$(printf '%s\\n' "$list" | grep -cE '(^|/)server/index\\.mjs$' || true)
  assets=$(printf '%s\\n' "$list" | grep -cE '(^|/)assets/' || true)
  privacy=$(printf '%s\\n' "$list" | grep -cE '(^|/)privacy\\.html$' || true)
  sitemap=$(printf '%s\\n' "$list" | grep -cE '(^|/)sitemap\\.xml$' || true)
  nested=$(printf '%s\\n' "$list" | grep -cE '^neon-heart/' || true)
  secret=$(printf '%s\\n' "$list" | grep -cE '(^|/)\\.backup/|(^|/)\\.backup-recipient$|(^|/)\\.backup-notify$|(^|/)id_ed25519' || true)
  printf 'ROW|%s|%s|%s|%s|%s|%s|%s|%s|%s|%s|%s|%s|%s|%s|%s\\n' "$PWD/$f" "$ver" "$mtime" "$size" "$entries" "$gz" "$tarok" "$server" "$index" "$assets" "$privacy" "$sitemap" "$nested" "$secret" "$sha"
done`;
}

function classify(row) {
  const bad = row.gz !== 'ok' || row.tarok !== 'ok';
  const full = row.entries >= 80 && (row.server > 0 || row.assets > 0);
  const thin = row.entries < 20;
  return bad ? 'bad' : full ? 'full' : thin ? 'thin' : 'mid';
}

function isRootFull(row) {
  return Boolean(
    row &&
    row.cls === 'full' &&
    row.nested === 0 &&
    row.index > 0 &&
    row.privacy > 0 &&
    row.sitemap > 0 &&
    /^\d+\.\d+\.\d+$/.test(row.version),
  );
}

function bestRow(rows) {
  if (!rows.length) return null;
  return rows.slice().sort((a, b) => {
    const versionDiff = compareVersion(b.version, a.version);
    if (versionDiff !== 0) return versionDiff;
    // 同版本优先干净包，再优先 gzip/tar 可读，最后按时间新到旧。
    if ((a.secret > 0) !== (b.secret > 0)) return a.secret > 0 ? 1 : -1;
    const aReadable = a.gz === 'ok' && a.tarok === 'ok';
    const bReadable = b.gz === 'ok' && b.tarok === 'ok';
    if (aReadable !== bReadable) return aReadable ? -1 : 1;
    const timeDiff = b.mtime.localeCompare(a.mtime);
    if (timeDiff !== 0) return timeDiff;
    return a.name.localeCompare(b.name);
  })[0];
}

/* 多保留点选择：纯函数，便于 --self-test 在不连箱子的情况下覆盖关键分支。 */
function selectKeep(rows, { target, keepVersions = [], keepUnsure = true }) {
  const reasons = new Map();
  const add = (row, reason) => {
    if (!row) return;
    const previous = reasons.get(row.name) || [];
    reasons.set(row.name, [...previous, reason]);
  };
  const rootFull = rows.filter(isRootFull);

  const current = bestRow(rootFull.filter(row => row.version === target));
  add(current, 'current');

  const lower = rootFull.filter(row => compareVersion(row.version, target) < 0);
  const previous = bestRow(lower);
  if (previous) add(previous, `previous:${previous.version}`);

  const required = rows.find(row => row.name === REQUIRED_KEEP) || null;
  add(required, 'required:0.9.62');

  const missingExplicit = [];
  for (const version of keepVersions) {
    const row = bestRow(rootFull.filter(item => item.version === version));
    if (row) add(row, `explicit:${version}`);
    else missingExplicit.push(version);
  }

  if (keepUnsure) {
    for (const row of rows.filter(isUnsure)) add(row, 'unsure');
  }

  const keep = [...reasons.keys()]
    .map(name => rows.find(row => row.name === name))
    .filter(Boolean);

  return {
    keep,
    reasons,
    current,
    previousVersion: previous?.version || '',
    required,
    missingExplicit,
  };
}

function listTextFiles(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) listTextFiles(full, out);
    else if (/\.(md|sh|mjs|js|json|ya?ml)$/i.test(entry.name)) out.push(full);
  }
  return out;
}

function looksDestructive(line) {
  const text = line.trim().replace(/^[-*]\s+/, '').replace(/^`+/, '');
  return /^(?:\$ )?(?:rm|mv|unlink|truncate|shred)\b/i.test(text);
}

function checkReferences(candidateNames) {
  const files = [
    ...listTextFiles(path.join(ROOT, 'scripts')),
    ...listTextFiles(path.join(ROOT, 'docs')),
    ...listTextFiles(path.join(ROOT, 'tools')),
    ...listTextFiles(path.join(ROOT, '.github')),
    path.join(ROOT, 'package.json'),
  ].filter(file => fs.existsSync(file));
  const blocking = [];
  const docInfo = [];
  const names = candidateNames.slice();
  for (const file of files) {
    const rel = path.relative(ROOT, file).split(path.sep).join('/');
    const isScript = rel.startsWith('scripts/') || rel.startsWith('tools/') || rel.startsWith('.github/') || rel === 'package.json';
    const isDoc = rel.startsWith('docs/');
    const lines = fs.readFileSync(file, 'utf8').split('\n');
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      const hits = names.filter(name => line.includes(name));
      for (const name of hits) {
        const item = { file: rel, line: i + 1, name, text: line.trim().slice(0, 220) };
        // 可执行代码里出现候选文件名一律拦；docs 只有破坏性命令才拦，避免历史日志误伤。
        if (isScript || (isDoc && looksDestructive(line))) blocking.push(item);
        else docInfo.push(item);
      }
    }
  }
  return { blocking, docInfo, files: files.length };
}

function checkLocalRequiredFiles(dir, names = REQUIRED_FILES) {
  const missing = [];
  for (const name of names) {
    try {
      const st = fs.statSync(path.join(dir, name));
      if (!st.isFile() || st.size === 0) missing.push(name);
    } catch (_) {
      missing.push(name);
    }
  }
  return { ok: missing.length === 0, missing };
}

function requiredKeepOk(row) {
  return Boolean(
    row &&
    row.name === REQUIRED_KEEP &&
    row.cls === 'full' &&
    row.version === '0.9.62' &&
    row.nested === 0 &&
    row.index > 0 &&
    row.privacy > 0 &&
    row.sitemap > 0 &&
    row.gz === 'ok' &&
    row.tarok === 'ok' &&
    row.sha,
  );
}

function keepGuardDecision({ candidates, keep }) {
  const keepNames = new Set(keep.map(row => row.name));
  const keepShas = new Set(keep.map(row => row.sha).filter(Boolean));
  return candidates.filter(row => keepNames.has(row.name) || (row.sha && keepShas.has(row.sha)));
}

function assertRequiredFiles(remote) {
  const files = REQUIRED_FILES.map(sh).join(' ');
  return remote(`cd ${sh(DATA)} || exit 1; for f in ${files}; do test -s "$f" || { echo "MISSING|$f"; exit 3; }; done; echo "KEEP GUARD FILES OK"`);
}

async function assertKeepReadable(remote, keep) {
  const checks = await Promise.all(keep.map(async row => {
    const check = await remote(`test -f ${sh(row.file)} && { tar -xOf ${sh(row.file)} ./VERSION 2>/dev/null || tar -xOf ${sh(row.file)} VERSION 2>/dev/null; } | tr -d '\\r\\n'`);
    return { row, ok: check.code === 0 && check.output.trim() === row.version };
  }));
  const bad = checks.filter(item => !item.ok);
  return { ok: bad.length === 0, bad };
}

function fakeRow(name, version, extra = {}) {
  return {
    file: `/data/neon-heart/data/${name}`,
    name,
    version,
    mtime: '2026-12-07 00:00:00',
    size: 100,
    entries: 90,
    gz: 'ok',
    tarok: 'ok',
    server: 1,
    index: 1,
    assets: 1,
    privacy: 1,
    sitemap: 1,
    nested: 0,
    secret: 0,
    sha: `sha-${name}`,
    cls: 'full',
    ...extra,
  };
}

function runSelfTest() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'prune-keep-guard-'));
  const checks = [];
  try {
    for (const name of REQUIRED_FILES) fs.writeFileSync(path.join(dir, name), 'x');
    const present = checkLocalRequiredFiles(dir);
    fs.rmSync(path.join(dir, REQUIRED_KEEP));
    const missing = checkLocalRequiredFiles(dir);
    fs.writeFileSync(path.join(dir, REQUIRED_KEEP), 'x');
    checks.push(present.ok && !missing.ok);

    const required = fakeRow(REQUIRED_KEEP, '0.9.62', { sha: 'sha-required' });
    const previous = fakeRow('previous-0.9.89.tgz', '0.9.89', { sha: 'sha-previous' });
    const old = fakeRow('old-0.9.87.tgz', '0.9.87', { sha: 'sha-old' });
    const thin = fakeRow('thin-0.9.5.tgz', '0.9.5', { cls: 'thin', entries: 10, sha: 'sha-thin' });
    const current = fakeRow('current-0.9.91.tgz', '0.9.91', { sha: 'sha-current' });

    const noCurrent = [required, previous, old, thin];
    const planA = selectKeep(noCurrent, { target: '0.9.91' });
    const namesA = planA.keep.map(row => row.name).sort();
    const candidatesA = noCurrent.filter(row => !planA.keep.some(keep => keep.name === row.name));
    checks.push(
      namesA.length === 2 &&
      namesA.includes(required.name) &&
      namesA.includes(previous.name) &&
      candidatesA.length === 2 &&
      candidatesA.some(row => row.name === old.name) &&
      candidatesA.some(row => row.name === thin.name),
    );

    const withCurrent = [required, previous, old, thin, current];
    const planB = selectKeep(withCurrent, { target: '0.9.91' });
    checks.push(
      planB.keep.some(row => row.name === current.name) &&
      planB.keep.some(row => row.name === previous.name) &&
      planB.keep.some(row => row.name === required.name),
    );

    const planC = selectKeep(noCurrent, { target: '0.9.91', keepVersions: ['0.9.87'] });
    checks.push(planC.keep.some(row => row.name === old.name) && planC.missingExplicit.length === 0);

    const dupSha = fakeRow('copy-of-previous.tgz', '0.9.89', { sha: 'sha-previous' });
    const guardHits = keepGuardDecision({ candidates: [dupSha], keep: [required, previous] });
    checks.push(guardHits.length === 1 && requiredKeepOk(required) && !requiredKeepOk({ ...required, version: '0.9.61' }));

    const unsure = fakeRow('unsure-nested.tgz', '0.9.24', { nested: 1, secret: 1, sha: 'sha-unsure' });
    const planD = selectKeep([required, previous, unsure], { target: '0.9.91' });
    const planE = selectKeep([required, previous, unsure], { target: '0.9.91', keepUnsure: false });
    checks.push(
      planD.keep.some(row => row.name === unsure.name) &&
      !planE.keep.some(row => row.name === unsure.name),
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }

  const passed = checks.filter(Boolean).length;
  console.log(`SELFTEST | cases ${passed}/${checks.length} | no-current-keeps-previous ${checks[1] ? 'y' : 'n'} | current-keeps-current ${checks[2] ? 'y' : 'n'} | explicit-keep ${checks[3] ? 'y' : 'n'} | guard ${checks[4] ? 'y' : 'n'} | unsure ${checks[5] ? 'y' : 'n'}`);
  if (passed !== checks.length) process.exitCode = 2;
}

function main() {
  let options;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(`\n✗ PRUNE FAIL: ${error.message || error}`);
    process.exit(2);
  }
  if (options.selfTest) {
    runSelfTest();
    return;
  }
  run(options).catch(error => {
    console.error(`\n✗ PRUNE FAIL: ${error.message || error}`);
    process.exit(2);
  });
}

function stampCST() {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
    hour12: false,
  }).formatToParts(new Date());
  const get = type => parts.find(part => part.type === type)?.value || '';
  return `${get('year')}${get('month')}${get('day')}-${get('hour')}${get('minute')}${get('second')}`;
}

function resolveTrashDir(options) {
  return options.trash ? `${DATA}/${options.trash}` : `${DATA}/backup-trash-${stampCST()}`;
}

function sumBytes(rows) {
  return rows.reduce((sum, row) => sum + row.size, 0);
}

async function runSoft(remote, { rows, keep, candidates, bytesFree, requiredKeepRow, options }) {
  const trashDir = resolveTrashDir(options);
  const activeBytesBefore = sumBytes(rows);
  const keepBytes = sumBytes(keep);
  const exists = await remote(`test ! -e ${sh(trashDir)}`);
  if (exists.code !== 0) throw new Error(`SOFT PRUNE 拒绝：trash 目录已存在 ${trashDir}`);

  const restoreDrill = async () => {
    const made = await remote('mktemp -d /tmp/restore-check-XXXXXX');
    if (made.code !== 0) return { ok: false, version: '', server: '' };
    const dir = made.output.trim();
    const drill = await remote(`set -u
tar -xzf ${sh(requiredKeepRow.file)} -C ${sh(dir)}
printf 'VERSION|'; cat ${sh(dir)}/VERSION 2>/dev/null | tr -d '\\r\\n'; printf '\\n'
printf 'SERVER|'; test -s ${sh(dir)}/server/index.mjs && echo ok || echo bad`);
    const version = (drill.output.match(/^VERSION\|(.+)$/m) || [])[1]?.trim() || '';
    const server = (drill.output.match(/^SERVER\|(.+)$/m) || [])[1]?.trim() || '';
    await remote(`rm -rf ${sh(dir)}`);
    return { ok: drill.code === 0 && version === '0.9.62' && server === 'ok', version, server };
  };

  if (candidates.length === 0) {
    const drill = await restoreDrill();
    console.log(`SOFT PRUNE | nothing-to-do | active ${rows.length} | bytes ${activeBytesBefore} | keep ${keep.length} | restore-drill ${drill.ok ? 'y' : 'n'} (${drill.version || '?'}/${drill.server || '?'})`);
    if (!drill.ok) throw new Error('软清理无事可做，但 0.9.62 恢复演练失败');
    return;
  }

  console.log(`SOFT PLAN | move ${candidates.length} | keep ${keep.length} | freed ${bytesFree} | trash ${trashDir}`);
  const mk = await remote(`mkdir ${sh(trashDir)}`);
  if (mk.code !== 0) throw new Error(`创建 trash 失败：${mk.output}`);

  // 分批 mv，避免一次命令参数过长；任何一批失败都立即报告已移动部分。
  const chunkSize = 40;
  for (let i = 0; i < candidates.length; i += chunkSize) {
    const chunk = candidates.slice(i, i + chunkSize);
    const mv = await remote(`mv -- ${chunk.map(row => sh(row.file)).join(' ')} ${sh(trashDir)}/`);
    if (mv.code !== 0) throw new Error(`软搬运失败（第 ${i + 1} 批，可能有部分文件已移动）：${mv.output}`);
  }

  const after = await remote(`cd ${sh(DATA)}
printf 'ACTIVE_COUNT|%s\\n' "$(ls -1 site-backup-before-v*.tgz 2>/dev/null | wc -l)"
printf 'ACTIVE_BYTES|%s\\n' "$(stat -c %s site-backup-before-v*.tgz 2>/dev/null | awk '{s+=$1} END{print s+0}')"
printf 'TRASH_COUNT|%s\\n' "$(ls -1 ${sh(trashDir)}/site-backup-before-v*.tgz 2>/dev/null | wc -l)"
printf 'TRASH_BYTES|%s\\n' "$(stat -c %s ${sh(trashDir)}/site-backup-before-v*.tgz 2>/dev/null | awk '{s+=$1} END{print s+0}')"`);
  if (after.code !== 0) throw new Error(`软搬运后核对失败：${after.output}`);
  const readNum = key => Number((after.output.match(new RegExp(`^${key}\\|(\\d+)$`, 'm')) || [])[1] || 0);
  const activeCount = readNum('ACTIVE_COUNT');
  const activeBytes = readNum('ACTIVE_BYTES');
  const trashCount = readNum('TRASH_COUNT');
  const trashBytes = readNum('TRASH_BYTES');
  const drill = await restoreDrill();

  console.log(`SOFT PRUNE | moved ${candidates.length} | freed ${bytesFree} | active ${activeCount}/${activeBytes} | trash ${trashCount}/${trashBytes} | restore-drill ${drill.ok ? 'y' : 'n'} | dir ${trashDir}`);
  if (
    activeCount !== keep.length ||
    activeBytes !== keepBytes ||
    trashCount !== candidates.length ||
    trashBytes !== bytesFree ||
    !drill.ok
  ) {
    throw new Error(`SOFT PRUNE 校验失败：active ${activeCount}/${activeBytes}，期望 ${keep.length}/${keepBytes}；trash ${trashCount}/${trashBytes}，期望 ${candidates.length}/${bytesFree}；drill ${drill.ok ? 'y' : 'n'}`);
  }
}

async function run(options) {
  const sb = await connectSandbox();
  const remote = makeRemote(sb);

  // 前置断言：3 个必留文件必须都存在且非空；缺一个就直接拒绝，不进入扫描/删除。
  const requiredFiles = await assertRequiredFiles(remote);
  if (requiredFiles.code !== 0) {
    console.log('KEEP GUARD | required 3 | assert n | abort-on-keep n | selftest n/a');
    throw new Error(`KEEP GUARD 未通过：${requiredFiles.output}`);
  }

  // 先拉清单（短命令），再分批深解析，避免单条远程命令过长被平台回收。
  const listRes = await remote(listScript());
  if (listRes.code !== 0) throw new Error(`远程清单拉取失败：${listRes.output}`);
  const online = (listRes.output.match(/^ONLINE\|(.+)$/m) || [])[1] || '';
  const target = options.target || online;
  if (!/^\d+\.\d+\.\d+$/.test(target)) throw new Error(`无法确定保留目标版本：${target || 'empty'}`);
  const filenames = listRes.output.split('\n')
    .filter(line => line.startsWith('FILE|'))
    .map(line => line.slice('FILE|'.length).trim())
    .filter(Boolean);

  const BATCH_SIZE = 6;
  let scanOutput = '';
  for (let i = 0; i < filenames.length; i += BATCH_SIZE) {
    const batch = filenames.slice(i, i + BATCH_SIZE);
    const batchRes = await remote(batchScanScript(batch));
    if (batchRes.code !== 0) throw new Error(`远程分批扫描失败（第 ${i / BATCH_SIZE + 1} 批）：${batchRes.output}`);
    scanOutput += `${batchRes.output}\n`;
  }

  const rows = scanOutput.split('\n')
    .filter(line => line.startsWith('ROW|'))
    .map(line => {
      const p = line.split('|');
      return {
        file: p[1], name: path.posix.basename(p[1]), version: p[2], mtime: p[3],
        size: Number(p[4]), entries: Number(p[5]), gz: p[6], tarok: p[7],
        server: Number(p[8]), index: Number(p[9]), assets: Number(p[10]),
        privacy: Number(p[11]), sitemap: Number(p[12]), nested: Number(p[13]), secret: Number(p[14]), sha: p[15],
      };
    })
    .map(row => ({ ...row, cls: classify(row) }));
  rows.sort((a, b) => b.mtime.localeCompare(a.mtime));

  const plan = selectKeep(rows, {
    target,
    keepVersions: options.keepVersions,
    keepUnsure: options.keepUnsure,
  });
  if (plan.missingExplicit.length > 0) {
    throw new Error(`指定保留版本没有 root 全量：${plan.missingExplicit.join(', ')}`);
  }
  const keep = plan.keep;
  const keepNames = new Set(keep.map(row => row.name));
  const candidates = rows.filter(row => !keepNames.has(row.name));
  const overlap = candidates.filter(row => keepNames.has(row.name)).length;
  const abortHits = keepGuardDecision({ candidates, keep });
  const requiredKeep = plan.required;
  const assertOk = requiredFiles.code === 0 && requiredKeepOk(requiredKeep);
  const keepReadable = await assertKeepReadable(remote, keep);
  const bytesFree = sumBytes(candidates);

  console.log(`KEEP GUARD | required 3 | assert ${assertOk ? 'y' : 'n'} | abort-on-keep ${abortHits.length === 0 ? 'y' : 'n'} | selftest n/a`);
  if (!assertOk) {
    throw new Error(`KEEP GUARD 未通过：3 个必留文件不全或 0.9.62 全量不可用 | files ${requiredFiles.code} | row ${requiredKeep ? `${requiredKeep.name}|v${requiredKeep.version}|${requiredKeep.cls}|nested${requiredKeep.nested}|idx${requiredKeep.index}|priv${requiredKeep.privacy}|site${requiredKeep.sitemap}|gz${requiredKeep.gz}|tar${requiredKeep.tarok}|sha${requiredKeep.sha?.slice(0, 12)}` : 'none'}`);
  }
  if (abortHits.length > 0) {
    throw new Error(`ABORT：待删列表含保留包（${abortHits.map(hit => hit.name).join(', ')}）`);
  }

  const keepGuard = assertOk && abortHits.length === 0 && keep.length > 0 && overlap === 0 && keepReadable.ok;
  console.log(`PRUNE SCAN | backups ${rows.length} | online ${online || '?'} | target ${target} | keep ${keep.length} | candidates ${candidates.length}`);
  console.log(`PRUNE PLAN | current ${plan.current ? plan.current.version : 'none'} | previous ${plan.previousVersion || 'none'} | required 0.9.62 | explicit ${options.keepVersions.join(',') || 'none'} | unsure ${options.keepUnsure ? 'keep' : 'candidate'}`);
  if (!plan.current) {
    console.log(`PRUNE KEEP | current ${target} | none | note current-version-has-no-full-backup`);
  }
  for (const row of keep) {
    const reasons = (plan.reasons.get(row.name) || []).join(',');
    console.log(`PRUNE KEEP | ${row.name} | version ${row.version} | entries ${row.entries} | bytes ${row.size} | reason ${reasons}`);
  }
  for (let i = 0; i < candidates.length; i += 1) {
    const row = candidates[i];
    console.log(`PRUNE CANDIDATE | ${i + 1} | ${row.name} | version ${row.version} | time ${row.mtime} | bytes ${row.size} | class ${row.cls} | secret ${row.secret > 0 ? 'y' : 'n'}`);
  }
  console.log(`PRUNE GUARD | keep ${keep.length} | keep-excluded ${overlap === 0 ? 'y' : 'n'} | overlap ${overlap} | keep-readable ${keepReadable.ok ? 'y' : 'n'}`);
  if (!keepReadable.ok) {
    console.log(`PRUNE KEEP BAD | ${keepReadable.bad.map(item => `${item.row.name}@${item.row.version}`).join(', ')}`);
  }

  const refs = checkReferences(candidates.map(row => row.name));
  for (const item of refs.blocking) {
    console.log(`PRUNE REF BLOCK | ${item.file}:${item.line} | ${item.name} | ${item.text}`);
  }
  console.log(`PRUNE REFS | blocking ${refs.blocking.length} | doc-info ${refs.docInfo.length} | scanned-files ${refs.files}`);
  for (const item of refs.docInfo.slice(0, 10)) {
    console.log(`PRUNE REF INFO | ${item.file}:${item.line} | ${item.name}`);
  }
  if (refs.docInfo.length > 10) console.log(`PRUNE REF INFO | ... 其余 ${refs.docInfo.length - 10} 条仅清单/历史记录，未拦截`);
  console.log(`PRUNE TOTAL | candidates ${candidates.length} | bytes ${bytesFree} | free-mb ${(bytesFree / 1e6).toFixed(1)}`);
  console.log(`PRUNE DRY | candidates ${candidates.length} | refs-block ${refs.blocking.length} | keep-guard ${keepGuard ? 'y' : 'n'} | bytes-free ${bytesFree}`);

  if (!keepGuard) throw new Error('保留守卫未通过，拒绝清理');
  if (refs.blocking.length > 0) throw new Error(`引用检查拦截 ${refs.blocking.length} 处，拒绝清理`);

  if (options.soft) {
    await runSoft(remote, { rows, keep, candidates, bytesFree, requiredKeepRow: requiredKeep, options });
    return;
  }

  if (!options.go) return;
  if (candidates.length === 0) {
    console.log(`PRUNE APPLY | deleted 0 | remain ${rows.length} | keep ${keep.length} | nothing-to-do`);
    return;
  }

  // 真删：只删候选绝对路径；保留项从 keep 集合取出，候选与保留有交集时已在上面拒绝。
  const rm = await remote(`rm -f -- ${candidates.map(row => sh(row.file)).join(' ')}`);
  if (rm.code !== 0) throw new Error(`删除失败：${rm.output}`);
  const after = await remote(`cd ${sh(DATA)} && printf 'REMAIN|%s\\n' "$(ls -1 site-backup-before-v*.tgz 2>/dev/null | wc -l)"`);
  const remain = Number((after.output.match(/^REMAIN\|(\d+)$/m) || [])[1] || 0);
  const readable = await assertKeepReadable(remote, keep);
  if (remain !== keep.length || !readable.ok) {
    throw new Error(`删除后校验失败：remain ${remain}，期望 ${keep.length}；keep-readable ${readable.ok ? 'y' : 'n'}`);
  }
  console.log(`PRUNE APPLY | deleted ${candidates.length} | remain ${remain} | keep ${keep.length} | bytes-free ${bytesFree}`);
}

main();
