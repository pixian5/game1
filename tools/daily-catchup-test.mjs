#!/usr/bin/env node
// v0.9.142（运维）：deploy/backup/daily-catchup.sh 自测。
// 覆盖「当天已拉 / 未到点 / 过点未拉 / 冷却中 / 补拉成功 / 补拉失败 / 文件缺失 / 时间戳坏」8 种情况。
// 用固定 NOW_EPOCH 与临时目录，不碰真实备份目录，也不连沙箱。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const SCRIPT = path.join(ROOT, 'deploy', 'backup', 'daily-catchup.sh');
const TZ = 'Asia/Shanghai';

let failures = 0;
function check(name, cond, extra = '') {
  if (cond) {
    console.log(`  ok  ${name}`);
  } else {
    failures += 1;
    console.error(`  FAIL ${name}${extra ? ` — ${extra}` : ''}`);
  }
}

// 固定「现在」＝ 2026-12-12 15:00 +08；13:30 用来测未到点。
function epochOf(text) {
  return Number(execFileSync('date', ['-d', text, '+%s'], { encoding: 'utf8', env: { ...process.env, TZ } }).trim());
}
const NOW_1500 = epochOf('2026-12-12 15:00:00');
const NOW_1330 = epochOf('2026-12-12 13:30:00');

function makeCase({ lastPull = '2026-12-12T03:33:07Z  game-x', now = NOW_1500, state = null, pullCmd = 'success' } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'catchup-'));
  const marker = path.join(dir, 'pulled.marker');
  if (lastPull !== null) fs.writeFileSync(path.join(dir, 'last_pull.txt'), `${lastPull}\n`);
  if (state !== null) fs.writeFileSync(path.join(dir, '.catchup-attempt-at'), `${state}\n`);
  let cmd;
  if (pullCmd === 'success') {
    cmd = path.join(dir, 'pull.sh');
    fs.writeFileSync(cmd, `#!/bin/bash\necho pulled >> "${marker}"\nprintf '%s\\n' "2026-12-12T07:00:00.000Z  game-new" > "${path.join(dir, 'last_pull.txt')}"\n`);
  } else if (pullCmd === 'fail') {
    cmd = path.join(dir, 'pull.sh');
    fs.writeFileSync(cmd, `#!/bin/bash\necho boom >&2\nexit 3\n`);
  } else {
    cmd = pullCmd; // 直接传 /bin/true 之类
  }
  if (fs.existsSync(cmd)) fs.chmodSync(cmd, 0o755);
  return { dir, marker, cmd };
}

function run(c, { dryRun = false, now = NOW_1500 } = {}) {
  const r = spawnSync('bash', [SCRIPT], {
    encoding: 'utf8',
    env: {
      ...process.env,
      SELFHEAL_LOG_DIR: c.dir,
      PULL_CMD: c.cmd,
      CATCHUP_STATE: path.join(c.dir, '.catchup-attempt-at'),
      NOW_EPOCH: String(now),
      DRY_RUN: dryRun ? '1' : '0',
    },
  });
  return { out: `${r.stdout}${r.stderr}`.trim(), rc: r.status, pulled: fs.existsSync(c.marker) };
}

console.log('daily-catchup 自测');
{
  const c = makeCase();
  const r = run(c);
  check('当天已拉 → SKIP、不执行 pull', r.out.startsWith('SKIP') && !r.pulled && r.rc === 0, JSON.stringify(r));
}
{
  const c = makeCase({ lastPull: '2026-12-11T10:23:53Z  game-old' });
  const r = run(c, { now: NOW_1330 });
  check('昨天拉过但未到 14 点 → SKIP', r.out.includes('还没到 14 点') && !r.pulled && r.rc === 0, JSON.stringify(r));
}
{
  const c = makeCase({ lastPull: '2026-12-11T10:23:53Z  game-old' });
  const r = run(c, { dryRun: true });
  check('过 14 点且今天没拉 → DRY 只报告 WOULD_PULL', r.out.startsWith('WOULD_PULL') && !r.pulled && r.rc === 0, JSON.stringify(r));
}
{
  const c = makeCase({ lastPull: '2026-12-11T10:23:53Z  game-old', state: NOW_1500 - 60 });
  const r = run(c);
  check('30 分钟内失败过 → 冷却 SKIP', r.out.includes('不足 30 分钟') && !r.pulled && r.rc === 0, JSON.stringify(r));
}
{
  const c = makeCase({ lastPull: '2026-12-11T10:23:53Z  game-old' });
  const r = run(c);
  check('补拉成功 → PULLED、返回 0、更新 last_pull', r.out.startsWith('PULLED') && r.pulled && r.rc === 0 && fs.readFileSync(path.join(c.dir, 'last_pull.txt'), 'utf8').includes('2026-12-12'), JSON.stringify(r));
}
{
  const c = makeCase({ lastPull: '2026-12-11T10:23:53Z  game-old', pullCmd: 'fail' });
  const r = run(c);
  check('补拉失败 → FAILED、返回 2、写冷却时间', r.out.startsWith('FAILED') && r.rc === 2 && fs.existsSync(path.join(c.dir, '.catchup-attempt-at')), JSON.stringify(r));
}
{
  const c = makeCase({ lastPull: null });
  const r = run(c);
  check('没有 last_pull → 不在此处拉（交给 26h 分支）', r.out.includes('没有 last_pull') && !r.pulled && r.rc === 0, JSON.stringify(r));
}
{
  const c = makeCase({ lastPull: 'not-a-date  game-x' });
  const r = run(c);
  check('时间戳无法解析 → SKIP', r.out.includes('无法解析') && r.rc === 0, JSON.stringify(r));
}

console.log(failures === 0 ? '\ndaily-catchup 自测 PASS（8/8）' : `\ndaily-catchup 自测 FAIL（${failures} 项）`);
process.exit(failures === 0 ? 0 : 1);
