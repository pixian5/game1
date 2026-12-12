# Cloudflare 箱子外入口 Worker（neon-entry，v0.9.144）

> 2026-12-11 上线。挂在 `go.sbbz.tech/*`，只做“入口 + 只读探针”，不代理账号/存档 API，不改写游戏 origin。

## 一、为什么需要它

Instabox 免费箱在 `maxRunMinutes` 用尽后会进入 5–135 分钟冷却，平台边缘直接返回 **409 JSON**；没有 Service Worker 缓存的首次访问者看不到游戏页。游戏内维护横幅只能覆盖来过的人，所以需要箱子外的稳定入口。

`go.sbbz.tech` 的行为：

| 上游状态 | 入口响应 |
|---|---|
| `/VERSION` 200 | **302** 到 Instabox 原站同路径（保留查询串） |
| 409 / 503 | **503 HTML** 维护页，带 `Retry-After`、预计恢复时间、15 秒自动重试；重试按钮保留原路径 |
| 5 秒内未响应（空闲唤醒） | **503 HTML** “服务器正在唤醒”，页面按 `/__status.retryAfterSeconds` 轮询（2–60 秒；唤醒/超时 5 秒，真不可达 60 秒），恢复即自动进入；同时用 `ctx.waitUntil` 挂一条 25 秒保活请求，避免 5 秒 Abort 被平台视为客户端放弃而中止唤醒；有 JS 时不做顶层整页刷新，无 JS 时 15 秒兜底 |
| 网络失败 | **503 HTML** “服务器暂时无法连接”，默认 60 秒后再探 |
| `/api/*` | **404 JSON** `entry_only`，不把 go 域变成第二个存档 origin |
| 非 GET/HEAD | **405**，带 `Allow: GET, HEAD` |
| `/__status` | 机器可读探针：200 `{ok:true,probeMs}`；冷却/故障 503 `{reason,retryAfterSeconds}`；唤醒超时 5 秒、网络失败 60 秒；等待页按该值退避（2–60 秒），唤醒中同样挂 25 秒保活。**单飞 + 2 秒缓存 + 机房共享**：探测结果写进 Cache API（固定键 `/__probe-cache/latest`，按 `startAt` 判 2 秒新鲜度），同机房跨实例共享；`cached:true` 标明复用 |

正常时只是 302，浏览器地址栏会回到 Instabox 原站，`localStorage`、Cookie、Service Worker 仍属于原 origin，**存档不迁移、不丢档**。

## 二、路由与部署

| 项 | 值 |
|---|---|
| zone | `sbbz.tech`（account `e16771787e0f6f85e8976ba3befb0c1b`） |
| route | `go.sbbz.tech/*` -> `neon-entry` |
| Worker 文件 | `deploy/cloudflare/neon-entry/worker.mjs` |
| 兼容日期 | `2026-12-11` |
| 探针 | `GET https://go.sbbz.tech/__gateway` |
| 健康状态 | `GET https://go.sbbz.tech/__status`（可用 200，冷却/故障 503） |
| 维护页预览 | `GET https://go.sbbz.tech/__maintenance-preview?retry=600&reason=machine_cooldown` |
| 唤醒页预览 | `GET https://go.sbbz.tech/__maintenance-preview?reason=wake_timeout` |

部署命令（在仓库根目录，凭据只从环境变量读取）。**推荐用仓库自带部署器**（0.9.137：直接走
Workers Scripts multipart，不依赖 wrangler、不改 route，部署后自动核对线上契约）：

```bash
export CLOUDFLARE_API_TOKEN=...
node deploy/cloudflare/neon-entry/deploy.mjs --verify
# 只看将要发送的请求（不联网）：
node deploy/cloudflare/neon-entry/deploy.mjs --dry-run
# 只核对线上契约（不需要 token）：
node deploy/cloudflare/neon-entry/deploy.mjs --verify-only
```

也可以在 Actions 里配好 Secret `CLOUDFLARE_API_TOKEN` 后手动触发 `deploy-neon-entry` 工作流；
它每次都会先跑两份单测，部署后自动核对 `/__gateway.statusCacheMs===2000`、`probeCacheScope==='edge'` 与 `/__status.cached`。

备选（wrangler 或裸 curl）：

```bash
export CLOUDFLARE_API_TOKEN=...
export CLOUDFLARE_ACCOUNT_ID=e16771787e0f6f85e8976ba3befb0c1b
npx wrangler deploy deploy/cloudflare/neon-entry/worker.mjs \
  --name neon-entry --compatibility-date 2026-12-11
```

如果 `wrangler` 未登录，可直接走 Workers Scripts REST API（multipart 字段 `metadata` + `worker.mjs`）：

```bash
curl -sS -X PUT \
  "https://api.cloudflare.com/client/v4/accounts/$CLOUDFLARE_ACCOUNT_ID/workers/scripts/neon-entry" \
  -H "Authorization: Bearer $CLOUDFLARE_API_TOKEN" \
  -F 'metadata={"main_module":"worker.mjs","compatibility_date":"2026-12-11"};type=application/json' \
  -F 'worker.mjs=@deploy/cloudflare/neon-entry/worker.mjs;type=application/javascript+module'
```

首次部署后需要在 Cloudflare 控制台或 API 添加 route `go.sbbz.tech/*`。`*.sbbz.tech` 已有 proxied 通配解析，不需要新建 DNS 记录。

## 二·五、凭据在哪（不要再写「本机没有 token」）

Cloudflare API Token 在 `/home/user/接力包-20261210/02-凭据/cf/cred.env`，变量名是 `CF_KEY`（`cfut_` 前缀）：

```bash
cd /home/user/code/game1
set -a; . "/home/user/接力包-20261210/02-凭据/cf/cred.env"; set +a
CLOUDFLARE_API_TOKEN="$CF_KEY" node deploy/cloudflare/neon-entry/deploy.mjs --verify
```

账号必须是 zone `sbbz.tech` 所属的 `e16771787e0f6f85e8976ba3befb0c1b`，投默认账号会报 `10019 Worker does not exist`。

## 三、验证

本地 109 条单测：

```bash
npm run test:neon-entry
```

线上只读检查（推荐先跑契约体检，退出 1 即「仓库已改、线上未部署」）：

```bash
node deploy/cloudflare/neon-entry/deploy.mjs --verify-only
curl -sS https://go.sbbz.tech/__gateway  # 含 probeTimeoutMs / wakeNudgeTimeoutMs / wakePollMs / wakePollMaxMs / statusCacheMs / probeCacheScope
curl -sS https://go.sbbz.tech/__status
curl -sSI https://go.sbbz.tech/ | grep -i '^location'
curl -sS https://go.sbbz.tech/__maintenance-preview | head
curl -sS 'https://go.sbbz.tech/__maintenance-preview?reason=wake_timeout' | head
```

## 四、边界与回滚

- 入口只探 `/VERSION`，不查数据库；数据库故障仍由游戏内 `/api/health` 维护横幅提示。
- 入口不缓存任何响应；302 与 503 都是 `no-store`。
- 回滚：删除 route `go.sbbz.tech/*` 即可；`neon-entry` 脚本可保留，不影响原站。
- 不要把这个 Worker 扩成反向代理：一旦代理账号 API，`go.sbbz.tech` 会成为新的 origin，存档、Cookie、SW 都会分裂。
