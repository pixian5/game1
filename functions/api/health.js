/* ===== Cloudflare Pages Functions · 静态站健康探针 =====
 * 纯静态部署没有账号服务，但前端需要一个稳定的 /api/health 来区分：
 *   - neon-account：完整账号服务（Node 版）
 *   - neon-static ：只有静态站（Pages Functions）
 * 版本号从同站静态资源 /VERSION 读取，避免在 Functions 里再维护一份。
 */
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
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}
