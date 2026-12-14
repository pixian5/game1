// 层二切换/回滚流程（可注入环境的库）
//
// 从 tools/drill_cutover.mjs 抽出来，原因：这段逻辑是唯一会真实停生产的操作，
// 却因为需要 Instabox 授权与低峰窗口，从来没被完整跑过（last_drill 停在 2026-11-30）。
// 抽成库后，tools/cutover_selftest.mjs 可以用假的 systemctl/curl/age 在一个临时沙箱里
// 走完「停服 → WAL checkpoint → 留档 → 换库 → 起服前比对 md5 → 起服 → health/计数 → 回滚 → md5 回基线」
// 以及三条失败分支（停服后 cp 失败、换库后 health 失败、回滚失败），完全不碰生产。
//
// 约定：本文件不引入 Instabox SDK，也不读环境变量；所有外部能力由调用方注入。
//   env.run(cmd, timeoutMs?)   → { code, out }         在目标机执行一条 shell 命令
//   env.runLocal(bin, args)    → { code, out }         在本机执行一条命令（age 解密、node sqlite）
//   env.upload(path, content)  → Promise<void>         把内容写到目标机指定路径（.cutover.b64）
//   env.site                   → 目标机站点目录，默认由 CLI 传 /data/neon-heart
//   env.port / env.unit        → health 端口、systemd unit 名
//   env.ageBin / env.ageKey    → 本机 age 可执行文件与私钥
//   env.preflight              → true 时只读预检到此为止
//   env.assumeYes              → true 时跳过 3 秒确认缓冲
//   env.healthWaitMs           → health 轮询上限（默认 30000；自测里调小）
//   env.log / env.error        → 日志（默认 console.log / console.error）

import { readFileSync, writeFileSync, unlinkSync, existsSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';

export async function runCutover(env) {
  const run = env.run;
  const runLocal = env.runLocal;
  const upload = env.upload;
  const site = env.site;
  const ageBin = env.ageBin;
  const ageKey = env.ageKey;
  const port = env.port || '8081';
  const unit = env.unit || 'neon-heart.service';
  const preflight = !!env.preflight;
  const assumeYes = !!env.assumeYes;
  const healthWaitMs = env.healthWaitMs || 30000;
  const logFn = env.log || ((m) => console.log(m));
  const errFn = env.error || ((m) => console.error(m));
  const emit = env.emit || ((m) => console.log(m));
  const t0 = Date.now();
  const log = (m) => logFn(`[cutover${preflight ? ':preflight' : ''} +${((Date.now() - t0) / 1000).toFixed(1)}s] ${m}`);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  if (!site) throw new Error('runCutover 缺少 site');
  if (typeof run !== 'function' || typeof runLocal !== 'function' || typeof upload !== 'function') {
    throw new Error('runCutover 缺少 run/runLocal/upload');
  }

  function must(cond, msg) { if (!cond) throw new Error(msg); }

  async function md5() {
    const r = await run(`md5sum ${site}/data/game.db`);
    must(r.code === 0, '容量 md5 失败：' + r.out);
    return r.out.split(/\s+/)[0];
  }
  async function healthOk(waitMs = healthWaitMs) {
    const deadline = Date.now() + waitMs;
    while (Date.now() < deadline) {
      const r = await run(`curl -s -m 3 http://127.0.0.1:${port}/api/health`);
      if (r.code === 0 && r.out.includes('"ok"')) return r.out;
      await sleep(500);
    }
    return null;
  }

  let serviceStopped = false;
  async function stop() {
    // 先标记「可能已停」：即使 systemctl 调用超时/报错，异常兜底也要尝试 start，
    // 避免停服后 cp 失败把生产服务留在停止状态（旧逻辑只看 swapped，会漏这一段）。
    serviceStopped = true;
    const r = await run(`systemctl --user stop ${unit}`);
    must(r.code === 0, `停服失败：${r.out || r.code}`);
  }
  async function start() {
    const r = await run(`systemctl --user start ${unit}`);
    must(r.code === 0, `起服失败：${r.out || r.code}`);
    serviceStopped = false;
  }
  async function checkpointWal() {
    // 停服后若 WAL 非空，先把已提交事务 checkpoint 进主库，再复制基线。
    // 否则「只 cp game.db 再 rm wal」会丢掉 WAL 里尚未合并的数据。
    const st = await run(`stat -c '%s' ${site}/data/game.db-wal 2>/dev/null || echo 0`);
    const bytes = Number(st.out.trim() || 0);
    if (!bytes) { log('WAL 0 字节，无需 checkpoint'); return 0; }
    const ck = await run(`cd ${site} && node --no-warnings -e "const{DatabaseSync}=require('node:sqlite');const d=new DatabaseSync('data/game.db');d.exec('PRAGMA wal_checkpoint(TRUNCATE)');d.close()"`);
    must(ck.code === 0, `WAL checkpoint 失败：${ck.out}`);
    const after = await run(`stat -c '%s' ${site}/data/game.db-wal 2>/dev/null || echo 0`);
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
    // 回滚的文件操作必须校验：旧版直接丢掉 run 的返回值，
    // 若 mv 失败会留下「库不存在但服务能起」的假象，最后只能靠 md5 失败才发现。
    const restore = await run(`cd ${site} && rm -f data/game.db data/game.db-wal data/game.db-shm && mv ${preDrill} data/game.db`);
    must(restore.code === 0, '回滚时文件操作失败：' + restore.out);
    await start();
    const h = await healthOk(healthWaitMs);
    must(h, '回滚后服务没起来');
    const after = await md5();
    log(`回滚完成，用时 ${((Date.now() - t) / 1000).toFixed(1)}s，md5=${after}`);
    rolledBack = true;
    swapped = false;
    return after;
  }

  try {
    if (!assumeYes && !preflight) {
      log('3 秒后开始（真实停服两段），Ctrl-C 可中止');
      await sleep(3000);
    }

    // 1) 基线
    let baseMd5 = await md5();
    const h0 = await healthOk(10000);
    must(h0, '演练前线上 health 不正常，先查故障再演练');
    const active = await run(`systemctl --user is-active ${unit}`);
    must(active.code === 0 && active.out === 'active', `演练前服务不是 active：${active.out || active.code}`);
    log(`基线 md5=${baseMd5}  health=ok  service=active`);

    // 1b) 演练环境预检：这些条件不满足时，正式流程会在文件操作或停服阶段才失败。
    const fragment = await run(`systemctl --user show ${unit} -p FragmentPath --value`);
    must(fragment.code === 0 && fragment.out, `服务 unit 没有 FragmentPath：${fragment.out || fragment.code}`);
    const unitFile = await run(`test -f ${fragment.out}`);
    must(unitFile.code === 0, `服务 unit 文件不存在：${fragment.out}`);
    const canStop = await run(`systemctl --user show ${unit} -p CanStop --value`);
    must(canStop.code === 0 && canStop.out === 'yes', `服务不可停止（CanStop=${canStop.out || canStop.code}）`);
    const writable = await run(`test -w ${site} && test -w ${site}/data && echo ok`);
    must(writable.code === 0 && writable.out === 'ok', `站点或 data 目录不可写：${writable.out || writable.code}`);
    const df = await run(`df -Pk ${site}/data | tail -1`);
    must(df.code === 0 && df.out, `读取 /data 可用空间失败：${df.out || df.code}`);
    const availKb = Number(df.out.trim().split(/\s+/)[3]);
    must(Number.isFinite(availKb) && availKb >= 65536, `/data 可用空间不足 64 MiB：${availKb} KB`);
    const leftover = await run(`find ${site}/data -maxdepth 1 -name '.cutover*' -print`);
    must(leftover.code === 0 && !leftover.out, `发现上次失败残留的 .cutover 文件：${leftover.out}`);
    const preDrills = await run(`ls -1 ${site}/data/game.db.pre-drill-* 2>/dev/null | wc -l`);
    const preDrillCount = Number(preDrills.out.trim() || 0);
    log(`环境 OK | unit=${fragment.out} | CanStop=yes | data 可写 | 可用 ${(availKb / 1024).toFixed(0)} MiB | 历史 pre-drill ${preDrillCount} 份`);

    // 2) 最新快照 → 本机解密
    const ls = await run(`ls -1t ${site}/data/backups/*.db.age 2>/dev/null | head -1`);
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
    const dec = await runLocal(ageBin, ['-d', '-i', ageKey, '-o', plainPath, cipherPath]);
    must(dec.code === 0, 'age 解密失败：' + dec.out);
    try { unlinkSync(cipherPath); } catch (_) {}
    // --no-warnings：node:sqlite 会往 stderr 打 ExperimentalWarning，混进 stdout 会把 JSON 解析带偏
    const chk = await runLocal(process.execPath, ['--no-warnings', '-e',
      `const{DatabaseSync}=require('node:sqlite');const d=new DatabaseSync(${JSON.stringify(plainPath)},{readOnly:true});` +
      `console.log(JSON.stringify({integrity:d.prepare('PRAGMA integrity_check').get().integrity_check,` +
      `users:d.prepare('select count(*) c from users').get().c,saves:d.prepare('select count(*) c from saves').get().c}))`]);
    must(chk.code === 0, '快照 integrity 检查失败：' + chk.out);
    // 只取形如 {...} 的那一行，避免任何警告/进度行混进来
    const jsonLine = chk.out.split('\n').map((l) => l.trim()).filter((l) => l.startsWith('{')).pop();
    must(jsonLine, '快照计数输出里找不到 JSON：' + chk.out);
    const stat = JSON.parse(jsonLine);
    must(stat.integrity === 'ok', '快照 integrity_check 不是 ok：' + stat.integrity);
    log(`快照校验 ok：users=${stat.users} saves=${stat.saves}`);
    const plainSize = readFileSync(plainPath).length;
    log(`明文 ${plainSize} 字节`);

    if (preflight) {
      // 只读预检到此为止：没有写沙箱、没有停服、没有换库。
      // 把密钥、快照、integrity、服务状态问题提前暴露，正式窗口只做切换与回滚。
      log(`PREFLIGHT PASS：基线/服务/快照/解密/integrity 全部通过；未停服、未写沙箱（快照 users=${stat.users} saves=${stat.saves}）`);
      return 0;
    }

    // 3) 明文传沙箱
    await upload(`${site}/data/.cutover.b64`, readFileSync(plainPath).toString('base64'));
    const dec2 = await run(`cd ${site}/data && base64 -d .cutover.b64 > .cutover.db && rm -f .cutover.b64 && chmod 600 .cutover.db && md5sum .cutover.db`);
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
    const cp = await run(`cd ${site} && cp -p data/game.db ${preDrill} && rm -f data/game.db-wal data/game.db-shm && mv data/.cutover.db data/game.db && chmod 600 data/game.db && ls -l ${preDrill}`);
    must(cp.code === 0, '切换时文件操作失败：' + cp.out);
    swapped = true;
    // 关键口径：md5 必须在**起服务之前**比。服务一启动就会打开库（WAL/迁移/审计），
    // 主库文件的字节会变，拿「启动后」的 md5 去比快照文件必然对不上（2026-11-30 第一次演练就踩了）。
    const md5AfterSwap = await md5();
    log(`换库完成（${((Date.now() - tSwitch) / 1000).toFixed(1)}s）md5=${md5AfterSwap}`);
    must(md5AfterSwap === cutMd5, `换库后 md5 ${md5AfterSwap} ≠ 新库 ${cutMd5}`);
    await start();
    const h1 = await healthOk(healthWaitMs);
    must(h1, '切换后服务没起来');
    const cnt = await run(`cd ${site} && node --no-warnings -e "const{DatabaseSync}=require('node:sqlite');const d=new DatabaseSync('data/game.db',{readOnly:true});console.log(JSON.stringify({u:d.prepare('select count(*) c from users').get().c,s:d.prepare('select count(*) c from saves').get().c,i:d.prepare('PRAGMA integrity_check').get().integrity_check}))"`);
    const cntLine = cnt.out.split('\n').map((l) => l.trim()).filter((l) => l.startsWith('{')).pop();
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
    await run(`cd ${site} && rm -f data/.cutover.b64 data/.cutover.db`);
    log(`PASS：切换 → 回滚 全程 ${((Date.now() - t0) / 1000).toFixed(1)}s，md5 回到基线 ${baseMd5}`);
    emit(`[cutover] 快照 ${backupName}（users=${stat.users} saves=${stat.saves}）已演练切换与回滚`);
    return 0;
  } catch (e) {
    errFn('[cutover] ✗ ' + (e && e.message ? e.message : e));
    if (swapped && !rolledBack) {
      try {
        const m = await rollback('异常兜底');
        if (m !== (await md5())) throw new Error('回滚后自检不一致');
        errFn('[cutover] 已强制回滚，线上恢复基线');
        return 2;
      } catch (e2) {
        errFn('[cutover] ✗✗ 回滚失败，需要人工介入：' + (e2 && e2.message ? e2.message : e2));
        return 3;
      }
    } else if (serviceStopped) {
      // 已停服但还没走到换库（例如 checkpoint、cp 或 mv 失败）：必须把服务拉回来。
      try {
        await start();
        const h = await healthOk(healthWaitMs);
        must(h, '失败兜底起服后 health 不正常');
        errFn('[cutover] 已恢复服务（未换库，线上基线未动）');
        return 2;
      } catch (e2) {
        errFn('[cutover] ✗✗ 服务未恢复，需要人工介入：' + (e2 && e2.message ? e2.message : e2));
        return 3;
      }
    }
    return 2;
  } finally {
    if (plainPath && existsSync(plainPath)) { try { unlinkSync(plainPath); } catch (_) {} }
  }
}