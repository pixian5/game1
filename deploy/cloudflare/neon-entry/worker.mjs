// neon-heart 箱子外入口 Worker（v0.9.130）
// 作用：挂在 go.sbbz.tech，先探正式箱是否可用：
//   - 200：302 到 Instabox 原站（存档仍留在原 origin，不迁移、不换域）；
//   - 409/503：返回品牌化维护页，带预计恢复时间与自动重试；
//   - 唤醒超时/网络失败：返回“正在唤醒”页，每 15 秒重试，避免首次访问直接看到裸 JSON。
// 这里只做入口和只读探针，不代理账号/存档 API，也不改写上游响应。
const UPSTREAM = 'https://8081-agqxoy6u363jxgfufg2onqxbm4.instabox.tech';
const SITE = '霓虹心事 · 林夏的手机';
const PROBE_TIMEOUT_MS = 12000;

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

async function probeUpstream() {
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
    return { status: res.status, ok: res.status === 200, body, retry: parseRetry(res, body) };
  } catch (_) {
    return { status: 0, ok: false, body: '', retry: 600, reason: 'wake_timeout' };
  } finally {
    clearTimeout(timer);
  }
}

function reasonLabel(reason) {
  if (reason === 'wake_timeout') return '服务器正在唤醒';
  if (reason === 'upstream_unreachable') return '服务器暂时无法连接';
  if (reason === 'upstream_503') return '云端维护中';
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

function htmlPage(retry, reason) {
  const sec = Math.max(1, Math.round(retry || 600));
  const mins = Math.ceil(sec / 60);
  const until = hhmm(Date.now() + sec * 1000);
  const label = reasonLabel(reason);
  const tip = reason === 'wake_timeout'
    ? '服务器可能刚从空闲状态被唤醒，通常 45 秒内可恢复。'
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
<p><span class="k">预计 ${until} 恢复</span>（剩余约 ${mins} 分钟）。</p>
<p>${tip}</p>
<div class="row">
<a class="btn" href="/">立即重试</a>
<a class="ghost" href="https://status.instabox.sh" target="_blank" rel="noopener noreferrer">平台状态</a>
</div>
<small>你的游戏存档保存在 Instabox 原站，不会因为维护页丢失。<br>恢复后会回到游戏，不需要重新开始。</small>
</div></body></html>`;
}

function maintResponse(retry, reason, method) {
  const sec = Math.max(1, Math.round(retry || 600));
  return new Response(method === 'HEAD' ? null : htmlPage(sec, reason), {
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

function jsonResponse(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
}

export default {
  async fetch(request) {
    const url = new URL(request.url);
    const method = request.method;

    if (url.pathname === '/__gateway') {
      return jsonResponse({ gateway: 'ok', upstream: UPSTREAM, entry: url.origin, ts: new Date().toISOString() });
    }

    if (url.pathname === '/__maintenance-preview') {
      const retry = Number(url.searchParams.get('retry')) || 600;
      const reason = url.searchParams.get('reason') || 'machine_cooldown';
      return new Response(htmlPage(retry, reason), {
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

    const probe = await probeUpstream();
    if (probe.ok) {
      const target = new URL(UPSTREAM);
      target.pathname = url.pathname === '/go' || url.pathname === '/go/' ? '/' : (url.pathname || '/');
      target.search = url.search;
      return new Response(null, {
        status: 302,
        headers: { location: target.toString(), 'cache-control': 'no-store, max-age=0' },
      });
    }

    const reason = probe.reason || (probe.status === 409 ? 'machine_cooldown' : 'upstream_503');
    return maintResponse(probe.retry, reason, method);
  },
};
