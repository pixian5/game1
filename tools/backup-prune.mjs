#!/usr/bin/env node
/* ===== 站点备份清理（release:backup:prune） =====
 * 默认 dry：只读扫描 Instabox 备份，列出将删的候选、总字节、引用检查与保留守卫。
 * 只有 --go 才真删；本轮默认不执行 --go。
 *
 * 判定：
 *   - 保留：能恢复当前线上版本的 root 全量（VERSION=target + full + 平铺 + server/index + privacy + sitemap）。
 *   - 候选：除保留外的全部备份（含旧全量、thin、坏包）。
 *   - 引用拦截：scripts/tools/package 里出现候选文件名，或 docs 里出现命令式引用，直接拦。
 *
 * 用法：
 *   npm run release:backup:prune                  # dry
 *   npm run release:backup:prune -- --go          # 真删（本轮不跑）
 *   npm run release:backup:prune -- --target 0.9.62
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const REMOTE = '/data/neon-heart';
const DATA = `${REMOTE}/data`;
const BOX = process.env.INSTABOX_BOX || 'm_agqxoy6u363jxgfufg2onqxbm4';
const SDK_PATH = process.env.INSTABOX_SDK || '/home/user/instabox-cli/node_modules/@insforge/instabox-sdk';

function sh(value) {
  return `'${String(value).replace(/'/g, `'\\''`)}'`;
}

function parseArgs(argv) {
  let go = false;
  let target = '';
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--go') go = true;
    else if (arg === '--dry-run') go = false;
    else if (arg === '--target') {
      target = argv[i + 1] || '';
      i += 1;
    } else if (arg.startsWith('--target=')) {
      target = arg.slice('--target='.length);
    } else if (arg === '--help' || arg === '-h') {
      console.log('用法：npm run release:backup:prune [-- --target <版本>] [--go]');
      console.log('默认 dry：只读扫描并列候选；--go 才真删，引用拦截或保留守卫不过会拒绝。');
      process.exit(0);
    } else {
      throw new Error(`未知参数：${arg}`);
    }
  }
  if (target && !/^\d+\.\d+\.\d+$/.test(target)) throw new Error(`--target 版本非法：${target}`);
  return { go, target };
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
      const output = `${result?.stdout || ''}${result?.stderr ? `\n${result.stderr}` : ''}`.trim();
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

function scanScript() {
  // 一次远程循环读出全部备份的元数据；只读：ls/stat/gzip -t/tar -tzf/tar -xOf。
  return `set -u
cd ${sh(DATA)} || exit 1
printf 'ONLINE|%s\\n' "$(cat ${sh(`${REMOTE}/VERSION`)} 2>/dev/null | tr -d '\\r\\n')"
for f in site-backup-before-v*.tgz; do
  [ -e "$f" ] || continue
  size=$(stat -c %s "$f")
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
  printf 'ROW|%s|%s|%s|%s|%s|%s|%s|%s|%s|%s|%s|%s|%s|%s\\n' "$PWD/$f" "$ver" "$mtime" "$size" "$entries" "$gz" "$tarok" "$server" "$index" "$assets" "$privacy" "$sitemap" "$nested" "$secret"
done`;
}

function classify(row) {
  const bad = row.gz !== 'ok' || row.tarok !== 'ok';
  const full = row.entries >= 80 && (row.server > 0 || row.assets > 0);
  const thin = row.entries < 20;
  return bad ? 'bad' : full ? 'full' : thin ? 'thin' : 'mid';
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

function looksLikeCommand(line) {
  const text = line.trim().replace(/^[-*]\s+/, '').replace(/^`+/, '');
  return /^(?:\$ )?(?:cd|tar|cp|mv|rm|stat|ls|scp|rsync|curl|wget|node|bash|sh|\.\/|BACKUP=|ROLLBACK_CMD=|backup=)/i.test(text);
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
        if (isScript || (isDoc && looksLikeCommand(line))) blocking.push(item);
        else docInfo.push(item);
      }
    }
  }
  return { blocking, docInfo, files: files.length };
}

function main() {
  let options;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(`\n✗ PRUNE FAIL: ${error.message || error}`);
    process.exit(2);
  }
  run(options).catch(error => {
    console.error(`\n✗ PRUNE FAIL: ${error.message || error}`);
    process.exit(2);
  });
}

async function run(options) {
  const sb = await connectSandbox();
  const remote = makeRemote(sb);
  const scan = await remote(scanScript());
  if (scan.code !== 0) throw new Error(`远程扫描失败：${scan.output}`);
  const online = (scan.output.match(/^ONLINE\|(.+)$/m) || [])[1] || '';
  const target = options.target || online;
  if (!/^\d+\.\d+\.\d+$/.test(target)) throw new Error(`无法确定保留目标版本：${target || 'empty'}`);
  const rows = scan.output.split('\n')
    .filter(line => line.startsWith('ROW|'))
    .map(line => {
      const p = line.split('|');
      return {
        file: p[1], name: path.posix.basename(p[1]), version: p[2], mtime: p[3],
        size: Number(p[4]), entries: Number(p[5]), gz: p[6], tarok: p[7],
        server: Number(p[8]), index: Number(p[9]), assets: Number(p[10]),
        privacy: Number(p[11]), sitemap: Number(p[12]), nested: Number(p[13]), secret: Number(p[14]),
      };
    })
    .map(row => ({ ...row, cls: classify(row) }));
  rows.sort((a, b) => b.mtime.localeCompare(a.mtime));

  // 保留守卫：所有能恢复当前线上版本的 root 全量都留；绝不按文件名硬编码。
  const keep = rows.filter(row => row.cls === 'full' && row.version === target && row.nested === 0 && row.index > 0 && row.privacy > 0 && row.sitemap > 0);
  const keepNames = new Set(keep.map(row => row.name));
  const candidates = rows.filter(row => !keepNames.has(row.name));
  const overlap = candidates.filter(row => keepNames.has(row.name)).length;
  // 保留包再做一次远程可读校验：文件存在且包内 VERSION 等于目标，避免“扫到了但已损坏”。
  const keepReadable = keep.length > 0 && (await Promise.all(keep.map(async row => {
    const check = await remote(`test -f ${sh(row.file)} && { tar -xOf ${sh(row.file)} ./VERSION 2>/dev/null || tar -xOf ${sh(row.file)} VERSION 2>/dev/null; } | tr -d '\\r\\n'`);
    return check.code === 0 && check.output.trim() === target;
  }))).every(Boolean);
  const keepGuard = keep.length > 0 && overlap === 0 && keepReadable;
  const bytesFree = candidates.reduce((sum, row) => sum + row.size, 0);

  console.log(`PRUNE SCAN | backups ${rows.length} | online ${online || '?'} | target ${target} | keep ${keep.length} | candidates ${candidates.length}`);
  for (const row of keep) {
    console.log(`PRUNE KEEP | ${row.name} | version ${row.version} | entries ${row.entries} | bytes ${row.size} | protected y`);
  }
  for (let i = 0; i < candidates.length; i += 1) {
    const row = candidates[i];
    console.log(`PRUNE CANDIDATE | ${i + 1} | ${row.name} | version ${row.version} | time ${row.mtime} | bytes ${row.size} | class ${row.cls} | secret ${row.secret > 0 ? 'y' : 'n'}`);
  }
  console.log(`PRUNE GUARD | keep ${keep.length} | keep-excluded ${overlap === 0 ? 'y' : 'n'} | overlap ${overlap} | keep-readable ${keepReadable ? 'y' : 'n'}`);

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

  if (!options.go) return;
  if (!keepGuard) throw new Error('保留守卫未通过，拒绝删除');
  if (refs.blocking.length > 0) throw new Error(`引用检查拦截 ${refs.blocking.length} 处，拒绝删除`);
  if (candidates.length === 0) {
    console.log('PRUNE APPLY | deleted 0 | remain 1 | nothing-to-do');
    return;
  }

  // 真删：只删候选绝对路径；保留项从 keep 集合取出，候选与保留有交集时已在上面拒绝。
  const rm = await remote(`rm -f -- ${candidates.map(row => sh(row.file)).join(' ')}`);
  if (rm.code !== 0) throw new Error(`删除失败：${rm.output}`);
  const after = await remote(`cd ${sh(DATA)} && ls -1 site-backup-before-v*.tgz 2>/dev/null | wc -l && test -f ${sh(keep[0].file)} && tar -xOf ${sh(keep[0].file)} ./VERSION 2>/dev/null || tar -xOf ${sh(keep[0].file)} VERSION 2>/dev/null`);
  const remain = Number((after.output.match(/^(\d+)/m) || [])[1] || 0);
  console.log(`PRUNE APPLY | deleted ${candidates.length} | remain ${remain} | keep ${keep[0].name} | bytes-free ${bytesFree}`);
}

main();
