#!/usr/bin/env node
// Instabox 免费箱活动保活。
//
// 背景：免费箱会把“长时间没有真实机器活动”的沙箱冷却；GET 首页/health
// 不算机器活动，必须通过 SDK 执行一次远端命令。本脚本每 5 分钟跑一次
// `cat <远端 VERSION>`，并记录冷却窗口，冷却期内只读状态、不再请求平台。
//
// 用法：
//   node scripts/instabox-keepalive.mjs --if-due   # 到点才执行（推荐）
//   node scripts/instabox-keepalive.mjs --wake     # 失败唤醒：只受冷却窗口限制
//   node scripts/instabox-keepalive.mjs --self-test
//
// 退出码：0 成功/未到点；1 远端命令异常；2 配置或 SDK 异常；3 平台冷却中。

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

const args = new Set(process.argv.slice(2));
const SELF_TEST = args.has('--self-test');
const WAKE = args.has('--wake');
const QUIET = args.has('--quiet');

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

function selfTest() {
  const now = Math.floor(Date.now() / 1000);
  const asserts = [];
  const eq = (name, actual, expected) => {
    const ok = JSON.stringify(actual) === JSON.stringify(expected);
    asserts.push(ok);
    console.log(`KEEPALIVE TEST | ${name} | ${ok ? 'PASS' : 'FAIL'} | actual ${JSON.stringify(actual)}`);
  };

  const json = parseCooldown(JSON.stringify({
    error: {
      code: 'machine_cooldown',
      message: 'machine is cooling down until 2026-12-08T04:53:47Z',
      retryAfterSeconds: 7189,
    },
  }), now);
  eq('json-cooldown-code', json.cooldown, true);
  eq('json-retry-seconds', json.seconds, 7189);
  eq('json-until', json.until, Math.floor(Date.parse('2026-12-08T04:53:47Z') / 1000));

  const text = parseCooldown('this sandbox has been on a while without much activity, so the free plan is cooling it down for a bit; it can wake again at 2026-12-08T04:53:47Z', now);
  eq('text-can-wake-at', text.until, Math.floor(Date.parse('2026-12-08T04:53:47Z') / 1000));

  eq('non-cooldown', parseCooldown('HTTP 503 temporarily unavailable', now).cooldown, false);

  const state = { lastAttemptAt: now - 10, nextAllowedAt: 0 };
  eq('interval-not-due', isDue(state, now, 300, false), false);
  eq('interval-due', isDue(state, now + 291, 300, false), true);
  eq('cooldown-not-due', isDue({ nextAllowedAt: now + 100 }, now, 300, true), false);
  eq('cooldown-due', isDue({ nextAllowedAt: now + 100 }, now + 101, 300, true), true);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'instabox-keepalive-'));
  const file = path.join(dir, 'state.json');
  writeState({ lastAttemptAt: now, nextAllowedAt: now + 60, lastResult: 'cooldown' }, file);
  const roundtrip = readState(file);
  eq('state-roundtrip', roundtrip, { lastAttemptAt: now, nextAllowedAt: now + 60, lastResult: 'cooldown' });
  fs.rmSync(dir, { recursive: true, force: true });

  const pass = asserts.every(Boolean);
  console.log(`KEEPALIVE TEST | result ${pass ? 'pass' : 'fail'} | cases ${asserts.length} | prod-touched n`);
  process.exit(pass ? 0 : 1);
}

if (SELF_TEST) selfTest();

const state = readState();
const now = Math.floor(Date.now() / 1000);
if (!isDue(state, now, INTERVAL, WAKE)) {
  if (!QUIET) console.log(`KEEPALIVE SKIP | next in ${nextDueLabel(state, now, INTERVAL, WAKE)} | state ${STATE_FILE}`);
  process.exit(0);
}

const apiKey = resolveApiKey();
if (!apiKey) {
  console.log('KEEPALIVE FAIL | 缺少 INSTABOX_API_KEY');
  process.exit(2);
}

let Sandbox;
try {
  ({ Sandbox } = createRequire(import.meta.url)(SDK_PATH));
} catch (error) {
  console.log(`KEEPALIVE FAIL | 找不到 Instabox SDK（${SDK_PATH}）：${short(errorText(error))}`);
  process.exit(2);
}

try {
  const sandbox = await Sandbox.connect(BOX, { apiKey, resume: true });
  const result = await sandbox.commands.run(`cat ${shellQuote(REMOTE_VERSION_FILE)}`, { timeoutMs: 20000 });
  const code = result?.exitCode ?? result?.status ?? 1;
  const output = `${result?.stdout || ''}${result?.stderr ? `\n${result.stderr}` : ''}`.trim();
  if (code !== 0) throw new Error(`远端命令失败 rc=${code} | ${output.slice(0, 200)}`);
  const remoteVersion = output.split(/\s+/)[0] || '';
  if (!/^[0-9]+\.[0-9]+\.[0-9]+$/.test(remoteVersion)) {
    throw new Error(`远端 VERSION 非法：${output.slice(0, 120)}`);
  }
  writeState({
    ...state,
    lastAttemptAt: now,
    lastSuccessAt: now,
    nextAllowedAt: now + INTERVAL,
    cooldownUntil: '',
    lastResult: 'ok',
    remoteVersion,
  });
  console.log(`KEEPALIVE OK | box ${BOX} | remote-version ${remoteVersion} | next ${INTERVAL}s`);
} catch (error) {
  const text = errorText(error);
  const cooldown = parseCooldown(text, now);
  if (cooldown.cooldown) {
    writeState({
      ...state,
      lastAttemptAt: now,
      nextAllowedAt: cooldown.until,
      cooldownUntil: iso(cooldown.until),
      lastResult: 'cooldown',
    });
    console.log(`KEEPALIVE COOLDOWN | box ${BOX} | until ${iso(cooldown.until)} | retry ${cooldown.seconds}s | ${short(text)}`);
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
