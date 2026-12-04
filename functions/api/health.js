/* ===== Cloudflare Pages Functions · 静态站健康探针 =====
 * 纯静态部署没有账号服务，但前端需要一个稳定的 /api/health 来区分：
 *   - neon-account：完整账号服务（Node 版）
 *   - neon-static ：只有静态站（Pages Functions）
 * 版本号从同站静态资源 /VERSION 读取，避免在 Functions 里再维护一份。
 *
 * v0.9.65：Pages 的 _headers 只作用于静态资源，不会套到 Functions 响应上；
 * 因此这里显式补齐与 static/_headers 对齐的安全头，并对 API 响应加 noindex。
 */
const SECURITY_HEADERS = {
  'Strict-Transport-Security': 'max-age=31536000',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'X-Frame-Options': 'DENY',
  // 与静态页一致：JSON 接口不需要 script-src，只禁止被 iframe 嵌入。
  'Content-Security-Policy': "frame-ancestors 'none'",
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
  'X-Robots-Tag': 'noindex',
};

export async function onRequestGet({ request, env }) {
  let version = '';
  try {
    const versionUrl = new URL('/VERSION', request.url);
    const asset = await env.ASSETS.fetch(new Request(versionUrl.toString(), { method: 'GET' }));
    if (asset.ok) version = (await asset.text()).trim();
  } catch (_) {
    // 静态资源读取失败时仍然返回静态模式，前端据此禁用账号入口；
    // version 留空会让预检直接报错，避免部署后才发现 VERSION 不可读。
  }

  return new Response(JSON.stringify({
    service: 'neon-static',
    mode: 'static',
    version: version || 'unknown',
  }), {
    status: 200,
    headers: {
      ...SECURITY_HEADERS,
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}
