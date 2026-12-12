// neon-entry Worker 单测（v0.9.136）
// 锁入口行为：可用时 302 到原站；409/503 返回维护页；唤醒超时返回“正在唤醒”
// 且页面会快速轮询 /__status；以及 /api/* 不被入口接管，避免造出第二个存档 origin。
import assert from 'node:assert/strict';
import worker, {
  PROBE_TIMEOUT_MS, WAKE_NUDGE_TIMEOUT_MS, WAKE_POLL_MAX_MS, STATUS_CACHE_MS,
  __resetWakeNudgeForTests, __resetProbeCacheForTests,
} from './worker.mjs';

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

// Node 里没有 Cloudflare 的 Cache API，用 Map 模拟「同一机房共享」的那层缓存。
// clear() 只清缓存、不动内存单飞，正好用来模拟「请求落到另一个隔离实例」。
const edgeStore = new Map();
globalThis.caches = {
  default: {
    async match(req) {
      const hit = edgeStore.get(req.url);
      return hit ? hit.clone() : undefined;
    },
    async put(req, res) {
      edgeStore.set(req.url, res.clone());
    },
    clear() { edgeStore.clear(); },
  },
};

// 每个用例默认从冷缓存开始，避免 1 秒探针缓存串味；
// 只有测单飞/缓存的用例显式传 { fresh: false }，才允许跨请求复用探测结果。
async function call(path, init = {}, ctx = undefined, { fresh = true } = {}) {
  if (fresh && globalThis.caches && globalThis.caches.default.clear) globalThis.caches.default.clear();
  if (fresh) __resetProbeCacheForTests();
  const req = new Request(`https://go.sbbz.tech${path}`, init);
  return worker.fetch(req, {}, ctx);
}

// 后台任务里既有保活请求，也有共享缓存写入（带 neonCacheWrite 标记），断言只数保活。
function bgTasks(list) {
  return list.filter((p) => !(p && p.neonCacheWrite));
}

function reply(body, status = 200, headers = {}) {
  return new Response(body, { status, headers });
}

ok(PROBE_TIMEOUT_MS > 0 && PROBE_TIMEOUT_MS <= 6000, '首访探测 ≤ 6 秒，避免长时间白屏');
ok(WAKE_NUDGE_TIMEOUT_MS > PROBE_TIMEOUT_MS && WAKE_NUDGE_TIMEOUT_MS <= 30000, '唤醒保活请求 5–30 秒，能盖住 45 秒窗口的前半段');
ok(WAKE_POLL_MAX_MS === 60000, '等待页最大轮询间隔 60 秒，和不可达 Retry-After 一致');

// 1) 正常：302 到原站根路径，no-store
mock = async () => reply('0.9.129');
let res = await call('/');
let html;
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

// 3b) 维护页的重试按钮保留原路径与查询串
mock = async () => reply(JSON.stringify({ error: 'machine_cooldown' }), 409, { 'retry-after': '120' });
res = await call('/privacy.html?from=go');
html = await res.text();
ok(html.includes('href="/privacy.html?from=go"'), '维护页重试保留路径与查询串');

// 4) 409 + Retry-After：维护页与剩余分钟
mock = async () => reply(JSON.stringify({ error: 'machine_cooldown' }), 409, { 'retry-after': '120' });
res = await call('/');
html = await res.text();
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

// 6b) Instabox 空闲自暂停的 503 是唤醒，不是 10 分钟维护
mock = async () => reply('Sandbox is waking up', 503, { 'retry-after': '5' });
res = await call('/');
ok(res.status === 503, '503 waking → 503');
ok(res.headers.get('retry-after') === '5', '503 waking 5 秒后再探');
html = await res.text();
ok(html.includes('服务器正在唤醒'), '503 waking 显示正在唤醒');
ok(!html.includes('云端维护中'), '503 waking 不显示维护');
ok(html.includes("j.ok || j.reason==='machine_cooldown' || j.reason==='upstream_503' || j.reason==='machine_paused'"), '等待页按 reason 判断跳转，不因 503 整页重载');

// 6c) 手动 pause 的 503 不会自愈：维护页提示等待管理员，不虚构恢复时间
mock = async () => reply('Sandbox offline: it is paused, and only a sandbox that paused itself for being idle wakes on a visit. Its owner can resume it: instabox resume <sandbox>', 503);
res = await call('/');
html = await res.text();
ok(res.status === 503, '503 paused → 503');
ok(html.includes('云端箱体已暂停'), '503 paused 显示已暂停');
ok(html.includes('等待管理员恢复'), '503 paused 提示等待管理员');
ok(!html.includes('剩余约'), '503 paused 不虚构剩余分钟');

// 7) 唤醒超时：正在唤醒页 + 5 秒后再探 + 2 秒轮询 /__status
mock = async () => {
  const error = new Error('aborted');
  error.name = 'AbortError';
  throw error;
};
res = await call('/');
ok(res.status === 503, '唤醒超时 → 503');
ok(res.headers.get('retry-after') === '5', '唤醒超时 5 秒后可再探');
html = await res.text();
ok(html.includes('服务器正在唤醒'), '唤醒超时显示正在唤醒');
ok(html.includes('通常需要 45 秒左右'), '唤醒页给出 45 秒预期');
ok(html.includes("fetch('/__status"), '唤醒页轮询 /__status');
ok(html.includes('location.replace'), '唤醒页恢复后自动进入');
ok(html.includes('id="waited"'), '唤醒页显示已等待秒数');
ok(html.includes('function nextDelay(j)') && html.includes('j.retryAfterSeconds') && html.includes('setTimeout(poll,nextDelay(j))'), '唤醒页按 /__status 的 retryAfterSeconds 退避，不再固定 2 秒');
ok(html.includes('<noscript><meta http-equiv="refresh" content="15"></noscript>'), '唤醒页无 JS 时保留 15 秒兜底');
ok(!html.includes('\n<meta http-equiv="refresh" content="15">'), '唤醒页有 JS 时不做顶层刷新');

// 7b) 网络失败：与唤醒超时分开文案，避免把真故障说成“正在唤醒”
mock = async () => { throw new Error('boom'); };
res = await call('/');
ok(res.status === 503, '网络失败 → 503');
ok(res.headers.get('retry-after') === '60', '网络失败默认 60 秒');
html = await res.text();
ok(html.includes('服务器暂时无法连接'), '网络失败显示无法连接');
ok(html.includes('网络或上游暂时不可达'), '网络失败给出不可达说明');

// 7d) 5 秒超时后挂一条 25 秒保活请求，避免首访 Abort 取消平台唤醒
__resetWakeNudgeForTests();
let nudgeFetchCalls = 0;
let nudgeUrl = '';
const nudgePending = [];
mock = async (url) => {
  nudgeFetchCalls += 1;
  if (nudgeFetchCalls === 1) {
    const error = new Error('aborted');
    error.name = 'AbortError';
    throw error;
  }
  nudgeUrl = String(url);
  await new Promise((r) => setTimeout(r, 5));
  return reply('0.9.134');
};
res = await call('/', {}, { waitUntil(p) { nudgePending.push(p); } });
ok(res.status === 503 && nudgeFetchCalls === 2, '唤醒超时后追加一条保活请求');
ok(nudgeUrl.includes('/VERSION?ts=wake-'), '保活请求仍探固定 /VERSION，带 wake 标记');
ok(bgTasks(nudgePending).length === 1, '保活请求交给 ctx.waitUntil，不阻塞首访响应');
await Promise.all(nudgePending);

// 7e) 15 秒内不重复挂保活，避免等待页轮询把上游打爆
const throttledPending = [];
mock = async () => {
  const error = new Error('aborted');
  error.name = 'AbortError';
  throw error;
};
res = await call('/', {}, { waitUntil(p) { throttledPending.push(p); } });
ok(res.status === 503 && bgTasks(throttledPending).length === 0, '15 秒内不重复挂保活');

// 7f) 手动暂停不会自愈，不应挂保活
__resetWakeNudgeForTests();
const pausedPending = [];
mock = async () => reply('Sandbox offline: it is paused, and only a sandbox that paused itself for being idle wakes on a visit.', 503);
res = await call('/', {}, { waitUntil(p) { pausedPending.push(p); } });
ok(res.status === 503 && bgTasks(pausedPending).length === 0, '手动暂停不挂保活');

// 7g) /__status 超时也挂保活，让等待页轮询期间至少有一条长请求
__resetWakeNudgeForTests();
let statusFetchCalls = 0;
const statusPending = [];
mock = async () => {
  statusFetchCalls += 1;
  if (statusFetchCalls === 1) {
    const error = new Error('aborted');
    error.name = 'AbortError';
    throw error;
  }
  await new Promise((r) => setTimeout(r, 5));
  return reply('0.9.134');
};
res = await call('/__status', {}, { waitUntil(p) { statusPending.push(p); } });
ok(res.status === 503 && statusFetchCalls === 2, '/__status 唤醒超时也追加保活请求');
ok(bgTasks(statusPending).length === 1, '/__status 的保活请求交给 waitUntil');
await Promise.all(statusPending);

// 7c) HEAD 唤醒页：无正文
mock = async () => { throw new Error('boom'); };
res = await call('/', { method: 'HEAD' });
ok(res.status === 503, 'HEAD 网络失败 → 503');
ok((await res.text()) === '', 'HEAD 唤醒页无正文');
ok(res.headers.get('x-maintenance') === 'waking', 'HEAD 唤醒页标记 waking');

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
ok(gw.statusEndpoint === '/__status', '/__gateway 暴露 /__status');
ok(gw.probeTimeoutMs === PROBE_TIMEOUT_MS, '/__gateway 暴露探测超时');
ok(gw.wakeNudgeTimeoutMs === WAKE_NUDGE_TIMEOUT_MS, '/__gateway 暴露唤醒保活超时');
ok(gw.wakePollMs === 2000 && gw.wakePollMaxMs === WAKE_POLL_MAX_MS, '/__gateway 暴露等待页轮询节奏');
ok(gw.probeCacheScope === 'edge', '/__gateway 标明探针缓存跨实例共享');
res = await call('/__maintenance-preview?retry=60&reason=upstream_503');
ok(res.status === 200, '维护页预览 200');
html = await res.text();
ok(html.includes('云端维护中'), '预览可指定维护原因');

// 12) /__status：可用时 200，冷却时 503 + retry
mock = async () => reply('0.9.131');
res = await call('/__status');
ok(res.status === 200, '/__status 可用 → 200');
const st = await res.json();
ok(st.ok === true && st.upstreamStatus === 200, '/__status 返回 ok');
ok(Number.isFinite(st.probeMs) && st.probeMs >= 0, '/__status 返回探测耗时');
ok(st.retryAfterSeconds === 0, '/__status 可用时 retry 为 0');

mock = async () => reply(JSON.stringify({ error: 'machine_cooldown', retryAfterSeconds: 120 }), 409);
res = await call('/__status');
ok(res.status === 503, '/__status 冷却 → 503');
ok(res.headers.get('retry-after') === '120', '/__status 透传 Retry-After');
const st2 = await res.json();
ok(st2.ok === false && st2.reason === 'machine_cooldown', '/__status 返回冷却原因');
ok(st2.retryAfterSeconds === 120, '/__status 返回剩余秒数');

// 12a0) /__status 区分空闲唤醒 503 与普通维护 503
mock = async () => reply('Sandbox is waking up', 503, { 'retry-after': '5' });
res = await call('/__status');
ok(res.status === 503, '/__status waking → 503');
const stWaking = await res.json();
ok(stWaking.reason === 'machine_waking' && stWaking.retryAfterSeconds === 5, '/__status waking 原因与 5 秒');

mock = async () => reply('Sandbox offline: it is paused, and only a sandbox that paused itself for being idle wakes on a visit.', 503);
res = await call('/__status');
const stPaused = await res.json();
ok(stPaused.reason === 'machine_paused' && stPaused.retryAfterSeconds === 600, '/__status paused 原因与 600 秒');

// 12a) /__status 的唤醒超时/网络失败 Retry-After 要和等待页一致
mock = async () => {
  const error = new Error('aborted');
  error.name = 'AbortError';
  throw error;
};
res = await call('/__status');
ok(res.status === 503, '/__status 唤醒超时 → 503');
ok(res.headers.get('retry-after') === '5', '/__status 唤醒超时 5 秒后再探');
let stWake = await res.json();
ok(stWake.reason === 'wake_timeout' && stWake.retryAfterSeconds === 5, '/__status 唤醒超时原因与秒数');

mock = async () => { throw new Error('boom'); };
res = await call('/__status');
ok(res.status === 503, '/__status 网络失败 → 503');
ok(res.headers.get('retry-after') === '60', '/__status 网络失败 60 秒后再探');
let stDown = await res.json();
ok(stDown.reason === 'upstream_unreachable' && stDown.retryAfterSeconds === 60, '/__status 网络失败原因与秒数');

// 12b) /__status 不接受非只读方法
res = await call('/__status', { method: 'POST' });
ok(res.status === 405, '/__status POST → 405');

// 12c) /__status 单飞 + 1 秒缓存：并发与瞬时重复请求不放大上游
ok(STATUS_CACHE_MS === 2000, '探针结果最多复用 2 秒');
__resetProbeCacheForTests();
if (globalThis.caches.default.clear) globalThis.caches.default.clear();
let burstCalls = 0;
mock = async () => {
  burstCalls += 1;
  await new Promise((r) => setTimeout(r, 10));
  return reply('0.9.136');
};
const burst = await Promise.all([
  call('/__status', {}, undefined, { fresh: false }),
  call('/__status', {}, undefined, { fresh: false }),
  call('/__status', {}, undefined, { fresh: false }),
]);
ok(burstCalls === 1, '三个并发 /__status 只打一次上游');
ok(burst.every((r) => r.status === 200), '并发请求都拿到 200');
const burstJson = await Promise.all(burst.map((r) => r.json()));
ok(burstJson.filter((j) => j.cached === false).length === 1, '只有真正发起探测的请求 cached=false');
ok(burstJson.filter((j) => j.cached === true).length === 2, '其余并发请求标记 cached=true');
ok(burstJson.every((j) => j.ok === true && j.checkedAt), '缓存结果仍带 checkedAt，标明真正探测时刻');

// 1 秒内的顺序重复请求也复用，不再逐条打上游
let seqRes = await call('/__status', {}, undefined, { fresh: false });
ok(burstCalls === 1, '1 秒内顺序请求不重复探测');
ok((await seqRes.json()).cached === true, '顺序请求命中 1 秒缓存');

// 缓存过期后必须重新探测，避免把旧状态一直挂在线上
await new Promise((r) => setTimeout(r, STATUS_CACHE_MS + 100));
seqRes = await call('/__status', {}, undefined, { fresh: false });
ok(burstCalls === 2, '缓存过期后重新探测');
ok((await seqRes.json()).cached === false, '过期后的请求 cached=false');

// 失败结果同样单飞：唤醒中每 2 秒轮询 × 多人等待是最大的放大场景
__resetProbeCacheForTests();
if (globalThis.caches.default.clear) globalThis.caches.default.clear();
let failBurstCalls = 0;
mock = async () => {
  failBurstCalls += 1;
  await new Promise((r) => setTimeout(r, 20));
  const error = new Error('aborted');
  error.name = 'AbortError';
  throw error;
};
const failBurst = await Promise.all([
  call('/__status', {}, undefined, { fresh: false }),
  call('/__status', {}, undefined, { fresh: false }),
  call('/__status', {}, undefined, { fresh: false }),
]);
ok(failBurstCalls === 1, '并发唤醒超时也只探一次上游');
ok(failBurst.every((r) => r.status === 503 && r.headers.get('retry-after') === '5'), '并发失败仍返回 5 秒后再探');

// 12d) 跨隔离实例：一个实例探过，另一个实例（内存缓存清空）直接吃共享缓存
__resetProbeCacheForTests();
if (globalThis.caches.default.clear) globalThis.caches.default.clear();
let edgeCalls = 0;
mock = async () => {
  edgeCalls += 1;
  return reply('0.9.144');
};
let edgeRes = await call('/__status', {}, undefined, { fresh: false });
ok((await edgeRes.json()).cached === false && edgeCalls === 1, '实例 A 真实探测一次');
// 只清内存：模拟请求落到同机房的实例 B
__resetProbeCacheForTests();
edgeRes = await call('/__status', {}, undefined, { fresh: false });
const edgeJson = await edgeRes.json();
ok(edgeCalls === 1, '实例 B 命中机房共享缓存，不再打上游');
ok(edgeJson.cached === true && edgeJson.ok === true, '共享命中也标 cached=true');

// 首页 302 同样吃共享缓存：一群人同时打开入口时上游只有一条探测
__resetProbeCacheForTests();
edgeRes = await call('/', {}, undefined, { fresh: false });
ok(edgeRes.status === 302 && edgeCalls === 1, '首页跳转复用共享探测结果');

// 旧数据不能复活：共享缓存里 startAt 超过窗口就当没有
__resetProbeCacheForTests();
const staleKey = 'https://go.sbbz.tech/__probe-cache/latest';
edgeStore.set(staleKey, new Response(JSON.stringify({
  startAt: Date.now() - (STATUS_CACHE_MS + 1000),
  probe: { status: 200, ok: true, body: '0.9.144', retry: 0, reason: '', checkedAt: new Date().toISOString(), ms: 1 },
}), { headers: { 'content-type': 'application/json' } }));
edgeRes = await call('/__status', {}, undefined, { fresh: false });
ok((await edgeRes.json()).cached === false && edgeCalls === 2, '过期的共享缓存被忽略并重新探测');

// 失败结果也共享：唤醒期多人轮询不能变成多人各探一条
__resetProbeCacheForTests();
if (globalThis.caches.default.clear) globalThis.caches.default.clear();
let edgeFailCalls = 0;
mock = async () => {
  edgeFailCalls += 1;
  const error = new Error('aborted');
  error.name = 'AbortError';
  throw error;
};
await call('/__status', {}, undefined, { fresh: false });
__resetProbeCacheForTests();
edgeRes = await call('/__status', {}, undefined, { fresh: false });
ok(edgeFailCalls === 1, '失败的探测结果同样被共享');
ok((await edgeRes.json()).cached === true && edgeRes.status === 503, '共享失败结果仍走 5 秒唤醒页');

// Cache API 不可用（老运行时/单测缺全局）时必须静默降级，入口不能因此 500
const savedCaches = globalThis.caches;
delete globalThis.caches;
__resetProbeCacheForTests();
let noCacheCalls = 0;
mock = async () => {
  noCacheCalls += 1;
  return reply('0.9.144');
};
edgeRes = await call('/', {}, undefined, { fresh: false });
ok(edgeRes.status === 302 && noCacheCalls === 1, '没有 Cache API 时仍能正常 302');
globalThis.caches = savedCaches;

// 首页跳转与 /__status 共用同一条探测结果
__resetProbeCacheForTests();
if (globalThis.caches.default.clear) globalThis.caches.default.clear();
let sharedCalls = 0;
mock = async () => {
  sharedCalls += 1;
  return reply('0.9.136');
};
await call('/__status', {}, undefined, { fresh: false });
seqRes = await call('/', {}, undefined, { fresh: false });
ok(sharedCalls === 1 && seqRes.status === 302, '首页跳转复用 1 秒内的探针结果');

// 13) 唤醒页预览：200 且不注入轮询脚本
res = await call('/__maintenance-preview?reason=wake_timeout');
ok(res.status === 200, '唤醒页预览 200');
html = await res.text();
ok(html.includes('服务器正在唤醒'), '唤醒页预览显示原因');
ok(!html.includes("fetch('/__status"), '唤醒页预览不轮询');

console.log(`\n✓ neon-entry 单测 ${checks} 条全过`);
