#!/usr/bin/env node
/* ===== 冒烟允许清单（0.9.122） =====
 * 线上同源冒烟会把页面发出的所有 HTTP >= 400 响应记为失败，这对正式站是正确的；
 * 但 GitHub Pages 这类纯静态预览没有后端，页面自身的 `/api/health` 探测必然 404，
 * 于是 dry-run 发布链的第 5 步永远红（0.9.121 排查发布失败时踩到）。
 *
 * 这里把「哪些 404 可以被放行」做成显式清单，只有命令行传了 `--allow-path` 才生效：
 *   - 按 pathname 前缀匹配，且要求边界是 `/` 或结尾，避免 `/api/health` 放过 `/api/healthy`；
 *   - 只影响统计口径，不影响步骤本身；放行项仍会打印出来，便于事后核对。
 */

/** 规范化允许清单：去空白、去 query/hash、补前导斜杠、去尾斜杠、去重。 */
export function normalizeAllowPaths(list = []) {
  const out = [];
  for (const raw of list) {
    let value = String(raw || '').trim();
    if (!value) continue;
    // 允许直接传完整 URL：只取 pathname 参与前缀比较。
    if (/^https?:\/\//i.test(value)) {
      try {
        value = new URL(value).pathname;
      } catch (_) {
        continue;
      }
    }
    const hash = value.indexOf('#');
    if (hash >= 0) value = value.slice(0, hash);
    const query = value.indexOf('?');
    if (query >= 0) value = value.slice(0, query);
    if (!value.startsWith('/')) value = `/${value}`;
    while (value.length > 1 && value.endsWith('/')) value = value.slice(0, -1);
    if (!out.includes(value)) out.push(value);
  }
  return out;
}

/** 判断一个 URL 是否命中允许清单（按 pathname 前缀 + 路径边界）。 */
export function isAllowlistedUrl(url, allowPaths = []) {
  if (!allowPaths.length) return false;
  let pathname = '';
  try {
    pathname = new URL(String(url), 'http://localhost').pathname;
  } catch (_) {
    return false;
  }
  return allowPaths.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
}
