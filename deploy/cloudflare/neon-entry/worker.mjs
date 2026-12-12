// neon-heart 箱子外入口 Worker（v0.9.144）
// 作用：挂在 go.sbbz.tech，先探正式箱是否可用：
//   - 200：302 到 Instabox 原站（存档仍留在原 origin，不迁移、不换域）；
//   - 409/503：返回品牌化维护页，带预计恢复时间与自动重试；
//   - 空闲自暂停的 503 `Sandbox is waking up`：按唤醒页处理，不能当成维护；
//   - 唤醒超时/网络失败：5 秒内先返回“正在唤醒”页，再由页面每 2 秒探
//     /__status，箱子一恢复就自动进入，避免首访盯着空白 12 秒。
// 这里只做入口和只读探针，不代理账号/存档 API，也不改写上游响应。
const UPSTREAM = 'https://8081-agqxoy6u363jxgfufg2onqxbm4.instabox.tech';
const SITE = '霓虹心事 · 林夏的手机';
// 冷启动唤醒最多约 45 秒；入口只等 5 秒，超时立即给品牌等待页。
// 12 秒会让首次访问白屏太久，5 秒足够覆盖正常热请求（通常 <1 秒）。
export const PROBE_TIMEOUT_MS = 5000;
const WAKE_POLL_MS = 2000;
// 等待页不能无条件每 2 秒探一次：/__status 对真实不可达会给 60 秒，
// 页面必须按 retryAfterSeconds 退避，否则“60 秒后再探”只是服务端文案。
export const WAKE_POLL_MAX_MS = 60000;
// 5 秒 Abort 可能被平台视为“客户端放弃”，反而中止正在进行的唤醒。
// 首访超时后由 waitUntil 再挂一条最长 25 秒的保活请求：不阻塞首访响应，
// 但保证 45 秒唤醒窗口内至少有一条请求持续到上游；15 秒内不重复挂。
export const WAKE_NUDGE_TIMEOUT_MS = 25000;
const WAKE_NUDGE_MIN_INTERVAL_MS = 15000;
let lastWakeNudgeAt = 0;
// /__status 是公开探针：每个请求都会向免费箱打一条 /VERSION。空闲唤醒时每个等待页
// 玩家每 2–5 秒轮询一次，叠加外部监控，很容易把刚醒来的箱子再打回冷却。
// 同一隔离实例内做「单飞 + 新鲜缓存」：并发请求共用同一次探测，成功/失败结果
// 最多复用 2 秒（等待页最短轮询也是 2 秒），把上游请求量从「每请求一条」压下去。
export const STATUS_CACHE_MS = 2000;
let probeCache = null; // { startAt, probe }
let probeInflight = null;
// 进程内单飞只在「同一个隔离实例」里有效。实测 6 条并发请求会落到 5 个实例，
// 上游仍被打 5 次——因为每个实例都有自己的 probeCache。Cloudflare 的 Cache API
// （caches.default）是同一数据中心共享的，把探测结果按「秒」做键写进去，
// 同机房的其它实例也能命中，才真正做到「每秒最多一条上游探测」。
// 注意：缓存只影响 /__status 与入口 302 的判断，最多旧 1 秒，不会拖慢唤醒。
const EDGE_PROBE_PATH = '/__probe-cache';

function parseRetry(res, body) {
  const ra = Number(res && res.headers ? res.headers.get('retry-after') : 0);
  if (Number.isFinite(ra) && ra > 0) return Math.round(ra);
  try {
    const j = JSON.parse(body);
    const cand = [
      j.retryAfterSeconds, j.retry_after, j.retryAfter,
      j.error && j.error.retryAfterSeconds, j.error && j.error.retry_after,
    ];
    for (const c of cand) {
      const n = Number(c);
      if (Number.isFinite(n) && n > 0) return Math.round(n);
    }
    const iso = j.until || (typeof j.message === 'string' && (j.message.match(/\d{4}-\d{2}-\d{2}T[\d:.]+Z/) || [])[0]);
    if (iso) {
      const sec = Math.round((Date.parse(iso) - Date.now()) / 1000);
      if (Number.isFinite(sec) && sec > 0) return sec;
    }
  } catch (_) { /* 不是 JSON，按默认值 */ }
  return 600;
}

// Instabox 空闲自暂停被公网请求唤醒时，平台可能先回 503 `Sandbox is waking up`。
// 这是正常的唤醒过程，必须走 5 秒等待页；若当成维护页会错误显示 10 分钟。
// 手动 pause 的 503 文案是 `Sandbox offline...`，不会自愈，仍走维护页。
function classifyUpstreamError(status, body) {
  if (status !== 503) return '';
  const text = String(body || '').toLowerCase();
  if (text.includes('sandbox is waking up')) return 'machine_waking';
  if (text.includes('sandbox offline') || text.includes('paused itself for being idle')) return 'machine_paused';
  return 'upstream_503';
}

async function probeUpstream() {
  const started = Date.now();
  const checkedAt = new Date(started).toISOString();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);
  try {
    const res = await fetch(`${UPSTREAM}/VERSION?ts=${Date.now()}`, {
      method: 'GET',
      redirect: 'manual',
      signal: controller.signal,
      headers: { 'cache-control': 'no-store', accept: 'text/plain' },
      cf: { cacheTtl: 0 },
    });
    const body = await res.text();
    const reason = classifyUpstreamError(res.status, body);
    return {
      status: res.status,
      ok: res.status === 200,
      body,
      // 唤醒中的 503 固定 5 秒后再探，和唤醒页/`/__status` 的 Retry-After 一致。
      retry: reason === 'machine_waking' ? 5 : parseRetry(res, body),
      reason,
      checkedAt,
      ms: Date.now() - started,
    };
  } catch (error) {
    // AbortError 是 5 秒超时；其余是网络/上游不可达，文案要区分开。
    const aborted = error && (error.name === 'AbortError' || error.name === 'TimeoutError');
    return {
      status: 0,
      ok: false,
      body: '',
      // /__status 的 Retry-After 要和唤醒页/等待页一致：冷启动 5 秒后再探，
      // 真不可达则 60 秒，避免外部监控把一次唤醒当成 10 分钟故障。
      retry: aborted ? 5 : 60,
      reason: aborted ? 'wake_timeout' : 'upstream_unreachable',
      checkedAt,
      ms: Date.now() - started,
    };
  } finally {
    clearTimeout(timer);
  }
}

/** Cache API 是否可用（单测的 Node 环境里没有 caches，要静默降级）。 */
function edgeCacheUsable() {
  return typeof caches !== 'undefined' && caches && caches.default
    && typeof caches.default.match === 'function' && typeof caches.default.put === 'function';
}

/** 探针缓存键：固定一个键，靠 entry.startAt 判断新鲜度。
 *  早先按秒分桶，实测 800ms 的探测延迟让大部分请求落在下一个桶里，命中率极低。 */
function edgeProbeKey(origin) {
  return new Request(`${origin}${EDGE_PROBE_PATH}/latest`, { method: 'GET' });
}

/** 读同机房其它实例写入的探测结果；过期/坏数据一律当没有。 */
async function readEdgeProbe(origin) {
  if (!origin || !edgeCacheUsable()) return null;
  try {
    const res = await caches.default.match(edgeProbeKey(origin));
    if (!res) return null;
    const text = await res.text();
    const entry = JSON.parse(text);
    if (!entry || typeof entry.startAt !== 'number' || !entry.probe) return null;
    // 缓存 TTL 只是兜底，真正的有效期以 startAt 为准。
    if (Date.now() - entry.startAt >= STATUS_CACHE_MS) return null;
    return entry;
  } catch (_) {
    return null; // 缓存任何异常都不能影响入口可用性
  }
}

/** 把刚完成的探测写进机房共享缓存；不阻塞响应，失败静默。 */
function writeEdgeProbe(origin, ctx, startAt, probe) {
  if (!origin || !edgeCacheUsable()) return;
  try {
    const body = JSON.stringify({ startAt, probe });
    const res = new Response(body, {
      headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'max-age=3' },
    });
    // 用 ctx.waitUntil 保证 put 在响应返回后仍能完成；没有 ctx 时退化为直接调用。
    const task = caches.default.put(edgeProbeKey(origin), res).catch(() => {});
    // 打个标记：单测要区分「保活请求」和「缓存写入」两类后台任务。
    task.neonCacheWrite = true;
    if (ctx && typeof ctx.waitUntil === 'function') ctx.waitUntil(task);
  } catch (_) { /* 忽略：缓存写失败不影响本次探测结果 */ }
}

// 单飞 + 1 秒缓存 + 机房共享缓存的入口：/__status 与首页跳转共用。cached 只对
// 「复用了别人的探测」或「命中 1 秒缓存」为 true，真正发起探测的那个请求返回 false。
async function probeShared({ origin, ctx } = {}) {
  const hit = probeCache;
  if (hit && Date.now() - hit.startAt < STATUS_CACHE_MS) {
    return { probe: hit.probe, cached: true };
  }
  // 先问同机房的共享缓存：另一个实例刚探过就用它的结果，不再打上游。
  const edgeHit = await readEdgeProbe(origin);
  if (edgeHit) {
    probeCache = { startAt: edgeHit.startAt, probe: edgeHit.probe };
    return { probe: edgeHit.probe, cached: true };
  }
  const owner = !probeInflight;
  if (owner) {
    const startAt = Date.now();
    probeInflight = probeUpstream()
      .then((probe) => {
        probeCache = { startAt, probe };
        writeEdgeProbe(origin, ctx, startAt, probe);
        return probe;
      })
      .finally(() => { probeInflight = null; });
  }
  return { probe: await probeInflight, cached: !owner };
}

// 唤醒保活：只在“正在唤醒/唤醒超时”时追加一条长请求，不改变 /__status 的
// 5 秒返回语义。ctx 不存在（单测/非 Workers 运行时）时静默跳过。
function scheduleWakeNudge(ctx, reason) {
  if (!ctx || typeof ctx.waitUntil !== 'function') return false;
  if (reason !== 'wake_timeout' && reason !== 'machine_waking') return false;
  const now = Date.now();
  if (now - lastWakeNudgeAt < WAKE_NUDGE_MIN_INTERVAL_MS) return false;
  lastWakeNudgeAt = now;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), WAKE_NUDGE_TIMEOUT_MS);
  const task = (async () => {
    try {
      const res = await fetch(`${UPSTREAM}/VERSION?ts=wake-${now}`, {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: { 'cache-control': 'no-store', accept: 'text/plain' },
        cf: { cacheTtl: 0 },
      });
      await res.text();
    } catch (_) {
      // 保活失败不改变本次等待页结果；页面仍会按 /__status 继续轮询。
    } finally {
      clearTimeout(timer);
    }
  })();
  ctx.waitUntil(task);
  return true;
}

function reasonLabel(reason) {
  if (reason === 'wake_timeout' || reason === 'machine_waking') return '服务器正在唤醒';
  if (reason === 'upstream_unreachable') return '服务器暂时无法连接';
  if (reason === 'upstream_503') return '云端维护中';
  if (reason === 'machine_paused') return '云端箱体已暂停';
  return '云端箱体冷却中';
}

function hhmm(untilMs) {
  try {
    return new Intl.DateTimeFormat('zh-CN', {
      hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Shanghai',
    }).format(new Date(untilMs));
  } catch (_) {
    return '--:--';
  }
}

function escapeAttr(text) {
  return String(text || '/')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// 保留原路径和查询串：玩家在隐私页/深链上重试时不会莫名回到首页。
function safeRetryPath(pathname, search = '') {
  const raw = `${pathname || '/'}${search || ''}`;
  if (!raw.startsWith('/') || raw.startsWith('//')) return '/';
  return raw;
}

function htmlPage(retry, reason, retryPath = '/') {
  const sec = Math.max(1, Math.round(retry || 600));
  const mins = Math.ceil(sec / 60);
  const until = hhmm(Date.now() + sec * 1000);
  const label = reasonLabel(reason);
  const safePath = escapeAttr(safeRetryPath(retryPath));
  const isPaused = reason === 'machine_paused';
  const tip = reason === 'wake_timeout'
    ? '服务器可能刚从空闲状态被唤醒，通常 45 秒内可恢复。'
    : isPaused
      ? '箱体已被管理员暂停，恢复后会回到游戏，页面会自动重试。'
      : '页面会自动重试，也可以手动刷新。';
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow">
<meta http-equiv="refresh" content="${Math.min(sec, 15)}">
<title>${SITE} · ${label}</title>
<style>
:root{color-scheme:dark}
*{box-sizing:border-box}
body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;
background:radial-gradient(1200px 600px at 50% -10%,#1b2a4a 0%,#0a0e18 60%,#06080e 100%);
color:#e8eefc;font:16px/1.7 -apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif;padding:24px}
.card{max-width:560px;width:100%;background:rgba(20,26,40,.82);border:1px solid rgba(120,160,255,.18);
border-radius:18px;padding:32px 28px;box-shadow:0 20px 60px rgba(0,0,0,.45);backdrop-filter:blur(6px)}
h1{margin:0 0 10px;font-size:22px;letter-spacing:.5px}
.badge{display:inline-block;font-size:12px;padding:3px 10px;border-radius:999px;background:rgba(255,180,60,.14);
color:#ffc861;border:1px solid rgba(255,180,60,.3);margin-bottom:16px}
p{margin:0 0 12px;color:#b9c6e2}
.k{color:#e8eefc;font-weight:600}
.row{display:flex;gap:10px;flex-wrap:wrap;margin-top:18px;align-items:center}
.row a{display:inline-block;padding:10px 18px;border-radius:10px;text-decoration:none;font-size:14px;
line-height:1.2;-webkit-appearance:none;appearance:none;white-space:nowrap}
.row a.btn{background:#3b6df6;color:#fff;border:1px solid #3b6df6}
.row a.btn:hover{background:#2f5fe0}
.row a.ghost{background:#141c2e;color:#c8d6f5;border:1px solid rgba(120,160,255,.35)}
.row a.ghost:hover{background:#1b2540}
small{display:block;margin-top:18px;color:#7c8aa8;font-size:12px;line-height:1.6}
</style></head><body><div class="card">
<span class="badge">${label}</span>
<h1>${SITE}</h1>
<p><span class="k">${isPaused ? '等待管理员恢复' : `预计 ${until} 恢复`}</span>${isPaused ? '' : `（剩余约 ${mins} 分钟）`}。</p>
<p>${tip}</p>
<div class="row">
<a class="btn" href="${safePath}">立即重试</a>
<a class="ghost" href="https://status.instabox.sh" target="_blank" rel="noopener noreferrer">平台状态</a>
</div>
<small>你的游戏存档保存在 Instabox 原站，不会因为维护页丢失。<br>恢复后会回到游戏，不需要重新开始。</small>
</div></body></html>`;
}

// 冷启动等待页：先让玩家看到“正在唤醒”，再由浏览器每 2 秒探 /__status。
// 预览模式（/__maintenance-preview?reason=wake_timeout）不注入轮询脚本。
function wakePage(reason = 'wake_timeout', retryPath = '/', preview = false) {
  const label = reasonLabel(reason);
  const safePath = escapeAttr(safeRetryPath(retryPath));
  const tip = reason === 'upstream_unreachable'
    ? '网络或上游暂时不可达，页面会自动重试。'
    : '空闲后的首次访问通常需要 45 秒左右；页面会自动进入，不需要手动刷新。';
  // 实际等待页由脚本轮询，不能再放顶层 meta refresh：否则每 15 秒整页重载，
  // “已等待”计时归零，还会多打一次 5 秒探测。无 JS 时用 noscript 里的 15 秒兜底。
  const metaRefresh = preview
    ? '<meta http-equiv="refresh" content="15">'
    : '<noscript><meta http-equiv="refresh" content="15"></noscript>';
  const script = preview ? '' : `<script>
(function(){
  var started=Date.now();
  var waited=document.getElementById('waited');
  function tick(){ if(waited) waited.textContent=String(Math.max(0,Math.round((Date.now()-started)/1000))); }
  tick(); setInterval(tick,1000);
  // /__status 的 retryAfterSeconds 是服务端明确的重试节奏：唤醒/超时 5 秒，
  // 真不可达 60 秒。页面按它退避，既保持恢复后快速进入，也不在故障时
  // 每 2 秒打一次不可达的上游。缺失或非法值才回落到 2 秒。
  function nextDelay(j){
    var n=Number(j&&j.retryAfterSeconds);
    if(!isFinite(n)||n<=0) return ${WAKE_POLL_MS};
    return Math.max(${WAKE_POLL_MS},Math.min(${WAKE_POLL_MAX_MS},Math.round(n*1000)));
  }
  function poll(){
    fetch('/__status?ts='+Date.now(),{cache:'no-store'}).then(function(r){return r.json();}).then(function(j){
      // 只有真正可用，或已确认是冷却/上游维护/管理员暂停时才跳转；
      // 唤醒中/超时/不可达继续留在本页轮询，避免整页重载把“已等待”归零。
      if(j && (j.ok || j.reason==='machine_cooldown' || j.reason==='upstream_503' || j.reason==='machine_paused')){
        location.replace(location.pathname+location.search); return;
      }
      setTimeout(poll,nextDelay(j));
    }).catch(function(){ setTimeout(poll,${WAKE_POLL_MS}); });
  }
  setTimeout(poll,1200);
})();
</script>`;
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow">
${metaRefresh}
<title>${SITE} · ${label}</title>
<style>
:root{color-scheme:dark}
*{box-sizing:border-box}
body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;
background:radial-gradient(1200px 600px at 50% -10%,#1b2a4a 0%,#0a0e18 60%,#06080e 100%);
color:#e8eefc;font:16px/1.7 -apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif;padding:24px}
.card{max-width:560px;width:100%;background:rgba(20,26,40,.82);border:1px solid rgba(120,160,255,.18);
border-radius:18px;padding:32px 28px;box-shadow:0 20px 60px rgba(0,0,0,.45);backdrop-filter:blur(6px)}
h1{margin:0 0 10px;font-size:22px;letter-spacing:.5px}
.badge{display:inline-block;font-size:12px;padding:3px 10px;border-radius:999px;background:rgba(255,180,60,.14);
color:#ffc861;border:1px solid rgba(255,180,60,.3);margin-bottom:16px}
p{margin:0 0 12px;color:#b9c6e2}
.k{color:#e8eefc;font-weight:600}
.row{display:flex;gap:10px;flex-wrap:wrap;margin-top:18px;align-items:center}
.row a{display:inline-block;padding:10px 18px;border-radius:10px;text-decoration:none;font-size:14px;
line-height:1.2;-webkit-appearance:none;appearance:none;white-space:nowrap}
.row a.btn{background:#3b6df6;color:#fff;border:1px solid #3b6df6}
.row a.btn:hover{background:#2f5fe0}
.row a.ghost{background:#141c2e;color:#c8d6f5;border:1px solid rgba(120,160,255,.35)}
.row a.ghost:hover{background:#1b2540}
small{display:block;margin-top:18px;color:#7c8aa8;font-size:12px;line-height:1.6}
</style></head><body><div class="card">
<span class="badge">${label}</span>
<h1>${SITE}</h1>
<p>正在连接云端箱体，已等待 <span class="k" id="waited">0</span> 秒。</p>
<p>${tip}</p>
<div class="row">
<a class="btn" href="${safePath}">立即重试</a>
<a class="ghost" href="https://status.instabox.sh" target="_blank" rel="noopener noreferrer">平台状态</a>
</div>
<small>你的游戏存档保存在 Instabox 原站，不会因为等待页丢失。<br>恢复后会回到游戏，不需要重新开始。</small>
</div>${script}</body></html>`;
}

function maintResponse(retry, reason, method, retryPath = '/') {
  const sec = Math.max(1, Math.round(retry || 600));
  return new Response(method === 'HEAD' ? null : htmlPage(sec, reason, retryPath), {
    status: 503,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store, max-age=0',
      'retry-after': String(sec),
      'x-robots-tag': 'noindex, nofollow',
      'x-maintenance': '1',
    },
  });
}

function wakeResponse(reason, method, retryPath = '/') {
  // 冷启动 5 秒后就值得再探；真不可达则给 60 秒，避免密集重试放大故障。
  const retryAfter = reason === 'upstream_unreachable' ? '60' : '5';
  return new Response(method === 'HEAD' ? null : wakePage(reason, retryPath), {
    status: 503,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store, max-age=0',
      'retry-after': retryAfter,
      'x-robots-tag': 'noindex, nofollow',
      'x-maintenance': 'waking',
    },
  });
}

function jsonResponse(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
}

function statusResponse(probe, method, cached = false) {
  const reason = probe.ok
    ? 'ok'
    : (probe.reason || (probe.status === 409 ? 'machine_cooldown' : 'upstream_503'));
  const payload = {
    ok: probe.ok,
    upstreamStatus: probe.status,
    retryAfterSeconds: probe.ok ? 0 : Math.max(1, Math.round(probe.retry || 600)),
    reason,
    probeMs: probe.ms,
    // cached=true 表示这条结果来自 1 秒缓存或同批并发的单飞探测，不是本请求现探的。
    cached,
    upstream: UPSTREAM,
    checkedAt: probe.checkedAt || new Date().toISOString(),
  };
  const headers = {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-robots-tag': 'noindex, nofollow',
  };
  if (!probe.ok) headers['retry-after'] = String(payload.retryAfterSeconds);
  return new Response(method === 'HEAD' ? null : JSON.stringify(payload), {
    status: probe.ok ? 200 : 503,
    headers,
  });
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const method = request.method;
    const retryPath = safeRetryPath(url.pathname, url.search);

    if (url.pathname === '/__gateway') {
      return jsonResponse({
        gateway: 'ok',
        upstream: UPSTREAM,
        entry: url.origin,
        statusEndpoint: '/__status',
        probeTimeoutMs: PROBE_TIMEOUT_MS,
        wakeNudgeTimeoutMs: WAKE_NUDGE_TIMEOUT_MS,
        wakePollMs: WAKE_POLL_MS,
        wakePollMaxMs: WAKE_POLL_MAX_MS,
        statusCacheMs: STATUS_CACHE_MS,
        probeCacheScope: 'edge',
        ts: new Date().toISOString(),
      });
    }

    // 机器可读探针：给外部监控和冷启动等待页共用，只探固定 /VERSION，不接受任意 URL。
    if (url.pathname === '/__status') {
      if (method !== 'GET' && method !== 'HEAD') {
        return new Response('Method Not Allowed', { status: 405, headers: { allow: 'GET, HEAD', 'cache-control': 'no-store' } });
      }
      const { probe, cached } = await probeShared({ origin: url.origin, ctx });
      scheduleWakeNudge(ctx, probe.reason);
      return statusResponse(probe, method, cached);
    }

    if (url.pathname === '/__maintenance-preview') {
      const retry = Number(url.searchParams.get('retry')) || 600;
      const reason = url.searchParams.get('reason') || 'machine_cooldown';
      const isWake = reason === 'wake_timeout' || reason === 'upstream_unreachable';
      return new Response(isWake ? wakePage(reason, '/', true) : htmlPage(retry, reason, '/'), {
        status: 200,
        headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex, nofollow' },
      });
    }

    if (method !== 'GET' && method !== 'HEAD') {
      return new Response('Method Not Allowed', { status: 405, headers: { allow: 'GET, HEAD', 'cache-control': 'no-store' } });
    }

    // 入口只负责页面跳转；API 不经过这里，避免把 go 域变成第二个存档 origin。
    if (url.pathname.startsWith('/api/')) {
      return jsonResponse({ ok: false, error: 'entry_only', message: '请从游戏入口访问账号接口' }, 404);
    }

    // 首页跳转也走同一条单飞缓存：一群玩家同时打开入口时只探一次上游。
    const { probe } = await probeShared({ origin: url.origin, ctx });
    if (probe.ok) {
      const target = new URL(UPSTREAM);
      target.pathname = url.pathname === '/go' || url.pathname === '/go/' ? '/' : (url.pathname || '/');
      target.search = url.search;
      return new Response(null, {
        status: 302,
        headers: {
          location: target.toString(),
          'cache-control': 'no-store, max-age=0',
          'x-entry-probe-ms': String(probe.ms),
        },
      });
    }

    const reason = probe.reason || (probe.status === 409 ? 'machine_cooldown' : 'upstream_503');
    if (reason === 'wake_timeout' || reason === 'upstream_unreachable' || reason === 'machine_waking') {
      scheduleWakeNudge(ctx, reason);
      return wakeResponse(reason, method, retryPath);
    }
    return maintResponse(probe.retry, reason, method, retryPath);
  },
};

// 单测隔离用：重置节流时间戳与探针缓存，不参与线上逻辑。
export function __resetWakeNudgeForTests() {
  lastWakeNudgeAt = 0;
}

export function __resetProbeCacheForTests() {
  probeCache = null;
  probeInflight = null;
}
