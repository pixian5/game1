#!/usr/bin/env node
/* ===== 发布就绪终检（release:ready） =====
 * 只做本地检查与线上只读 GET，不发布、不改版本：
 *   1. release:gate（本地门禁：快照 / precheck / verify / diff）
 *   2. release:deploy --dry-run（同时产出 verdict）
 *   3. legacy 0.9.62 救命备份包完整性
 *   4. legacy 0.9.62 回滚 dry（只验路径与备份）
 *   5. previous-online 回滚预检：用线上当前版本的本地快照，在临时目录执行真实恢复命令
 *   6. 线上 /VERSION 当前版本快照
 *
 * 明确区分两条回滚路径：
 *   - legacy-0.9.62：脚本自带救命包，只保证能退回 0.9.62；
 *   - previous-online：当前线上版本的本地快照，验证“退回上一版”的入口兼容性。
 *   第 5 步不冒充 Instabox 远程备份；远程备份由发布链 uploadGo() 上传前创建。
 *
 * --ci：不取线上 /VERSION；backup 改为 build-release --dry-run 的清单校验，
 *       legacy rollback 走 --ci dry，previous-online 跳过（CI 无 release/snapshot-*.zip）。
 * 任一项失败仍继续跑完其余项，最终输出统一总行；任一 fail 即 NOT READY。
 * 输出总行：
 *   RELEASE READY | gate ok | verdict low | dryrun ok | legacy-backup ok | legacy-rollback ok | previous-rollback ok | online ok | READY
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { verifyPreviousArtifact } from './previous-rollback-check.mjs';
import { getSiteOrigin } from './site-origin.mjs'; // 站址唯一入口：SITE_ORIGIN > site.config.json

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const VERSION = fs.readFileSync(path.join(ROOT, 'VERSION'), 'utf8').trim();
// 正式站地址：PROD_BASE 优先，否则读 site.config.json（不再写死 8081）
let DEFAULT_BASE;
try {
  DEFAULT_BASE = process.env.PROD_BASE || getSiteOrigin();
} catch (err) {
  console.error(`\n✗ RELEASE READY FAIL: 无法确定正式站地址：${err.message}（可设 PROD_BASE，或检查 site.config.json）`);
  process.exit(1);
}
const ROLLBACK_VERSION = '0.9.62';
const ROLLBACK_PACKAGE = path.join(ROOT, 'release', ROLLBACK_VERSION, 'site.tar.gz');
const MAX_BUFFER = 16 * 1024 * 1024;

function clean(text) {
  return String(text || '').replace(/\x1b\[[0-9;]*m/g, '');
}

function tail(text, lines = 12) {
  const all = clean(text).trimEnd().split('\n');
  return all.slice(Math.max(0, all.length - lines)).join('\n');
}

function parseArgs(argv) {
  let base = DEFAULT_BASE;
  let snapshotDir = 'release';
  let ci = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--base') {
      if (!argv[i + 1]) throw new Error('--base 缺少 URL');
      base = argv[i + 1];
      i += 1;
    } else if (arg.startsWith('--base=')) {
      base = arg.slice('--base='.length);
    } else if (arg === '--dir') {
      if (!argv[i + 1]) throw new Error('--dir 缺少快照目录');
      snapshotDir = argv[i + 1];
      i += 1;
    } else if (arg.startsWith('--dir=')) {
      snapshotDir = arg.slice('--dir='.length);
    } else if (arg === '--ci') {
      ci = true;
    } else if (arg === '--help' || arg === '-h') {
      console.log('用法：npm run release:ready [-- --base <url>] [-- --dir <快照目录>] [--ci]');
      console.log('只读：gate + dry-run/verdict + legacy 备份/回滚 + previous-online 快照恢复预检 + 线上版本；不发布。');
      console.log('--ci：不取线上；legacy backup 用 build-release --dry-run 清单，previous-online 跳过。');
      process.exit(0);
    } else {
      throw new Error(`未知参数：${arg}`);
    }
  }

  let parsed;
  try {
    parsed = new URL(base);
  } catch (_) {
    throw new Error(`--base 不是合法 URL：${base}`);
  }
  if (!/^https?:$/.test(parsed.protocol)) throw new Error('--base 只支持 http/https');
  if (!snapshotDir) throw new Error('--dir 不能为空');
  return { base: parsed.href, snapshotDir, ci };
}

function runNode(args) {
  const result = spawnSync(process.execPath, args, {
    cwd: ROOT,
    encoding: 'utf8',
    maxBuffer: MAX_BUFFER,
    env: process.env,
  });
  return {
    ok: !result.error && result.status === 0,
    status: result.status,
    error: result.error,
    output: `${result.stdout || ''}\n${result.stderr || ''}`,
  };
}

function failDetail(name, result) {
  const reason = result.error
    ? result.error.message
    : `退出码 ${result.status === null ? 'signal' : result.status}`;
  console.log(`  ✗ ${name} fail（${reason}）`);
  const detail = tail(result.output);
  if (detail) console.log(detail.split('\n').map(line => `    ${line}`).join('\n'));
}

function parseGate(output) {
  return /RELEASE GATE OK \|/.test(clean(output));
}

function parseDryrun(output) {
  const text = clean(output);
  const dry = text.match(/RELEASE DRYRUN \| files (\d+) \| bytes (\d+) \| from ([^ ]+) \| to ([^ ]+)/);
  const verdict = text.match(/RELEASE VERDICT \| risk (low|med|high) \| add (\d+) \| del (\d+) \| bytes ([^ ]+) \| big (\d+) \| (go|no-go)/);
  return { dry, verdict };
}

function sha256(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function checkBackupDry() {
  // CI 没有线上备份目录：调用发布/备份包脚本的 dry 模式，只验它能否列出预期清单。
  const result = runNode(['tools/build-release.mjs', '--dry-run']);
  const text = clean(result.output);
  const match = text.match(/BACKUP MANIFEST DRY \| version ([^ ]+) \| files (\d+) \| bytes (\d+) \| hashed (\d+) \| critical (\d+)\/(\d+) \| mode ci-dry/);
  if (!result.ok || !match) {
    return {
      ok: false,
      mode: 'ci-dry',
      reason: result.ok ? '输出里找不到 BACKUP MANIFEST DRY 汇总行' : `退出码 ${result.status}`,
      detail: tail(result.output),
    };
  }
  const ok = match[1] === VERSION
    && Number(match[2]) > 0
    && Number(match[4]) === 1
    && match[5] === match[6];
  return {
    ok,
    mode: 'ci-dry',
    version: match[1],
    files: Number(match[2]),
    bytes: Number(match[3]),
    critical: `${match[5]}/${match[6]}`,
    reason: ok ? '' : '清单版本/文件数/bundle/关键文件不满足预期',
  };
}

function checkBackup() {
  if (!fs.existsSync(ROLLBACK_PACKAGE)) {
    return { ok: false, reason: `备份不存在：${path.relative(ROOT, ROLLBACK_PACKAGE)}` };
  }
  const bytes = fs.statSync(ROLLBACK_PACKAGE).size;
  if (bytes <= 0) return { ok: false, reason: '备份文件为 0 字节' };

  let names;
  try {
    names = execFileSync('tar', ['-tzf', ROLLBACK_PACKAGE], { encoding: 'utf8' })
      .split('\n')
      .map(s => s.trim())
      .filter(s => s && !s.endsWith('/'));
  } catch (err) {
    return { ok: false, reason: `备份包无法读取：${err.message}` };
  }
  if (!names.length) return { ok: false, reason: '备份包没有文件条目' };

  let backupVersion = '';
  try {
    backupVersion = execFileSync('tar', ['-xOzf', ROLLBACK_PACKAGE, './VERSION'], { encoding: 'utf8' }).trim();
  } catch (_) {
    return { ok: false, reason: '备份包缺少 ./VERSION，无法确认版本' };
  }
  if (backupVersion !== ROLLBACK_VERSION) {
    return { ok: false, reason: `备份 VERSION=${backupVersion}，期望 ${ROLLBACK_VERSION}` };
  }

  return {
    ok: true,
    bytes,
    files: names.length,
    sha256: sha256(ROLLBACK_PACKAGE),
    version: backupVersion,
  };
}

async function fetchOnlineVersion(base) {
  const url = new URL('VERSION', base);
  url.searchParams.set('ts', String(Date.now()));
  const res = await fetch(url, {
    headers: { 'cache-control': 'no-cache' },
    signal: globalThis.AbortSignal.timeout(20000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const text = (await res.text()).trim();
  if (!/^\d+\.\d+\.\d+$/.test(text)) throw new Error(`返回不是版本号：${text.slice(0, 40)}`);
  return text;
}

async function main() {
  let options;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (err) {
    console.error(`\n✗ RELEASE READY FAIL: ${err.message || err}`);
    process.exit(1);
  }

  console.log(`RELEASE READY 终检（只读，不发布） | local ${VERSION} | mode ${options.ci ? 'ci-dry' : 'local-online'} | base ${options.base}`);

  // 1) 本地门禁
  console.log('\n▶ [1/6] gate');
  const gate = runNode(['tools/release-ready.mjs', '--phase', 'gate', '--dir', options.snapshotDir]);
  const gateOk = gate.ok && parseGate(gate.output);
  const gateLine = clean(gate.output).split('\n').find(line => /^RELEASE GATE OK \|/.test(line));
  if (gateLine) console.log(`  ${gateLine}`);
  console.log(`  ${gateOk ? '✓' : '✗'} gate ${gateOk ? 'ok' : 'fail'}`);
  if (!gateOk) failDetail('gate', gate);

  // 2) dry-run 同时产出 verdict
  console.log('\n▶ [2/6] dry-run + verdict');
  const dryArgs = ['tools/release-deploy.mjs', '--dry-run', '--base', options.base];
  if (options.ci) dryArgs.push('--from', ROLLBACK_VERSION);
  const dry = runNode(dryArgs);
  const parsed = parseDryrun(dry.output);
  const dryOk = dry.ok && Boolean(parsed.dry);
  const risk = parsed.verdict ? parsed.verdict[1] : '';
  const go = parsed.verdict ? parsed.verdict[6] : '';
  const verdictOk = Boolean(parsed.verdict) && risk === 'low' && go === 'go';
  for (const line of clean(dry.output).split('\n')) {
    if (/^RELEASE (DRYRUN|VERDICT) \|/.test(line)) console.log(`  ${line}`);
  }
  console.log(`  ${verdictOk ? '✓' : '✗'} verdict ${risk || 'fail'} | dryrun ${dryOk ? 'ok' : 'fail'}${parsed.verdict ? ` | add ${parsed.verdict[2]} del ${parsed.verdict[3]} bytes ${parsed.verdict[4]} big ${parsed.verdict[5]}` : ''}`);
  if (!dryOk) failDetail('dry-run', dry);

  // 3) 备份包独立校验（不依赖 rollback 命令）
  console.log('\n▶ [3/6] legacy-backup');
  const backup = options.ci ? checkBackupDry() : checkBackup();
  if (backup.ok) {
    if (options.ci) {
      console.log(`  ✓ backup ok | CI 口径 dry manifest（非线上备份） | ${backup.files} files | ${backup.bytes} B | v${backup.version} | critical ${backup.critical}`);
    } else {
      console.log(`  ✓ backup ok | ${path.relative(ROOT, ROLLBACK_PACKAGE)} | ${backup.bytes} B | ${backup.files} files | v${backup.version} | sha256=${backup.sha256}`);
    }
  } else {
    console.log(`  ✗ backup fail | ${backup.reason}`);
    if (backup.detail) console.log(backup.detail.split('\n').map(line => `    ${line}`).join('\n'));
  }

  // 4) 回滚 dry：只验路径和备份，不执行恢复
  console.log('\n▶ [4/6] legacy-rollback');
  const rollbackArgs = ['tools/release-deploy.mjs', '--rollback', ROLLBACK_VERSION, '--base', options.base];
  if (options.ci) rollbackArgs.push('--ci');
  const rollback = runNode(rollbackArgs);
  const rollbackOk = rollback.ok && /ROLLBACK PLAN \|/.test(clean(rollback.output));
  for (const line of clean(rollback.output).split('\n')) {
    if (/^ROLLBACK PLAN \|/.test(line)) console.log(`  ${line}`);
  }
  console.log(`  ${rollbackOk ? '✓' : '✗'} legacy-rollback ${rollbackOk ? 'ok' : 'fail'}`);
  if (!rollbackOk) failDetail('legacy-rollback', rollback);

  // 5) previous-online：当前线上版本的本地快照，真实执行恢复命令（临时目录）
  console.log('\n▶ [5/6] previous-rollback');
  let onlineVersion = '';
  let onlineOk = false;
  let previousOk = false;
  if (options.ci) {
    previousOk = true;
    console.log('  ✓ previous-rollback skip | CI 口径无 release/snapshot-*.zip');
  } else {
    try {
      onlineVersion = await fetchOnlineVersion(options.base);
      onlineOk = true;
    } catch (err) {
      console.log(`  ✗ previous-rollback fail | 读取线上版本失败：${err.message}`);
    }
    if (onlineVersion) {
      const previous = verifyPreviousArtifact({ version: onlineVersion });
      previousOk = previous.ok;
      if (previous.ok) {
        console.log(`  ✓ previous-rollback ok | v${previous.version} | source ${previous.source} | ${previous.files} files | ${previous.bytes} B | entry ${previous.entry} | mode ${previous.mode} | prod-touched n`);
      } else {
        console.log(`  ✗ previous-rollback fail | v${onlineVersion} | ${previous.reason}`);
        if (previous.detail) console.log(previous.detail.split('\n').map(line => `    ${line}`).join('\n'));
      }
    }
  }

  // 6) 线上当前版本快照（与 dry-run from 对账）
  console.log('\n▶ [6/6] online snapshot');
  if (options.ci) {
    onlineOk = true;
    console.log('  ✓ online skip | CI 口径不取线上 /VERSION');
  } else if (onlineVersion) {
    console.log(`  ✓ online ok | ${options.base} | VERSION ${onlineVersion}`);
    if (parsed.dry && parsed.dry[3] !== onlineVersion) {
      onlineOk = false;
      console.log(`  ✗ online fail | dry-run from=${parsed.dry[3]} 与线上 ${onlineVersion} 不一致`);
    }
  } else {
    console.log('  ✗ online fail | 第 5 步未取到线上 /VERSION');
  }

  const ready = gateOk && verdictOk && dryOk && backup.ok && rollbackOk && previousOk && onlineOk;
  console.log(`\nRELEASE READY | gate ${gateOk ? 'ok' : 'fail'} | verdict ${risk || 'fail'} | dryrun ${dryOk ? 'ok' : 'fail'} | legacy-backup ${backup.ok ? 'ok' : 'fail'} | legacy-rollback ${rollbackOk ? 'ok' : 'fail'} | previous-rollback ${previousOk ? 'ok' : 'fail'} | online ${onlineOk ? 'ok' : 'fail'} | ${ready ? 'READY' : 'NOT READY'}`);
  if (!ready) process.exitCode = 1;
}

main().catch((err) => {
  console.error(`\n✗ RELEASE READY FAIL: ${err.stack || err.message || err}`);
  process.exit(1);
});
