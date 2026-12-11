#!/usr/bin/env node
// 保活脚本的离线行为测试：用假 SDK 覆盖成功、冷却、冷却期跳过、普通失败。
// 不连接 Instabox，不改线上状态。

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HELPER = path.join(ROOT, 'scripts/instabox-keepalive.mjs');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'instabox-keepalive-test-'));
const stateFile = path.join(dir, 'state.json');
// v0.9.96：冷却窗口必须相对当前时间生成，不能写死真实窗口；
// 否则真实窗口过去后 parseCooldown 会按“已过期”回退成 60 秒，mock 断言必挂。
const cooldownIso = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString().replace(/\.\d{3}Z$/, 'Z');

fs.writeFileSync(path.join(dir, 'mock-ok.cjs'), `
exports.Sandbox = {
  connect: async () => ({
    getInfo: async () => ({
      state: 'running',
      machine: { runStartedAt: new Date().toISOString(), maxRunMinutes: 120 },
    }),
    isRunning: async () => true,
    commands: {
      run: async () => ({ exitCode: 0, stdout: '0.9.95\\n' }),
    },
  }),
};
`);

fs.writeFileSync(path.join(dir, 'mock-reset.cjs'), `
let startedAt = new Date(Date.now() - 110 * 60 * 1000).toISOString();
exports.Sandbox = {
  connect: async () => ({
    getInfo: async () => ({
      state: 'running',
      machine: { runStartedAt: startedAt, maxRunMinutes: 120 },
    }),
    isRunning: async () => true,
    pause: async () => {},
    resume: async () => { startedAt = new Date().toISOString(); },
    commands: {
      run: async () => ({ exitCode: 0, stdout: '0.9.95\\n' }),
    },
  }),
};
`);

fs.writeFileSync(path.join(dir, 'mock-cooldown.cjs'), `
exports.Sandbox = {
  connect: async () => {
    const error = new Error('this sandbox has been on a while without much activity, so the free plan is cooling it down for a bit; it can wake again at ${cooldownIso}');
    error.code = 'machine_cooldown';
    throw error;
  },
};
`);

fs.writeFileSync(path.join(dir, 'mock-fail.cjs'), `
exports.Sandbox = {
  connect: async () => {
    const error = new Error('connect ECONNRESET');
    error.code = 'ECONNRESET';
    throw error;
  },
};
`);

function run(mockName, reset = false) {
  if (reset) {
    fs.rmSync(stateFile, { force: true });
    fs.rmSync(`${stateFile}.lock`, { force: true });
  }
  const result = spawnSync(process.execPath, [HELPER, '--if-due'], {
    cwd: ROOT,
    encoding: 'utf8',
    env: {
      ...process.env,
      INSTABOX_API_KEY: 'test-key',
      INSTABOX_SDK: path.join(dir, mockName),
      INSTABOX_KEEPALIVE_STATE: stateFile,
      MONITOR_KEEPALIVE_INTERVAL: '60',
      INSTABOX_KEEPALIVE_NO_ALERT: '1',
    },
  });
  let state = {};
  try {
    state = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
  } catch (_) {}
  return { code: result.status, output: `${result.stdout}${result.stderr}`.trim(), state };
}

const cases = [];
function check(name, condition, detail) {
  cases.push({ name, ok: Boolean(condition), detail });
}

const ok = run('mock-ok.cjs', true);
check('ok-exit-0', ok.code === 0, `exit=${ok.code}`);
check('ok-output', ok.output.includes('KEEPALIVE OK') && ok.output.includes('0.9.95'), ok.output);
check('ok-state', ok.state.lastResult === 'ok' && ok.state.remoteVersion === '0.9.95', JSON.stringify(ok.state));

const resetRun = run('mock-reset.cjs', true);
check('reset-exit-0', resetRun.code === 0, `exit=${resetRun.code}`);
check('reset-output', resetRun.output.includes('KEEPALIVE RESET') && resetRun.output.includes('pause+resume'), resetRun.output);
check('reset-state', resetRun.state.lastResult === 'ok' && resetRun.state.lastResetAt > 0, JSON.stringify(resetRun.state));

const cold = run('mock-cooldown.cjs', true);
const until = Math.floor(Date.parse(cooldownIso) / 1000);
check('cooldown-exit-3', cold.code === 3, `exit=${cold.code}`);
check('cooldown-output', cold.output.includes('KEEPALIVE COOLDOWN'), cold.output);
check('cooldown-state', cold.state.lastResult === 'cooldown' && cold.state.nextAllowedAt === until, JSON.stringify(cold.state));

const skip = run('mock-ok.cjs');
check('skip-exit-0', skip.code === 0, `exit=${skip.code}`);
check('skip-output', skip.output.includes('KEEPALIVE SKIP'), skip.output);
check('skip-state-unchanged', skip.state.lastResult === 'cooldown' && skip.state.nextAllowedAt === until, JSON.stringify(skip.state));

const failed = run('mock-fail.cjs', true);
check('fail-exit-2', failed.code === 2, `exit=${failed.code}`);
check('fail-output', failed.output.includes('KEEPALIVE FAIL'), failed.output);
check('fail-state', failed.state.lastResult === 'fail' && failed.state.nextAllowedAt > 0, JSON.stringify(failed.state));

for (const item of cases) {
  console.log(`KEEPALIVE MOCK | ${item.name} | ${item.ok ? 'PASS' : 'FAIL'} | ${item.detail}`);
}
const pass = cases.every((item) => item.ok);
console.log(`KEEPALIVE MOCK | result ${pass ? 'pass' : 'fail'} | cases ${cases.length} | prod-touched n`);
fs.rmSync(dir, { recursive: true, force: true });
process.exit(pass ? 0 : 1);
