#!/usr/bin/env node
// Instabox 免费箱保活 + max-run 重置。
//
// 背景（2026-12-11 实测校正）：免费箱固定 30 分钟空闲暂停，但空闲暂停本身
// **没有冷却**，下一次公网请求会唤醒（最多等 45 秒）。真正会返回 409
// `machine_cooldown` 的是单次 run 达到 maxRunMinutes（初始 120，最高 480）。
// 旧版每 5 分钟执行一次远端命令，会把 run 一直顶到 8 小时上限，然后进入
// 5–135 分钟冷却，反而比空闲暂停更糟。
//
// 新策略：平时每 5 分钟 `cat VERSION` 保活；当本次 run 剩余不足 20 分钟时，
// 主动 pause + resume 一次重置 run 计时（实测约 2.5 秒），避免触发 max-run 冷却。
// 冷却窗口仍会记录；冷却期内只读状态、不再请求平台。
//
// 用法：
//   node scripts/instabox-keepalive.mjs --if-due   # 到点才执行（推荐）
//   node scripts/instabox-keepalive.mjs --wake     # 失败唤醒：只受冷却窗口限制
//   node scripts/instabox-keepalive.mjs --self-test
//   node scripts/instabox-keepalive.mjs --no-alert # 只探测，不发 Bark（测试用）
//   node scripts/instabox-keepalive.mjs --reset-now # 手动立即 pause+resume（维护用）
//
// 可用环境变量关闭重置：KEEPALIVE_RUN_RESET=0。
//
// 冷却首次出现发一次 Bark 告警，恢复后再发一次；同一冷却窗口不重复发。
//
// 退出码：0 成功/未到点；1 远端命令异常；2 配置或 SDK 异常；3 平台冷却中；
// 4 max-run 重置失败（pause/resume 异常）。

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BOX = process.env.INSTABOX_BOX || 'm_agqxoy6u363jxgfufg2onqxbm4';
const SDK_PATH = process.env.INSTABOX_SDK || '/home/user/instabox-cli/node_modules/@insforge/instabox-sdk';
const REMOTE_VERSION_FILE = process.env.REMOTE_VERSION_FILE || '/data/neon-heart/VERSION';
const STATE_FILE = process.env.INSTABOX_KEEPALIVE_STATE
  || path.join(ROOT, '.runtime/monitor/instabox-keepalive.state');
const INTERVAL = clampInteger(process.env.MONITOR_KEEPALIVE_INTERVAL, 300, 60, 3600);
const MIN_RETRY_SECONDS = 30;
const MAX_RETRY_SECONDS = 86400;
const NON_COOLDOWN_RETRY_SECONDS = 60;
// run 剩余时间低于该值就 pause+resume；免费箱 maxRunMinutes 初始 120，
// 取 20 分钟留出监控 5 分钟间隔和一次重试的余量。
const RESET_MARGIN_MIN = clampInteger(process.env.KEEPALIVE_RESET_MARGIN_MIN, 20, 5, 60);

// v0.9.143：maxRun 很大时 20 分钟窗口太窄。2026-12-12 实测 monitor 在 run 446m/480m 时被容器重建带走，
// 只差 14 分钟才进入重置窗口，只能人工 --reset-now，否则进 5–135 分钟冷却。
// 480 分钟档提前到剩 45 分钟（每 5 分钟一轮，有 9 次机会）；短档仍用 20 分钟，避免频繁 pause+resume。
function resetMargin(maxRun) {
  const n = Number(maxRun);
  if (!Number.isFinite(n) || n <= 0) return RESET_MARGIN_MIN;
  return n >= 360 ? Math.max(RESET_MARGIN_MIN, 45) : RESET_MARGIN_MIN;
}
const RUN_RESET_ENABLED = process.env.KEEPALIVE_RUN_RESET !== '0';
const LOCK_FILE = `${STATE_FILE}.lock`;
const LOCK_STALE_MS = 120000;

const args = new Set(process.argv.slice(2));
const SELF_TEST = args.has('--self-test');
const WAKE = args.has('--wake');
const QUIET = args.has('--quiet');
const RESET_NOW = args.has('--reset-now');
const NO_ALERT = args.has('--no-alert') || process.env.INSTABOX_KEEPALIVE_NO_ALERT === '1';

function clampInteger(value, fallback, min, max) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.floor(n)));
}

function iso(epochSeconds) {
  if (!epochSeconds) return 'none';
  return new Date(epochSeconds * 1000).toISOString().replace(/\.\d{3}Z$/, 'Z');
}

function short(text, max = 260) {
  return String(text || 'unknown').replace(/\s+/g, ' ').trim().slice(0, max);
}

function readState(file = STATE_FILE) {
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch (_) {
    return {};
  }
}

function writeState(state, file = STATE_FILE) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp.${process.pid}`;
  fs.writeFileSync(tmp, `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600 });
  fs.renameSync(tmp, file);
}

// 防止本地 5 分钟循环与 GitHub Actions 同时执行，导致重复 pause/resume。
// 锁超过 2 分钟视为崩溃残留，自动清理；正常一次执行远小于 2 分钟。
function acquireLock(file = LOCK_FILE) {
  try {
    const fd = fs.openSync(file, 'wx');
    fs.writeFileSync(fd, `${process.pid}\n`);
    fs.closeSync(fd);
    return true;
  } catch (error) {
    if (error?.code !== 'EEXIST') return false;
    try {
      const age = Date.now() - fs.statSync(file).mtimeMs;
      if (age > LOCK_STALE_MS) {
        fs.unlinkSync(file);
        return acquireLock(file);
      }
    } catch (_) {
      // 文件刚被释放时按未拿到锁处理，下一轮再试。
    }
    return false;
  }
}

function releaseLock(file = LOCK_FILE) {
  try {
    fs.unlinkSync(file);
  } catch (_) {
    // 已被其他进程清理时忽略。
  }
}

function runAgeMinutes(info, nowMs = Date.now()) {
  const raw = info?.machine?.runStartedAt;
  if (!raw) return null;
  const started = Date.parse(raw);
  if (!Number.isFinite(started)) return null;
  return (nowMs - started) / 60000;
}

// 根据机器返回的 runStartedAt / maxRunMinutes 判断是否该重置 run。
// maxRunMinutes 初始 120，活跃使用会增长到 240/480；剩余不足 margin 就重置。
function shouldResetRun(info, nowMs = Date.now(), margin = RESET_MARGIN_MIN) {
  const maxRun = Number(info?.machine?.maxRunMinutes);
  const age = runAgeMinutes(info, nowMs);
  if (!Number.isFinite(maxRun) || maxRun <= 0 || age === null) {
    return { reset: false, reason: 'unknown', age, maxRun };
  }
  const remaining = maxRun - age;
  if (remaining > margin) return { reset: false, reason: 'not-due', age, maxRun, remaining };
  return { reset: true, reason: 'near-max-run', age, maxRun, remaining };
}

async function pauseAndResume(sandbox) {
  const started = Date.now();
  await sandbox.pause();
  await new Promise((resolve) => setTimeout(resolve, 1200));
  let lastError = null;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      await sandbox.resume();
      return Date.now() - started;
    } catch (error) {
      lastError = error;
      if (attempt < 3) await new Promise((resolve) => setTimeout(resolve, attempt * 1500));
    }
  }
  throw lastError;
}

function isDue(state, now, interval = INTERVAL, wakeOnly = false) {
  const nextAllowedAt = Number(state.nextAllowedAt || 0);
  if (nextAllowedAt > now) return false;
  if (wakeOnly) return true;
  const lastAttemptAt = Number(state.lastAttemptAt || 0);
  return now >= lastAttemptAt + interval;
}

function nextDueLabel(state, now, interval = INTERVAL, wakeOnly = false) {
  const nextAllowedAt = Number(state.nextAllowedAt || 0);
  const lastAttemptAt = Number(state.lastAttemptAt || 0);
  const dueAt = wakeOnly ? nextAllowedAt : Math.max(nextAllowedAt, lastAttemptAt + interval);
  return `${Math.max(0, dueAt - now)}s`;
}

// 从 SDK 异常文本里解析 409 冷却窗口。支持：
// - JSON: {"code":"machine_cooldown","retryAfterSeconds":7189,...}
// - 文本: "can wake again at 2026-12-08T04:53:47Z"
// - 文本: "cooling down until 2026-12-08T04:53:47Z"
function parseCooldown(text, now = Math.floor(Date.now() / 1000)) {
  const raw = String(text || '');
  const lower = raw.toLowerCase();
  const looksCooling = /machine_cooldown|cooling down|can wake again|retryafterseconds|retry_after/.test(lower);
  let seconds = 0;
  for (const pattern of [
    /"retryAfterSeconds"\s*:\s*(\d+)/i,
    /"retry_after"\s*:\s*(\d+)/i,
    /"retryAfter"\s*:\s*(\d+)/i,
    /retry-after[^0-9]{0,20}(\d+)/i,
  ]) {
    const match = raw.match(pattern);
    if (match) {
      seconds = Number(match[1]) || 0;
      break;
    }
  }

  let until = 0;
  for (const pattern of [
    /can wake again at\s*([0-9T:.+\-Z]+)/i,
    /cooling down until\s*([0-9T:.+\-Z]+)/i,
    /"until"\s*:\s*"([0-9T:.+\-Z]+)"/i,
  ]) {
    const match = raw.match(pattern);
    if (!match) continue;
    const parsed = Date.parse(match[1]);
    if (Number.isFinite(parsed)) {
      until = Math.floor(parsed / 1000);
      break;
    }
  }

  if (!seconds && until > now) seconds = until - now;
  seconds = clampInteger(seconds, 0, 0, MAX_RETRY_SECONDS);
  if (!until && seconds > 0) until = now + seconds;
  if (!looksCooling && !until) return { cooldown: false, until: 0, seconds: 0 };
  if (!until || until <= now) {
    seconds = 60;
    until = now + seconds;
  }
  return { cooldown: true, until, seconds };
}

function errorText(error) {
  const cause = error?.cause || {};
  return [
    error?.message,
    error?.code,
    error?.stderr,
    cause.code,
    cause.message,
    error?.response?.data ? JSON.stringify(error.response.data) : '',
    error?.body ? JSON.stringify(error.body) : '',
  ].filter(Boolean).join(' | ');
}

// 与发布链、instabox-wake 保持同一套 key 解析顺序；只读取，不打印。
function resolveApiKey() {
  if (process.env.INSTABOX_API_KEY) return process.env.INSTABOX_API_KEY;
  for (const file of [
    path.join(ROOT, '.runtime/monitor.env'),
    '/home/user/instabox-run.js',
    '/home/user/.zcode/AGENTS.md',
  ]) {
    try {
      const text = fs.readFileSync(file, 'utf8');
      const named = text.match(/^\s*INSTABOX_API_KEY\s*=\s*["']?([^"'\s]+)/m);
      if (named) return named[1];
      const raw = text.match(/ibk_[A-Za-z0-9]+/);
      if (raw) return raw[0];
    } catch (_) {
      // 文件不存在时继续尝试下一个。
    }
  }
  return '';
}

function shellQuote(value) {
  return `'${String(value).replace(/'/g, `'\\''`)}'`;
}

// Bark 地址只从环境变量或本地 .runtime/monitor.env 读取，不写进仓库、不打印。
function resolveBarkUrl() {
  if (process.env.BARK_URL) return process.env.BARK_URL;
  try {
    const text = fs.readFileSync(path.join(ROOT, '.runtime/monitor.env'), 'utf8');
    const match = text.match(/^\s*BARK_URL\s*=\s*(.+)$/m);
    if (match) return match[1].trim().replace(/^["']|["']$/g, '');
  } catch (_) {
    // 没有本地配置时保持静默。
  }
  return '';
}

function beijingTime(epochSeconds) {
  return new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).format(new Date(epochSeconds * 1000));
}

async function sendBark(title, body) {
  if (NO_ALERT) return { ok: false, skipped: true, reason: 'alert-disabled' };
  const barkUrl = resolveBarkUrl();
  if (!barkUrl) return { ok: false, skipped: true, reason: 'BARK_URL 未配置' };
  try {
    const url = new URL(barkUrl);
    url.searchParams.set('title', title);
    url.searchParams.set('body', body);
    url.searchParams.set('group', 'neon-heart');
    const response = await fetch(url, { signal: AbortSignal.timeout(10000) });
    if (!response.ok) return { ok: false, error: `HTTP ${response.status}` };
    return { ok: true };
  } catch (error) {
    return { ok: false, error: short(errorText(error), 160) };
  }
}

// 同一冷却窗口只发一次；若 Bark 失败，cooldownAlertUntil 不会写入，下轮会重试。
// 不依赖 lastResult：冷却期内偶尔出现一次普通失败后，再次识别到同一窗口也不应重发。
function shouldAlertCooldown(state, untilIso) {
  return state.cooldownUntil !== untilIso || state.cooldownAlertUntil !== untilIso;
}

// 从冷却恢复，或上次恢复告警失败，都继续补发。
function shouldAlertRecovery(state) {
  return state.lastResult === 'cooldown' || state.recoveryAlertPending === true;
}

async function reportAlert(kind, title, body) {
  const result = await sendBark(title, body);
  if (result.ok) {
    console.log(`KEEPALIVE ALERT | ${kind} | sent`);
  } else if (result.skipped) {
    console.log(`KEEPALIVE ALERT SKIP | ${kind} | ${result.reason}`);
  } else {
    console.log(`KEEPALIVE ALERT FAIL | ${kind} | ${result.error}`);
  }
  return result;
}

function selfTest() {
  const now = Math.floor(Date.now() / 1000);
  const asserts = [];
  const eq = (name, actual, expected) => {
    const ok = JSON.stringify(actual) === JSON.stringify(expected);
    asserts.push(ok);
    console.log(`KEEPALIVE TEST | ${name} | ${ok ? 'PASS' : 'FAIL'} | actual ${JSON.stringify(actual)}`);
  };

  // v0.9.96：冷却固定用“当前时间 + 2 小时”，不要写死真实冷却窗口；
  // 写死会在窗口过去后把 until 判成过期、回退成 60 秒，导致自检在冷却结束后必挂。
  const untilIso = new Date((now + 7189) * 1000).toISOString().replace(/\.000Z$/, 'Z');

  const json = parseCooldown(JSON.stringify({
    error: {
      code: 'machine_cooldown',
      message: `machine is cooling down until ${untilIso}`,
      retryAfterSeconds: 7189,
    },
  }), now);
  eq('json-cooldown-code', json.cooldown, true);
  eq('json-retry-seconds', json.seconds, 7189);
  eq('json-until', json.until, now + 7189);

  const text = parseCooldown(`this sandbox has been on a while without much activity, so the free plan is cooling it down for a bit; it can wake again at ${untilIso}`, now);
  eq('text-can-wake-at', text.until, now + 7189);

  eq('non-cooldown', parseCooldown('HTTP 503 temporarily unavailable', now).cooldown, false);

  const state = { lastAttemptAt: now - 10, nextAllowedAt: 0 };
  eq('interval-not-due', isDue(state, now, 300, false), false);
  eq('interval-due', isDue(state, now + 291, 300, false), true);
  eq('cooldown-not-due', isDue({ nextAllowedAt: now + 100 }, now, 300, true), false);
  eq('cooldown-due', isDue({ nextAllowedAt: now + 100 }, now + 101, 300, true), true);

  const alertUntil = '2026-12-08T04:53:47Z';
  eq('alert-cooldown-first', shouldAlertCooldown({}, alertUntil), true);
  eq('alert-cooldown-same-window', shouldAlertCooldown({
    lastResult: 'cooldown',
    cooldownUntil: alertUntil,
    cooldownAlertUntil: alertUntil,
  }, alertUntil), false);
  eq('alert-cooldown-same-window-after-fail', shouldAlertCooldown({
    lastResult: 'fail',
    cooldownUntil: alertUntil,
    cooldownAlertUntil: alertUntil,
  }, alertUntil), false);
  eq('alert-cooldown-new-window', shouldAlertCooldown({
    lastResult: 'cooldown',
    cooldownUntil: alertUntil,
    cooldownAlertUntil: alertUntil,
  }, '2026-12-08T06:00:00Z'), true);
  eq('alert-recovery-after-cooldown', shouldAlertRecovery({ lastResult: 'cooldown' }), true);
  eq('alert-recovery-normal-ok', shouldAlertRecovery({ lastResult: 'ok' }), false);
  eq('alert-recovery-retry-pending', shouldAlertRecovery({ lastResult: 'ok', recoveryAlertPending: true }), true);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'instabox-keepalive-'));
  const file = path.join(dir, 'state.json');
  writeState({ lastAttemptAt: now, nextAllowedAt: now + 60, lastResult: 'cooldown' }, file);
  const roundtrip = readState(file);
  eq('state-roundtrip', roundtrip, { lastAttemptAt: now, nextAllowedAt: now + 60, lastResult: 'cooldown' });
  fs.rmSync(dir, { recursive: true, force: true });

  const nowMs = now * 1000;
  const infoAt = (minutes, maxRunMinutes = 120) => ({
    machine: {
      runStartedAt: new Date(nowMs - minutes * 60000).toISOString(),
      maxRunMinutes,
    },
  });
  eq('run-age-100', Math.round(runAgeMinutes(infoAt(100), nowMs)), 100);
  eq('reset-near-120', shouldResetRun(infoAt(100, 120), nowMs, 20).reset, true);
  eq('no-reset-80', shouldResetRun(infoAt(80, 120), nowMs, 20).reset, false);
  eq('reset-near-480', shouldResetRun(infoAt(465, 480), nowMs, 20).reset, true);
  eq('no-reset-450', shouldResetRun(infoAt(450, 480), nowMs, 20).reset, false);
  eq('reset-unknown', shouldResetRun({ machine: {} }, nowMs, 20).reset, false);
  eq('adaptive-margin-480', resetMargin(480), 45);
  eq('adaptive-margin-240', resetMargin(240), RESET_MARGIN_MIN);
  eq('adaptive-margin-unknown', resetMargin(undefined), RESET_MARGIN_MIN);

  const pass = asserts.every(Boolean);
  console.log(`KEEPALIVE TEST | result ${pass ? 'pass' : 'fail'} | cases ${asserts.length} | prod-touched n`);
  process.exit(pass ? 0 : 1);
}

if (SELF_TEST) selfTest();

const state = readState();
const now = Math.floor(Date.now() / 1000);
if (!RESET_NOW && !isDue(state, now, INTERVAL, WAKE)) {
  if (!QUIET) console.log(`KEEPALIVE SKIP | next in ${nextDueLabel(state, now, INTERVAL, WAKE)} | state ${STATE_FILE}`);
  process.exit(0);
}

const apiKey = resolveApiKey();
if (!apiKey) {
  console.log('KEEPALIVE FAIL | 缺少 INSTABOX_API_KEY');
  process.exit(2);
}

if (!acquireLock()) {
  if (!QUIET) console.log(`KEEPALIVE SKIP | lock held | ${LOCK_FILE}`);
  process.exit(0);
}
process.on('exit', () => releaseLock());

let Sandbox;
try {
  ({ Sandbox } = createRequire(import.meta.url)(SDK_PATH));
} catch (error) {
  console.log(`KEEPALIVE FAIL | 找不到 Instabox SDK（${SDK_PATH}）：${short(errorText(error))}`);
  process.exit(2);
}

try {
  const sandbox = await Sandbox.connect(BOX, { apiKey, resume: true });
  const before = await sandbox.getInfo();
  const resetPlan = shouldResetRun(before, now * 1000, resetMargin(before?.machine?.maxRunMinutes));
  let resetMs = null;
  let after = before;

  if (RUN_RESET_ENABLED && (RESET_NOW || resetPlan.reset)) {
    try {
      resetMs = await pauseAndResume(sandbox);
      after = await sandbox.getInfo();
      if (!QUIET) {
        const reason = RESET_NOW ? 'manual' : 'near-max-run';
        console.log(`KEEPALIVE RESET | box ${BOX} | ${reason} | run-age ${Math.round(resetPlan.age ?? 0)}m | max-run ${resetPlan.maxRun ?? '?'}m | remaining ${Math.round(resetPlan.remaining ?? 0)}m | pause+resume ${resetMs}ms | new-run ${after?.machine?.runStartedAt || 'unknown'}`);
      }
    } catch (error) {
      let recovered = false;
      try {
        const fresh = await Sandbox.connect(BOX, { apiKey, resume: true });
        recovered = await fresh.isRunning();
      } catch (_) {
        // 保留原始错误；下一轮 5 分钟后还会尝试唤醒。
      }
      writeState({
        ...state,
        lastAttemptAt: now,
        nextAllowedAt: now + INTERVAL,
        lastResult: 'reset-fail',
        resetFailedAt: now,
        resetError: short(errorText(error), 300),
      });
      console.log(`KEEPALIVE RESET FAIL | box ${BOX} | recovered ${recovered} | ${short(errorText(error))}`);
      process.exit(4);
    }
  } else if (RUN_RESET_ENABLED === false && resetPlan.reset && !QUIET) {
    console.log(`KEEPALIVE RESET SKIP | disabled | run-age ${Math.round(resetPlan.age)}m | max-run ${resetPlan.maxRun}m`);
  }

  const result = await sandbox.commands.run(`cat ${shellQuote(REMOTE_VERSION_FILE)}`, { timeoutMs: 20000 });
  const code = result?.exitCode ?? result?.status ?? 1;
  const output = `${result?.stdout || ''}${result?.stderr ? `\n${result.stderr}` : ''}`.trim();
  if (code !== 0) throw new Error(`远端命令失败 rc=${code} | ${output.slice(0, 200)}`);
  const remoteVersion = output.split(/\s+/)[0] || '';
  if (!/^[0-9]+\.[0-9]+\.[0-9]+$/.test(remoteVersion)) {
    throw new Error(`远端 VERSION 非法：${output.slice(0, 120)}`);
  }
  const nextState = {
    ...state,
    lastAttemptAt: now,
    lastSuccessAt: now,
    nextAllowedAt: now + INTERVAL,
    cooldownUntil: '',
    lastResult: 'ok',
    remoteVersion,
    lastRunStartedAt: after?.machine?.runStartedAt || '',
    lastMaxRunMinutes: after?.machine?.maxRunMinutes ?? null,
  };
  if (resetMs !== null) {
    nextState.lastResetAt = now;
    nextState.lastResetMs = resetMs;
  }
  if (shouldAlertRecovery(state)) {
    nextState.recoveryAlertPending = true;
    const minutes = state.cooldownSince ? Math.max(1, Math.round((now - state.cooldownSince) / 60)) : 0;
    const result = await reportAlert(
      'recovery',
      '霓虹心事 Instabox 已恢复',
      `正式箱 ${BOX} 已恢复，远端版本 ${remoteVersion}；冷却约 ${minutes} 分钟。HTTP 验收仍需单独跑 release:accept。`,
    );
    if (result.ok) {
      nextState.recoveryAlertPending = false;
      nextState.recoveryAlertAt = now;
    }
  }
  writeState(nextState);
  const ageNow = runAgeMinutes(after, Date.now());
  const ageLabel = ageNow === null ? '?' : Math.max(0, Math.round(ageNow));
  const maxLabel = after?.machine?.maxRunMinutes ?? '?';
  console.log(`KEEPALIVE OK | box ${BOX} | remote-version ${remoteVersion} | run ${ageLabel}m/${maxLabel}m | reset ${resetMs === null ? 'no' : `${resetMs}ms`} | next ${INTERVAL}s`);
} catch (error) {
  const text = errorText(error);
  const cooldown = parseCooldown(text, now);
  if (cooldown.cooldown) {
    const untilIso = iso(cooldown.until);
    const sameWindow = state.lastResult === 'cooldown' && state.cooldownUntil === untilIso;
    const cooldownSince = sameWindow ? (state.cooldownSince || now) : now;
    const nextState = {
      ...state,
      lastAttemptAt: now,
      nextAllowedAt: cooldown.until,
      cooldownUntil: untilIso,
      cooldownSince,
      lastResult: 'cooldown',
      // 冷却期间即使后续出现一次普通失败，恢复成功时仍要补发恢复告警。
      recoveryAlertPending: true,
    };
    if (shouldAlertCooldown(state, untilIso)) {
      const minutes = Math.max(1, Math.ceil(cooldown.seconds / 60));
      const result = await reportAlert(
        'cooldown',
        '霓虹心事 Instabox 冷却',
        `正式箱 ${BOX} 进入免费箱冷却，预计 ${beijingTime(cooldown.until)} 恢复（剩余约 ${minutes} 分钟）。期间 HTTP 409，发布/唤醒暂停；保活每 5 分钟检查一次。`,
      );
      if (result.ok) nextState.cooldownAlertUntil = untilIso;
    }
    writeState(nextState);
    console.log(`KEEPALIVE COOLDOWN | box ${BOX} | until ${untilIso} | retry ${cooldown.seconds}s | ${short(text)}`);
    process.exit(3);
  }
  writeState({
    ...state,
    lastAttemptAt: now,
    nextAllowedAt: now + NON_COOLDOWN_RETRY_SECONDS,
    lastResult: 'fail',
  });
  console.log(`KEEPALIVE FAIL | box ${BOX} | next ${NON_COOLDOWN_RETRY_SECONDS}s | ${short(text)}`);
  process.exit(2);
}
