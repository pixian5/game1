#!/usr/bin/env node
// 层二切换流程的离线沙箱自测（npm run test:cutover-sim）
//
// 目的：tools/drill_cutover.mjs 是唯一会真实停生产的操作，却因授权与窗口限制从未完整跑过。
// 这里用临时目录当站点、用假 systemctl/curl/age 当外部依赖，把 cutover_lib 的真实控制流跑一遍：
//   A 正常路径：停服 → 留档 → 换库 → 起服前比 md5 → 起服 → health/计数 → 回滚 → md5 回基线
//   B WAL 非空：停服后必须 checkpoint(TRUNCATE) 到 0 字节再复制基线（0.9.151 的 P0 修复）
//   C 停服后 cp 失败：必须把服务拉起来，基线库一字不动，退出码 2（不能把生产留在停止状态）
//   D 换库后 health 起不来：必须自动回滚到基线，退出码 2
//   E 回滚本身失败：退出码 3（人工介入），且不得谎报成功
//   F --preflight 只读：零 stop/start 调用、站点 data 逐文件 md5 与子目录条目数不变
//   G 传输失败（upload 抛错）：发生在停服之前，退出 2、服务始终 active、基线不动
//
// 全程不联网、不需要 Instabox 授权、不碰 /data/neon-heart；跑完删除临时目录。
// 退出码：0 全部通过 / 1 有断言失败。
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, existsSync, chmodSync, copyFileSync, unlinkSync, rmSync, statSync } from 'node:fs';
import { spawnSync, spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import crypto from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { runCutover } from './cutover_lib.mjs';

const require = createRequire(import.meta.url);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;

function check(cond, msg) {
  if (cond) console.log(`  ✓ ${msg}`);
  else { failures++; console.error(`  ✗ ${msg}`); }
}
function md5File(p) { return crypto.createHash('md5').update(readFileSync(p)).digest('hex'); }

// 站点 data 目录快照（文件: 大小+md5，子目录: 条目数），用来证明「只读预检真的没写」
function dataSnapshot(site) {
  const dir = path.join(site, 'data');
  const out = {};
  for (const f of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const p = path.join(dir, f.name);
    out[f.name] = f.isDirectory() ? `dir:${readdirSync(p).length}` : `${statSync(p).size}:${md5File(p)}`;
  }
  return out;
}

// 造一个真 sqlite 库：users/saves 两张表，行数与快照计数校验对应
function makeDb(file, { users = 0, saves = 0, probe = false } = {}) {
  const { DatabaseSync } = require('node:sqlite');
  const d = new DatabaseSync(file);
  d.exec('PRAGMA journal_mode=DELETE');
  d.exec('CREATE TABLE users(id INTEGER PRIMARY KEY, name TEXT)');
  d.exec('CREATE TABLE saves(id INTEGER PRIMARY KEY, data TEXT)');
  const iu = d.prepare('INSERT INTO users(name) VALUES(?)');
  for (let i = 0; i < users; i++) iu.run('u' + i);
  const is = d.prepare('INSERT INTO saves(data) VALUES(?)');
  for (let i = 0; i < saves; i++) is.run('{"x":' + i + '}');
  // probe 表只用于「新库起不来」的模拟：curl 垫片看到这个表名就返回失败
  if (probe) d.exec('CREATE TABLE cutover_probe(x)');
  d.close();
}

const SHIMS = {
  systemctl: `#!/bin/bash
S="$FAKE_STATE"
cmd=""; prop=""
while [ $# -gt 0 ]; do
  case "$1" in
    --user) shift;;
    stop|start|is-active|show) cmd="$1"; shift;;
    -p) prop="$2"; shift 2;;
    --value) shift;;
    *) shift;;
  esac
done
case "$cmd" in
  stop) rm -f "$S/active"; exit 0;;
  start) if [ -f "$S/start_fail" ]; then echo "start failed (fake)"; exit 1; fi; touch "$S/active"; exit 0;;
  is-active) if [ -f "$S/active" ]; then echo active; exit 0; else echo inactive; exit 3; fi;;
  show) case "$prop" in FragmentPath) echo "$S/neon-heart.service";; CanStop) echo yes;; *) echo "";; esac; exit 0;;
esac
exit 0
`,
  curl: `#!/bin/bash
# 假 health：库里有 cutover_probe 表就当作「新库起不来」；服务没起也不通
if [ -f "$FAKE_STATE/health_down" ]; then exit 7; fi
if grep -qa cutover_probe "$FAKE_SITE/data/game.db"; then exit 7; fi
if [ ! -f "$FAKE_STATE/active" ]; then exit 7; fi
echo '{"status":"ok"}'
`,
  age: `#!/bin/bash
# 假 age：-d -i KEY -o OUT IN → gunzip（夹具用 gzip 当密文）
out=""; inp=""
while [ $# -gt 0 ]; do
  case "$1" in
    -o) out="$2"; shift 2;;
    -i|-r|-d) shift $([ "$1" = "-d" ] && echo 1 || echo 2);;
    *) inp="$1"; shift;;
  esac
done
[ -n "$out" ] && [ -n "$inp" ] || exit 2
gunzip -c "$inp" > "$out"
`,
  cp: `#!/bin/bash
if [ -f "$FAKE_STATE/cp_fail" ]; then echo "cp: 模拟失败" >&2; exit 1; fi
exec /bin/cp "$@"
`,
  mv: `#!/bin/bash
# 只让「回滚把 pre-drill 换回 game.db」这一步失败，避免误伤切换时的 mv
case "$*" in *pre-drill*) if [ -f "$FAKE_STATE/mv_fail" ]; then echo "mv: 模拟失败" >&2; exit 1; fi;; esac
exec /bin/mv "$@"
`,
};

function makeCtx(name, { probe = false, markers = [], preflight = false, uploadFail = false } = {}) {
  const root = mkdtempSync(path.join(os.tmpdir(), 'cutover-sim-'));
  const site = path.join(root, 'site');
  const bin = path.join(root, 'bin');
  const state = path.join(root, 'state');
  for (const d of [site, path.join(site, 'data'), path.join(site, 'data', 'backups'), bin, state]) mkdirSync(d, { recursive: true });
  for (const [k, v] of Object.entries(SHIMS)) {
    const p = path.join(bin, k);
    writeFileSync(p, v, { mode: 0o755 });
    chmodSync(p, 0o755);
  }
  writeFileSync(path.join(state, 'neon-heart.service'), '[Unit]\nDescription=fake\n');
  writeFileSync(path.join(state, 'active'), '1');
  for (const m of markers) writeFileSync(path.join(state, m), '1');

  makeDb(path.join(site, 'data', 'game.db'), { users: 2, saves: 3 });
  const baseMd5 = md5File(path.join(site, 'data', 'game.db'));

  // 快照：真库 → gzip（当密文）→ data/backups/<name>.db.age
  const plain = path.join(root, 'snap.db');
  makeDb(plain, { users: 2, saves: 3, probe });
  const snap = path.join(site, 'data', 'backups', 'game-20261214-000000.db.age');
  const gz = spawnSync('/bin/bash', ['-c', `gzip -c ${JSON.stringify(plain)} > ${JSON.stringify(snap)}`], { encoding: 'utf8' });
  if (gz.status !== 0) throw new Error('夹具 gzip 失败：' + gz.stderr);

  const logs = [];
  const errs = [];
  const cmds = [];
  const env = {
    site,
    port: '18081',
    unit: 'neon-heart.service',
    ageBin: path.join(bin, 'age'),
    ageKey: path.join(root, 'backup-key.txt'),
    assumeYes: true,
    healthWaitMs: 1500,
    preflight,
    log: (m) => { logs.push(m); },
    error: (m) => { errs.push(m); },
    emit: (m) => { logs.push(m); },
    run: async (cmd, timeoutMs = 60000) => {
      cmds.push(cmd);
      const r = spawnSync('/bin/bash', ['-c', cmd], {
        cwd: site,
        encoding: 'utf8',
        timeout: timeoutMs,
        env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, FAKE_STATE: state, FAKE_SITE: site },
      });
      return { code: r.status ?? 1, out: `${r.stdout || ''}${r.stderr || ''}`.trim() };
    },
    runLocal: (b, args) => {
      const r = spawnSync(b, args, { encoding: 'utf8' });
      return { code: r.status ?? 1, out: `${r.stdout || ''}${r.stderr || ''}`.trim() };
    },
    upload: async (dest, content) => {
      if (uploadFail) throw new Error('模拟上传失败');
      writeFileSync(dest, content);
    },
  };
  return { name, root, site, state, env, logs, errs, cmds, baseMd5, probe,
    cleanup() { try { rmSync(root, { recursive: true, force: true }); } catch (_) {} } };
}

// B 专用：用真实 WAL 造基线库——子进程写 WAL 后 SIGKILL，主库留下未合并的已提交事务
async function makeWalBaseline(ctx) {
  const tmpDb = path.join(ctx.root, 'wal-boot.db');
  const ready = path.join(ctx.root, 'wal.ready');
  const code = `const {DatabaseSync}=require('node:sqlite');const fs=require('node:fs');` +
    `const d=new DatabaseSync(${JSON.stringify(tmpDb)});d.exec('PRAGMA journal_mode=WAL');d.exec('PRAGMA wal_autocheckpoint=0');` +
    `d.exec('CREATE TABLE users(id INTEGER PRIMARY KEY, name TEXT)');d.exec('CREATE TABLE saves(id INTEGER PRIMARY KEY, data TEXT)');` +
    `d.exec("INSERT INTO users(name) VALUES('u0'),('u1')");d.exec("INSERT INTO saves(data) VALUES('a'),('b'),('c')");` +
    `fs.writeFileSync(${JSON.stringify(ready)},'1');setInterval(()=>{},1000);`;
  const child = spawn(process.execPath, ['--no-warnings', '-e', code], { stdio: 'ignore' });
  for (let i = 0; i < 100 && !existsSync(ready); i++) await sleep(50);
  if (!existsSync(ready)) { child.kill('SIGKILL'); throw new Error('WAL 夹具未就绪'); }
  copyFileSync(tmpDb, path.join(ctx.site, 'data', 'game.db'));
  copyFileSync(tmpDb + '-wal', path.join(ctx.site, 'data', 'game.db-wal'));
  child.kill('SIGKILL');
  await sleep(100);
}

const results = [];

async function scenarioA() {
  console.log('\n[A] 正常路径：切换 → 起服 → 回滚');
  const ctx = makeCtx('A');
  try {
    const code = await runCutover(ctx.env);
    const md5 = md5File(path.join(ctx.site, 'data', 'game.db'));
    check(code === 0, `退出码 0（实际 ${code}）`);
    check(md5 === ctx.baseMd5, '回滚后库 md5 与基线逐字一致');
    check(existsSync(path.join(ctx.state, 'active')), '结束后服务处于 active');
    check(!existsSync(path.join(ctx.site, 'data', '.cutover.db')), '临时 .cutover.db 已清理');
    check(ctx.logs.some((l) => l.includes('md5 回到基线')), '日志记录「md5 回到基线」');
    check(ctx.logs.some((l) => l.includes('users=2 saves=3')), '计数校验按快照行数（users=2 saves=3）');
    results.push(['A 正常路径', code === 0 && md5 === ctx.baseMd5]);
  } finally { ctx.cleanup(); }
}

async function scenarioB() {
  console.log('\n[B] WAL 非空：停服后先 checkpoint(TRUNCATE) 再留档');
  const ctx = makeCtx('B');
  try {
    await makeWalBaseline(ctx);
    const walBefore = statSync(path.join(ctx.site, 'data', 'game.db-wal')).size;
    check(walBefore > 0, `夹具 WAL 非空（${walBefore} B）`);
    const code = await runCutover(ctx.env);
    check(code === 0, `退出码 0（实际 ${code}）`);
    check(ctx.logs.some((l) => l.includes('已 checkpoint(TRUNCATE)')), '日志出现 checkpoint(TRUNCATE)');
    check(existsSync(path.join(ctx.state, 'active')), '结束后服务处于 active');
    // 留档本身会被回滚消费掉；能证明 checkpoint 生效的是「基线 md5 因合并 WAL 而变化」
    check(ctx.logs.some((l) => l.includes('停服 checkpoint 后基线 md5 更新')), '日志记录 checkpoint 后基线 md5 更新');
    results.push(['B WAL checkpoint', code === 0]);
  } finally { ctx.cleanup(); }
}

async function scenarioC() {
  console.log('\n[C] 停服后 cp 失败：服务必须被拉回，基线不动');
  const ctx = makeCtx('C', { markers: ['cp_fail'] });
  try {
    const code = await runCutover(ctx.env);
    const md5 = md5File(path.join(ctx.site, 'data', 'game.db'));
    check(code === 2, `退出码 2（实际 ${code}）`);
    check(existsSync(path.join(ctx.state, 'active')), '服务已自动拉起');
    check(md5 === ctx.baseMd5, '基线库未被改动');
    check(ctx.errs.some((l) => l.includes('已恢复服务')), '日志明确「已恢复服务（未换库）」');
    results.push(['C 停服后失败兜底', code === 2 && existsSync(path.join(ctx.state, 'active'))]);
  } finally { ctx.cleanup(); }
}

async function scenarioD() {
  console.log('\n[D] 换库后 health 失败：自动回滚到基线');
  const ctx = makeCtx('D', { probe: true });
  try {
    const code = await runCutover(ctx.env);
    const md5 = md5File(path.join(ctx.site, 'data', 'game.db'));
    check(code === 2, `退出码 2（实际 ${code}）`);
    check(md5 === ctx.baseMd5, '回滚后 md5 与基线一致');
    check(existsSync(path.join(ctx.state, 'active')), '回滚后服务处于 active');
    check(ctx.errs.some((l) => l.includes('切换后服务没起来')), '原因记录为「切换后服务没起来」');
    check(ctx.errs.some((l) => l.includes('已强制回滚')), '日志明确「已强制回滚」');
    results.push(['D 换库后失败回滚', code === 2 && md5 === ctx.baseMd5]);
  } finally { ctx.cleanup(); }
}

async function scenarioE() {
  console.log('\n[E] 回滚本身失败：退出码 3，不谎报成功');
  const ctx = makeCtx('E', { probe: true, markers: ['mv_fail'] });
  try {
    const code = await runCutover(ctx.env);
    check(code === 3, `退出码 3（实际 ${code}）`);
    check(ctx.errs.some((l) => l.includes('回滚失败')), '日志明确「回滚失败，需要人工介入」');
    check(ctx.errs.some((l) => l.includes('回滚时文件操作失败')), '在文件操作处就报错，没走到「health ok」');
    results.push(['E 回滚失败', code === 3]);
  } finally { ctx.cleanup(); }
}

async function scenarioF() {
  console.log('\n[F] --preflight 只读：不停服、不写站点');
  const ctx = makeCtx('F', { preflight: true });
  try {
    const before = dataSnapshot(ctx.site);
    const code = await runCutover(ctx.env);
    const after = dataSnapshot(ctx.site);
    check(code === 0, `退出码 0（实际 ${code}）`);
    check(ctx.logs.some((l) => l.includes('PREFLIGHT PASS')), '日志出现 PREFLIGHT PASS');
    check(!ctx.cmds.some((c) => c.includes('systemctl --user stop')), '没有任何 stop 调用');
    check(!ctx.cmds.some((c) => c.includes('systemctl --user start')), '没有任何 start 调用');
    check(JSON.stringify(before) === JSON.stringify(after), '站点 data 目录逐文件 md5/子目录条目数未变');
    check(existsSync(path.join(ctx.state, 'active')), '服务仍在 active');
    results.push(['F 预检只读', code === 0 && JSON.stringify(before) === JSON.stringify(after)]);
  } finally { ctx.cleanup(); }
}

async function scenarioG() {
  console.log('\n[G] 传输失败（upload 抛错）：不停服、基线不动');
  const ctx = makeCtx('G', { uploadFail: true });
  try {
    const code = await runCutover(ctx.env);
    const md5 = md5File(path.join(ctx.site, 'data', 'game.db'));
    check(code === 2, `退出码 2（实际 ${code}）`);
    check(md5 === ctx.baseMd5, '基线库未被改动');
    check(existsSync(path.join(ctx.state, 'active')), '服务始终 active（从未停服）');
    check(!ctx.cmds.some((c) => c.includes('systemctl --user stop')), '上传失败发生在停服之前，没有 stop 调用');
    check(ctx.errs.some((l) => l.includes('模拟上传失败')), '原因记录为「模拟上传失败」');
    results.push(['G 传输失败', code === 2 && md5 === ctx.baseMd5]);
  } finally { ctx.cleanup(); }
}

try {
  await scenarioA();
  await scenarioB();
  await scenarioC();
  await scenarioD();
  await scenarioE();
  await scenarioF();
  await scenarioG();
  console.log('\n[cutover-sim] 汇总');
  for (const [n, ok] of results) console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${n}`);
  if (failures) { console.error(`\n[cutover-sim] ✗ ${failures} 项断言失败`); process.exitCode = 1; }
  else console.log('\n[cutover-sim] PASS 全部场景通过（未触碰生产）');
} catch (e) {
  console.error('[cutover-sim] ✗ 夹具/执行异常：' + (e && e.message ? e.message : e));
  process.exitCode = 1;
}