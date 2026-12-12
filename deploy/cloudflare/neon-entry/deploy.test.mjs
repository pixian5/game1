#!/usr/bin/env node
/* ===== neon-entry 部署器与线上契约体检单测（v0.9.137） =====
 * 没有 token 也要能验：把 fetch 换成假的，锁住
 *   - multipart 结构（metadata 是 main_module=worker.mjs + compatibility_date，本体是 javascript+module）
 *   - 请求打到正确的账号/脚本地址，带 Bearer
 *   - Cloudflare 报错码能透出来，不吞成「成功」
 *   - 线上缺少 statusCacheMs / cached 时判定为漂移（0.9.136 没上线这一坑）
 */
import assert from 'node:assert/strict';
import {
  buildForm, upload, verifyLive,
  SCRIPT_NAME, COMPATIBILITY_DATE, DEFAULT_ACCOUNT_ID, EXPECTED_STATUS_CACHE_MS,
} from './deploy.mjs';

let checks = 0;
function ok(cond, label) {
  checks += 1;
  assert.ok(cond, label);
  console.log(`✓ ${label}`);
}

// 1) multipart 结构
const form = buildForm('export default { fetch() {} };');
const metaBlob = form.get('metadata');
const moduleBlob = form.get('worker.mjs');
const meta = JSON.parse(await metaBlob.text());
ok(meta.main_module === 'worker.mjs', 'metadata.main_module=worker.mjs');
ok(meta.compatibility_date === COMPATIBILITY_DATE, `metadata.compatibility_date=${meta.compatibility_date}`);
ok(metaBlob.type === 'application/json', 'metadata 部件类型 application/json');
ok(moduleBlob.type === 'application/javascript+module', '模块部件类型 application/javascript+module');
ok((await moduleBlob.text()) === 'export default { fetch() {} };', '模块内容与源码一致');
ok(typeof form.get('worker.mjs').name === 'string' && form.get('worker.mjs').name === 'worker.mjs', '模块文件名 worker.mjs');

// 2) 上传请求形状
let seen = null;
const fakeOk = async (url, init) => {
  seen = { url, init };
  return {
    ok: true,
    status: 200,
    text: async () => JSON.stringify({ success: true, result: { id: 'neon-entry', etag: 'abc123' } }),
  };
};
const uploaded = await upload({ token: 'tok', source: 'src', fetcher: fakeOk });
ok(seen.url === `https://api.cloudflare.com/client/v4/accounts/${DEFAULT_ACCOUNT_ID}/workers/scripts/${SCRIPT_NAME}`,
  `上传地址指向 ${SCRIPT_NAME}`);
ok(seen.init.method === 'PUT', '上传用 PUT');
ok(seen.init.headers.Authorization === 'Bearer tok', '带 Bearer token');
ok(seen.init.body instanceof FormData, '请求体是 multipart FormData');
ok(uploaded.etag === 'abc123' && uploaded.bytes === 3, '返回 etag 与字节数');

// 3) Cloudflare 失败要透出错误码
const fakeBad = async () => ({
  ok: false,
  status: 403,
  text: async () => JSON.stringify({ success: false, errors: [{ code: 10000, message: 'Authentication error' }] }),
});
await assert.rejects(() => upload({ token: 'bad', source: 'src', fetcher: fakeBad }), /10000 Authentication error/);
ok(true, '403 时抛出 Cloudflare 错误码与原文');

// 4) 没有 token 直接拒绝，不联网
await assert.rejects(() => upload({ token: '', source: 'src' }), /缺少 CLOUDFLARE_API_TOKEN/);
ok(true, '没有 token 时拒绝上传');

// 5) 线上契约：正常
const liveOk = async (url) => {
  if (url.endsWith('/__gateway')) {
    return { ok: true, status: 200, text: async () => JSON.stringify({ gateway: 'ok', statusCacheMs: EXPECTED_STATUS_CACHE_MS, probeCacheScope: 'edge' }) };
  }
  return {
    ok: true,
    status: 200,
    text: async () => JSON.stringify({ ok: true, cached: false, probeMs: 344, reason: 'ok', upstreamStatus: 200 }),
  };
};
const summary = await verifyLive({ fetcher: liveOk });
ok(summary.statusCacheMs === EXPECTED_STATUS_CACHE_MS && summary.probeMs === 344, '线上契约正常时返回摘要');

// 6) 线上是旧版（无 statusCacheMs）→ 必须报漂移
const liveOld = async () => ({
  ok: true,
  status: 200,
  text: async () => JSON.stringify({ gateway: 'ok', probeTimeoutMs: 5000 }),
});
await assert.rejects(() => verifyLive({ fetcher: liveOld }), /没有 statusCacheMs.*尚未部署/s);
ok(true, '缺少 statusCacheMs 判定为「仓库已改、线上未部署」');

// 7) 有 statusCacheMs 但 /__status 没有 cached → 也报漂移
const liveHalf = async (url) => {
  if (url.endsWith('/__gateway')) {
    return { ok: true, status: 200, text: async () => JSON.stringify({ statusCacheMs: EXPECTED_STATUS_CACHE_MS, probeCacheScope: 'edge' }) };
  }
  return { ok: true, status: 200, text: async () => JSON.stringify({ ok: true, retryAfterSeconds: 0 }) };
};
await assert.rejects(() => verifyLive({ fetcher: liveHalf }), /没有 cached 字段/);
ok(true, '/__status 缺 cached 判定为旧探针');

// 7b) 0.9.136~0.9.143：有 statusCacheMs 但没有 probeCacheScope → 仍算漂移
const liveInProcess = async (url) => {
  if (url.endsWith('/__gateway')) {
    return { ok: true, status: 200, text: async () => JSON.stringify({ statusCacheMs: EXPECTED_STATUS_CACHE_MS }) };
  }
  return { ok: true, status: 200, text: async () => JSON.stringify({ ok: true, cached: false, probeMs: 100 }) };
};
await assert.rejects(() => verifyLive({ fetcher: liveInProcess }), /probeCacheScope=缺失.*跨实例共享缓存未部署/s);
ok(true, '只有进程内单飞判定为未部署');

// 8) 非 JSON / 网关挂了要给出可读错误
const liveHtml = async () => ({ ok: false, status: 502, text: async () => '<html>bad gateway</html>' });
await assert.rejects(() => verifyLive({ fetcher: liveHtml }), /不是 JSON（HTTP 502）/);
ok(true, '网关返回 HTML 时不吞异常');

console.log(`\n全部通过：${checks} 条断言`);
