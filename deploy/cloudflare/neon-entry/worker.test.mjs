// neon-entry Worker 单测（v0.9.130）
// 锁入口行为：可用时 302 到原站；409/503 返回维护页；唤醒超时返回“正在唤醒”；
// 以及 /api/* 不被入口接管，避免造出第二个存档 origin。
import assert from 'node:assert/strict';
import worker from './worker.mjs';

let checks = 0;
function ok(cond, label) {
  checks += 1;
  assert.ok(cond, label);
  console.log(`✓ ${label}`);
}

const UPSTREAM = 'https://8081-agqxoy6u363jxgfufg2onqxbm4.instabox.tech';
let mock = null;

globalThis.fetch = async (url, opts = {}) => {
  if (typeof mock === 'function') return mock(url, opts);
  throw new Error('fetch mock 未设置');
};

async function call(path, init = {}) {
  const req = new Request(`https://go.sbbz.tech${path}`, init);
  return worker.fetch(req);
}

function reply(body, status = 200, headers = {}) {
  return new Response(body, { status, headers });
}

// 1) 正常：302 到原站根路径，no-store
mock = async () => reply('0.9.129');
let res = await call('/');
ok(res.status === 302, '200 → 302');
ok(res.headers.get('location') === `${UPSTREAM}/`, '302 指向原站根路径');
ok((res.headers.get('cache-control') || '').includes('no-store'), '302 不缓存');

// 2) 保留页面路径与查询串
mock = async () => reply('0.9.129');
res = await call('/privacy.html?from=go');
ok(res.headers.get('location') === `${UPSTREAM}/privacy.html?from=go`, '保留路径与查询串');

// 3) /go 入口跳到原站根路径
mock = async () => reply('0.9.129');
res = await call('/go');
ok(res.headers.get('location') === `${UPSTREAM}/`, '/go 跳到原站根路径');

// 4) 409 + Retry-After：维护页与剩余分钟
mock = async () => reply(JSON.stringify({ error: 'machine_cooldown' }), 409, { 'retry-after': '120' });
res = await call('/');
let html = await res.text();
ok(res.status === 503, '409 → 503');
ok(res.headers.get('retry-after') === '120', '透传 Retry-After=120');
ok(html.includes('云端箱体冷却中'), '维护页显示冷却原因');
ok(html.includes('剩余约 2 分钟'), '维护页显示剩余 2 分钟');
ok(html.includes('http-equiv="refresh" content="15"'), '维护页 15 秒自动重试');

// 5) 409 只在 JSON 里给 retryAfterSeconds
mock = async () => reply(JSON.stringify({ error: 'machine_cooldown', retryAfterSeconds: 900 }), 409);
res = await call('/');
ok(res.headers.get('retry-after') === '900', '解析 JSON retryAfterSeconds=900');
html = await res.text();
ok(html.includes('剩余约 15 分钟'), '维护页显示剩余 15 分钟');

// 6) 503：维护原因
mock = async () => reply('maintenance', 503);
res = await call('/');
ok(res.status === 503, '503 → 503');
html = await res.text();
ok(html.includes('云端维护中'), '503 显示云端维护中');

// 7) 网络失败：正在唤醒 + 600 秒
mock = async () => { throw new Error('boom'); };
res = await call('/');
ok(res.status === 503, '网络失败 → 503');
ok(res.headers.get('retry-after') === '600', '网络失败默认 600 秒');
html = await res.text();
ok(html.includes('服务器正在唤醒'), '网络失败显示正在唤醒');
ok(html.includes('通常 45 秒内可恢复'), '唤醒页给出 45 秒预期');

// 8) HEAD 维护页：无正文但有头
mock = async () => reply(JSON.stringify({ retryAfterSeconds: 60 }), 409);
res = await call('/', { method: 'HEAD' });
ok(res.status === 503, 'HEAD 409 → 503');
ok((await res.text()) === '', 'HEAD 维护页无正文');
ok(res.headers.get('retry-after') === '60', 'HEAD 保留 retry-after');

// 9) 非 GET/HEAD：405
mock = async () => reply('0.9.129');
res = await call('/', { method: 'POST' });
ok(res.status === 405, 'POST → 405');
ok(res.headers.get('allow') === 'GET, HEAD', '405 带 Allow');

// 10) /api/* 不被入口接管
mock = async () => { throw new Error('不应请求上游'); };
res = await call('/api/health');
ok(res.status === 404, '/api/health 在入口返回 404');
const api = await res.json();
ok(api.error === 'entry_only', '/api/* 标记 entry_only');

// 11) 运维探针与维护页预览
res = await call('/__gateway');
ok(res.status === 200, '/__gateway 200');
const gw = await res.json();
ok(gw.gateway === 'ok' && gw.upstream === UPSTREAM, '/__gateway 返回上游地址');
res = await call('/__maintenance-preview?retry=60&reason=upstream_503');
ok(res.status === 200, '维护页预览 200');
html = await res.text();
ok(html.includes('云端维护中'), '预览可指定维护原因');

console.log(`\n✓ neon-entry 单测 ${checks} 条全过`);
