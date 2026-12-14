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
//
// 结构：流程本体在 tools/cutover_lib.mjs（环境可注入）；本文件只负责解析参数、连 Instabox、注入 run/runLocal/upload。
//       离线自测跑 npm run test:cutover-sim：用假 systemctl/curl/age 复现停服与回滚，不需要授权、不碰生产。
import { readFileSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { runCutover } from './cutover_lib.mjs';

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
const PREFLIGHT = process.argv.includes('--preflight') || process.argv.includes('--dry-run');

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
  // Instabox SDK 在命令非零退出时会**抛 CommandExitError**，不是返回 exitCode。
  // 旧写法直接 await，等于把「curl 连不上（7）」「test 不存在（1）」这类预期失败变成致命异常：
  // healthOk 的轮询循环永远进不去，服务刚起 1 秒内必失败。这里统一转成 {code,out}。
  try {
    return pick(await sb.commands.run(cmd, { timeoutMs }));
  } catch (e) {
    if (e && typeof e.exitCode === 'number') {
      return { code: e.exitCode, out: `${e.stdout || ''}${e.stderr ? '\n' + e.stderr : ''}`.trim() };
    }
    throw e;
  }
}
function pick(r) {
  const code = r?.exitCode ?? r?.status ?? 1;
  const out = `${r?.stdout || ''}${r?.stderr ? '\n' + r.stderr : ''}`.trim();
  return { code, out };
}
function runLocal(bin, args) {
  const r = spawnSync(bin, args, { encoding: 'utf8' });
  return { code: r.status ?? 1, out: `${r.stdout || ''}${r.stderr || ''}`.trim() };
}

process.exitCode = await runCutover({
  run,
  runLocal,
  upload: async (remotePath, content) => { await sb.files.write(remotePath, content); },
  site: SITE,
  port: PORT,
  unit: 'neon-heart.service',
  ageBin: AGE_BIN,
  ageKey: AGE_KEY,
  preflight: PREFLIGHT,
  assumeYes: process.argv.includes('--yes'),
  log: console.log,
  error: console.error,
});