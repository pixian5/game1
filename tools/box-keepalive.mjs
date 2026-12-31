#!/usr/bin/env node
/* ===== 免费箱保活（v0.9.311）=====
 * 背景：Instabox 免费箱 30 分钟无活动会自动挂起（auto-pause）。2027-01-01 0.9.310 发布轮实测：
 *   默认档总闸约 39 分钟 + 提交钩子 + 预览推送这段时间没对箱子做任何操作 → 发布链走到 upload 的
 *   `cp -a … && systemctl --user restart neon-heart.service` 时箱子已进入 suspend，链报
 *   `machine has an active suspend operation` 并 exit 3（自动回滚同因失败）。
 *   总闸内部是 spawnSync 同步跑每一步，事件循环被阻塞，本进程内的定时器发不出去，
 *   所以保活必须是**独立子进程**：run_gate.mjs 在跑步骤前拉起本脚本、结束后 SIGTERM 杀掉。
 *
 * 用法：
 *   node tools/box-keepalive.mjs               循环探活：立刻一次，之后每 --interval-ms 一次
 *   node tools/box-keepalive.mjs --once        只探一次：成功退出 0 / 失败退出 1
 *   node tools/box-keepalive.mjs --selftest    离线自检（stub 替身，秒级，不碰线上）
 *   --machine <id>      默认 env INSTABOX_KEEPALIVE_MACHINE，再默认线上箱 hqlak47
 *   --interval-ms N     默认 env INSTABOX_KEEPALIVE_INTERVAL_MS，再默认 300000（5 分钟）
 *   --max-minutes N     循环最长存活分钟数（默认 150，防孤儿常驻），到时自行退出
 *   --parent-pid <pid>  父进程 pid（run_gate 传入）：父进程没了就自行退出
 *
 * 环境变量：
 *   INSTABOX_API_KEY    必须有；没有就静默跳过（--once 时退出 2）
 *   INSTABOX_BIN        默认 instabox（可用绝对路径；自检用 stub 替身）
 *
 * 防孤儿：① 每轮先看 --parent-pid 是否还活着；② 看 process.ppid 是否变了（父进程被 SIGKILL 后
 * 子进程会被过继，ppid 不再是原值）——任一命中就退出，不会在后台永远探活。
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SELF = fileURLToPath(import.meta.url);
const DEFAULT_MACHINE = 'm_agqxoy6u363jxgfufg2onqxbm4';
const argv = process.argv.slice(2);
const argVal = (name, dflt) => { const i = argv.indexOf(name); return i >= 0 && argv[i + 1] ? argv[i + 1] : dflt; };
const MACHINE = argVal('--machine', process.env.INSTABOX_KEEPALIVE_MACHINE || DEFAULT_MACHINE);
const INTERVAL_MS = Math.max(50, parseInt(argVal('--interval-ms', process.env.INSTABOX_KEEPALIVE_INTERVAL_MS || '300000'), 10) || 300000);
const MAX_MINUTES = Math.max(1, parseInt(argVal('--max-minutes', '150'), 10) || 150);
const PARENT_PID = parseInt(argVal('--parent-pid', '0'), 10) || 0;
const ONCE = argv.includes('--once');
const SELFTEST = argv.includes('--selftest');
const BIN = process.env.INSTABOX_BIN || 'instabox';

function stamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

/** 探活一次：只跑 `instabox exec <id> -- true`（一条短命令，算箱子活动） */
function pingOnce() {
  const r = spawnSync(BIN, ['exec', MACHINE, '--', 'true'], { encoding: 'utf8', timeout: 60000, env: process.env });
  if (r.error) {
    const why = r.error.code === 'ENOENT' ? `找不到 ${BIN}（PATH 未含）` : String(r.error.message || r.error);
    return { ok: false, why: why.slice(0, 120) };
  }
  if (r.status === 0) return { ok: true, why: '' };
  const lines = ((r.stderr || '') + '\n' + (r.stdout || '')).split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !/outdated|latest .*run instabox update/i.test(l));
  return { ok: false, why: (lines[lines.length - 1] || `exit ${r.status}`).slice(0, 140) };
}

function pidAlive(pid) {
  try { process.kill(pid, 0); return true; } catch (e) { return e && e.code === 'EPERM'; }
}

/* ---------------- 离线自检（stub 替身，不碰线上） ---------------- */
function selftest() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'box-keepalive-'));
  const log = path.join(tmp, 'pings.log');
  const stub = path.join(tmp, 'stub.mjs');
  // stub：每被调用一次就往 log 追加一行；STUB_EXIT=1 时模拟探活失败
  fs.writeFileSync(stub, `#!/usr/bin/env node
import fs from 'node:fs';
fs.appendFileSync(${JSON.stringify(log)}, process.argv.slice(2).join(' ') + '\\n');
process.exit(process.env.STUB_EXIT === '1' ? 1 : 0);
`, { mode: 0o755 });
  const env = { ...process.env, INSTABOX_BIN: stub, STUB_EXIT: '0', INSTABOX_API_KEY: 'test-key-selftest' };
  const lines = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').filter(Boolean) : []);
  const fail = [];
  const check = (name, cond) => { if (!cond) fail.push(name); };

  // 1) --once 成功：1 次探活、退出 0
  let r = spawnSync(process.execPath, [SELF, '--once', '--machine', 'm_test'], { env, encoding: 'utf8' });
  check('once-ok-exit0', r.status === 0);
  check('once-ok-one-ping', lines().length === 1);
  check('once-ok-args', (lines()[0] || '') === 'exec m_test -- true');

  // 2) --once 失败：退出 1，不抛异常
  try { fs.unlinkSync(log); } catch (_) {}
  r = spawnSync(process.execPath, [SELF, '--once', '--machine', 'm_test'], { env: { ...env, STUB_EXIT: '1' }, encoding: 'utf8' });
  check('once-fail-exit1', r.status === 1);
  check('once-fail-one-ping', lines().length === 1);

  // 3) 无 API key：静默跳过，不发探活
  try { fs.unlinkSync(log); } catch (_) {}
  {
    const e2 = { ...env };
    delete e2.INSTABOX_API_KEY;
    r = spawnSync(process.execPath, [SELF, '--once', '--machine', 'm_test'], { env: e2, encoding: 'utf8' });
    check('no-key-skip-exit2', r.status === 2);
    check('no-key-no-ping', lines().length === 0);
  }

  // 4) 循环模式：立刻一次 + 按间隔重复；SIGTERM 后优雅退出（退出码 0）
  try { fs.unlinkSync(log); } catch (_) {}
  r = spawnSync(process.execPath, [SELF, '--machine', 'm_loop', '--interval-ms', '80', '--parent-pid', String(process.pid)], { env, encoding: 'utf8', timeout: 700, killSignal: 'SIGTERM' });
  check('loop-exit0', r.status === 0);
  check('loop-repeats', lines().length >= 3);

  // 5) 父进程已不在：不发探活、自行退出 0（防孤儿常驻）
  try { fs.unlinkSync(log); } catch (_) {}
  const t0 = Date.now();
  r = spawnSync(process.execPath, [SELF, '--machine', 'm_orphan', '--interval-ms', '80', '--parent-pid', '999999'], { env, encoding: 'utf8', timeout: 5000, killSignal: 'SIGTERM' });
  check('orphan-exit0', r.status === 0);
  check('orphan-no-ping', lines().length === 0);
  check('orphan-fast', Date.now() - t0 < 3000);
  check('orphan-reason', /父进程已退出/.test(r.stdout || ''));

  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) {}
  if (fail.length) {
    console.log(`BOX KEEPALIVE SELFTEST | fail ${fail.length} | ${fail.join(', ')}`);
    process.exit(1);
  }
  console.log('BOX KEEPALIVE SELFTEST | pass 5 cases | pings 0 online');
}

if (SELFTEST) { selftest(); process.exit(0); }

if (!process.env.INSTABOX_API_KEY) {
  // 没配 key：静默跳过（总闸里没配 key 的环境不报错、不影响检查）
  if (ONCE) { console.log('[保活] 未设置 INSTABOX_API_KEY，跳过'); process.exit(2); }
  process.exit(0);
}
if (ONCE) {
  const one = pingOnce();
  console.log(`[保活] ${stamp()} ${one.ok ? 'ok' : '失败：' + one.why}`);
  process.exit(one.ok ? 0 : 1);
}

const startPPID = process.ppid;
const startedAt = Date.now();
let stopped = false;
function stop(reason) {
  if (stopped) return;
  stopped = true;
  console.log(`[保活] ${stamp()} 停止（${reason}）`);
  process.exit(0);
}
process.on('SIGTERM', () => stop('收到 SIGTERM'));
process.on('SIGINT', () => stop('收到 SIGINT'));

console.log(`[保活] ${stamp()} 开始：机器 ${MACHINE}，每 ${INTERVAL_MS >= 1000 ? Math.round(INTERVAL_MS / 1000) + 's' : INTERVAL_MS + 'ms'} 探活一次，最长 ${MAX_MINUTES} 分钟`);

function tick() {
  if (stopped) return;
  if (PARENT_PID && !pidAlive(PARENT_PID)) return stop('父进程已退出');
  if (process.ppid !== startPPID) return stop('父进程已退出（ppid 变化）');
  if (Date.now() - startedAt > MAX_MINUTES * 60000) return stop('达到最长存活时间');
  const res = pingOnce();
  if (res.ok) console.log(`[保活] ${stamp()} 探活 ok`);
  else console.log(`[保活] ${stamp()} 探活失败：${res.why}（继续，下次再试）`);
  setTimeout(tick, INTERVAL_MS);
}
tick();
