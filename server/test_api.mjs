/* ===== 霓虹心事 · 账号 API 集成测试 =====
 * 不依赖测试框架：启动一个真实进程 + 临时 SQLite，用 fetch 走完整 HTTP 流程。
 * 覆盖：注册/登录/登出/me/昵称/改密/找回码重置/设备会话/云存档冲突/导出/注销/CSRF/静态目录隔离。
 * 运行：node server/test_api.mjs
 */
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const PORT = Number(process.env.NH_TEST_PORT || 4198);
const BASE = `http://127.0.0.1:${PORT}`;
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'nh-account-'));
// v0.9.15：错误日志读取端点需要显式令牌才启用，测试里给一个 ≥16 字符的值
const ERRORS_TOKEN = 'test-errors-token-1234';
const DB = path.join(TMP, 'test.db');

let passed = 0;
const failures = [];
function ok(name, cond, extra = ''){
  if(cond){ passed++; console.log(`  ✓ ${name}`); }
  else { failures.push(`${name}${extra ? ' :: ' + extra : ''}`); console.log(`  ✗ ${name}${extra ? ' :: ' + extra : ''}`); }
}
function eq(name, actual, expected){ ok(name, JSON.stringify(actual) === JSON.stringify(expected), `actual=${JSON.stringify(actual)} expected=${JSON.stringify(expected)}`); }

async function call(pathname, { method = 'GET', body = null, cookie = '', headers = {}, omitCsrf = false } = {}){
  const h = { ...headers };
  if(body != null) h['Content-Type'] = 'application/json';
  if(method !== 'GET' && !omitCsrf) h['X-Requested-With'] = 'neon-account';
  if(cookie) h['Cookie'] = cookie;
  const res = await fetch(BASE + pathname, { method, headers: h, body: body == null ? undefined : JSON.stringify(body) });
  let data = null;
  try { data = await res.json(); } catch(_) {}
  const setCookie = res.headers.get('set-cookie') || '';
  const cookiePair = setCookie.split(';')[0];
  return { status: res.status, data, cookie: cookiePair, setCookie };
}
async function waitUp(){
  for(let i = 0; i < 60; i++){
    try { const r = await call('/api/health'); if(r.status === 200) return; } catch(_){}
    await new Promise(r => setTimeout(r, 100));
  }
  throw new Error('server did not start');
}

const child = spawn(process.execPath, ['--no-warnings', 'server/index.mjs'], {
  cwd: path.resolve(import.meta.dirname, '..'),
  env: { ...process.env, NH_PORT: String(PORT), NH_DB: DB, NH_HOST: '127.0.0.1', NH_ERRORS_TOKEN: ERRORS_TOKEN,
    // v0.9.16：把轮转阈值降到 2KB，测试里才不用真写 1MB
    NH_ERROR_LOG_MAX: '2048',
    // v0.9.17：去重窗口缩短到 1.2 秒，测试不用等一分钟就能验证 dup 计数
    NH_ERROR_DEDUP_MS: '1200',
    // v0.9.18：强制落盘间隔缩短到 0.6 秒，验证「刷屏中间也能看到进度」
    NH_ERROR_FLUSH_MS: '600' },
  stdio: ['ignore', 'pipe', 'pipe']
});
let log = '';
child.stdout.on('data', d => { log += d; });
child.stderr.on('data', d => { log += d; });

try {
  await waitUp();
  console.log('== 基础 ==');
  const health = await call('/api/health');
  ok('health 200', health.status === 200 && health.data.ok === true, JSON.stringify(health.data));

  // v0.9.48：VERSION 可见性两条用例。静态服务按扩展名白名单放行，VERSION 没有扩展名，
  // 必须单独放行；正文要与 health.version 一致，且不允许被缓存。
  console.log('== VERSION 可见性（v0.9.48）==');
  const versionRes = await fetch(BASE + '/VERSION');
  const versionText = (await versionRes.text()).trim();
  ok('GET /VERSION 200 且与 health.version 一致',
    versionRes.status === 200 && versionText === health.data.version,
    `status=${versionRes.status} body=${versionText} health=${health.data.version}`);
  ok('VERSION 是 text/plain 且 Cache-Control: no-store',
    versionRes.headers.get('content-type') === 'text/plain; charset=utf-8' &&
    versionRes.headers.get('cache-control') === 'no-store',
    `content-type=${versionRes.headers.get('content-type')} cache-control=${versionRes.headers.get('cache-control')}`);

  console.log('== 注册校验 ==');
  eq('用户名过短被拒', (await call('/api/auth/register', { method: 'POST', body: { username: 'ab', password: 'abc12345' } })).data?.error?.code, 'invalid_username');
  eq('纯数字用户名被拒', (await call('/api/auth/register', { method: 'POST', body: { username: '123456', password: 'abc12345' } })).data?.error?.code, 'invalid_username');
  eq('弱密码被拒', (await call('/api/auth/register', { method: 'POST', body: { username: 'weakuser', password: 'abcdefgh' } })).data?.error?.code, 'weak_password');
  eq('超长昵称被拒', (await call('/api/auth/register', { method: 'POST', body: { username: 'nickuser', password: 'abc12345', nickname: 'x'.repeat(25) } })).data?.error?.code, 'invalid_nickname');
  eq('缺少请求标识被 CSRF 拦截', (await call('/api/auth/register', { method: 'POST', body: { username: 'csrfuser', password: 'abc12345' }, omitCsrf: true })).status, 403);

  console.log('== 注册 / 登录 / me ==');
  const reg = await call('/api/auth/register', { method: 'POST', body: { username: 'alice', password: 'abc12345', nickname: '爱丽丝' } });
  ok('注册 201', reg.status === 201, JSON.stringify(reg.data));
  ok('返回找回码', /^[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(reg.data.recoveryCode || ''), reg.data.recoveryCode);
  ok('注册下发会话 Cookie', reg.cookie.startsWith('nh_session='), reg.setCookie);
  const aliceCookie = reg.cookie;
  const recoveryCode = reg.data.recoveryCode;
  eq('重复用户名 409', (await call('/api/auth/register', { method: 'POST', body: { username: 'alice', password: 'abc12345' } })).status, 409);
  const me = await call('/api/auth/me', { cookie: aliceCookie });
  eq('me 返回昵称', me.data?.user?.nickname, '爱丽丝');
  eq('me 返回空云存档元信息', me.data?.save?.revision, 0);

  console.log('== 昵称 ==');
  const prof = await call('/api/account/profile', { method: 'PATCH', body: { nickname: '爱丽丝2' }, cookie: aliceCookie });
  eq('昵称更新成功', prof.data?.user?.nickname, '爱丽丝2');

  console.log('== 云存档 ==');
  const save1 = { auto: { v: 3, slot: 'auto', state: { day: 3, player: { name: '林夏' } }, time: '2026-11-20T00:00:00.000Z' }, slot1: { v: 3, slot: 'slot1', state: { day: 2 }, time: '2026-11-19T00:00:00.000Z' } };
  const put1 = await call('/api/saves', { method: 'PUT', body: { saves: save1, baseRevision: 0, clientUpdatedAt: '2026-11-20T00:00:00.000Z' }, cookie: aliceCookie });
  eq('首次上传 revision=1', put1.data?.save?.revision, 1);
  const get1 = await call('/api/saves', { cookie: aliceCookie });
  eq('读取云存档槽位', Object.keys(get1.data?.saves || {}).sort(), ['auto', 'slot1']);
  eq('读取 revision=1', get1.data?.save?.revision, 1);
  const conflict = await call('/api/saves', { method: 'PUT', body: { saves: save1, baseRevision: 0 }, cookie: aliceCookie });
  eq('旧 revision 冲突 409', conflict.status, 409);
  eq('冲突返回 serverRevision', conflict.data?.error?.data?.serverRevision, 1);
  const force = await call('/api/saves', { method: 'PUT', body: { saves: save1, baseRevision: 0, force: true }, cookie: aliceCookie });
  eq('force 覆盖 revision=2', force.data?.save?.revision, 2);
  const emptySaves = await call('/api/saves', { method: 'PUT', body: { saves: {}, baseRevision: 2 }, cookie: aliceCookie });
  eq('空存档被拒', emptySaves.data?.error?.code, 'invalid_saves');
  const tooBig = await call('/api/saves', { method: 'PUT', body: { saves: { auto: { v: 3, slot: 'auto', state: { blob: 'x'.repeat(1_600_000) } } }, baseRevision: 2 }, cookie: aliceCookie });
  eq('超限存档 413', tooBig.status, 413);

  console.log('== 多设备会话 ==');
  const login2 = await call('/api/auth/login', { method: 'POST', body: { username: 'alice', password: 'abc12345' } });
  ok('第二设备登录成功', login2.status === 200 && login2.cookie.startsWith('nh_session='));
  const sessions = await call('/api/account/sessions', { cookie: aliceCookie });
  eq('设备数为 2', sessions.data?.sessions?.length, 2);
  const other = sessions.data.sessions.find(s => !s.current);
  ok('存在非当前设备', !!other);
  const revoked = await call(`/api/account/sessions/${other.id}`, { method: 'DELETE', cookie: aliceCookie });
  eq('踢掉设备 200', revoked.status, 200);
  const meOld = await call('/api/auth/me', { cookie: login2.cookie });
  eq('被踢会话失效', meOld.data?.user, null);

  console.log('== 改密 / 找回 ==');
  eq('错误当前密码被拒', (await call('/api/account/password', { method: 'POST', body: { currentPassword: 'wrong', newPassword: 'abc12345' }, cookie: aliceCookie })).status, 401);
  const pwd = await call('/api/account/password', { method: 'POST', body: { currentPassword: 'abc12345', newPassword: 'xyz12345' }, cookie: aliceCookie });
  eq('改密成功', pwd.status, 200);
  eq('旧密码登录失败', (await call('/api/auth/login', { method: 'POST', body: { username: 'alice', password: 'abc12345' } })).status, 401);
  ok('新密码登录成功', (await call('/api/auth/login', { method: 'POST', body: { username: 'alice', password: 'xyz12345' } })).status === 200);
  const rotate = await call('/api/account/recovery-code', { method: 'POST', body: { password: 'xyz12345' }, cookie: aliceCookie });
  ok('重新生成找回码', /^[A-Z0-9]{4}-/.test(rotate.data?.recoveryCode || ''));
  eq('旧找回码重置失败', (await call('/api/auth/recover', { method: 'POST', body: { username: 'alice', recoveryCode, newPassword: 'new12345' } })).status, 401);
  const recover = await call('/api/auth/recover', { method: 'POST', body: { username: 'alice', recoveryCode: rotate.data.recoveryCode, newPassword: 'new12345' } });
  eq('新找回码重置成功', recover.status, 200);
  eq('重置后旧会话失效', (await call('/api/auth/me', { cookie: aliceCookie })).data?.user, null);
  ok('重置后新密码可登录', (await call('/api/auth/login', { method: 'POST', body: { username: 'alice', password: 'new12345' } })).status === 200);

  console.log('== 导出 / 注销 ==');
  const login3 = await call('/api/auth/login', { method: 'POST', body: { username: 'alice', password: 'new12345' } });
  const exported = await call('/api/account/export', { cookie: login3.cookie });
  eq('导出含用户', exported.data?.user?.username, 'alice');
  ok('导出含云存档', !!exported.data?.saves?.auto);
  ok('导出含设备会话', Array.isArray(exported.data?.sessions) && exported.data.sessions.length > 0);
  ok('导出含安全记录', Array.isArray(exported.data?.audit) && exported.data.audit.length > 0);
  eq('错误密码注销被拒', (await call('/api/account', { method: 'DELETE', body: { password: 'bad' }, cookie: login3.cookie })).status, 401);
  const del = await call('/api/account', { method: 'DELETE', body: { password: 'new12345' }, cookie: login3.cookie });
  eq('注销成功', del.status, 200);
  eq('注销后登录失败', (await call('/api/auth/login', { method: 'POST', body: { username: 'alice', password: 'new12345' } })).status, 401);
  // 注销必须级联清空 users / sessions / saves / audit_log，不能残留可关联数据
  const uid = login3.data?.user?.id;
  const checkDb = new DatabaseSync(DB, { readOnly: true });
  const count = (sql, ...args) => Number(checkDb.prepare(sql).get(...args)?.n || 0);
  eq('注销后用户行已删除', count('SELECT COUNT(*) AS n FROM users WHERE id = ?', uid), 0);
  eq('注销后会话行已删除', count('SELECT COUNT(*) AS n FROM sessions WHERE user_id = ?', uid), 0);
  eq('注销后云存档已删除', count('SELECT COUNT(*) AS n FROM saves WHERE user_id = ?', uid), 0);
  eq('注销后审计记录已删除', count('SELECT COUNT(*) AS n FROM audit_log WHERE user_id = ?', uid), 0);
  checkDb.close();

  console.log('== 安全响应头（v0.9.12）==');
  // 静态页面、接口、错误响应三类都要带上；漏掉任何一类，那一类响应就可能被别的网页嵌进框架
  const SECURITY = {
    'x-frame-options': 'DENY',
    'content-security-policy': "frame-ancestors 'none'",
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'strict-origin-when-cross-origin',
  };
  for(const [label, target] of [['首页', '/'], ['接口', '/api/health'], ['被隐藏的路径', '/server/api.mjs'], ['不存在的文件', '/no-such-file.xyz']]){
    const res = await fetch(BASE + target);
    for(const [name, value] of Object.entries(SECURITY)) eq(`${label}带 ${name}`, res.headers.get(name), value);
    const pp = res.headers.get('permissions-policy') || '';
    ok(`${label}的 Permissions-Policy 关闭摄像头与麦克风`, /camera=\(\)/.test(pp) && /microphone=\(\)/.test(pp), pp);
  }

  // v0.9.19：HSTS 只在确认 HTTPS 时下发。测试进程没设 NH_FORCE_HSTS、也没有 TLS 直连，
  // 所以这里必须「没有」这个头——本地开发被 HSTS 记住会把 http://localhost 锁死。
  {
    const plain = await fetch(BASE + '/api/health');
    eq('本地未开 HTTPS 时不发 HSTS', plain.headers.get('strict-transport-security'), null);
  }
  console.log('== 静态目录隔离 ==');  eq('首页 200', (await fetch(BASE + '/')).status, 200);
  eq('server 源码被隐藏', (await fetch(BASE + '/server/api.mjs')).status, 404);
  eq('docs 目录被隐藏', (await fetch(BASE + '/docs/')).status, 404);

  console.log('== 畸形 URL 不崩服务（v0.9.10 回归）==');
  // 历史缺陷：/% 这类非法百分号编码会让 decodeURIComponent 抛 URIError，
  // 穿透 http 回调直接杀死进程。修复后必须返回 400 且服务存活。
  const bad1 = await fetch(BASE + '/%');
  eq('畸形编码返回 400', bad1.status, 400);
  const bad2 = await fetch(BASE + '/static/%E0%A4%A');
  ok('半截编码也被拦（400 或 404，不能 5xx）', [400, 404].includes(bad2.status));
  await new Promise(r => setTimeout(r, 200));
  const alive = await call('/api/health');
  eq('畸形请求后服务仍存活', alive.status, 200);

  console.log('== 前端错误上报（v0.9.14）==');
  {
    // sendBeacon 走的是「无 body、参数全在 query」的 POST，不带 CSRF 头也不带 JSON
    const r1 = await fetch(`${BASE}/api/collect-error?e=boom%20%40app.js%3A12&v=v0.9.14`, { method: 'POST' });
    eq('上报接受并返回 204', r1.status, 204);
    const r2 = await fetch(`${BASE}/api/collect-error?e=x`, { method: 'GET' });
    eq('GET 上报端点返回 405', r2.status, 405);
    // 注入防护：换行必须被压成空格，日志不能被伪造行分隔符切碎
    const r3 = await fetch(`${BASE}/api/collect-error?e=${encodeURIComponent('a\nb\tc')}&v=v0.9.14`, { method: 'POST' });
    eq('含换行的上报仍返回 204', r3.status, 204);
    const logPath = path.join(TMP, 'errors.log');
    const log = fs.existsSync(logPath) ? fs.readFileSync(logPath, 'utf8') : '';
    ok('错误日志已落盘', log.includes('e=boom @app.js:12'), log.slice(0, 80));
    ok('换行被压成空格', log.includes('e=a b c'), log.slice(0, 160));
    ok('日志里没有原始换行注入的第三行', log.split('\n').filter(Boolean).length === 2, `lines=${log.split('\n').filter(Boolean).length}`);
  }

  console.log('== 错误日志读取端点（v0.9.15）==');
  {
    const noToken = await fetch(`${BASE}/api/errors?limit=5`);
    eq('不带令牌返回 403', noToken.status, 403);
    const wrong = await fetch(`${BASE}/api/errors?limit=5&token=wrong-token-000000`);
    eq('错误令牌返回 403', wrong.status, 403);
    const good = await fetch(`${BASE}/api/errors?limit=5&token=${ERRORS_TOKEN}`);
    eq('正确令牌返回 200', good.status, 200);
    const body = await good.json();
    ok('返回条数与日志行数一致（刚才两条）', Array.isArray(body.lines) && body.lines.length === 2, JSON.stringify(body).slice(0, 120));
    ok('能看到刚才上报的错误', Array.isArray(body.lines) && body.lines.some(l => l.includes('boom @app.js:12')));
    const post = await fetch(`${BASE}/api/errors?token=${ERRORS_TOKEN}`, { method: 'POST' });
    eq('POST 读取端点返回 405', post.status, 405);
    const clamp = await fetch(`${BASE}/api/errors?limit=999&token=${ERRORS_TOKEN}`);
    const clampBody = clamp.status === 200 ? await clamp.json() : null;
    ok('limit 超上限被夹到 200 以内', clamp.status === 200 && clampBody.lines.length <= 200, String(clamp.status));
  }

  console.log('== 上报去重与日志轮转（v0.9.16）==');
  {
    const logPath = path.join(TMP, 'errors.log');
    const linesOf = f => fs.existsSync(f) ? fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).length : 0;
    const before = linesOf(logPath);
    // 同一条错误连发 3 次：60 秒窗口内只应该落 1 行
    for(let i = 0; i < 3; i++){
      await fetch(`${BASE}/api/collect-error?e=dup-check&v=v0.9.16`, { method: 'POST' });
    }
    const after = linesOf(logPath);
    eq('重复上报只落一行', after - before, 1);
    // 换一个错误摘要应该照常写入（去重键含 e，不是整站去重）
    await fetch(`${BASE}/api/collect-error?e=dup-check-2&v=v0.9.16`, { method: 'POST' });
    eq('不同错误摘要仍然写入', linesOf(logPath) - after, 1);

    // v0.9.17：被压掉的次数要带进下一行（dup=N），否则「重复了多少次」永远看不到
    await fetch(`${BASE}/api/collect-error?e=dup-count&v=v0.9.17`, { method: 'POST' });
    for(let i = 0; i < 3; i++){
      await fetch(`${BASE}/api/collect-error?e=dup-count&v=v0.9.17`, { method: 'POST' });
    }
    await new Promise(r => setTimeout(r, 1300));
    await fetch(`${BASE}/api/collect-error?e=dup-count&v=v0.9.17`, { method: 'POST' });
    const dupLines = fs.readFileSync(logPath, 'utf8').split('\n').filter(l => l.includes('e=dup-count'));
    eq('窗口切换后同一条只写两行', dupLines.length, 2);
    ok('第二行带 dup=3（上一窗口被压掉 3 次）', dupLines[1] && dupLines[1].includes('dup=3 '), dupLines[1]);

    // 把日志灌到超过阈值，再上报一条 → 应触发轮转，旧内容进 .1
    fs.appendFileSync(logPath, 'X'.repeat(2200) + '\n');
    const rot = await fetch(`${BASE}/api/collect-error?e=rotate-check&v=v0.9.16`, { method: 'POST' });
    eq('轮转时的上报仍返回 204', rot.status, 204);
    ok('超过阈值后旧日志被轮转', fs.existsSync(logPath + '.1'));
    const curLines = fs.existsSync(logPath) ? fs.readFileSync(logPath, 'utf8').split('\n').filter(Boolean) : [];
    ok('新日志只剩轮转后写入的一条', curLines.length === 1 && curLines[0].includes('rotate-check'), JSON.stringify(curLines).slice(0, 120));
    const oldText = fs.existsSync(logPath + '.1') ? fs.readFileSync(logPath + '.1', 'utf8') : '';
    ok('旧档保留了轮转前的内容', oldText.includes('boom @app.js:12'));
  }

  console.log('== 设备摘要与刷屏落点（v0.9.18）==');
  {
    const logPath = path.join(TMP, 'errors.log');
    const linesOf = () => fs.existsSync(logPath) ? fs.readFileSync(logPath, 'utf8').split('\n').filter(Boolean) : [];
    // 设备字段：命中行要带 d=WxH@DPR,lang,touch
    const devBefore = linesOf().length;
    await fetch(`${BASE}/api/collect-error?e=dev-check&v=v0.9.18&d=${encodeURIComponent('390x844@3,ja-JP,1')}`, { method: 'POST' });
    const devLines = linesOf();
    eq('带设备的上报落一行', devLines.length - devBefore, 1);
    ok('日志行含设备摘要', (devLines[devLines.length - 1] || '').includes(' d=390x844@3,ja-JP,1 '), devLines[devLines.length - 1]);

    // 刷屏落点：窗口内持续上报，超过强制落盘间隔就要写中间快照（带 dup=累计）
    const flood = 'e=flood-check&v=v0.9.18';
    const floodOf = () => linesOf().filter(l => l.includes('e=flood-check'));
    await fetch(`${BASE}/api/collect-error?${flood}`, { method: 'POST' });
    await fetch(`${BASE}/api/collect-error?${flood}`, { method: 'POST' });
    await fetch(`${BASE}/api/collect-error?${flood}`, { method: 'POST' });
    await new Promise(r => setTimeout(r, 700));
    await fetch(`${BASE}/api/collect-error?${flood}`, { method: 'POST' });
    const floodLines = floodOf();
    eq('刷屏过程中落两行', floodLines.length, 2);
    ok('第二行是中间快照且带 dup=3', floodLines[1] && floodLines[1].includes('dup=3 '), floodLines[1]);
  }

  console.log('== 错误日报聚合（v0.9.16）==');
  {
    const reportLog = path.join(TMP, 'report-errors.log');
    const nowMs = Date.now();
    const iso = ms => new Date(ms).toISOString();
    const rows = [
      `${iso(nowMs - 10 * 60_000)} v=v0.9.16 e=TypeError: t is not a function ua=Mozilla/5.0`,
      `${iso(nowMs - 30 * 60_000)} v=v0.9.16 e=TypeError: t is not a function ua=Mozilla/5.0`,
      `${iso(nowMs - 31 * 3600_000)} v=v0.9.15 e=too old to count ua=curl`,
    ];
    fs.writeFileSync(reportLog, rows.join('\n') + '\n');
    const r = spawnSync(process.execPath, ['--no-warnings', 'server/errors_report.mjs', '--file', reportLog, '--hours', '24', '--dry'], {
      cwd: path.resolve(import.meta.dirname, '..'), encoding: 'utf8'
    });
    ok('日报脚本正常退出', r.status === 0, String(r.status) + ' ' + (r.stderr || '').slice(0, 80));
    const text = String(r.stdout || '');
    ok('按 24 小时窗口统计（30 小时前的被排除）', text.includes('2 条上报'), text.slice(0, 120));
    ok('按次数排序并带版本', /1\. \(2次, v=v0\.9\.16/.test(text), text.slice(0, 160));
  }

  console.log('== 日报环比（v0.9.17）==');
  {
    const cycleLog = path.join(TMP, 'cycle-errors.log');
    const cycleState = path.join(TMP, 'cycle-state.json');
    const nowMs = Date.now();
    const iso = ms => new Date(ms).toISOString();
    fs.writeFileSync(cycleLog, [
      `${iso(nowMs - 5 * 60_000)} dup=2 v=v0.9.17 e=TypeError: same old bug ua=Mozilla/5.0`,
      `${iso(nowMs - 6 * 60_000)} v=v0.9.17 e=TypeError: same old bug ua=Mozilla/5.0`,
    ].join('\n') + '\n');
    const run = () => spawnSync(process.execPath, ['--no-warnings', 'server/errors_report.mjs',
      '--file', cycleLog, '--state', cycleState, '--no-push', '--hours', '24'], {
      cwd: path.resolve(import.meta.dirname, '..'), encoding: 'utf8'
    });
    const first = run();
    ok('首次日报正常退出', first.status === 0, String(first.status));
    ok('首次没有环比（没有历史快照）', !String(first.stdout).includes('较昨日同时段'), String(first.stdout).slice(0, 120));
    ok('dup=2 + 一行 → 4 次/2 行', String(first.stdout).includes('4次/2行'), String(first.stdout).slice(0, 160));

    // v0.9.18：把刚存的快照改到 24 小时前，模拟「昨天同一时段」，再跑一次
    const snap = JSON.parse(fs.readFileSync(cycleState, 'utf8'));
    snap[snap.length - 1].savedAt = Date.now() - 24 * 3600_000;
    fs.writeFileSync(cycleState, JSON.stringify(snap));
    fs.appendFileSync(cycleLog, `${iso(nowMs - 60_000)} v=v0.9.18 e=ReferenceError: brand new bug ua=Mozilla/5.0\n`);
    const second = run();
    ok('出现「较昨日同时段」环比', String(second.stdout).includes('较昨日同时段 +1 条'), String(second.stdout).slice(0, 160));
    ok('标出新增类别', String(second.stdout).includes('新增 1 类') && String(second.stdout).includes('brand new bug'), String(second.stdout).slice(0, 200));
    // 十分钟内的自比必须被排除：把参照点改成 2 小时前（超出 35% 容差），应无环比
    const snap2 = JSON.parse(fs.readFileSync(cycleState, 'utf8'));
    for(const e of snap2) e.savedAt = Date.now() - 2 * 3600_000;
    fs.writeFileSync(cycleState, JSON.stringify(snap2));
    const third = run();
    ok('参照点不在昨天同段时不显示环比', !String(third.stdout).includes('较昨日同时段'), String(third.stdout).slice(0, 140));
    ok('状态文件保留为数组', Array.isArray(JSON.parse(fs.readFileSync(cycleState, 'utf8'))));
  }

  console.log('== 读取端点默认关闭（v0.9.15）==');
  {
    // 不设 NH_ERRORS_TOKEN 时必须按 404 处理，不能暴露「这里有个日志端点」
    const PORT2 = PORT + 1;
    const BASE2 = `http://127.0.0.1:${PORT2}`;
    const child2 = spawn(process.execPath, ['--no-warnings', 'server/index.mjs'], {
      cwd: path.resolve(import.meta.dirname, '..'),
      env: { ...process.env, NH_PORT: String(PORT2), NH_DB: path.join(TMP, 'test2.db'), NH_HOST: '127.0.0.1', NH_ERRORS_TOKEN: '' },
      stdio: ['ignore', 'pipe', 'pipe']
    });
    try {
      let up = false;
      for(let i = 0; i < 60; i++){
        try { const r = await fetch(BASE2 + '/api/health'); if(r.status === 200){ up = true; break; } } catch(_){}
        await new Promise(r => setTimeout(r, 100));
      }
      ok('无令牌实例启动成功', up);
      const closed = await fetch(`${BASE2}/api/errors?token=anything-1234567`);
      eq('未启用时端点按 404 处理', closed.status, 404);
    } finally {
      child2.kill('SIGTERM');
      await new Promise(r => setTimeout(r, 200));
    }
  }

  console.log('== HSTS 回滚开关（v0.9.19）==');
  {
    // NH_FORCE_HSTS=1 时：NH_HSTS_MAX_AGE=86400 必须下发一天；=0 必须完全不下发
    const cases = [['86400', 'max-age=86400'], ['0', null]];
    for(let i = 0; i < cases.length; i++){
      const [val, expect] = cases[i];
      const PORT3 = PORT + 2 + i;
      const base3 = `http://127.0.0.1:${PORT3}`;
      const child3 = spawn(process.execPath, ['--no-warnings', 'server/index.mjs'], {
        cwd: path.resolve(import.meta.dirname, '..'),
        env: { ...process.env, NH_PORT: String(PORT3), NH_DB: path.join(TMP, `hsts-${val}.db`),
               NH_HOST: '127.0.0.1', NH_FORCE_HSTS: '1', NH_HSTS_MAX_AGE: val },
        stdio: ['ignore', 'pipe', 'pipe']
      });
      try {
        let up = false;
        for(let k = 0; k < 60; k++){
          try { const r = await fetch(base3 + '/api/health'); if(r.status === 200){ up = true; break; } } catch(_){}
          await new Promise(r => setTimeout(r, 100));
        }
        ok(`HSTS 实例启动（${val}）`, up);
        const r = await fetch(base3 + '/');
        const h = r.headers.get('strict-transport-security');
        if(expect) eq(`HSTS=${val} 下发 ${expect}`, h, expect);
        else eq(`HSTS=${val} 不下发`, h, null);
      } finally {
        child3.kill('SIGTERM');
        await new Promise(r => setTimeout(r, 200));
      }
    }
  }

  console.log('== 上报限流：第 21 条静默丢弃（v0.9.19 补断言）==');
  {
    // ERROR_LIMIT=20 / 60 秒窗口：前 20 条落盘，第 21 条返回 204 但不写日志。
    // 用独立实例与独立数据目录，避免污染主实例的错误日志与轮转计数。
    const PORT4 = PORT + 5;
    const base4 = `http://127.0.0.1:${PORT4}`;
    const dir4 = path.join(TMP, 'limit');
    fs.mkdirSync(dir4, { recursive: true });
    const child4 = spawn(process.execPath, ['--no-warnings', 'server/index.mjs'], {
      cwd: path.resolve(import.meta.dirname, '..'),
      env: { ...process.env, NH_PORT: String(PORT4), NH_DB: path.join(dir4, 'game.db'),
             NH_HOST: '127.0.0.1', NH_ERRORS_TOKEN: '' },
      stdio: ['ignore', 'pipe', 'pipe']
    });
    try {
      let up = false;
      for(let k = 0; k < 60; k++){
        try { const r = await fetch(base4 + '/api/health'); if(r.status === 200){ up = true; break; } } catch(_){}
        await new Promise(r => setTimeout(r, 100));
      }
      ok('限流实例启动', up);
      const codes = [];
      for(let i = 0; i < 21; i++){
        // 每条换不同摘要，绕开 60 秒去重，才能验证「第 21 条被限流」而不是「被去重」
        const r = await fetch(`${base4}/api/collect-error?e=${encodeURIComponent('limit-probe-' + i)}&v=v0.9.19`, {
          method: 'POST', headers: { 'X-Forwarded-For': '10.9.9.9' }
        });
        codes.push(r.status);
      }
      ok('21 次上报都返回 204（超限也静默）', codes.every(c => c === 204), codes.join(','));
      const log4 = fs.readFileSync(path.join(dir4, 'errors.log'), 'utf8')
        .split('\n').filter(l => l.includes('e=limit-probe-'));
      eq('前 20 条落盘、第 21 条被丢弃', log4.length, 20);
    } finally {
      child4.kill('SIGTERM');
      await new Promise(r => setTimeout(r, 200));
    }
  }

  console.log('== 全站兜底限流（v0.9.20，方案 C）==');
  {
    // 两个场景各起一个独立实例：=0 必须等于「回到旧行为」，=3 必须只放 3 条。
    // 每条用不同的 X-Forwarded-For，模拟「伪造首段即可换 IP」的那种绕法。
    const cases = [
      { val: '0', limit: 0, expect: 6, label: '关闭时回到纯按 IP 限流（6 条全落）' },
      { val: '3', limit: 3, expect: 3, label: '=3 时只放 3 条' },
    ];
    for(let i = 0; i < cases.length; i++){
      const c = cases[i];
      const PORTG = PORT + 7 + i;
      const baseG = `http://127.0.0.1:${PORTG}`;
      const dirG = path.join(TMP, 'global-' + c.val);
      fs.mkdirSync(dirG, { recursive: true });
      const childG = spawn(process.execPath, ['--no-warnings', 'server/index.mjs'], {
        cwd: path.resolve(import.meta.dirname, '..'),
        env: { ...process.env, NH_PORT: String(PORTG), NH_DB: path.join(dirG, 'game.db'),
               NH_HOST: '127.0.0.1', NH_ERRORS_TOKEN: '', NH_ERROR_GLOBAL_LIMIT: c.val },
        stdio: ['ignore', 'pipe', 'pipe']
      });
      try {
        let up = false;
        for(let k = 0; k < 60; k++){
          try { const r = await fetch(baseG + '/api/health'); if(r.status === 200){ up = true; break; } } catch(_){}
          await new Promise(r => setTimeout(r, 100));
        }
        ok(`全站限流实例启动（NH_ERROR_GLOBAL_LIMIT=${c.val}）`, up);
        for(let n = 0; n < 6; n++){
          await fetch(`${baseG}/api/collect-error?e=${encodeURIComponent('global-probe-' + n)}&v=v0.9.20`, {
            method: 'POST', headers: { 'X-Forwarded-For': `10.7.0.${n + 1}` }
          });
        }
        const lines = fs.readFileSync(path.join(dirG, 'errors.log'), 'utf8')
          .split('\n').filter(l => l.includes('e=global-probe-'));
        eq(c.label, lines.length, c.expect);
      } finally {
        childG.kill('SIGTERM');
        await new Promise(r => setTimeout(r, 200));
      }
    }
  }

  console.log('== 账号锁定 ==');
  for(let i = 0; i < 5; i++) await call('/api/auth/login', { method: 'POST', body: { username: 'carol', password: 'wrong1234' } });
  const locked = await call('/api/auth/login', { method: 'POST', body: { username: 'carol', password: 'wrong1234' } });
  eq('5 次失败后锁定 429', locked.status, 429);
  eq('锁定码正确', locked.data?.error?.code, 'locked_out');

} catch(e){
  failures.push('UNCAUGHT: ' + (e.stack || e));
  console.error(e);
} finally {
  child.kill('SIGTERM');
  await new Promise(r => setTimeout(r, 300));
  fs.rmSync(TMP, { recursive: true, force: true });
  console.log(`\n结果：${passed} 通过 / ${failures.length} 失败`);
  if(failures.length){
    console.log('失败项：'); failures.forEach(f => console.log(' -', f));
    if(process.env.NH_TEST_VERBOSE) console.log(log);
    process.exit(1);
  }
  process.exit(0);
}
