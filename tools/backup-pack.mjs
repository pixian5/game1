#!/usr/bin/env node
/* ===== release:backup:pack =====
 * 把除保留包外的全部候选备份打成不压缩 tar，并生成逐份 SHA-256 清单。
 * 只创建 archive + manifest，不删除任何备份。
 *
 * 用法：
 *   npm run release:backup:pack
 *   npm run release:backup:pack -- --wait
 *   npm run release:backup:pack -- --archive backup-archive-20261206.tar
 *   npm run release:backup:pack -- --expect-members 50 --expect-bytes 54507492
 *   npm run release:backup:pack -- --self-test
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA = '/data/neon-heart/data';
const BOX = process.env.INSTABOX_BOX || 'm_agqxoy6u363jxgfufg2onqxbm4';
const SDK_PATH = process.env.INSTABOX_SDK || '/home/user/instabox-cli/node_modules/@insforge/instabox-sdk';
const HEARTBEAT_MS = 5 * 60 * 1000;
const WAKE_TZ = 'Asia/Shanghai';

function sh(value) {
  return `'${String(value).replace(/'/g, `'\\''`)}'`;
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function parseArgs(argv) {
  let archive = 'backup-archive-20261206.tar';
  let expectMembers = '0';
  let expectBytes = '0';
  let wait = false;
  let selfTest = false;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--archive') archive = argv[++i] || '';
    else if (arg.startsWith('--archive=')) archive = arg.slice('--archive='.length);
    else if (arg === '--expect-members') expectMembers = argv[++i] || '0';
    else if (arg.startsWith('--expect-members=')) expectMembers = arg.slice('--expect-members='.length);
    else if (arg === '--expect-bytes') expectBytes = argv[++i] || '0';
    else if (arg.startsWith('--expect-bytes=')) expectBytes = arg.slice('--expect-bytes='.length);
    else if (arg === '--wait') wait = true;
    else if (arg === '--self-test') selfTest = true;
    else if (arg === '--help' || arg === '-h') {
      console.log('用法：npm run release:backup:pack [-- --wait] [-- --archive <文件名>] [--expect-members <n>] [--expect-bytes <n>]');
      console.log('默认打包 backup-archive-20261206.tar，固定包默认校验 50 份 / 54,507,492 B；只新增，不删除。');
      console.log('--wait：遇到 Instabox machine_cooldown 时解析可唤醒时间，轮询到点后自动继续；每 5 分钟打一行心跳。');
      console.log('--self-test：用构造的 409 响应验证解析与等待逻辑，不连真箱子。');
      process.exit(0);
    } else {
      throw new Error(`未知参数：${arg}`);
    }
  }
  if (!/^backup-archive-\d{8}\.tar$/.test(archive)) throw new Error(`archive 名不符合 backup-archive-YYYYMMDD.tar：${archive}`);
  if (!/^\d+$/.test(expectMembers) || !/^\d+$/.test(expectBytes)) throw new Error('expect 参数必须是非负整数');
  return { archive, expectMembers, expectBytes, wait, selfTest };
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

function asObject(value) {
  return value && typeof value === 'object' ? value : null;
}

function collectErrorLayers(error) {
  const layers = [];
  const push = value => {
    const obj = asObject(value);
    if (obj && !layers.includes(obj)) layers.push(obj);
  };
  push(error);
  push(error?.body);
  push(error?.body?.error);
  push(error?.response);
  push(error?.response?.body);
  push(error?.response?.body?.error);
  push(error?.data);
  push(error?.data?.error);
  push(error?.cause);
  push(error?.cause?.response);
  push(error?.cause?.response?.body);
  return layers;
}

function parseDateValue(value, nowMs) {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  if (typeof value === 'number' && Number.isFinite(value)) {
    // 时间字段按 Unix 秒/毫秒兼容；retry 秒数走单独的 parseRetrySeconds。
    const ms = value > 1e12 ? value : value * 1000;
    const date = new Date(ms);
    return Number.isNaN(date.getTime()) ? null : date;
  }
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (!text) return null;
  if (/^\d+(?:\.\d+)?$/.test(text)) return parseDateValue(Number(text), nowMs);
  const parsed = Date.parse(text);
  return Number.isNaN(parsed) ? null : new Date(parsed);
}

function parseRetrySeconds(value, nowMs) {
  if (typeof value === 'number' && Number.isFinite(value)) return new Date(nowMs + value * 1000);
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (/^\d+(?:\.\d+)?$/.test(text)) return new Date(nowMs + Number(text) * 1000);
  const seconds = text.match(/^(\d+(?:\.\d+)?)\s*(?:s|sec|secs|seconds?)$/i);
  if (seconds) return new Date(nowMs + Number(seconds[1]) * 1000);
  const date = Date.parse(text);
  return Number.isNaN(date) ? null : new Date(date);
}

function findWakeAt(error, nowMs) {
  const layers = collectErrorLayers(error);
  for (const layer of layers) {
    for (const key of ['wakeAt', 'wake_at', 'wakeTime', 'wake_time', 'resumeAt', 'resume_at', 'availableAt', 'available_at', 'retryAt', 'retry_at', 'retryAfterDate']) {
      const date = parseDateValue(layer[key], nowMs);
      if (date) return date;
    }
    for (const key of ['retryAfterSeconds', 'retry_after_seconds', 'retryAfter']) {
      const date = parseRetrySeconds(layer[key], nowMs);
      if (date) return date;
    }
    const retryAfter = layer.retry_after;
    if (retryAfter !== undefined) {
      const date = parseRetrySeconds(retryAfter, nowMs);
      if (date) return date;
    }
    const headers = asObject(layer.headers);
    const rawRetry = headers?.get?.('retry-after') ?? headers?.['retry-after'] ?? headers?.['Retry-After'];
    if (rawRetry !== undefined) {
      const date = parseRetrySeconds(rawRetry, nowMs);
      if (date) return date;
    }
  }

  const message = String(error?.message || error?.body?.error?.message || '');
  const iso = message.match(/(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2}))/);
  if (iso) {
    const parsed = Date.parse(iso[1]);
    if (!Number.isNaN(parsed)) return new Date(parsed);
  }
  const retryInMessage = message.match(/retry(?:\s+after)?[^0-9]{0,24}(\d{2,6})\s*(?:s|sec|secs|seconds?)/i);
  if (retryInMessage) return new Date(nowMs + Number(retryInMessage[1]) * 1000);
  return null;
}

function parseCooldown(error, nowMs = Date.now()) {
  const status = Number(error?.status || error?.statusCode || error?.response?.status || 0);
  const code = String(
    error?.code ||
    error?.body?.error?.code ||
    error?.response?.body?.error?.code ||
    error?.data?.error?.code ||
    '',
  );
  const message = String(error?.message || error?.body?.error?.message || '');
  const isCooldown = status === 409 || /machine_cooldown/i.test(code) || /machine_cooldown|free plan is cooling|can wake again/i.test(message);
  if (!isCooldown) return { isCooldown: false, status, code, wakeAt: null };
  return {
    isCooldown: true,
    status: status || 409,
    code: code || 'machine_cooldown',
    wakeAt: findWakeAt(error, nowMs),
  };
}

const WAKE_FORMAT = new Intl.DateTimeFormat('en-GB', {
  timeZone: WAKE_TZ,
  hour12: false,
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
});

function formatWake(date) {
  return date instanceof Date && !Number.isNaN(date.getTime()) ? WAKE_FORMAT.format(date) : '--:--:--';
}

function formatRemain(ms) {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  if (hours > 0) return `${hours}h${String(minutes).padStart(2, '0')}m`;
  return `${minutes}m${String(seconds).padStart(2, '0')}s`;
}

async function waitForWake(wakeAt, opts = {}, deps = {}) {
  const now = deps.now || Date.now;
  const sleepFn = deps.sleep || sleep;
  const log = deps.log || console.log;
  const heartbeatMs = opts.heartbeatMs || HEARTBEAT_MS;
  const target = wakeAt.getTime();
  const label = formatWake(wakeAt);
  log(`PACK WAIT | wake ${label} | remain ${formatRemain(target - now())} | state cooldown | wait-flag y`);
  while (now() < target) {
    const remaining = target - now();
    await sleepFn(Math.min(heartbeatMs, remaining));
    const left = target - now();
    if (left > 0) log(`PACK WAIT | wake ${label} | remain ${formatRemain(left)} | state cooldown`);
  }
  log(`PACK WAKE | wake ${label} | retry now`);
}

function loadScript() {
  return fs.readFileSync(path.join(ROOT, 'scripts/backup-pack.sh'), 'utf8');
}

async function runPackOnce(opts, apiKey) {
  const { Sandbox } = createRequire(import.meta.url)(SDK_PATH);
  const sb = await Sandbox.connect(BOX, { apiKey });
  const command = `bash -s -- ${sh(DATA)} ${sh(opts.archive)} ${sh(opts.expectMembers)} ${sh(opts.expectBytes)}`;
  const result = await sb.commands.run(command, { timeoutMs: 600000, stdin: loadScript() });
  if (result.stdout) console.log(result.stdout.trim());
  if (result.stderr) console.error(result.stderr.trim());
}

async function runPackWithWait(opts, apiKey, deps = {}) {
  const runOnce = deps.runOnce || (o => runPackOnce(o, apiKey));
  const waitFn = deps.waitForWake || waitForWake;
  const log = deps.log || console.log;
  let wakeAttempts = 0;
  for (;;) {
    try {
      await runOnce(opts);
      return;
    } catch (error) {
      const cooldown = parseCooldown(error);
      if (!cooldown.isCooldown) throw error;
      log(`PACK COOLDOWN | status ${cooldown.status} | code ${cooldown.code} | wake ${formatWake(cooldown.wakeAt)} | wait-flag ${opts.wait ? 'y' : 'n'}`);
      if (!opts.wait) {
        throw new Error(`Instabox 冷却中；加 --wait 可在 ${formatWake(cooldown.wakeAt)} 自动重试`);
      }
      if (!cooldown.wakeAt) {
        throw new Error('Instabox 冷却中，但响应里没解析到可唤醒时间；请稍后重试或人工确认');
      }
      if (wakeAttempts >= 12) throw new Error('连续 12 次等到唤醒时间仍被冷却，停止等待');
      wakeAttempts += 1;
      await waitFn(cooldown.wakeAt, opts, deps.waitDeps || {});
    }
  }
}

async function runSelfTest() {
  const base = Date.parse('2026-12-06T11:16:42Z');
  const fakeMessage = Object.assign(
    new Error('this sandbox has been on a while without much activity, so the free plan is cooling it down for a bit; it can wake again at 2026-12-06T12:24:44Z'),
    { status: 409, code: 'machine_cooldown' },
  );
  const fakeBody = {
    status: 409,
    code: 'machine_cooldown',
    body: { error: { code: 'machine_cooldown', retryAfterSeconds: 4082 } },
  };
  const fakeHeader = {
    status: 409,
    code: 'machine_cooldown',
    headers: { 'retry-after': '4082' },
  };
  const fakeRetryAfter = {
    status: 409,
    code: 'machine_cooldown',
    retry_after: '4082',
  };
  const normal = { status: 500, message: 'boom' };

  const parsedMessage = parseCooldown(fakeMessage, base);
  const parsedBody = parseCooldown(fakeBody, base);
  const parsedHeader = parseCooldown(fakeHeader, base);
  const parsedRetryAfter = parseCooldown(fakeRetryAfter, base);
  const parsedNormal = parseCooldown(normal, base);
  const opts = parseArgs(['--wait', '--self-test']);

  const parseOk =
    parsedMessage.isCooldown &&
    parsedMessage.wakeAt?.toISOString() === '2026-12-06T12:24:44.000Z' &&
    parsedBody.isCooldown &&
    parsedBody.wakeAt?.toISOString() === '2026-12-06T12:24:44.000Z' &&
    parsedHeader.isCooldown &&
    parsedHeader.wakeAt?.toISOString() === '2026-12-06T12:24:44.000Z' &&
    parsedRetryAfter.isCooldown &&
    parsedRetryAfter.wakeAt?.toISOString() === '2026-12-06T12:24:44.000Z' &&
    !parsedNormal.isCooldown;

  let clock = base;
  const sleepCalls = [];
  const waitLogs = [];
  const wake = new Date(base + 12 * 60 * 1000);
  await waitForWake(
    wake,
    { heartbeatMs: HEARTBEAT_MS },
    {
      now: () => clock,
      sleep: async ms => {
        sleepCalls.push(ms);
        clock += ms;
      },
      log: line => waitLogs.push(line),
    },
  );
  const waitOk =
    sleepCalls.length === 3 &&
    sleepCalls[0] === HEARTBEAT_MS &&
    sleepCalls[1] === HEARTBEAT_MS &&
    sleepCalls[2] === 2 * 60 * 1000 &&
    waitLogs.length === 4 &&
    waitLogs[0].includes('remain 12m00s') &&
    waitLogs[1].includes('remain 7m00s') &&
    waitLogs[2].includes('remain 2m00s') &&
    waitLogs[3].startsWith('PACK WAKE');

  let runCalls = 0;
  let waitCalls = 0;
  await runPackWithWait(
    { ...opts, wait: true },
    'fake-api-key',
    {
      runOnce: async () => {
        runCalls += 1;
        if (runCalls === 1) throw fakeMessage;
      },
      waitForWake: async () => {
        waitCalls += 1;
      },
      log: () => {},
    },
  );
  const retryOk = runCalls === 2 && waitCalls === 1;

  const fakeOk = parseOk && waitOk && retryOk;
  console.log(`PACK HARDEN | cooldown-parse ${parseOk ? 'y' : 'n'} | wait-flag ${opts.wait ? 'y' : 'n'} | fake-409 ${fakeOk ? 'pass' : 'fail'} | wake ${formatWake(parsedMessage.wakeAt)}`);
  if (!fakeOk) {
    console.error(`SELFTEST DETAIL | msg ${parsedMessage.wakeAt?.toISOString() || 'none'} | body ${parsedBody.wakeAt?.toISOString() || 'none'} | hdr ${parsedHeader.wakeAt?.toISOString() || 'none'} | retry_after ${parsedRetryAfter.wakeAt?.toISOString() || 'none'} | normal ${parsedNormal.isCooldown} | wait ${waitOk ? 'y' : 'n'} | retry ${retryOk ? 'y' : 'n'} | sleeps ${sleepCalls.join(',')} | logs ${waitLogs.length}`);
    process.exitCode = 2;
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.selfTest) {
    await runSelfTest();
    return;
  }
  const apiKey = resolveApiKey();
  if (!apiKey) throw new Error('缺少 INSTABOX_API_KEY（也不在本机辅助脚本里）');
  await runPackWithWait(opts, apiKey);
}

main().catch(error => {
  console.error(`BACKUP PACK FAIL | ${error.message || error}`);
  process.exit(2);
});
