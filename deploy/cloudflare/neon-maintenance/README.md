# Cloudflare 全站维护页 Worker（neon-maintenance）

> 2026-12-08 首次入库。`worker.js` 是 Cloudflare 侧部署文件的原始副本，仓库只做版本留档；修改后需要重新部署，并同步更新本说明。

## 一、路由与上游

| 项 | 值 |
|---|---|
| zone（区域） | `sbbz.tech` |
| route（路由） | `neon.sbbz.tech/*` -> `neon-maintenance` |
| upstream（上游） | `https://8081-agqxoy6u363jxgfufg2onqxbm4.instabox.tech`（Instabox 正式箱） |
| Worker 文件 | `deploy/cloudflare/neon-maintenance/worker.js` |

正常请求原样透传路径、查询串、方法、请求体和大部分请求头。转发前删除 `host`、`cf-connecting-ip`、`cf-ray`、`cf-visitor`；`GET`/`HEAD` 不转发 body，其它方法转发 body；`redirect` 设为 `manual`，不跟随上游重定向。

## 二、行为

| 场景 | 响应 |
|---|---|
| 正常（非 409/503） | 原样透传上游状态、正文和响应头 |
| 上游 409/503 | 返回 503，按下面四类处理 |
| 上游连接失败 | 返回 503 `upstream_unreachable`，默认 600 秒 |
| WebSocket upgrade | 返回 503 纯文本，不保持连接 |

四类 503：

1. **HTML 维护页**：无扩展名的 `GET`/`HEAD` 文档请求，例如 `/`、`/some/deep/link`。返回 `text/html; charset=utf-8`，页面内联样式，带预计恢复时间、手动重试和平台状态页链接；`meta refresh` 为 `min(retry, 300)` 秒。
2. **VERSION 纯文本**：`/VERSION`、`/version`。返回 `text/plain; charset=utf-8`，正文为 `maintenance <reason>`。
3. **API JSON**：`/api/health`、`/health.json`、`/healthz`、`/health`，以及非 `GET`/`HEAD` 的无扩展名请求。返回 `application/json; charset=utf-8`，字段包括 `status`、`reason`、`site`、`message`、`retry_after`、`until`。
4. **静态资源**：带已知扩展名的请求，例如 `bundle.*.js`、`style.css`、`sw.js`、`chunks/*`、`i18n/*`、`assets/*`、`manifest*.json`。返回空 503 body，`Content-Type` 按扩展名保持原 MIME。

所有 503 统一带：

- `retry-after`
- `cache-control: no-store, max-age=0`
- `x-robots-tag: noindex, nofollow`
- `x-maintenance: 1`

`retry-after` 优先取上游响应头；上游没有正数 `Retry-After` 时回退 **600 秒**。

两个不访问上游的端点：

- `/__worker`：返回 200 JSON，用于确认 Worker 存活和当前上游地址。
- `/__maintenance-preview`：返回 200 HTML，用于查看维护页样式。

## 三、已验证

Cloudflare 侧部署时记录：

- `/`：200，直接返回 0.9.98 HTML。
- `/VERSION`：200，返回 `0.9.98`。
- `/api/health`：200，`ok`，数据库正常。
- `bundle`：481KB 正常透传。
- `/__maintenance-preview`：200，可查看维护页样式。
- 409 分支：用临时 Worker 对 httpbin 的 409 响应验证，HTML、VERSION、JSON、JS 四类均返回 503，且 MIME 正确。

2026-12-08 20:29 仓库侧只读复核：`/` 为 200 `text/html`，`/VERSION` 为 200 `text/plain`，`/api/health` 为 200 JSON，`/__maintenance-preview` 为 200 `text/html`，bundle 为 200 `text/javascript`。

## 四、回滚

删除 route `neon.sbbz.tech/*` 即可停止调用本 Worker，`neon.sbbz.tech` 回到原来的 525。上游 Instabox 和任何数据都不受影响；不需要改 DNS，也不需要回滚站点文件。

## 五、风险

- **请求数翻倍**：Worker 全量反代会形成“客户端 -> Worker -> Instabox”两段请求；Cloudflare Free 计划为 **10 万请求/天**，页面里的 bundle、样式、i18n、图片等每个静态请求都会计数。流量增长后要么升级套餐，要么只让文档和 API 走 Worker。
- **Worker 成为单点**：Worker 异常、超限或被禁用时，即使 Instabox 正常，入口也不可用；保留删除 route 的回滚路径。
- **恢复时间可能不准**：上游只给 JSON `retryAfterSeconds`、不给 HTTP `Retry-After` 时，本层会回退 600 秒，维护页和 API 都会显示约 10 分钟，而不是平台真实冷却时间。
- **`.html` 页面不会渲染维护页**：`/index.html`、`/privacy.html`、`/privacy-en.html`、`/404.html` 带扩展名，当前走静态资源类，返回空 503，不是可视化维护页。PWA 的 `start_url` 是 `./index.html`，冷启动可能命中这一点。
- **部分 GET API 会拿到 HTML**：除 `/api/health` 等特判路径外，`GET /api/auth/me`、`GET /api/saves`、`GET /api/account/sessions` 等无扩展名 GET 请求会落入 HTML 分支，而不是 JSON。README 的“API JSON”只覆盖上面列出的特判路径和非 GET 请求。

## 六、已知限制与待办

当前 `worker.js` 的 `pickKind()` 先按扩展名、再按“无扩展名 GET/HEAD”判断，导致：

1. `.html` 路径优先命中静态资源分支；若要让 `index.html`、隐私页也显示维护页，需要把 `Accept: text/html` 的文档请求放在扩展名判断之前。
2. 除健康探针外的无扩展名 GET API 会命中 HTML 分支；若要严格保证“API 永不返回 HTML”，需要把 `/api/*` 判断放在最前面，并单独保留 `/VERSION` 与健康探针。
3. 维护页文案写“每分钟自动重试”，实际 `meta refresh` 是 `min(retry, 300)` 秒（默认 300 秒）；两者需要统一。

以上是仓库侧核对结果；本次按“原样入库”要求没有修改 `worker.js`。

## 七、凭据

本目录不保存 Cloudflare API Token、Account ID、Zone ID 等凭据。部署和回滚在 Cloudflare 控制台或 CI secret 中完成。
