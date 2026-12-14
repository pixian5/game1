#!/usr/bin/env node
// 影子演练（shadow drill）：在真实机器上用**临时 user unit + 临时站点**跑完整切换/回滚
//
// 为什么需要它：层二正式演练要停生产，需授权与低峰窗口；离线沙箱（test:cutover-sim）只能证明控制流，
// 证明不了真 systemd 的退出码/依赖行为、真 age 解密、真 Instabox 传输、真 node:sqlite checkpoint。
// 影子演练把同一套流程放到生产机的另一个目录、另一个 unit、另一个端口上跑：
//   - 临时站点 /home/user/nh-shadow/site（合成 sqlite 基线 + 真实生产快照 .db.age）
//   - 临时 unit nh-shadow.service（一个只回 /api/health 的 node 服务，端口 18777）
//   - 生产 unit neon-heart.service 与 /data/neon-heart 全程只读：前后比对生产库 md5、unit 状态、health
//
// 用法：npm run drill:shadow（不需要 --yes，因为它不停生产；但仍会真实 systemctl stop/start 影子 unit）
// 退出码：0 影子演练通过且生产未受影响 / 2 影子演练失败（已清理） / 3 清理失败或有残留（需人工）
//
// 安全阀：site 只要落在 /data/neon-heart 下、或 unit 等于 neon-heart.service，直接拒绝启动。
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
  console.error(`[shadow] 找不到 Instabox SDK（${SDK_PATH}）：${err.message}`);
  process.exit(2);
}

const BOX = process.env.INSTABOX_BOX || 'm_agqxoy6u363jxgfufg2onqxbm4';
const AGE_BIN = process.env.AGE_BIN || (existsSync('/home/user/bin/age') ? '/home/user/bin/age' : '/usr/local/bin/age');
const AGE_KEY = process.env.AGE_KEY || path.join(os.homedir(), 'neon-backup/backup-key.txt');
const PROD_SITE = '/data/neon-heart';
const PROD_UNIT = 'neon-heart.service';
const UNIT = 'nh-shadow.service';
const PORT = process.env.NH_SHADOW_PORT || '18777';
// 影子站点默认放在 $HOME（生产机 $HOME=/data/home，/data 根不可写）
let SITE = process.env.NH_SHADOW_SITE || '';

// ---- 安全阀（SITE 解析后由 guard() 再查一次）----
function guard() {
  if (SITE.startsWith(PROD_SITE) || UNIT === PROD_UNIT || PORT === '8081' || !SITE.includes('nh-shadow')) {
    console.error(`[shadow] 拒绝执行：影子站点/unit/端口不安全（site=${SITE} unit=${UNIT} port=${PORT}）`);
    process.exit(2);
  }
}
if (PROD_SITE === '' || UNIT === PROD_UNIT) process.exit(2);
if (!existsSync(AGE_KEY)) {
  console.error(`[shadow] age 私钥不存在：${AGE_KEY}`);
  process.exit(2);
}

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
if (!API_KEY) { console.error('[shadow] 缺少 INSTABOX_API_KEY'); process.exit(2); }

const sb = await Sandbox.connect(BOX, { apiKey: API_KEY });

if (!SITE) {
  const homeRes = await sb.commands.run('printf %s "$HOME"');
  const home = (homeRes?.stdout || '').trim();
  if (!home) { console.error('[shadow] 解析 $HOME 失败'); process.exit(2); }
  SITE = `${home}/nh-shadow/site`;
}
guard();

// Instabox SDK 在非零退出时抛 CommandExitError，必须转成 {code,out}，否则预期失败会变致命异常
async function run(cmd, timeoutMs = 120000) {
  try {
    const r = await sb.commands.run(cmd, { timeoutMs });
    const code = r?.exitCode ?? r?.status ?? 1;
    return { code, out: `${r?.stdout || ''}${r?.stderr ? '\n' + r.stderr : ''}`.trim() };
  } catch (e) {
    if (e && typeof e.exitCode === 'number') {
      return { code: e.exitCode, out: `${e.stdout || ''}${e.stderr ? '\n' + e.stderr : ''}`.trim() };
    }
    throw e;
  }
}
function runLocal(bin, args) {
  const r = spawnSync(bin, args, { encoding: 'utf8' });
  return { code: r.status ?? 1, out: `${r.stdout || ''}${r.stderr || ''}`.trim() };
}
const log = (m) => console.log(`[shadow] ${m}`);

const HEALTH_SERVER = `import http from 'node:http';
const port = Number(process.argv[2] || 18777);
http.createServer((req, res) => {
  if (req.url && req.url.startsWith('/api/health')) {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ status: 'ok', version: 'shadow', pid: process.pid }));
    return;
  }
  res.writeHead(404); res.end('shadow');
}).listen(port, '127.0.0.1');
`;

// 合成基线库：WAL 模式写入后 SIGKILL，让 -wal 留下未合并事务（真机器上验证 checkpoint）
const MAKE_DB = `import { DatabaseSync } from 'node:sqlite';
const p=process.argv[2];const d=new DatabaseSync(p);
d.exec('PRAGMA journal_mode=WAL');d.exec('PRAGMA wal_autocheckpoint=0');
d.exec('CREATE TABLE users(id INTEGER PRIMARY KEY, name TEXT)');
d.exec('CREATE TABLE saves(id INTEGER PRIMARY KEY, data TEXT)');
d.exec("INSERT INTO users(name) VALUES('u0'),('u1')");
d.exec("INSERT INTO saves(data) VALUES('a'),('b'),('c')");
process.kill(process.pid,'SIGKILL');`;

function b64(s) { return Buffer.from(s, 'utf8').toString('base64'); }

async function cleanup({ quiet = false } = {}) {
  const out = [];
  const stop = await run(`systemctl --user stop ${UNIT} 2>&1 || true`);
  out.push(stop.out);
  const rmUnit = await run(`rm -f "$HOME/.config/systemd/user/${UNIT}" && systemctl --user daemon-reload 2>&1 || true`);
  out.push(rmUnit.out);
  const rmSite = await run(`rm -rf ${JSON.stringify(SITE)} 2>&1 || true`);
  out.push(rmSite.out);
  const check = await run(`test -e ${JSON.stringify(SITE)} && echo SITE_LEFT || true; ` +
    `test -e "$HOME/.config/systemd/user/${UNIT}" && echo UNIT_LEFT || true; ` +
    `systemctl --user is-active ${UNIT} >/dev/null 2>&1 && echo UNIT_ACTIVE || true`);
  if (!quiet) log(`清理：${check.out.replace(/\n+/g, ' | ').trim() || '无输出'}`);
  return check.out;
}

const result = { prodBefore: '', prodAfter: '', code: 3 };
try {
  // 0) 生产只读基线
  const md5Before = await run(`md5sum ${PROD_SITE}/data/game.db`);
  const prodActiveBefore = await run(`systemctl --user is-active ${PROD_UNIT}`);
  const prodHealthBefore = await run(`curl -s -m 3 http://127.0.0.1:8081/api/health`);
  if (md5Before.code !== 0) throw new Error('读不到生产库 md5：' + md5Before.out);
  if (!prodActiveBefore.out.includes('active')) throw new Error('生产 unit 不是 active：' + prodActiveBefore.out);
  if (prodHealthBefore.code !== 0 || !prodHealthBefore.out.includes('"ok"')) throw new Error('生产 health 不正常：' + prodHealthBefore.out);
  result.prodBefore = md5Before.out.split(/\s+/)[0];
  log(`生产基线 md5=${result.prodBefore} unit=active health=ok（影子演练全程不动它）`);

  // 1) 清掉上一次可能留下的影子 unit/目录
  await cleanup({ quiet: true });

  // 2) 搭影子站点
  const mk = await run(`mkdir -p ${JSON.stringify(SITE)}/data/backups "$HOME/.config/systemd/user" && echo ok`);
  if (mk.code !== 0) throw new Error('创建影子目录失败：' + mk.out);
  const put = async (p, content) => {
    const w = await run(`printf '%s' '${b64(content)}' | base64 -d > ${JSON.stringify(p)} && chmod 600 ${JSON.stringify(p)} && echo ok`);
    if (w.code !== 0) throw new Error(`写文件失败 ${p}：${w.out}`);
  };
  await put(`${SITE}/health-server.mjs`, HEALTH_SERVER);
  // 快照用真生产的最新 .db.age（只读复制），保证解密/传输/integrity 都是真的
  const copy = await run(`set -e; s=$(ls -1t ${PROD_SITE}/data/backups/*.db.age | head -1); ` +
    `cp "$s" ${JSON.stringify(SITE)}/data/backups/ && basename "$s"`);
  if (copy.code !== 0) throw new Error('复制生产快照失败：' + copy.out);
  log(`快照就位：${copy.out.trim()}（只读复制，不修改源文件）`);
  // 合成基线库（WAL 非空，用于验证 checkpoint）；用文件而不是 -e，避免多层引号
  await put(`${SITE}/make-db.mjs`, MAKE_DB);
  const mkdb = await run(`cd ${JSON.stringify(SITE)} && node --no-warnings make-db.mjs data/game.db; ` +
    `stat -c '%s' data/game.db-wal`);
  if (mkdb.code !== 0) throw new Error('合成基线库失败：' + mkdb.out);
  log(`合成基线：users=2 saves=3，WAL ${mkdb.out.trim()} B（未合并）`);

  // 3) 临时 unit（只回 /api/health）
  const home = await run('printf %s "$HOME"');
  const nodePath = await run('command -v node');
  if (home.code !== 0 || !home.out || nodePath.code !== 0 || !nodePath.out) {
    throw new Error('解析 $HOME 或 node 路径失败：' + home.out + ' / ' + nodePath.out);
  }
  const unitPath = `${home.out.trim()}/.config/systemd/user/${UNIT}`;
  const unitFile = `[Unit]
Description=Neon Heart cutover shadow drill (temporary, safe to delete)
[Service]
Type=simple
ExecStart=${nodePath.out.trim()} ${SITE}/health-server.mjs ${PORT}
Restart=no
[Install]
WantedBy=default.target
`;
  await put(unitPath, unitFile);
  const reload = await run('systemctl --user daemon-reload && echo ok');
  if (reload.code !== 0) throw new Error('daemon-reload 失败：' + reload.out);
  const start = await run(`systemctl --user start ${UNIT} && echo ok`);
  if (start.code !== 0) throw new Error('启动影子 unit 失败：' + start.out);
  const h = await run(`for i in $(seq 1 40); do curl -s -m 2 http://127.0.0.1:${PORT}/api/health && exit 0; sleep 0.5; done; exit 1`);
  if (h.code !== 0 || !h.out.includes('"ok"')) throw new Error('影子 unit 健康检查未通过：' + h.out);
  log(`影子 unit 就绪：${UNIT} @ 127.0.0.1:${PORT}`);

  // 4) 跑真实流程（同一份 cutover_lib）
  const code = await runCutover({
    run,
    runLocal,
    upload: async (remotePath, content) => { await sb.files.write(remotePath, content); },
    site: SITE,
    port: PORT,
    unit: UNIT,
    ageBin: AGE_BIN,
    ageKey: AGE_KEY,
    assumeYes: true,
    log: console.log,
    error: console.error,
  });
  result.code = code;

  // 5) 影子结果自检
  const md5Shadow = await run(`md5sum ${SITE}/data/game.db`);
  const left = await run(`cd ${JSON.stringify(SITE)} && ls -1 data/.cutover* 2>/dev/null | wc -l`);
  const unitState = await run(`systemctl --user is-active ${UNIT}`);
  log(`影子自检：退出码=${code} | md5=${md5Shadow.out.split(/\s+/)[0] || '?'} | .cutover 残留=${left.out.trim()} | unit=${unitState.out.trim()}`);
} catch (e) {
  console.error('[shadow] ✗ ' + (e && e.message ? e.message : e));
  result.code = 2;
} finally {
  // 6) 无论成败都清理，并复核生产未受影响
  const left = await cleanup();
  const md5After = await run(`md5sum ${PROD_SITE}/data/game.db`);
  const prodActiveAfter = await run(`systemctl --user is-active ${PROD_UNIT}`);
  const prodHealthAfter = await run(`curl -s -m 3 http://127.0.0.1:8081/api/health`);
  result.prodAfter = (md5After.out || '').split(/\s+/)[0] || '';
  const prodOk = result.prodAfter === result.prodBefore
    && prodActiveAfter.out.includes('active')
    && prodHealthAfter.code === 0 && prodHealthAfter.out.includes('"ok"');
  log(`生产复核：md5 ${result.prodBefore} → ${result.prodAfter} | unit=${prodActiveAfter.out.trim()} | health=${prodHealthAfter.out.includes('"ok"') ? 'ok' : 'FAIL'}`);
  if (!prodOk) {
    console.error('[shadow] ✗✗ 生产状态与演练前不一致，需要人工介入');
    process.exitCode = 3;
  } else if (left.includes('SITE_LEFT') || left.includes('UNIT_LEFT') || left.includes('UNIT_ACTIVE')) {
    console.error('[shadow] ✗✗ 影子残留未清干净：' + left.replace(/\n+/g, ' | '));
    process.exitCode = 3;
  } else if (result.code === 0) {
    console.log('[shadow] PASS 影子切换/回滚通过，生产未受影响，残留已清理');
    process.exitCode = 0;
  } else {
    console.error(`[shadow] 影子演练失败（退出码 ${result.code}），生产未受影响，残留已清理`);
    process.exitCode = result.code;
  }
}