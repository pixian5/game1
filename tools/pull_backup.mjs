#!/usr/bin/env node
/* 把 Instabox 沙箱上的最新数据库快照拉到开发机的持久卷。
 *
 * 背景（v0.9.13）：uw/ue 两台自有服务器已由用户删除，沙箱里的 rsync 异地推送停用。
 * 沙箱是临时环境（重建/销毁即丢盘），只留沙箱内的 14 份快照仍然等于没有异地备份；
 * 这里把同一批快照定期拉到开发机（/home/user 是跨会话持久卷），构成第二份副本。
 *
 * v0.9.19 加密落地：沙箱备份产物改成 age 公钥密文（game-<ts>.db.age），沙箱只有公钥。
 * 本机拉取后：
 *   - 密文原样保存（本地同样只留 14 份）；
 *   - 用私钥解密到临时文件（600）做 integrity_check，校验完立刻删明文；
 *   - 解密失败说明「密文损坏或公钥被替换」，保留密文并退出非零（由 pull-daily.sh 告警）。
 *
 * 用法：
 *   node tools/pull_backup.mjs            拉最新一份到 /home/user/backups/neon-heart/
 *   node tools/pull_backup.mjs --list     只列出沙箱上现有快照与「最近成功时间」，不下载
 *   OUT_DIR=... node tools/pull_backup.mjs  改本地存放目录
 *   AGE_KEY=... 指定私钥（默认 /home/user/neon-backup/backup-key.txt）
 *   AGE_BIN=... 指定 age 可执行文件（默认 PATH 里的 age）
 *   INSTABOX_RUN=... 指定远程执行基建（默认 /home/user/instabox-run.js，不进仓库）
 *
 * 注意：远程执行基建含沙箱 API key，私钥可解密全部备份，两者都是本机私料，不要提交进仓库。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

const RUN = process.env.INSTABOX_RUN || '/home/user/instabox-run.js';
const OUT_DIR = process.env.OUT_DIR || '/home/user/backups/neon-heart';
const REMOTE_DIR = '/data/neon-heart/data/backups';
const AGE_KEY = process.env.AGE_KEY || path.join(os.homedir(), 'neon-backup', 'backup-key.txt');
// 2026-11-29：容器重启会清掉 /usr/local/bin 里的 age，优先用持久卷上的副本
const AGE_BIN = process.env.AGE_BIN
  || (existsSync('/home/user/bin/age') ? '/home/user/bin/age'
    : existsSync('/usr/local/bin/age') ? '/usr/local/bin/age' : 'age');

if (!fs.existsSync(RUN)) {
  console.error(`找不到远程执行基建：${RUN}`);
  console.error('请设置 INSTABOX_RUN 指向 instabox-run.js（本机私料，不进仓库）');
  process.exit(2);
}

// 执行一条远程命令，返回标准输出。
// 实测量到 instabox-run.js 的输出格式是「第一行 EXIT:n，其后才是 stdout」，不是把 EXIT 放末尾。
function remote(cmd) {
  const raw = execFileSync(process.execPath, [RUN, cmd], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  const lines = raw.split('\n');
  const exitIdx = lines.findIndex(l => /^EXIT:\d+/.test(l.trim()));
  if (exitIdx < 0) throw new Error(`无法解析远程执行结果：${cmd}`);
  const exit = Number(lines[exitIdx].trim().slice(5));
  const body = lines.slice(exitIdx + 1).join('\n').replace(/^\s+|\s+$/g, '');
  if (exit !== 0) throw new Error(`远程命令失败（退出码 ${exit}）：${cmd}`);
  return body;
}

// 校验一个 SQLite 文件的完整性与核心表计数。
function verify(file) {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    const integrity = db.prepare('PRAGMA integrity_check').get().integrity_check;
    const users = db.prepare('SELECT COUNT(*) AS n FROM users').get().n;
    const saves = db.prepare('SELECT COUNT(*) AS n FROM saves').get().n;
    return { integrity, users, saves };
  } finally {
    db.close();
  }
}

// 分开取三样东西：文件列表、最近成功时间、目录占用。拼一条命令时标记解析容易出错，不值得省这一次调用。
// 同时列 .db.age（新）与 .db（过渡期兼容），按修改时间倒序，取最新一份。
const listPart = remote(`ls -1t ${REMOTE_DIR}/game-*.db.age ${REMOTE_DIR}/game-*.db 2>/dev/null | head -20`);
const lastOk = remote(`cat /data/neon-heart/data/last_backup_success 2>/dev/null`);
const size = remote(`du -sh ${REMOTE_DIR} 2>/dev/null`);
// ls 输出的是绝对路径，按 basename 判断前缀，别直接拿整条路径匹配
const files = listPart.split('\n').map(l => l.trim()).filter(f => /^game-/.test(path.basename(f)));

if (!files.length) {
  console.error('沙箱上没有任何快照文件——先确认 /data/neon-heart/backup.sh 是否成功执行');
  process.exit(1);
}

console.log(`沙箱快照 ${files.length} 份，目录占用 ${size || '未知'}`);
console.log(`最近成功时间：${lastOk.trim() || '未知'}`);
console.log(`最新一份：${files[0]}`);

if (process.argv.includes('--list')) process.exit(0);

// 只取最新一份：base64 走 stdout，避免额外依赖
const name = path.basename(files[0]);
const encrypted = name.endsWith('.age');
const b64 = remote(`base64 -w0 ${files[0]}`).replace(/\s+/g, '');
const buf = Buffer.from(b64, 'base64');
if (!buf.length) {
  console.error('下载到 0 字节，放弃写入');
  process.exit(1);
}

fs.mkdirSync(OUT_DIR, { recursive: true });
const target = path.join(OUT_DIR, name);
const tmp = target + '.part';
fs.writeFileSync(tmp, buf, { mode: 0o600 });
fs.renameSync(tmp, target);

let check;
if (encrypted) {
  // 密文保存成功后再解密校验；校验只写临时文件（600），读完立刻删
  if (!fs.existsSync(AGE_KEY)) {
    console.error(`找不到私钥：${AGE_KEY}（没有它无法校验新快照，密文已保存到 ${target}）`);
    process.exit(2);
  }
  const plain = path.join(OUT_DIR, '.verify-tmp.db');
  try {
    const out = execFileSync(AGE_BIN, ['-d', '-i', AGE_KEY, target], { maxBuffer: 512 * 1024 * 1024 });
    fs.writeFileSync(plain, out, { mode: 0o600 });
    check = verify(plain);
  } catch (err) {
    // 解密失败 = 密文损坏，或沙箱公钥被替换成攻击者的公钥 —— 必须告警，别静默
    console.error(`解密失败（密文已保留供排查）：${err.message}`);
    process.exit(1);
  } finally {
    try { fs.unlinkSync(plain); } catch { /* 临时明文可能没生成，忽略 */ }
  }
} else {
  try {
    check = verify(target);
  } catch (err) {
    fs.unlinkSync(target);
    console.error(`快照无法打开，已删除：${err.message}`);
    process.exit(1);
  }
}

if (check.integrity !== 'ok') {
  if (encrypted) {
    console.error(`完整性校验失败（${check.integrity}），密文保留供排查`);
  } else {
    fs.unlinkSync(target);
    console.error(`完整性校验失败（${check.integrity}），已删除`);
  }
  process.exit(1);
}

// 本地同样只留最近 14 份（.db.age 与过渡期的 .db 统一按修改时间排序）
const keep = 14;
const all = fs.readdirSync(OUT_DIR)
  .filter(f => /^game-(.*\.db|.*\.db\.age)$/.test(f))
  .map(f => ({ f, t: fs.statSync(path.join(OUT_DIR, f)).mtimeMs }))
  .sort((a, b) => b.t - a.t);
for (const item of all.slice(keep)) fs.unlinkSync(path.join(OUT_DIR, item.f));

fs.writeFileSync(path.join(OUT_DIR, 'last_pull.txt'),
  `${new Date().toISOString()}  ${name}  encrypted=${encrypted ? 'age' : 'no'}  integrity=${check.integrity} users=${check.users} saves=${check.saves}\n`);

console.log(`已保存 ${target}（${buf.length} 字节）`);
console.log(`校验：完整性 ${check.integrity}，用户 ${check.users}，云存档 ${check.saves}`);
console.log(`本地保留 ${Math.min(all.length, keep)} 份`);
