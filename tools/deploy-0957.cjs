// Instabox 部署：清单静态文件 + server/index.mjs（缓存头）；0.9.61 起含 audio.js/debug.js
// 默认部署 v0.9.57；用 DEPLOY_MANIFEST 指向其它版本清单（如 v0.9.58）。默认 dry-run，确认后加 --apply。
// 规则：先备份，再上传，远程 md5/字节逐项匹配后才重启；任何一项不符立即停止。
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { Sandbox } = require('/home/user/instabox-cli/node_modules/@insforge/instabox-sdk');

const ROOT = '/home/user/code/game1';
const REMOTE = '/data/neon-heart';
const MANIFEST = path.join(ROOT, process.env.DEPLOY_MANIFEST || 'deploy/manifests/v0.9.57.json');
const SERVER_LOCAL = path.join(ROOT, 'server/index.mjs');
const APPLY = process.argv.includes('--apply');
const md5 = b => crypto.createHash('md5').update(b).digest('hex');
const manifest = JSON.parse(fs.readFileSync(MANIFEST, 'utf8'));
const localVersion = fs.readFileSync(path.join(ROOT, 'VERSION'), 'utf8').trim();
if(localVersion !== manifest.version) throw new Error(`本地 VERSION=${localVersion} 与清单 version=${manifest.version} 不一致`);
const files = manifest.files.map(f => ({ ...f, local: path.join(ROOT, f.path === 'VERSION' ? 'VERSION' : 'dist/' + f.path) }));

function verifyLocal() {
  const bad = [];
  for (const f of files) {
    if (!fs.existsSync(f.local)) { bad.push(`${f.path} 本地不存在：${f.local}`); continue; }
    const b = fs.readFileSync(f.local);
    if (b.length !== f.bytes) bad.push(`${f.path} 本地字节 ${b.length} != 清单 ${f.bytes}`);
    if (md5(b) !== f.md5) bad.push(`${f.path} 本地 md5 ${md5(b)} != 清单 ${f.md5}`);
  }
  const sb = fs.readFileSync(SERVER_LOCAL);
  if (bad.length) { console.error('本地清单校验失败：\n- ' + bad.join('\n- ')); process.exit(1); }
  console.log(`本地校验：${files.length}/${files.length} 静态文件 + server/index.mjs ${sb.length}B md5=${md5(sb)}`);
  return { serverBytes: sb.length, serverMd5: md5(sb) };
}

(async () => {
  const local = verifyLocal();
  if (!APPLY) {
    console.log('DRY-RUN：未连接 Instabox。确认 19:20 后加 --apply。');
    return;
  }
  const apiKey = 'ibk_zt2p2lfzatv7rjhm7kvuzjhicvbbfakmvh6pzflu6gckksi5zvta';
  const sb = await Sandbox.connect('m_agqxoy6u363jxgfufg2onqxbm4', { apiKey });
  const run = async (cmd, timeoutMs = 120000) => {
    const r = await sb.commands.run(cmd, { timeoutMs });
    const out = (r.stdout || '') + (r.stderr ? '\nSTDERR:\n' + r.stderr : '');
    if ((r.exitCode ?? 0) !== 0) throw new Error(`远程命令失败 exit=${r.exitCode}\n${out}`);
    return out;
  };

  console.log('== 1/5 部署前探活（409 只记录，不重试）');
  // 站点地址：PUBLIC_BASE 优先，否则调 tools/site-origin.mjs（ESM 无法 require，走 CLI）
  let publicBase = process.env.PUBLIC_BASE;
  if (!publicBase) {
    try {
      publicBase = execFileSync(process.execPath, [path.join(ROOT, 'tools/site-origin.mjs')], { encoding: 'utf8' }).trim();
    } catch (err) {
      throw new Error(`无法确定站点地址：${(err.stderr || err.message).toString().trim()}（可设 PUBLIC_BASE，或检查 site.config.json）`);
    }
  }
  const probe = await run(`curl -sS -o /dev/null -w 'health_http=%{http_code}\\n' '${publicBase}/api/health' || true`);
  console.log(probe);
  if (/health_http=409/.test(probe)) throw new Error('Instabox 平台仍在冷却（409），按用户要求停止，不重试');
  if (!/health_http=200/.test(probe)) throw new Error('部署前探活不是 200，停止');

  // 0.9.54 线上还没有 chunks 目录，先创建再校验；否则首次部署 0.9.57 会在预检直接退出。
  await run(`mkdir -p ${REMOTE}/chunks ${REMOTE}/server && test -f ${REMOTE}/VERSION && test -f ${REMOTE}/server/index.mjs && test -d ${REMOTE}/chunks`);
  console.log('== 2/5 远程备份');
  const stamp = new Date().toLocaleString('sv-SE', { timeZone: 'Asia/Shanghai' }).replace(/[-: ]/g, '').slice(0, 14);
  const backup = `${REMOTE}/data/site-backup-before-v${manifest.version}-${stamp}.tgz`;
  const names = ['VERSION','index.html','bundle.js','sw.js','i18n/en-US.bundle.js','style.css','audio.js','debug.js','chunks'];
  // 0.9.61 新增文件在旧站可能不存在；只备份远程实际存在的项，避免 tar 因缺文件退出 2。
  const backupCmd = `cd ${REMOTE} && _existing='' && for f in ${names.join(' ')}; do [ -e "$f" ] && _existing="$_existing $f"; done && tar czf '${backup}' $_existing && stat -c 'backup=%n bytes=%s' '${backup}' && tar tzf '${backup}' | grep -E '^(VERSION|index.html|bundle.js|sw.js|i18n/en-US.bundle.js|style.css|audio.js|debug.js|chunks/)' | wc -l`;
  console.log(await run(backupCmd));

  console.log(`== 3/5 上传 ${files.length} 静态 + server/index.mjs（v${manifest.version}）`);
  for (const f of files) {
    const remote = path.posix.join(REMOTE, f.path);
    await sb.files.write(remote, fs.readFileSync(f.local));
    console.log(`uploaded ${f.path} -> ${remote}`);
  }
  await sb.files.write(path.posix.join(REMOTE, 'server/index.mjs'), fs.readFileSync(SERVER_LOCAL));
  console.log('uploaded server/index.mjs');

  console.log('== 4/5 远程 md5/字节校验');
  const remoteCmd = files.map(f => `md5sum '${f.path}'`).join(' && ') + ` && md5sum 'server/index.mjs' && ` +
    files.map(f => `stat -c '%s %n' '${f.path}'`).join(' && ') + ` && stat -c '%s %n' 'server/index.mjs'`;
  const checks = await run(`cd ${REMOTE} && ${remoteCmd}`);
  console.log(checks);
  const lineMap = new Map();
  for (const line of checks.split('\n')) {
    const m = line.trim().match(/^([0-9a-f]{32})\s+(.+)$/);
    if (m) lineMap.set(m[2], m[1]);
    const s = line.trim().match(/^(\d+)\s+(.+)$/);
    if (s) lineMap.set('bytes:' + s[2], s[1]);
  }
  const bad = [];
  for (const f of files) {
    if (lineMap.get(f.path) !== f.md5) bad.push(`${f.path} md5 ${lineMap.get(f.path)} != ${f.md5}`);
    if (Number(lineMap.get('bytes:' + f.path)) !== f.bytes) bad.push(`${f.path} bytes ${lineMap.get('bytes:' + f.path)} != ${f.bytes}`);
  }
  if (lineMap.get('server/index.mjs') !== local.serverMd5) bad.push(`server/index.mjs md5 ${lineMap.get('server/index.mjs')} != ${local.serverMd5}`);
  if (Number(lineMap.get('bytes:server/index.mjs')) !== local.serverBytes) bad.push(`server/index.mjs bytes ${lineMap.get('bytes:server/index.mjs')} != ${local.serverBytes}`);
  console.log(`校验：${files.length + 1 - bad.length}/${files.length + 1} 匹配`);
  if (bad.length) { console.error('FAIL，拒绝重启：\n- ' + bad.join('\n- ')); process.exit(1); }

  console.log('== 5/5 重启服务');
  console.log(await run('XDG_RUNTIME_DIR=/run/user/1000 systemctl --user restart neon-heart.service && sleep 1 && XDG_RUNTIME_DIR=/run/user/1000 systemctl --user is-active neon-heart.service'));
  console.log(`DONE：静态 ${files.length}/${files.length} + server 1/1，服务已重启；公网验收另行执行。`);
})().catch(e => { console.error('ERR:', e && (e.stack || e.message || e)); process.exit(1); });
