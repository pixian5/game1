// neon-heart 全站维护页 Worker
// 作用：挂在 neon.sbbz.tech，冷却/故障时给出人看的维护页，而不是裸 409 JSON。
// 正常时把请求透传给 Instabox 正式箱。
const UPSTREAM = 'https://8081-agqxoy6u363jxgfufg2onqxbm4.instabox.tech';
const SITE = 'Neon Heart';

const MIME_BY_EXT = {
  js:'application/javascript; charset=utf-8', mjs:'application/javascript; charset=utf-8',
  css:'text/css; charset=utf-8', html:'text/html; charset=utf-8',
  json:'application/json; charset=utf-8', webmanifest:'application/manifest+json',
  png:'image/png', jpg:'image/jpeg', jpeg:'image/jpeg', gif:'image/gif',
  webp:'image/webp', svg:'image/svg+xml', ico:'image/x-icon',
  woff:'font/woff', woff2:'font/woff2', ttf:'font/ttf', otf:'font/otf',
  mp3:'audio/mpeg', ogg:'audio/ogg', wav:'audio/wav',
  mp4:'video/mp4', webm:'video/webm', wasm:'application/wasm', txt:'text/plain; charset=utf-8',
};

function extOf(p) {
  const m = /\.([a-z0-9]+)$/i.exec(p);
  return m ? m[1].toLowerCase() : '';
}

function baseHeaders(retry, ct) {
  return {
    'content-type': ct,
    'cache-control': 'no-store, max-age=0',
    'retry-after': String(retry),
    'x-robots-tag': 'noindex, nofollow',
    'x-maintenance': '1',
  };
}

function pickKind(path, accept, method) {
  if (path === '/VERSION' || path === '/version') return 'version';
  if (path === '/health.json' || path === '/api/health' || path === '/healthz' || path === '/health') return 'json';
  // API 一律 JSON，绝不返回 HTML
  if (path === '/api' || path.startsWith('/api/')) return 'json';
  const ext = extOf(path);
  // 文档页（含 index.html / privacy.html）走维护页，而不是空 503
  if (ext === 'html' || ext === 'htm') return 'html';
  if (ext && MIME_BY_EXT[ext]) return 'static:' + MIME_BY_EXT[ext];
  if (!ext && (method === 'GET' || method === 'HEAD')) return 'html';
  return 'json';
}

function htmlPage(retry, reason) {
  const until = new Date(Date.now() + retry * 1000);
  const hhmm = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Shanghai' }).format(until);
  const mins = Math.ceil(retry / 60);
  const reasonZh = reason === 'upstream_unreachable' ? '服务器暂时无法连接' : '云端箱体冷却中';
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow">
<meta http-equiv="refresh" content="${Math.min(retry, 60)}">
<title>${SITE} · 维护中</title>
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
<span class="badge">维护中 · ${reasonZh}</span>
<h1>${SITE} 正在维护</h1>
<p>云端服务器当前不可用，<span class="k">预计 ${hhmm} 恢复</span>（剩余约 ${mins} 分钟）。</p>
<p>页面会自动重试（约每 ${Math.min(retry, 60)} 秒一次），无需手动刷新。</p>
<div class="row">
<a class="btn" href="/">立即重试</a>
<a class="ghost" href="https://status.instabox.sh" target="_blank" rel="noopener noreferrer">平台状态</a>
</div>
<small>你的游戏进度保存在本地浏览器中，维护结束后可正常继续。<br>若长时间未恢复，可稍后再来。</small>
</div></body></html>`;
}

function maintResponse(path, retry, reason, method, accept) {
  const kind = pickKind(path, accept, method);
  if (kind === 'version') {
    return new Response(`maintenance ${reason}\n`, { status: 503, headers: baseHeaders(retry, 'text/plain; charset=utf-8') });
  }
  if (kind === 'html') {
    return new Response(method === 'HEAD' ? null : htmlPage(retry, reason), { status: 503, headers: baseHeaders(retry, 'text/html; charset=utf-8') });
  }
  if (kind.startsWith('static:')) {
    return new Response(method === 'HEAD' ? null : '', { status: 503, headers: baseHeaders(retry, kind.slice(7)) });
  }
  return new Response(JSON.stringify({
    status: 'maintenance', reason, site: SITE,
    message: reason === 'upstream_unreachable' ? '服务器暂时无法连接，请稍后重试' : '云端维护中，请稍后重试',
    retry_after: retry,
    until: new Date(Date.now() + retry * 1000).toISOString(),
  }), { status: 503, headers: baseHeaders(retry, 'application/json; charset=utf-8') });
}

export default {
  async fetch(request) {
    const url = new URL(request.url);
    const path = url.pathname;
    const method = request.method;
    const accept = request.headers.get('accept') || '';

    // 自身探针，不碰上游
    if (path === '/__worker') {
      return new Response(JSON.stringify({ worker: 'ok', upstream: UPSTREAM, ts: new Date().toISOString() }),
        { status: 200, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
    }

    // 维护页预览：不碰上游，用于自查与对外展示样式
    if (path === '/__maintenance-preview') {
      return new Response(htmlPage(600, 'machine_cooldown'),
        { status: 200, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex, nofollow' } });
    }

    // WebSocket / 其它升级请求一律拒绝，避免悬挂
    if (request.headers.get('upgrade')) {
      return new Response('websocket not supported during maintenance layer', { status: 503, headers: baseHeaders(600, 'text/plain; charset=utf-8') });
    }

    let resp;
    try {
      const headers = new Headers(request.headers);
      headers.delete('host');
      headers.delete('cf-connecting-ip');
      headers.delete('cf-ray');
      headers.delete('cf-visitor');
      resp = await fetch(UPSTREAM + path + url.search, {
        method,
        headers,
        body: (method === 'GET' || method === 'HEAD') ? undefined : request.body,
        redirect: 'manual',
        cf: { cacheTtl: 0 },
      });
    } catch (e) {
      return maintResponse(path, 600, 'upstream_unreachable', method, accept);
    }

    if (resp.status !== 409 && resp.status !== 503) return resp;

    let retry = 0;
    const ra = Number(resp.headers.get('retry-after') || 0);
    if (Number.isFinite(ra) && ra > 0) retry = ra;
    if (!retry) {
      // Instabox 有时只在 body 的 JSON 里给 retryAfterSeconds
      try {
        const j = await resp.clone().json();
        const cand = [j.retryAfterSeconds, j.retry_after, j.retryAfter, j.error && j.error.retryAfterSeconds];
        for (const c of cand) {
          const n = Number(c);
          if (Number.isFinite(n) && n > 0) { retry = Math.round(n); break; }
        }
      } catch (e) { /* body 不是 JSON，忽略 */ }
    }
    if (!retry) retry = 600;
    return maintResponse(path, retry, resp.status === 409 ? 'machine_cooldown' : 'upstream_503', method, accept);
  },
};
