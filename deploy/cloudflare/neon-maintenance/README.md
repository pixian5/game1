# Cloudflare 全站维护页 Worker（neon-maintenance）

> 2026-12-08 首次入库，同日修复三处边界并回填。`worker.js` 是 Cloudflare 侧部署文件的原始副本，仓库只做版本留档；修改后需要重新部署，并同步更新本说明。对应源码版本：v0.9.99（本轮未重新发布）。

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

1. **HTML 维护页**：`/`、`/index.html`、`/privacy.html`、`/privacy-en.html`、`/404.html`、其它 `.html`/`.htm`，以及无扩展名的 `GET`/`HEAD` 文档请求。返回 `text/html; charset=utf-8`，页面内联样式，带预计恢复时间、手动重试和平台状态页链接；维护态实测 2,353 B。`meta refresh` 与文案统一为 `min(retry, 60)` 秒，实测 60 秒 + “约每 60 秒一次”。
2. **VERSION 纯文本**：`/VERSION`、`/version`。返回 `text/plain; charset=utf-8`，正文为 `maintenance <reason>`。
3. **API JSON**：`/api`、`/api/*`，以及 `/health.json`、`/healthz`、`/health`。返回 `application/json; charset=utf-8`，字段包括 `status`、`reason`、`site`、`message`、`retry_after`、`until`。
4. **静态资源**：其余带已知扩展名的请求，例如 `bundle.*.js`、`style.css`、`sw.js`、`chunks/*`、`i18n/*`、`assets/*`、`manifest*.json`。返回空 503 body，`Content-Type` 按扩展名保持原 MIME。

所有 503 统一带：

- `retry-after`
- `cache-control: no-store, max-age=0`
- `x-robots-tag: noindex, nofollow`
- `x-maintenance: 1`

`retry` 的取值顺序：

1. 上游 HTTP `Retry-After`；
2. 上游 body JSON 的 `retryAfterSeconds` / `retry_after` / `retryAfter`，以及 `error.retryAfterSeconds`；
3. 都没有时回退 **600 秒**。

两个不访问上游的端点：

- `/__worker`：返回 200 JSON，用于确认 Worker 存活和当前上游地址。
- `/__maintenance-preview`：返回 200 HTML，用于查看维护页样式。

## 三、已验证

Cloudflare 侧部署验证：

- 维护态 `/`：503 HTML。
- 维护态 `/index.html`、`/privacy.html`：503 HTML，2,353 B，不再是空 503。
- 维护态 `/api/saves`、`/api/auth/me`：503，`Content-Type: application/json`。
- 维护态 `/VERSION`：503 `text/plain`。
- 维护态 `/sw.js`：503 `application/javascript`。
- 正常态 `/`：200，47,739 B HTML。
- 正常态 `/VERSION`：200，`0.9.98`。
- 正常态 `/index.html`：200。
- 正常态 `/api/health`：200，`ok`，数据库正常。
- `bundle`：481KB 正常透传。
- `/__maintenance-preview`：200，可查看维护页样式。
- 409 分支：用临时 Worker 对 httpbin 的 409 响应验证，HTML、VERSION、JSON、JS 四类均返回 503，且 MIME 正确。

2026-12-08 20:29 仓库侧只读复核：`/` 为 200 `text/html`，`/VERSION` 为 200 `text/plain`，`/api/health` 为 200 JSON，`/__maintenance-preview` 为 200 `text/html`，bundle 为 200 `text/javascript`。

## 四、回滚

删除 route `neon.sbbz.tech/*` 即可停止调用本 Worker，`neon.sbbz.tech` 回到原来的 525。上游 Instabox 和任何数据都不受影响；不需要改 DNS，也不需要回滚站点文件。

## 五、风险

- **请求数翻倍**：Worker 全量反代会形成“客户端 -> Worker -> Instabox”两段请求；Cloudflare Free 计划为 **10 万请求/天**，页面里的 bundle、样式、i18n、图片等每个静态请求都会计数。流量增长后要么升级套餐，要么只让文档和 API 走 Worker。
- **Worker 成为单点**：Worker 异常、超限或被禁用时，即使 Instabox 正常，入口也不可用；保留删除 route 的回滚路径。
- **入口域名与旧地址**：`neon.sbbz.tech` 是独立 origin，`localStorage`、`IndexedDB`、Service Worker、Cookie 不会从 Instabox 原地址自动迁移；旧 Instabox URL 仍会直接返回 409，维护页只覆盖 `neon.sbbz.tech`。

## 六、已修复的边界（2026-12-08）

上一版 7,476 B 曾核对出三条边界，8,148 B 版本已修复：

1. `/index.html`、`/privacy.html` 现在走 HTML 维护页：503、2,353 B，不再是空 503。
2. `/api/*` 前缀一律 503 JSON；`/api/saves`、`/api/auth/me` 实测 `Content-Type: application/json`，不再落入 HTML。
3. `retry` 改为 `Retry-After` -> body JSON（`retryAfterSeconds` / `retry_after` / `retryAfter`）-> 600 秒；`meta refresh` 与文案统一为 `min(retry, 60)`，实测 60 秒 + “约每 60 秒一次”。

本地 409 mock 与上述结果一致：`/`、`/index.html` 为 `text/html`，`/api/auth/me` 为 `application/json`，`/VERSION` 为 `text/plain`，`/sw.js` 为 `application/javascript`。

## 七、凭据

本目录不保存 Cloudflare API Token、Account ID、Zone ID 等凭据。部署和回滚在 Cloudflare 控制台或 CI secret 中完成。
