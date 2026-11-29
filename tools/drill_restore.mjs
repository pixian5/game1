#!/usr/bin/env node
// 恢复演练（层一：临时实例闭环，不停服）——一条命令跑完并给出 PASS/FAIL
//
// 验证的不是「文件能打开」，而是「写入 → 备份 → 恢复 → 数据逐字还在」：
//   1) 取沙箱上最新一份密文快照（.db.age），下载到本机
//   2) 用本机私钥解密，integrity_check + 计数（明文只写 600 临时文件，校验后删除）
//   3) 把明文库与 drill 探针传到沙箱的隔离目录，复制一份站点，起 8099 实例
//   4) 注册演练账号 + 写云存档（带 marker），再用 backup_db 做一份新快照
//   5) 删库、用新快照替换、重启实例，用原 cookie 读回：revision 与 marker 必须逐字一致
//   6) 清理（停实例、删 /data/home/drill、删本机明文）
//
// 用法：npm run drill:restore
// 环境变量：INSTABOX_BOX（默认本项目实例）、INSTABOX_API_KEY（不设则从本机辅助脚本读取）、
//           AGE_BIN（默认 /usr/local/bin/age）、AGE_KEY（默认 ~/neon-backup/backup-key.txt）、
//           NH_DRILL_PORT（默认 8099）
// 退出码：0 通过；2 失败（失败时也会清理临时实例与明文）
//
// 只动沙箱的 /data/home/drill 隔离目录与 8099 端口，不碰线上站点与生产库。
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, unlinkSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { randomBytes } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const SDK_PATH = process.env.INSTABOX_SDK || '/home/user/instabox-cli/node_modules/@insforge/instabox-sdk';
let Sandbox;
try {
  ({ Sandbox } = require(SDK_PATH));
} catch (err) {
  console.error(`[drill] 找不到 Instabox SDK（${SDK_PATH}）：${err.message}`);
  process.exit(2);
}

const BOX = process.env.INSTABOX_BOX || 'm_agqxoy6u363jxgfufg2onqxbm4';
const AGE_BIN = process.env.AGE_BIN || (existsSync('/home/user/bin/age') ? '/home/user/bin/age' : '/usr/local/bin/age');
const AGE_KEY = process.env.AGE_KEY || path.join(os.homedir(), 'neon-backup/backup-key.txt');
const PORT = process.env.NH_DRILL_PORT || '8099';
const DRILL = '/data/home/drill';
const SNAP_DIR = '/data/neon-heart/data/backups';
const t0 = Date.now();
const log = (msg) => console.log(`[drill +${((Date.now() - t0) / 1000).toFixed(1)}s] ${msg}`);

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
if (!API_KEY) {
  console.error('[drill] 缺少 INSTABOX_API_KEY（也没能从本机辅助脚本读到）');
  process.exit(2);
}

const sb = await Sandbox.connect(BOX, { apiKey: API_KEY });

async function run(cmd, timeoutMs = 300000) {
  const r = await sb.commands.run(cmd, { timeoutMs });
  const code = r?.exitCode ?? r?.status ?? 1;
  const out = `${r?.stdout || ''}${r?.stderr ? '\n' + r.stderr : ''}`.trim();
  return { code, out };
}
function must(cond, msg) {
  if (!cond) throw new Error(msg);
}

let plainPath = '';
let okDone = false;
async function cleanup() {
  try { await run(`fuser -k ${PORT}/tcp 2>/dev/null; sleep 0.5; rm -rf ${DRILL}`, 60000); } catch (_) {}
  if (plainPath && existsSync(plainPath)) { try { unlinkSync(plainPath); } catch (_) {} }
}

try {
  // 1) 找最新快照并下载（base64 走 stdout，避免二进制经过文本通道）
  const list = await run(`ls -1t ${SNAP_DIR}/game-*.db.age 2>/dev/null | head -1`);
  const snap = list.out.split('\n')[0]?.trim();
  must(snap && snap.endsWith('.db.age'), `沙箱上没有密文快照：${list.out}`);
  log(`最新快照：${snap}`);
  const b64 = await run(`base64 -w0 ${snap}`, 120000);
  must(b64.code === 0 && b64.out.length > 1000, '下载密文失败');
  const cipher = Buffer.from(b64.out.trim(), 'base64');
  must(cipher.length > 1024, `密文长度异常：${cipher.length}`);
  log(`密文 ${cipher.length} 字节`);

  // 2) 本机解密 + 校验（明文只存在 600 临时文件里）
  shouldExist(AGE_KEY, `私钥不存在：${AGE_KEY}`);
  plainPath = path.join(os.tmpdir(), `drill-restore-${randomBytes(4).toString('hex')}.db`);
  const cipherPath = path.join(os.tmpdir(), `drill-restore-${randomBytes(4).toString('hex')}.age`);
  writeFileSync(cipherPath, cipher, { mode: 0o600 });
  try {
    execFileSync(AGE_BIN, ['-d', '-i', AGE_KEY, '-o', plainPath, cipherPath], { stdio: 'pipe' });
  } finally {
    try { unlinkSync(cipherPath); } catch (_) {}
  }
  must(existsSync(plainPath), '解密没有产出文件');
  const info = inspectDb(plainPath);
  must(info.integrity === 'ok', `解密库 integrity_check 不是 ok：${info.integrity}`);
  log(`解密库 integrity=ok users=${info.users} saves=${info.saves}`);

  // 3) 隔离站点 + 上传明文库 + 探针
  const prep = await run(`rm -rf ${DRILL} && mkdir -p ${DRILL}/data && cd /data/neon-heart && tar cf - --exclude=data --exclude=.backup --exclude='*.log' . | tar xf - -C ${DRILL} && echo READY`);
  must(prep.code === 0 && prep.out.includes('READY'), `准备隔离站点失败：${prep.out}`);
  await sb.files.write(`${DRILL}/data/game.db.b64`, readFileSync(plainPath).toString('base64'));
  const decode = await run(`base64 -d ${DRILL}/data/game.db.b64 > ${DRILL}/data/game.db && rm -f ${DRILL}/data/game.db.b64 && chmod 600 ${DRILL}/data/game.db && ls -l ${DRILL}/data/game.db`);
  must(decode.code === 0, `写入演练库失败：${decode.out}`);
  const probeSrc = readFileSync(new URL('../deploy/instabox/drill_probe.mjs', import.meta.url), 'utf8');
  await sb.files.write(`${DRILL}/drill_probe.mjs`, probeSrc);
  log('隔离站点与演练库就绪');

  // 4) 起临时实例 → 写数据
  await startInstance();
  const write = await run(`cd ${DRILL} && node --no-warnings drill_probe.mjs write`, 60000);
  const w = parseJson(write.out);
  must(w.ok, `写演练数据失败：${write.out}`);
  log(`写数据：${w.username} revision=${w.revision}`);

  // 5) 对演练库做新快照（模拟真实备份），替换后重启
  const snapOut = `${DRILL}/data/snap.db`;
  const bk = await run(`cd ${DRILL} && NH_DB=${DRILL}/data/game.db node server/backup_db.mjs ${snapOut}`, 60000);
  must(bk.code === 0, `备份快照失败：${bk.out}`);
  const stat = await run(`ls -l ${snapOut}`);
  must(stat.out.includes('snap.db'), `快照文件不存在：${stat.out}`);
  log(`新快照：${stat.out.trim()}`);
  await run(`fuser -k ${PORT}/tcp 2>/dev/null; sleep 0.6`, 30000);
  const replace = await run(`rm -f ${DRILL}/data/game.db ${DRILL}/data/game.db-wal ${DRILL}/data/game.db-shm && cp ${snapOut} ${DRILL}/data/game.db && chmod 600 ${DRILL}/data/game.db && echo REPLACED`);
  must(replace.code === 0 && replace.out.includes('REPLACED'), `替换库失败：${replace.out}`);
  await startInstance();
  log('已用快照替换并重启，开始读回');

  // 6) 读回校验
  const verify = await run(`cd ${DRILL} && node --no-warnings drill_probe.mjs verify`, 60000);
  const v = parseJson(verify.out);
  must(v.ok, `读回校验失败：${verify.out}`);
  log(`读回一致：revision=${v.revision} marker=${v.marker}`);

  okDone = true;
  console.log(`\n[drill] PASS：写入→备份→恢复→读回逐字一致（${w.username}，revision=${w.revision}，耗时 ${((Date.now() - t0) / 1000).toFixed(1)}s）`);
} catch (err) {
  console.error(`\n[drill] FAIL：${err.message}`);
} finally {
  await cleanup();
  console.log('[drill] 已清理：停 8099、删 /data/home/drill、删本机明文');
}
process.exit(okDone ? 0 : 2);

// ---------- 辅助 ----------
function shouldExist(p, msg) { if (!existsSync(p)) throw new Error(msg); }
function inspectDb(p) {
  // 用 node:sqlite 只读打开，拿 integrity_check 与两张表的计数
  const out = spawnSync(process.execPath, ['--no-warnings', '-e', `
    const { DatabaseSync } = require('node:sqlite');
    const db = new DatabaseSync(${JSON.stringify(p)}, { readOnly: true });
    const integrity = db.prepare('PRAGMA integrity_check').get().integrity_check;
    const count = (t) => { try { return db.prepare('SELECT COUNT(*) c FROM ' + t).get().c; } catch (_) { return -1; } };
    console.log(JSON.stringify({ integrity, users: count('users'), saves: count('saves') }));
    db.close();
  `], { encoding: 'utf8' });
  if (out.status !== 0) throw new Error(`打开解密库失败：${out.stderr || out.stdout}`);
  return JSON.parse(out.stdout.trim().split('\n').pop());
}
function parseJson(text) {
  const line = text.split('\n').map((s) => s.trim()).filter((s) => s.startsWith('{')).pop();
  if (!line) throw new Error(`没有 JSON 输出：${text}`);
  return JSON.parse(line);
}
async function startInstance() {
  const start = await run(`cd ${DRILL} && setsid nohup env NH_PORT=${PORT} NH_HOST=127.0.0.1 NH_DB=${DRILL}/data/game.db node --no-warnings server/index.mjs > instance.log 2>&1 < /dev/null & echo STARTED`);
  must(start.code === 0, `启动实例失败：${start.out}`);
  for (let i = 0; i < 40; i++) {
    const h = await run(`curl -fsS -m 2 http://127.0.0.1:${PORT}/api/health 2>/dev/null`);
    if (h.code === 0 && h.out.includes('"ok":true')) {
      must(h.out.includes('"database"'), `health 缺 database 字段：${h.out}`);
      return;
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  const tail = await run(`tail -20 ${DRILL}/instance.log 2>/dev/null`);
  throw new Error(`实例没有起来：${tail.out}`);
}
