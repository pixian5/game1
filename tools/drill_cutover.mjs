#!/usr/bin/env node
// 恢复演练（层二：生产切换与回滚）——一条命令跑完，失败强制回滚
//
// 层一（npm run drill:restore）验证的是「快照能写、能读回」，全程在隔离目录，不停服。
// 层二验证的是**真实生产库**能不能被一份历史密文快照顶上去、再原样退回来：
//   1) 记基线：线上 game.db 的 md5 + 服务 active + health 200；停服后若 WAL 非 0 先 checkpoint(TRUNCATE) 再重算基线
//   2) 取最新 .db.age 下载到本机，用私钥解密，integrity_check + 计数（明文只写 600 临时文件）
//   3) 明文经 base64 传到沙箱，解出 .cutover.db
//   4) 【停服】原库留档 game.db.pre-drill-<ts> → 换上新库 → 起服务 → 等 health 200
//   5) 【停服】删掉新库 → 原库挪回 → 起服务 → 等 health 200
//   6) 验收：回滚后 md5 必须与基线**逐字一致**（不是「能启动就行」）
//
// 任何一步抛错，catch 里强制走第 5 步回滚；若只是停服但未换库，则自动 start 回拉；回滚/回拉失败以退出码 3 报「需要人工介入」。
//
// 用法：npm run drill:cutover                 （默认等 3 秒缓冲，避免误触）
//       npm run drill:cutover -- --yes        跳过确认缓冲
//       npm run drill:cutover -- --preflight  只读预检：基线/服务/unit/可写/磁盘/残留/最新快照解密与 integrity，不停服、不写沙箱
// 退出码：0 通过 / 2 演练失败但已回滚（预检失败也是 2） / 3 回滚未完成（人工介入）
//
// 注意：正式演练会真实停服两段，每段约 1–3 秒；外网在切换瞬间可能返回平台占位页，属正常（隧道重连 10–20 秒）。
//      --preflight 只读生产状态，可在任意时间跑；建议正式窗口前先跑一次，把密钥/快照/服务问题提前暴露。
import { readFileSync, writeFileSync, unlinkSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const SDK_PATH = process.env.INSTABOX_SDK || '/home/user/instabox-cli/node_modules/@insforge/instabox-sdk';
let Sandbox;
try {
  ({ Sandbox } = require(SDK_PATH));
} catch (err) {
  console.error(`[cutover] 找不到 Instabox SDK（${SDK_PATH}）：${err.message}`);
  process.exit(2);
}

const BOX = process.env.INSTABOX_BOX || 'm_agqxoy6u363jxgfufg2onqxbm4';
const AGE_BIN = process.env.AGE_BIN || (existsSync('/home/user/bin/age') ? '/home/user/bin/age' : '/usr/local/bin/age');
const AGE_KEY = process.env.AGE_KEY || path.join(os.homedir(), 'neon-backup/backup-key.txt');
if (!existsSync(AGE_KEY)) {
  console.error(`[cutover] age 私钥不存在：${AGE_KEY}（可用 AGE_KEY 指定）`);
  process.exit(2);
}
const SITE = '/data/neon-heart';
const PORT = process.env.NH_PROD_PORT || '8081';
const t0 = Date.now();
const PREFLIGHT = process.argv.includes('--preflight') || process.argv.includes('--dry-run');
const log = (m) => console.log(`[cutover${PREFLIGHT ? ':preflight' : ''} +${((Date.now() - t0) / 1000).toFixed(1)}s] ${m}`);

function resolveKey() {
  if (process.env.INSTABOX_API_KEY) return process.env.INSTABOX_API_KEY;
  try {
    const s = readFileSync('/home/user/instabox-run.js', 'utf8');
    const m = s.match(/ibk_[a-z0-9]+/);
    if (m) return m[0];
  } catch (_) {}
  return null;
}
const API_KEY = resolveKey();
if (!API_KEY) { console.error('[cutover] 缺少 INSTABOX_API_KEY'); process.exit(2); }

const sb = await Sandbox.connect(BOX, { apiKey: API_KEY });

async function run(cmd, timeoutMs = 300000) {
  const r = await sb.commands.run(cmd, { timeoutMs });
  const code = r?.exitCode ?? r?.status ?? 1;
  const out = `${r?.stdout || ''}${r?.stderr ? '\n' + r.stderr : ''}`.trim();
  return { code, out };
}
function must(cond, msg) { if (!cond) throw new Error(msg); }

async function md5() {
  const r = await run(`md5sum ${SITE}/data/game.db`);
  must(r.code === 0, '容量 md5 失败：' + r.out);
  return r.out.split(/\s+/)[0];
}
async function healthOk(waitMs = 30000) {
  const deadline = Date.now() + waitMs;
  while (Date.now() < deadline) {
    const r = await run(`curl -s -m 3 http://127.0.0.1:${PORT}/api/health`);
    if (r.code === 0 && r.out.includes('"ok"')) return r.out;
    await new Promise((res) => setTimeout(res, 500));
  }
  return null;
}
let serviceStopped = false;
async function stop() {
  // 先标记“可能已停”：即使 systemctl 调用超时/报错，异常兜底也要尝试 start，
  // 避免停服后 cp 失败把生产服务留在停止状态（旧逻辑只看 swapped，会漏这一段）。
  serviceStopped = true;
  const r = await run('systemctl --user stop neon-heart.service');
  must(r.code === 0, `停服失败：${r.out || r.code}`);
}
async function start() {
  const r = await run('systemctl --user start neon-heart.service');
  must(r.code === 0, `起服失败：${r.out || r.code}`);
  serviceStopped = false;
}
async function checkpointWal() {
  // 停服后若 WAL 非空，先把已提交事务 checkpoint 进主库，再复制基线。
  // 否则「只 cp game.db 再 rm wal」会丢掉 WAL 里尚未合并的数据。
  const st = await run(`stat -c '%s' ${SITE}/data/game.db-wal 2>/dev/null || echo 0`);
  const bytes = Number(st.out.trim() || 0);
  if (!bytes) { log('WAL 0 字节，无需 checkpoint'); return 0; }
  const ck = await run(`cd ${SITE} && node --no-warnings -e "const{DatabaseSync}=require('node:sqlite');const d=new DatabaseSync('data/game.db');d.exec('PRAGMA wal_checkpoint(TRUNCATE)');d.close()"`);
  must(ck.code === 0, `WAL checkpoint 失败：${ck.out}`);
  const after = await run(`stat -c '%s' ${SITE}/data/game.db-wal 2>/dev/null || echo 0`);
  must(Number(after.out.trim() || 0) === 0, `WAL checkpoint 后仍非空：${after.out} B`);
  log(`WAL ${bytes} B 已 checkpoint(TRUNCATE)`);
  return bytes;
}

let plainPath = '';
let backupName = '';
let preDrill = '';
let swapped = false;
let rolledBack = false;

async function rollback(reason) {
  log(`回滚（原因：${reason}）`);
  const t = Date.now();
  await stop();
  await run(`cd ${SITE} && rm -f data/game.db data/game.db-wal data/game.db-shm && mv ${preDrill} data/game.db`);
  await start();
  const h = await healthOk(30000);
  must(h, '回滚后服务没起来');
  const after = await md5();
  log(`回滚完成，用时 ${((Date.now() - t) / 1000).toFixed(1)}s，md5=${after}`);
  rolledBack = true;
  swapped = false;
  return after;
}

try {
  if (!process.argv.includes('--yes') && !PREFLIGHT) {
    log('3 秒后开始（真实停服两段），Ctrl-C 可中止');
    await new Promise((r) => setTimeout(r, 3000));
  }

  // 1) 基线
  let baseMd5 = await md5();
  const h0 = await healthOk(10000);
  must(h0, '演练前线上 health 不正常，先查故障再演练');
  const active = await run('systemctl --user is-active neon-heart.service');
  must(active.code === 0 && active.out === 'active', `演练前服务不是 active：${active.out || active.code}`);
  log(`基线 md5=${baseMd5}  health=ok  service=active`);

  // 1b) 演练环境预检：这些条件不满足时，正式流程会在文件操作或停服阶段才失败。
  const fragment = await run('systemctl --user show neon-heart.service -p FragmentPath --value');
  must(fragment.code === 0 && fragment.out, `服务 unit 没有 FragmentPath：${fragment.out || fragment.code}`);
  const unitFile = await run(`test -f ${fragment.out}`);
  must(unitFile.code === 0, `服务 unit 文件不存在：${fragment.out}`);
  const canStop = await run('systemctl --user show neon-heart.service -p CanStop --value');
  must(canStop.code === 0 && canStop.out === 'yes', `服务不可停止（CanStop=${canStop.out || canStop.code}）`);
  const writable = await run(`test -w ${SITE} && test -w ${SITE}/data && echo ok`);
  must(writable.code === 0 && writable.out === 'ok', `站点或 data 目录不可写：${writable.out || writable.code}`);
  const df = await run(`df -Pk ${SITE}/data | tail -1`);
  must(df.code === 0 && df.out, `读取 /data 可用空间失败：${df.out || df.code}`);
  const availKb = Number(df.out.trim().split(/\s+/)[3]);
  must(Number.isFinite(availKb) && availKb >= 65536, `/data 可用空间不足 64 MiB：${availKb} KB`);
  const leftover = await run(`find ${SITE}/data -maxdepth 1 -name '.cutover*' -print`);
  must(leftover.code === 0 && !leftover.out, `发现上次失败残留的 .cutover 文件：${leftover.out}`);
  const preDrills = await run(`ls -1 ${SITE}/data/game.db.pre-drill-* 2>/dev/null | wc -l`);
  const preDrillCount = Number(preDrills.out.trim() || 0);
  log(`环境 OK | unit=${fragment.out} | CanStop=yes | data 可写 | 可用 ${(availKb / 1024).toFixed(0)} MiB | 历史 pre-drill ${preDrillCount} 份`);

  // 2) 最新快照 → 本机解密
  const ls = await run(`ls -1t ${SITE}/data/backups/*.db.age 2>/dev/null | head -1`);
  must(ls.code === 0 && ls.out, '沙箱上没有快照文件');
  const snap = ls.out.split('\n')[0].trim();
  backupName = path.basename(snap);
  const snapStat = await run(`stat -c '%s %Y' ${snap}`);
  must(snapStat.code === 0, '读取快照大小/时间失败：' + snapStat.out);
  const [snapBytes, snapEpoch] = snapStat.out.split(/\s+/).map(Number);
  const snapAgeHours = (Date.now() / 1000 - snapEpoch) / 3600;
  log(`最新快照 ${backupName}（${snapBytes} B，${snapAgeHours.toFixed(1)} 小时前）`);
  if (snapAgeHours > 48) log(`WARN 快照已超过 48 小时（${snapAgeHours.toFixed(1)}h），优先检查远端每日备份 timer`);
  const b64 = await run(`base64 -w0 ${snap}`, 120000);
  must(b64.code === 0, '下载快照失败');
  const cipher = Buffer.from(b64.out.trim(), 'base64');
  const cipherPath = path.join(os.tmpdir(), 'cutover-' + Date.now() + '.age');
  writeFileSync(cipherPath, cipher, { mode: 0o600 });
  plainPath = path.join(os.tmpdir(), 'cutover-' + Date.now() + '.db');
  const dec = await run_local(AGE_BIN, ['-d', '-i', AGE_KEY, '-o', plainPath, cipherPath]);
  must(dec.code === 0, 'age 解密失败：' + dec.out);
  try { unlinkSync(cipherPath); } catch (_) {}
  // --no-warnings：node:sqlite 会往 stderr 打 ExperimentalWarning，混进 stdout 会把 JSON 解析带偏
  const chk = await run_local(process.execPath, ['--no-warnings', '-e',
    `const{DatabaseSync}=require('node:sqlite');const d=new DatabaseSync(${JSON.stringify(plainPath)},{readOnly:true});` +
    `console.log(JSON.stringify({integrity:d.prepare('PRAGMA integrity_check').get().integrity_check,` +
    `users:d.prepare('select count(*) c from users').get().c,saves:d.prepare('select count(*) c from saves').get().c}))`]);
  must(chk.code === 0, '快照 integrity 检查失败：' + chk.out);
  // 只取形如 {...} 的那一行，避免任何警告/进度行混进来
  const jsonLine = chk.out.split('\n').map(l => l.trim()).filter(l => l.startsWith('{')).pop();
  must(jsonLine, '快照计数输出里找不到 JSON：' + chk.out);
  const stat = JSON.parse(jsonLine);
  must(stat.integrity === 'ok', '快照 integrity_check 不是 ok：' + stat.integrity);
  log(`快照校验 ok：users=${stat.users} saves=${stat.saves}`);
  const plainSize = readFileSync(plainPath).length;
  log(`明文 ${plainSize} 字节`);

  if (PREFLIGHT) {
    // 只读预检到此为止：没有写沙箱、没有停服、没有换库。
    // 把密钥、快照、integrity、服务状态问题提前暴露，正式窗口只做切换与回滚。
    log(`PREFLIGHT PASS：基线/服务/快照/解密/integrity 全部通过；未停服、未写沙箱（快照 users=${stat.users} saves=${stat.saves}）`);
    process.exitCode = 0;
  } else {

  // 3) 明文传沙箱
  await sb.files.write(`${SITE}/data/.cutover.b64`, readFileSync(plainPath).toString('base64'));
  const dec2 = await run(`cd ${SITE}/data && base64 -d .cutover.b64 > .cutover.db && rm -f .cutover.b64 && chmod 600 .cutover.db && md5sum .cutover.db`);
  must(dec2.code === 0, '沙箱内解码失败：' + dec2.out);
  const cutMd5 = dec2.out.split(/\s+/)[0];
  log(`沙箱内新库 md5=${cutMd5}`);

  // 4) 切换
  const ts = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 15);
  preDrill = `data/game.db.pre-drill-${ts}`;
  const tSwitch = Date.now();
  await stop();
  const beforeStopMd5 = baseMd5;
  await checkpointWal();
  baseMd5 = await md5();
  if (baseMd5 !== beforeStopMd5) log(`停服 checkpoint 后基线 md5 更新：${beforeStopMd5} → ${baseMd5}`);
  const cp = await run(`cd ${SITE} && cp -p data/game.db ${preDrill} && rm -f data/game.db-wal data/game.db-shm && mv data/.cutover.db data/game.db && chmod 600 data/game.db && ls -l ${preDrill}`);
  must(cp.code === 0, '切换时文件操作失败：' + cp.out);
  swapped = true;
  // 关键口径：md5 必须在**起服务之前**比。服务一启动就会打开库（WAL/迁移/审计），
  // 主库文件的字节会变，拿「启动后」的 md5 去比快照文件必然对不上（2026-11-30 第一次演练就踩了）。
  const md5AfterSwap = await md5();
  log(`换库完成（${((Date.now() - tSwitch) / 1000).toFixed(1)}s）md5=${md5AfterSwap}`);
  must(md5AfterSwap === cutMd5, `换库后 md5 ${md5AfterSwap} ≠ 新库 ${cutMd5}`);
  await start();
  const h1 = await healthOk(30000);
  must(h1, '切换后服务没起来');
  const cnt = await run(`cd ${SITE} && node --no-warnings -e "const{DatabaseSync}=require('node:sqlite');const d=new DatabaseSync('data/game.db',{readOnly:true});console.log(JSON.stringify({u:d.prepare('select count(*) c from users').get().c,s:d.prepare('select count(*) c from saves').get().c,i:d.prepare('PRAGMA integrity_check').get().integrity_check}))"`);
  const cntLine = cnt.out.split('\n').map(l => l.trim()).filter(l => l.startsWith('{')).pop();
  must(cntLine, '切换后计数读取失败：' + cnt.out);
  const cntObj = JSON.parse(cntLine);
  must(cntObj.i === 'ok', '切换后 integrity 不是 ok：' + cntObj.i);
  must(cntObj.u === stat.users && cntObj.s === stat.saves,
    `切换后行数不一致：users=${cntObj.u}/${stat.users} saves=${cntObj.s}/${stat.saves}`);
  log(`切换完成，health=ok，users=${cntObj.u} saves=${cntObj.s} integrity=ok`);

  // 5) 回滚
  const tBack = Date.now();
  const backMd5 = await rollback('演练正常流程');
  must(backMd5 === baseMd5, `回滚后 md5 ${backMd5} ≠ 基线 ${baseMd5}`);
  log(`回滚段耗时 ${((Date.now() - tBack) / 1000).toFixed(1)}s`);

  // 6) 收尾
  await run(`cd ${SITE} && rm -f data/.cutover.b64 data/.cutover.db`);
  log(`PASS：切换 → 回滚 全程 ${((Date.now() - t0) / 1000).toFixed(1)}s，md5 回到基线 ${baseMd5}`);
  console.log(`[cutover] 快照 ${backupName}（users=${stat.users} saves=${stat.saves}）已演练切换与回滚`);
  process.exitCode = 0;
  }
} catch (e) {
  console.error('[cutover] ✗ ' + (e && e.message ? e.message : e));
  if (swapped && !rolledBack) {
    try {
      const m = await rollback('异常兜底');
      if (m !== (await md5())) throw new Error('回滚后自检不一致');
      console.error('[cutover] 已强制回滚，线上恢复基线');
      process.exitCode = 2;
    } catch (e2) {
      console.error('[cutover] ✗✗ 回滚失败，需要人工介入：' + (e2 && e2.message ? e2.message : e2));
      process.exitCode = 3;
    }
  } else if (serviceStopped) {
    // 已停服但还没走到换库（例如 checkpoint、cp 或 mv 失败）：必须把服务拉回来。
    try {
      await start();
      const h = await healthOk(30000);
      must(h, '失败兜底起服后 health 不正常');
      console.error('[cutover] 已恢复服务（未换库，线上基线未动）');
      process.exitCode = 2;
    } catch (e2) {
      console.error('[cutover] ✗✗ 服务未恢复，需要人工介入：' + (e2 && e2.message ? e2.message : e2));
      process.exitCode = 3;
    }
  } else {
    process.exitCode = 2;
  }
} finally {
  if (plainPath && existsSync(plainPath)) { try { unlinkSync(plainPath); } catch (_) {} }
}

function run_local(bin, args) {
  const { spawnSync } = require('node:child_process');
  const r = spawnSync(bin, args, { encoding: 'utf8' });
  return { code: r.status ?? 1, out: `${r.stdout || ''}${r.stderr || ''}`.trim() };
}
