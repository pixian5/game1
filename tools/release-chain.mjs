#!/usr/bin/env node
/* ===== 一键发布链（release:deploy） =====
 * 默认 dry-run；只有 --go 才连接 Instabox 写线上。
 *
 * 7 步：
 *   1 drift  版本漂移闸门：local/preview 必须等于目标版本；online 不能高于目标
 *   2 gate   本地发布门禁：快照 + precheck + verify + diff
 *   3 accept 候选预览验收：release:accept 对 gh-pages 预览 smoke 6 项
 *   4 upload 上传正式站：远程备份 → staging 上传 → 逐文件 sha256 → 切换 → 重启
 *   5 smoke  正式站 UI 冒烟：scripts/online-smoke.sh 5 步
 *   6 postcheck 发布后自检：/VERSION + /health.json + bundle 可下载 + ?v= 版本（v0.9.197 新增）
 *   7 rollback 失败自动回滚（dry-run 只打印计划）
 *
 * 用法：
 *   npm run release:deploy                    # dry-run，完整走 7 步
 *   npm run release:deploy -- --go             # 真发；失败自动回滚
 *   npm run release:deploy -- --base https://... --preview https://...
 *   npm run release:deploy -- --rollback 0.9.62 # 兼容旧入口，只打印回滚计划
 *   npm run release:rollback -- --go            # 正式站回滚到 0.9.62；默认只读扫描备份并列落点
 *
 * 退出码：0 全过；1 失败；2 参数/环境错误；3 回滚失败需人工介入。
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { getSiteOrigin } from './site-origin.mjs'; // 站址唯一入口：SITE_ORIGIN > site.config.json

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const VERSION = fs.readFileSync(path.join(ROOT, 'VERSION'), 'utf8').trim();
const DIST = path.join(ROOT, 'dist');
const REMOTE = '/data/neon-heart';
// 正式站地址：PROD_BASE 优先，否则读 site.config.json（不再写死 8081）
let DEFAULT_BASE;
try {
  DEFAULT_BASE = process.env.PROD_BASE || `${getSiteOrigin()}/`;
} catch (err) {
  die(`无法确定正式站地址：${err.message}（可设 PROD_BASE，或检查 site.config.json）`);
}
const DEFAULT_PREVIEW = process.env.PREVIEW_BASE || 'https://pixian5.github.io/game1/';
const BOX = process.env.INSTABOX_BOX || 'm_agqxoy6u363jxgfufg2onqxbm4';
const SDK_PATH = process.env.INSTABOX_SDK || '/home/user/instabox-cli/node_modules/@insforge/instabox-sdk';
const STEP_TOTAL = 7;

function die(message, code = 2) {
  console.error(`\n✗ RELEASE CHAIN FAIL: ${message}`);
  process.exit(code);
}

function normalizeBase(input) {
  const url = new URL(input);
  if (!/^https?:$/.test(url.protocol)) throw new Error(`只支持 http/https：${input}`);
  if (!url.pathname.endsWith('/')) url.pathname += '/';
  url.hash = '';
  url.search = '';
  return url.href;
}

function parseArgs(argv) {
  let base = DEFAULT_BASE;
  let preview = DEFAULT_PREVIEW;
  let go = false;
  let rollback = '';
  let apply = false;
  let dry = false;
  let force = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--go') {
      go = true;
    } else if (arg === '--dry' || arg === '--dry-run') {
      dry = true;
      go = false;
    } else if (arg === '--force' || arg === '--skip-health') {
      // 应急回滚：跳过“回滚前 /api/health 必须 200”的预检。
      // 只允许和 --rollback <版本> --apply 一起用，防止误用在发布链上。
      force = true;
    } else if (arg === '--base' || arg === '--online') {
      if (!argv[i + 1]) throw new Error(`${arg} 缺少 URL`);
      base = argv[i + 1];
      i += 1;
    } else if (arg.startsWith('--base=')) {
      base = arg.slice('--base='.length);
    } else if (arg === '--preview') {
      if (!argv[i + 1]) throw new Error('--preview 缺少 URL');
      preview = argv[i + 1];
      i += 1;
    } else if (arg.startsWith('--preview=')) {
      preview = arg.slice('--preview='.length);
    } else if (arg === '--rollback') {
      if (!argv[i + 1]) throw new Error('--rollback 缺少版本');
      rollback = argv[i + 1];
      i += 1;
    } else if (arg === '--apply') {
      apply = true;
    } else if (arg === '--help' || arg === '-h') {
      console.log('用法：npm run release:deploy [-- --go] [-- --base <url>] [-- --preview <url>]');
      console.log('默认 dry-run；--go 才写线上。失败自动回滚。');
      console.log('回滚：npm run release:rollback -- [--target <版本>] [--go] [--force]');
      console.log('--force：应急回滚时跳过“回滚前 health 必须 200”的预检，只和 --rollback <版本> --apply 一起用。');
      process.exit(0);
    } else {
      throw new Error(`未知参数：${arg}`);
    }
  }
  if (rollback && !/^\d+\.\d+\.\d+$/.test(rollback)) throw new Error(`--rollback 版本非法：${rollback}`);
  if (apply && !rollback) throw new Error('--apply 只能和 --rollback <版本> 一起使用');
  if (apply && dry) throw new Error('--dry 不能和 --apply 同时使用');
  if (go && dry) throw new Error('--go 不能和 --dry 同时使用');
  if (force && !(rollback && apply)) throw new Error('--force/--skip-health 只能和 --rollback <版本> --apply 一起使用');
  return { base: normalizeBase(base), preview: normalizeBase(preview), go, rollback, apply, dry, force };
}

function clean(text) {
  return String(text || '').replace(/\x1b\[[0-9;]*m/g, '');
}

function parseVersion(text) {
  const match = String(text || '').trim().match(/^v?(\d+)\.(\d+)\.(\d+)$/);
  return match ? `${match[1]}.${match[2]}.${match[3]}` : null;
}

function compareVersion(a, b) {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < 3; i += 1) {
    if (pa[i] !== pb[i]) return pa[i] > pb[i] ? 1 : -1;
  }
  return 0;
}

// 发布链重试只处理“可恢复的瞬时错误”，例如 Instabox API 抖动、连接超时、502/503/504、限流。
// 鉴权失败、版本漂移、参数错误等确定性错误不重试；exitCode=3 表示回滚也失败，必须人工介入，绝不重试。
const RETRYABLE_RELEASE_ERROR = /fetch failed|network_error|UND_ERR_|ECONNRESET|ECONNREFUSED|ETIMEDOUT|EAI_AGAIN|ENOTFOUND|socket hang up|connect timeout|request_timeout|timed out|timeout|\b502\b|\b503\b|\b504\b|\b429\b|rate limit|machine_cooldown|temporarily unavailable|active suspend operation|machine is suspended|suspend operation/i;

function formatReleaseError(error) {
  const message = error?.message || String(error || 'unknown error');
  const cause = error?.cause || {};
  const parts = [message];
  if (cause.code && !message.includes(cause.code)) parts.push(`cause=${cause.code}`);
  if (cause.message && !message.includes(cause.message)) parts.push(cause.message);
  if (error?.exitCode) parts.push(`exitCode=${error.exitCode}`);
  return parts.join(' | ');
}

function isRetryableReleaseError(error) {
  if (!error || error.exitCode === 3) return false;
  const cause = error.cause || {};
  const text = [error.message, error.code, error.stderr, cause.code, cause.message]
    .filter(Boolean)
    .join(' ');
  return RETRYABLE_RELEASE_ERROR.test(text);
}

function retryInteger(value, fallback, min, max) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, Math.floor(number)));
}

async function withReleaseRetry(fn, options = {}) {
  const attempts = retryInteger(options.attempts, 2, 1, 8);
  const delayMs = retryInteger(options.delayMs, 5000, 0, 60000);
  const label = options.label || 'release';
  const log = options.log || console.log;
  const sleep = options.sleep || (ms => new Promise(resolve => setTimeout(resolve, ms)));

  let lastError;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      const value = await fn(attempt);
      if (attempt > 1) log(`RELEASE RETRY | ${label} | attempt ${attempt}/${attempts} success`);
      return value;
    } catch (error) {
      lastError = error;
      if (!isRetryableReleaseError(error) || attempt >= attempts) throw error;
      // 0.9.141：退避改为指数（5s→10s→20s→30s 封顶），总窗口约 65 秒；
      // 0.9.140 首轮 CI 在 upload 连试 3 次（约 15 秒）就中止，平台 API 抖动更久时不够。
      const waitMs = Math.min(delayMs * 2 ** (attempt - 1), 30000);
      log(`RELEASE RETRY | ${label} | attempt ${attempt}/${attempts} failed | ${formatReleaseError(error)} | next in ${waitMs}ms`);
      await sleep(waitMs);
    }
  }
  throw lastError;
}

function walk(dir, base = dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, base, out);
    else out.push({ rel: path.relative(base, full).split(path.sep).join('/'), bytes: fs.statSync(full).size, file: full });
  }
  return out;
}

function sha256(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

function sh(value) {
  return `'${String(value).replace(/'/g, `'\\''`)}'`;
}

function runNode(script, args = [], { allowFail = false, env = {} } = {}) {
  const result = spawnSync(process.execPath, [path.join(ROOT, script), ...args], {
    cwd: ROOT,
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
    env: { ...process.env, ...env },
  });
  if (result.stdout) process.stdout.write(result.stdout);
  if (result.stderr) process.stderr.write(result.stderr);
  if (result.error) throw new Error(`${script} 启动失败：${result.error.message}`);
  if (result.status !== 0 && !allowFail) {
    throw new Error(`${script} 退出码 ${result.status === null ? `signal ${result.signal || 'unknown'}` : result.status}`);
  }
  return { status: result.status, stdout: clean(result.stdout), stderr: clean(result.stderr) };
}

function step(index, name) {
  console.log(`\n▶ [${index}/${STEP_TOTAL}] ${name}`);
}

function driftGate(previewBase, onlineBase) {
  const result = runNode('tools/release-drift.mjs', ['--preview', previewBase, '--base', onlineBase], { allowFail: true });
  const lines = result.stdout.split('\n');
  const pick = (label) => {
    const line = lines.find(item => new RegExp(`^\\s*${label}\\s+`).test(item));
    if (!line) return '';
    const match = line.match(new RegExp(`^\\s*${label}\\s+(none|\\d+\\.\\d+\\.\\d+)`));
    return match ? match[1] : '';
  };
  const local = parseVersion(pick('local'));
  const preview = parseVersion(pick('preview'));
  const online = parseVersion(pick('online'));
  const tag = pick('tag');
  if (!local || !preview || !online) throw new Error(`漂移输出缺少版本：local=${local || '?'} preview=${preview || '?'} online=${online || '?'}`);
  if (local !== VERSION) throw new Error(`local ${local} != 目标 ${VERSION}`);
  if (preview !== VERSION) throw new Error(`preview ${preview} != 目标 ${VERSION}（候选尚未上预览）`);
  if (compareVersion(online, VERSION) > 0) throw new Error(`online ${online} 高于目标 ${VERSION}，拒绝降级发布`);
  if (tag && tag !== 'none' && tag !== VERSION) throw new Error(`git tag ${tag} != 目标 ${VERSION}`);
  const behind = compareVersion(VERSION, online);
  console.log(`DRIFT GATE OK | local ${local} | preview ${preview} | online ${online}${behind > 0 ? `（落后，允许发布）` : ''} | tag ${tag || 'none'}`);
  return { local, preview, online };
}

function gate() {
  // 正式发布链默认必须验证监控配置（AIO supervisor 只在生产容器里）。
  // GitHub 托管 runner 没有 /opt/gem/supervisord.conf，自动发布时跳过该主机专属门禁；
  // 本地/生产容器仍强制，避免把“配置缺失”当成 CI 环境问题放过。
  const monitorConfigRequired = process.env.GITHUB_ACTIONS === 'true' ? '0' : '1';
  const result = runNode('tools/release-ready.mjs', ['--phase', 'gate'], {
    env: { MONITOR_CONFIG_REQUIRED: monitorConfigRequired },
  });
  if (!/RELEASE GATE OK/.test(result.stdout)) throw new Error('gate 输出缺少 RELEASE GATE OK');
  return result.stdout.match(/RELEASE GATE OK \| version (\S+) \| files (\d+) \| precheck (\S+) \| verify (\S+) \| diff (\S+)/);
}

function accept(preview) {
  const result = runNode('tools/release-ready.mjs', ['--phase', 'accept', '--base', preview]);
  if (!/RELEASE ACCEPT OK/.test(result.stdout)) throw new Error('accept 输出缺少 RELEASE ACCEPT OK');
  const match = result.stdout.match(/RELEASE ACCEPT OK \| version (\S+) \| smoke (\S+) \| base (\S+)/);
  if (!match) throw new Error('accept 输出格式无法解析');
  return { version: match[1], smoke: match[2], base: match[3] };
}

function distInfo() {
  if (!fs.existsSync(DIST)) throw new Error('dist 不存在，请先 npm run build');
  const distVersion = fs.readFileSync(path.join(DIST, 'VERSION'), 'utf8').trim();
  if (distVersion !== VERSION) throw new Error(`dist/VERSION=${distVersion} != ${VERSION}`);
  const files = walk(DIST).sort((a, b) => a.rel.localeCompare(b.rel));
  const bytes = files.reduce((sum, file) => sum + file.bytes, 0);
  if (!files.some(file => file.rel === 'VERSION')) throw new Error('dist 缺少 VERSION');
  if (!files.some(file => file.rel === 'index.html')) throw new Error('dist 缺少 index.html');
  return { files, bytes };
}

function uploadPlan(base) {
  const { files, bytes } = distInfo();
  console.log(`UPLOAD DRYRUN | target ${base} | version ${VERSION} | files ${files.length} | bytes ${bytes} | backup ${REMOTE}/data/site-backup-before-v${VERSION}-<stamp>.tgz`);
  console.log(`  将上传 ${files.length} 个 dist 文件 + server/index.mjs；远程 staging 校验 sha256 后切换；不连接 Instabox。`);
  return { files, bytes };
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
    const result = await sb.commands.run(command, { timeoutMs });
    const code = result?.exitCode ?? result?.status ?? 1;
    const output = `${result?.stdout || ''}${result?.stderr ? `\n${result.stderr}` : ''}`.trim();
    return { code, output };
  };
}

async function waitHealth(remote, base, timeoutMs = 45000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const result = await remote(`curl -sS -m 3 ${sh(new URL('api/health', base).href)}`);
    if (result.code === 0 && result.output.includes('"ok"')) return result.output;
    await new Promise(resolve => setTimeout(resolve, 800));
  }
  throw new Error(`服务健康检查超时：${new URL('api/health', base).href}`);
}

async function uploadGo(base, deps = {}) {
  // deps 仅用于离线负例测试注入；生产路径不传，走真实 distInfo / Instabox。
  const getDistInfo = deps.distInfo || distInfo;
  const getSandbox = deps.connectSandbox || connectSandbox;
  const { files } = getDistInfo();
  const sb = await getSandbox();
  const remote = makeRemote(sb);
  const preflight = await remote(`curl -sS -o /dev/null -w '%{http_code}' ${sh(new URL('api/health', base).href)} || true`);
  if (!/\b200\b/.test(preflight.output)) throw new Error(`部署前探活不是 200（${preflight.output || preflight.code}）`);

  const stamp = new Date().toLocaleString('sv-SE', { timeZone: 'Asia/Shanghai' }).replace(/[-: ]/g, '').slice(0, 14);
  const backup = `${REMOTE}/data/site-backup-before-v${VERSION}-${stamp}.tgz`;
  const backupResult = await remote(`cd ${REMOTE} && tar czf ${sh(backup)} --exclude='./data' --exclude='./server/data' . && stat -c 'backup=%n bytes=%s' ${sh(backup)}`);
  if (backupResult.code !== 0) throw new Error(`远程备份失败：${backupResult.output}`);
  console.log(`UPLOAD BACKUP | ${backup}`);
  console.log(backupResult.output);

  const stage = `${REMOTE}/.deploy-v${VERSION}-${Date.now()}`;
  let siteTouched = false;
  const dirs = [...new Set(files.map(file => path.posix.dirname(path.posix.join(stage, file.rel))).filter(dir => dir !== stage))];
  const mkdir = await remote(`mkdir -p ${sh(stage)}${dirs.length ? ` ${dirs.map(sh).join(' ')}` : ''} ${sh(`${stage}/server`)}`);
  if (mkdir.code !== 0) throw new Error(`创建 staging 失败：${mkdir.output}`);

  try {
    console.log(`UPLOAD | staging ${files.length} 个 dist 文件 + server/index.mjs`);
    for (const file of files) {
      await sb.files.write(path.posix.join(stage, file.rel), fs.readFileSync(file.file));
    }
    const server = path.join(ROOT, 'server/index.mjs');
    if (!fs.existsSync(server)) throw new Error('server/index.mjs 不存在');
    await sb.files.write(path.posix.join(stage, 'server/index.mjs'), fs.readFileSync(server));

    const expected = new Map(files.map(file => [file.rel, sha256(fs.readFileSync(file.file))]));
    expected.set('server/index.mjs', sha256(fs.readFileSync(server)));
    const hashCmd = `cd ${sh(stage)} && sha256sum ${[...expected.keys()].map(sh).join(' ')}`;
    const hashes = await remote(hashCmd);
    if (hashes.code !== 0) throw new Error(`staging 校验失败：${hashes.output}`);
    const actual = new Map();
    for (const line of hashes.output.split('\n')) {
      const match = line.trim().match(/^([0-9a-f]{64})\s+(.+)$/);
      if (match) actual.set(match[2].replace(/^\.\//, ''), match[1]);
    }
    const bad = [...expected].filter(([rel, hash]) => actual.get(rel) !== hash).map(([rel]) => rel);
    if (bad.length) throw new Error(`staging sha256 不匹配：${bad.slice(0, 5).join(', ')}`);
    console.log(`UPLOAD VERIFY | ${expected.size}/${expected.size} sha256 匹配`);

    siteTouched = true;
    const switchResult = await remote(`cd ${REMOTE} && cp -a ${sh(`${stage}/.`)} . && rm -rf ${sh(stage)} && XDG_RUNTIME_DIR=/run/user/1000 systemctl --user restart neon-heart.service`);
    if (switchResult.code !== 0) throw new Error(`切换/重启失败：${switchResult.output}`);
    await waitHealth(remote, base);
    const versionUrl = new URL('VERSION', base);
    versionUrl.searchParams.set('ts', String(Date.now()));
    const served = await remote(`curl -sS -m 5 ${sh(versionUrl.href)}`);
    if (served.output.trim() !== VERSION) throw new Error(`重启后 /VERSION=${served.output.trim()}，期望 ${VERSION}`);
    console.log(`UPLOAD OK | version ${VERSION} | backup ${backup}`);
    return { backup, stage, sb, remote };
  } catch (error) {
    await remote(`rm -rf ${sh(stage)}`).catch(() => {});
    if (siteTouched) {
      console.error('\n上传阶段失败，自动回滚已切换的线上文件');
      try {
        await rollbackGo(backup, stage, remote, base);
      } catch (rollbackError) {
        const fatal = new Error(`上传失败且回滚失败：${rollbackError.message || rollbackError}`);
        fatal.exitCode = 3;
        throw fatal;
      }
    }
    throw Object.assign(error, { backup, stage, remote });
  }
}

async function uploadWithRetry(base, deps = {}) {
  // 只包 upload 阶段：drift/gate/accept 是本地或预览只读检查，重试没有意义。
  // uploadGo 失败时若已切换线上会先自动回滚；回滚成功才允许重试，回滚失败（exitCode=3）直接抛。
  const upload = deps.uploadGo || uploadGo;
  // 0.9.122：默认从 2 次提到 3 次。0.9.121 的 CI 与本地发布各有一次第 1 次上传失败，
  // 上传瞬时抖动（fetch failed / 502）用尽 2 次就会把整个 job 判红。
  // 0.9.141：默认再提到 5 次 + 指数退避（5/10/20/30 秒，约 65 秒窗口）。0.9.140 首轮 CI
  // 在 upload 连试 3 次 fetch failed 后中止，靠手工 rerun 才上线；3 次约 15 秒覆盖不了这种抖动。
  const attempts = retryInteger(deps.attempts ?? process.env.RELEASE_RETRY_ATTEMPTS, 5, 1, 8);
  const delayMs = retryInteger(deps.delayMs ?? process.env.RELEASE_RETRY_DELAY_MS, 5000, 0, 60000);
  const log = deps.log || console.log;
  log(`RELEASE RETRY | upload v${VERSION} | attempts ${attempts} | base-delay ${delayMs}ms`);
  return withReleaseRetry(() => upload(base), {
    attempts,
    delayMs,
    label: `upload v${VERSION}`,
    log: deps.log,
    sleep: deps.sleep,
  });
}

function backupName(file) {
  return path.posix.basename(String(file || ''));
}

async function readTopBackups(remote, limit = 5) {
  // 只读：ls + tar -xOf 读取包内 VERSION + stat 读取大小/时间；不解包、不下载、不写任何文件。
  // 输出格式：完整路径|版本|北京时间|字节数。文件名不含空格，但仍按行读取，避免特殊字符被拆分。
  const cmd = `cd ${sh(`${REMOTE}/data`)} && ls -1t site-backup-before-v*.tgz 2>/dev/null | head -${limit} | while IFS= read -r f; do v=$(tar -xOf "$f" ./VERSION 2>/dev/null || tar -xOf "$f" VERSION 2>/dev/null || true); v=$(printf '%s' "$v" | tr -d '\\r\\n'); b=$(stat -c '%s' "$f" 2>/dev/null || echo '?'); t=$(TZ=Asia/Shanghai date -d "@$(stat -c '%Y' "$f")" '+%Y-%m-%d %H:%M:%S' 2>/dev/null || echo '?'); printf '%s|%s|%s|%s\\n' "$f" "\${v:-none}" "$t" "$b"; done`;
  const result = await remote(cmd);
  return result.output.split('\n')
    .map(line => line.trim())
    .filter(Boolean)
    .map(line => {
      const [file, version, time, bytes] = line.split('|');
      // 补全为绝对路径：后续 findRollbackBackup/rollbackGo 可能在非备份目录执行。
      const absolute = path.posix.join(`${REMOTE}/data`, file);
      return { file: absolute, name: backupName(file), version: version || '?', time: time || '?', bytes: bytes || '?' };
    });
}

async function probeBackupVersion(file, remote) {
  // 只读：从 tar 包流式读取 VERSION，不落盘。
  const probe = await remote(`tar -xOf ${sh(file)} ./VERSION 2>/dev/null || tar -xOf ${sh(file)} VERSION 2>/dev/null || true`);
  return probe.output.trim() || '?';
}

async function scanRollbackBackups(target, remote) {
  // 按修改时间从新到旧列出备份；先取前 5 份完整元数据，再继续向后找第一份 VERSION=target。
  // 只读：不下载、不移动、不解压到站点目录；真正恢复由 rollbackGo 执行。
  const count = await remote(`cd ${sh(`${REMOTE}/data`)} && ls -1 site-backup-before-v*.tgz 2>/dev/null | wc -l`);
  const total = Number(count.output.trim()) || 0;
  const listed = await remote(`cd ${sh(`${REMOTE}/data`)} && ls -1t site-backup-before-v*.tgz 2>/dev/null | head -60`);
  const candidates = listed.output.split('\n').map(line => line.trim()).filter(Boolean);
  const top = await readTopBackups(remote, 5);
  console.log(`ROLLBACK SCAN | backups ${total} | scanned ${candidates.length} | target ${target}`);

  let pick = top.find(item => item.version === target) || null;
  let pickIndex = pick ? top.findIndex(item => item.file === pick.file) : -1;
  let checked = top.length;
  if (!pick && candidates.length > top.length) {
    for (let i = top.length; i < candidates.length; i += 1) {
      const file = path.posix.join(`${REMOTE}/data`, candidates[i]);
      const version = await probeBackupVersion(file, remote);
      checked = i + 1;
      if (version === target) {
        pick = { file, name: backupName(file), version, time: '?', bytes: '?' };
        pickIndex = i;
        break;
      }
    }
  }
  for (let i = 0; i < top.length; i += 1) {
    const item = top[i];
    console.log(`ROLLBACK TOP | ${i + 1} | ${item.name} | version ${item.version} | time ${item.time} | bytes ${item.bytes}`);
  }
  if (pick) {
    const reason = pickIndex === 0 ? 'newest-and-version-match' : `newest-match-after-${pickIndex}-newer-nonmatching`;
    pick.reason = reason;
    console.log(`ROLLBACK PICK | ${pick.name} | version ${pick.version} | reason ${reason} | checked ${checked}/${candidates.length}`);
  } else {
    console.log(`ROLLBACK PICK | none | reason no-version-match | checked ${checked}/${candidates.length}`);
  }
  return { total, candidates, top, pick, checked };
}

async function findRollbackBackup(target, remote) {
  const scan = await scanRollbackBackups(target, remote);
  if (!scan.pick) throw new Error(`找不到 VERSION=${target} 的远程站点备份（扫描 ${scan.candidates.length} 份）`);
  const stat = await remote(`stat -c 'bytes=%s' ${sh(scan.pick.file)}`);
  console.log(`ROLLBACK BACKUP | ${scan.pick.file} | ${stat.output}`);
  return scan.pick.file;
}

async function previewRollbackReplace(pick, remote) {
  // 只读预演：列出将被移入 .rollback-old-<ts>/ 的入口文件，以及备份包条目数。
  // 不 mkdir、不 mv、不解包、不重启。
  const cmd = `cd ${REMOTE} && for f in index.html sw.js style.css bundle*.js; do if [ -e "$f" ]; then printf '%s|%s\\n' "$f" "$(stat -c '%s' "$f")"; fi; done`;
  const moves = await remote(cmd);
  if (moves.code !== 0) throw new Error(`读取入口文件失败：${moves.output}`);
  const rows = moves.output.split('\n').filter(Boolean);
  console.log(`ROLLBACK STASH PLAN | dir ${REMOTE}/.rollback-old-<ts> | files ${rows.length}`);
  for (const row of rows) {
    const [file, bytes] = row.split('|');
    console.log(`ROLLBACK MOVE | ${file} | ${bytes} B`);
  }
  if (!rows.length) console.log('ROLLBACK MOVE | none');
  const entries = await remote(`tar -tzf ${sh(pick.file)} | wc -l`);
  console.log(`ROLLBACK TAR PLAN | ${pick.name} | entries ${entries.output.trim()}`);
  console.log(`ROLLBACK TAR PLAN | version ${pick.version} | single bundle entry required after extraction（legacy bundle.js 或 index.html 引用的 bundle.<hash>.js）`);
}

async function rollbackDry(target, base) {
  // dry 也连 Instabox，但只做 ls/stat/tar -xOf 只读扫描，目的：让操作者看到 dry 会选哪份备份。
  // 不下载、不写线上、不重启、不移动/修改备份；恢复动作只在 --go + --apply 路径里发生。
  console.log(`ROLLBACK DRYRUN START | target ${target} | base ${base}`);
  const sb = await connectSandbox();
  const remote = makeRemote(sb);
  const scan = await scanRollbackBackups(target, remote);
  if (!scan.pick) {
    console.log(`DRYRUN SHOW | listed ${scan.total} | pick none | zero-side-effect y`);
    process.exitCode = 3;
    return '';
  }
  console.log(`DRYRUN SHOW | listed ${scan.total} | pick ${scan.pick.name} | zero-side-effect y`);
  await previewRollbackReplace(scan.pick, remote);
  return scan.pick.name;
}

async function rollbackApply(target, base, opts = {}) {
  // force=true：应急回滚，跳过“回滚前 health 必须 200”的预检。
  // 适用场景：发布把应用弄坏到 /api/health 404/500，但备份和 /VERSION 仍可操作。
  // 注意：恢复后仍会由 rollbackGo 重启服务并等待健康/版本，不是“跳过所有校验”。
  const force = Boolean(opts.force);
  const connect = opts.connectSandbox || connectSandbox;
  const makeRemoteFn = opts.makeRemote || makeRemote;
  const findBackup = opts.findRollbackBackup || findRollbackBackup;
  const go = opts.rollbackGo || rollbackGo;

  console.log(`ROLLBACK START | target ${target} | base ${base} | force ${force ? 'y' : 'n'}`);
  const sb = await connect();
  const remote = makeRemoteFn(sb);
  if (force) {
    console.log('ROLLBACK FORCE | 跳过回滚前 health 200 预检（操作者显式覆盖）');
  } else {
    const preflight = await remote(`curl -sS -o /dev/null -w '%{http_code}' ${sh(new URL('api/health', base).href)} || true`);
    if (!/\b200\b/.test(preflight.output)) throw new Error(`回滚前探活不是 200（${preflight.output || preflight.code}）`);
  }
  const backup = await findBackup(target, remote);
  const served = await go(backup, '', remote, base, { force });
  if (served !== target) throw new Error(`回滚后 /VERSION=${served}，期望 ${target}`);
  console.log(`ROLLBACK SWITCH OK | served ${served} | backup ${backup}${force ? ' | forced y' : ''}`);
  return served;
}

function rollbackRestoreCommand(backup, stage, remoteRoot = REMOTE) {
  // 独立构造函数，便于本地负例测试直接执行同一段 shell，不再复制一份逻辑。
  // 入口兼容两代产物：0.9.62 的根 bundle.js；0.9.78+ 的 bundle.<sha8>.js（index.html 必须引用它）。
  // 先全部移入证据目录，再解包；入口不唯一或 index 不引用时回退旧入口并 exit 1。
  return `cd ${sh(remoteRoot)} && set -e; TS=$(date +%Y%m%d-%H%M%S); STASH=".rollback-old-$TS"; tar -tzf ${sh(backup)} >/dev/null; mkdir -p "$STASH"; moved=0; for f in index.html sw.js style.css bundle*.js; do if [ -e "$f" ]; then mv -- "$f" "$STASH/"; moved=$((moved+1)); fi; done; echo "ROLLBACK STASH | $STASH | moved $moved"; if tar xzf ${sh(backup)}; then count=$(find . -maxdepth 1 -type f -name 'bundle*.js' | wc -l | tr -d ' '); entry=$(grep -oE 'bundle[^\"'"'"' <>]*\.js' index.html 2>/dev/null | head -n 1); single=$(find . -maxdepth 1 -type f -name 'bundle*.js' | head -n 1 | sed 's#^[.]/##'); if { [ -n "$entry" ] && [ -f "$entry" ]; } || { [ -z "$entry" ] && [ "$count" -eq 1 ] && [ -n "$single" ]; }; then echo "ROLLBACK ENTRY | $entry referenced y | bundle-files $count"; ${stage ? `rm -rf ${sh(stage)}; ` : ''}XDG_RUNTIME_DIR=/run/user/1000 systemctl --user restart neon-heart.service; else for f in "$STASH"/*; do if [ -e "$f" ]; then mv -- "$f" .; fi; done; echo "ROLLBACK ENTRY | bundle entry invalid (count=$count entry=$entry); restored old" >&2; exit 1; fi; else for f in "$STASH"/*; do if [ -e "$f" ]; then mv -- "$f" .; fi; done; echo "ROLLBACK TAR | failed; restored old" >&2; exit 1; fi`;
}

async function rollbackGo(backup, stage, remote, base, opts = {}) {
  if (!backup) throw new Error('没有可用的远程备份，无法回滚');
  console.log(`ROLLBACK | 从 ${backup} 恢复`);
  // 先把入口文件移入证据目录，避免 0.9.87 的 bundle.<hash>.js 残留；
  // 若解包/唯一入口检查失败，把旧入口移回，避免把站点留在半坏状态。
  const restoreCmd = rollbackRestoreCommand(backup, stage);
  const restore = await remote(restoreCmd);
  if (restore.output) console.log(restore.output);
  if (restore.code !== 0) throw new Error(`回滚恢复/重启失败：${restore.output}`);
  const wait = opts.waitHealth || waitHealth;
  let health = 'ok';
  try {
    // --force 是应急路径：恢复后仍尽量等健康，但健康超时不再把“已经恢复”误报成失败；
    // 真正的成功与否由下面的 /VERSION 断言决定。
    await wait(remote, base, opts.force ? 15000 : 45000);
  } catch (error) {
    if (!opts.force) throw error;
    health = 'warn';
    console.log(`ROLLBACK HEALTH WARN | ${error.message || error} | force y | 继续验 /VERSION`);
  }
  const versionUrl = new URL('VERSION', base);
  versionUrl.searchParams.set('ts', String(Date.now()));
  const served = await remote(`curl -sS -m 5 ${sh(versionUrl.href)}`);
  console.log(`ROLLBACK OK | served ${served.output.trim()} | backup ${backup} | health ${health}`);
  return served.output.trim();
}

function smoke(base, options = {}) {
  const args = [path.join(ROOT, 'scripts/online-smoke.sh'), '--base', base, '--slow'];
  for (const prefix of options.allowPaths || []) args.push('--allow-path', prefix);
  const result = spawnSync('bash', args, {
    cwd: ROOT,
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
  });
  if (result.stdout) process.stdout.write(result.stdout);
  if (result.stderr) process.stderr.write(result.stderr);
  if (result.error) throw new Error(`online-smoke 启动失败：${result.error.message}`);
  const output = clean(result.stdout);
  const match = output.match(/ONLINE SMOKE \| ver (\S+) \| steps (\d+)\/(\d+) \| sw-switch (\S+) \| fail (\d+)/);
  if (result.status !== 0 || !match || match[2] !== '5') {
    const err = new Error(`online-smoke 未通过（exit ${result.status}）：${match ? match[0] : '输出无最终行'}`);
    err.smokeOutput = output;   // v0.9.211：把完整输出带出去，供上层判「网络类瞬时失败」
    err.smokeExit = result.status;
    throw err;
  }
  return { version: match[1], steps: `${match[2]}/${match[3]}`, swSwitch: match[4] };
}


// v0.9.210：正式站刚上传完，从本机（走代理）访问经常还要冷启动几秒到几十秒。
// 原来的第 5 步立刻跑 chromium，实测两次都是 `net::ERR_TIMED_OUT` → 判冒烟失败 → 自动回滚，
// 而 45 秒后手测同样的 URL 连续三次 200。发布失败是假阳性，代价却是整次回滚重来。
// 这里先在本机侧探活到 200 再冒烟；冒烟若仍因超时失败，退避 10 秒重试一次（只对超时重试，
// 真实功能失败不重试，避免掩盖缺陷）。
function waitSiteReady(base, timeoutMs = 120000) {
  const deadline = Date.now() + timeoutMs;
  let attempts = 0;
  let last = '';
  while (Date.now() < deadline) {
    attempts++;
    const started = Date.now();
    const r = spawnSync('curl', ['-sS', '-o', '/dev/null', '-m', '8', '-w', '%{http_code}', base], {
      encoding: 'utf8',
      env: process.env,
    });
    last = (r.stdout || '').trim() || String(r.status);
    if (last === '200') {
      console.log(`WARMUP OK | attempts ${attempts} | ${Date.now() - started}ms | ${base}`);
      return true;
    }
    sleep(1500);
  }
  console.log(`WARMUP TIMEOUT | attempts ${attempts} | last ${last} | ${base}`);
  return false;
}

function sleep(ms) {
  const arr = new Int32Array(new SharedArrayBuffer(4));
  Atomics.wait(arr, 0, 0, ms);
}

function postcheck(base) {
  // v0.9.197：把 tools/release-postcheck.mjs 接进发布链第 6 步——冒烟只证明页面能点，
  // 这里补一层“产物真的是这一版”的证据：VERSION / health.json 版本与 commit、index 引用的
  // bundle 能 200 取到且体积正常、index 的 ?v= 等于目标版本。
  //
  // v0.9.225：整轮 postcheck 因为「取不到 health.json」被判死的代价太大——0.9.224 就是这样：
  // 冒烟 5/5 通过、产物完全没问题，只因 /health.json 那十几秒取不到，链路中止并自动回滚。
  // 现在：**只对网络类失败**整轮重试（最多 3 次，间隔 20 秒）；版本不一致、commit 缺失这类
  // 真实问题仍然第一次就失败，避免用重试掩盖缺陷。
  const MAX_TRIES = 3;
  const RETRY_GAP_MS = 20000;
  let lastError = null;
  for (let attempt = 1; attempt <= MAX_TRIES; attempt += 1) {
    if (attempt > 1) {
      console.log(`POSTCHECK RETRY | 第 ${attempt}/${MAX_TRIES} 次（上一轮属网络类失败，等 ${RETRY_GAP_MS / 1000}s 再试）`);
      sleep(RETRY_GAP_MS);
    }
    const result = runNode('tools/release-postcheck.mjs', ['--base', base, '--expect', VERSION], { allowFail: true });
    const line = result.stdout.split('\n').reverse().find(item => item.includes('POSTCHECK |'));
    const match = line && line.match(/POSTCHECK \| ver (\S+) \| health (\S+) \| smoke \S+ \| fail (\d+) \| verdict (\S+)/);
    const passed = result.status === 0 && match && match[3] === '0' && match[4] === 'pass';
    if (passed) return { version: match[1], health: match[2] };
    lastError = `release-postcheck 未通过（exit ${result.status}）：${line || '输出无 POSTCHECK 行'}`;
    // 只有「取不到 / 可解析失败 / 超时 / 连接类」才值得重试
    const transient = /取不到|可解析|timeout|ETIMEDOUT|ECONN|ENOTFOUND|EAI_AGAIN|socket hang up/i.test(`${result.stdout}${result.stderr}`);
    if (!transient) break;
  }
  throw new Error(lastError);
}

async function main() {
  let options;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (error) {
    die(error.message || String(error));
  }

  if (options.rollback && options.apply) {
    try {
      await rollbackApply(options.rollback, options.base, { force: options.force });
    } catch (error) {
      die(`回滚失败：${error.message || error}`, 3);
    }
    return;
  }

  if (options.rollback) {
    // 正式站 dry：只读扫描远程备份，打印前 5 份与落点；不下载、不写线上、不动备份。
    const pkg = path.join(ROOT, 'release', options.rollback, 'site.tar.gz');
    const pkgInfo = fs.existsSync(pkg) ? `${path.relative(ROOT, pkg)} (${fs.statSync(pkg).size} B)` : 'none';
    console.log(`ROLLBACK PLAN | version ${options.rollback} | source ${REMOTE}/data/site-backup-before-v*.tgz | select VERSION=${options.rollback} | target ${options.base}`);
    console.log(`ROLLBACK STEPS | scan backups → tar restore → restart neon-heart.service → wait health → GET /VERSION | eta 53s | touches-online n`);
    console.log(`ROLLBACK REF | local ${pkgInfo}（仅参照，真回滚用远程备份）`);
    await rollbackDry(options.rollback, options.base);
    return;
  }

  const mode = options.go ? 'GO（真实发布）' : 'DRYRUN（只读预演）';
  console.log(`RELEASE CHAIN | mode ${mode} | target ${options.base} | preview ${options.preview} | ready ${VERSION}`);

  let passed = 0;
  let backup = '';
  let stage = '';
  let remote = null;
  let uploaded = false;
  let lastStepDone = false;

  const runStep = async (index, name, fn) => {
    step(index, name);
    const result = await fn();
    passed += 1;
    console.log(`  ✓ ${name} OK`);
    return result;
  };

  try {
    await runStep(1, 'drift 版本漂移闸门', async () => driftGate(options.preview, options.base));
    await runStep(2, 'gate 本地发布门禁', async () => gate());
    await runStep(3, 'accept 预览候选验收', async () => accept(options.preview));

    await runStep(4, 'upload 正式站上传', async () => {
      if (!options.go) {
        uploadPlan(options.base);
        return;
      }
      const upload = await uploadWithRetry(options.base);
      backup = upload.backup;
      stage = upload.stage;
      remote = upload.remote;
      uploaded = true;
      return upload;
    });

    await runStep(5, 'smoke 正式站 UI 冒烟', async () => {
      const target = options.go ? options.base : options.preview;
      console.log(`  smoke target: ${target}${options.go ? '' : '（dry-run 用预览候选）'}`);
      if (options.go) waitSiteReady(target);
      // 预览是纯静态托管（GitHub Pages），页面自身 2.5 秒后的 /api/health 探测必然 404，
      // 以前会把它算成页面错误让 dry-run 永远停在 5/6；只对预览放行该路径，正式站仍严格。
      const runOnce = () => (options.go ? smoke(target) : smoke(target, { allowPaths: ['/api/health'] }));
      const TRANSIENT = /ERR_TIMED_OUT|ERR_CONNECTION|ERR_EMPTY_RESPONSE|stuck 1\/5 首页加载|steps 0\/5 首页加载/;
      // v0.9.211：Instabox 免费箱会冷却，实测同一 URL 连打 8 次：200/挂死交替（000 满 12 秒）。
      // 单次冒烟结果因此不能当发布门禁的判决，必须多轮退避；只对「网络类」失败重试，
      // 出现 HTTP 4xx/5xx 或 1/5 之后的功能失败一律直接 abort，不掩盖缺陷。
      const maxAttempts = options.go ? 5 : 1;
      let lastError = null;
      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        try {
          return runOnce();
        } catch (error) {
          lastError = error;
          const out = String(error && error.smokeOutput || error && error.message || '');
          const transient = options.go && TRANSIENT.test(out) && !/HTTP 4[0-9][0-9]|HTTP 5[0-9][0-9]/.test(out);
          if (!transient) throw error;
          if (attempt === maxAttempts) break;
          const waitMs = Math.min(60000, 15000 * attempt);
          console.log(`SMOKE RETRY | 第 ${attempt}/${maxAttempts} 次遇网络类失败，退避 ${Math.round(waitMs / 1000)}s 后重试`);
          sleep(waitMs);
          waitSiteReady(target, 60000);
        }
      }
      throw lastError;
    });

    await runStep(6, 'postcheck 发布后自检', async () => postcheck(options.go ? options.base : options.preview));

    await runStep(7, 'rollback 失败自动回滚', async () => {
      lastStepDone = true;
      if (!options.go) {
        console.log('ROLLBACK DRYRUN | armed y | 真实发布失败时从本次远程备份恢复');
        return;
      }
      if (!uploaded) {
        console.log('ROLLBACK | not-needed（未写线上）');
        return;
      }
      console.log('ROLLBACK | not-needed（冒烟通过，保留本次发布）');
    });
  } catch (error) {
    const message = formatReleaseError(error);
    console.error(`\n✗ RELEASE CHAIN ABORT | ${message}`);
    if (options.go && error.exitCode === 3) process.exit(3);
    if (options.go && !lastStepDone && (uploaded || backup || remote)) {
      try {
        step(7, 'rollback 失败自动回滚');
        await rollbackGo(backup, stage, remote, options.base);
        passed += 1;
        console.log('  ✓ rollback OK');
      } catch (rollbackError) {
        console.error(`\n✗ ROLLBACK FAILED，需要人工介入：${rollbackError.message || rollbackError}`);
        process.exit(3);
      }
    }
    console.log(`\nRELEASE CHAIN | steps ${passed}/${STEP_TOTAL} | dryrun ${options.go ? 'no' : 'fail'} | abort-on-fail y | rollback-auto y | blocked ${VERSION}`);
    process.exit(1);
  }

  console.log(`\nRELEASE CHAIN | steps ${passed} | dryrun ${options.go ? 'no' : 'ok'} | abort-on-fail y | rollback-auto y | ready ${VERSION}`);
}

const IS_MAIN = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (IS_MAIN) main().catch(error => die(error.stack || error.message || String(error)));

export {
  rollbackRestoreCommand,
  uploadGo,
  uploadWithRetry,
  withReleaseRetry,
  isRetryableReleaseError,
  formatReleaseError,
  rollbackApply,
  rollbackGo,
  smoke,
};
