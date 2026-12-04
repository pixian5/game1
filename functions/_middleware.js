/* global Headers */
/* ===== Cloudflare Pages Functions · 404 响应头 =====
 * _headers 的规则按请求路径匹配；未知路径的 404 不会命中 /404.html 规则，
 * 所以这里对 Pages 最终返回的 404 统一补 X-Robots-Tag: noindex。
 * 不改变状态码与正文，404 仍由 dist/404.html 渲染，不做 SPA 兜底。
 */
export async function onRequest(context) {
  const response = await context.next();
  if (response.status !== 404) return response;

  const headers = new Headers(response.headers);
  // /api/* 的 _headers 规则已经带了 noindex，避免重复追加。
  if (!headers.has('X-Robots-Tag')) headers.set('X-Robots-Tag', 'noindex');

  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}
