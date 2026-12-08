# 交接文档（HANDOFF）

- 更新时间：2026-12-09 00:30（北京时间）
- 当前版本：**v0.9.99**
- 仓库：`/home/user/code/game1`，分支 `main`
- 线上正式站：https://8081-agqxoy6u363jxgfufg2onqxbm4.instabox.tech
- 预览站：https://pixian5.github.io/game1/

本文给接手的人/Agent 用。先看本文，再按“先读这些”里的顺序读细节，不要从旧文档直接推断现状。

## 0. 先读这些

1. `README.md` 顶部“当前开发进度”和版本表。
2. `文档索引.md` 的“当前进度与规划”。
3. `docs/20261209-0030-RELEASE-0.9.99-正式站发布-豆包.md`（0.9.99 发布与四项核验）。
4. `docs/20261208-1422-恢复时间量化-豆包.md`（维护横幅与恢复时间）。
5. `docs/20261208-1422-当前开发进度-豆包.md`。
6. `docs/20261208-1422-下一步待实现-豆包.md`。
7. `经验/06-部署与运维.md`、`经验/09-监控运维速查.md`。
8. `docs/部署清单.md`（发布链、监控、回滚）。

## 1. 当前版本与线上状态

| 位置 | 版本/状态 | 说明 |
|---|---|---|
| 本地源码 | **0.9.99** | `VERSION`、`package.json`、`package-lock.json`、`index.html`、`sw.js` 已同步 |
| 正式站 Instabox | **0.9.99** | 2026-12-09 00:25 发布；`/VERSION=0.9.99`；health `0.9.99 / database ok` |
| GitHub Pages 预览 | **0.9.99** | workflow_dispatch `48103879703` 构建；纯静态，无账号/云存档 API |
| 线上入口 | `bundle.24ffbbe6.js` | `index.html` 使用内容哈希入口 |
| Service Worker | `neon-heart-v0.9.99` | `sw.js` 的 `CACHE_VERSION` |
| 业务代码提交 | `49ecf06` | `docs: 回填 Cloudflare 维护页 Worker 修复并升至 0.9.99`；发布未改源码 |
| 文档提交 | `098cbe5` | `docs: 记录 0.9.98 恢复时间量化与发布` |
| HANDOFF 提交 | 本文生成的新提交 | 写本文前工作区干净；提交号看 `git log` 最新一条 |

当前功能状态：

- 维护横幅 `#maintenance-notice` 只在 `/api/health` 明确返回 `409` 或 `503` 时显示；`200`、离线、点击“重试”成功后收起。
- 恢复时间三级解析：HTTP `Retry-After` → JSON `retryAfterSeconds` / `retry_after_seconds` / `retryAfter` / `retry_after` → JSON `message` 里的 ISO 时间。
- 文案：`云端维护中，预计 HH:MM 恢复（约 N 分钟后）；本地存档可正常游玩`；英文 `Cloud maintenance in progress; Expected back at HH:MM (in ~N min). Local saves still work.`
- 剩余分钟每 20 秒刷新；无有效时间来源时回退通用文案，不猜时间。
- 状态页链接 `https://status.instabox.sh`，新窗口打开，中英文“平台状态”/“Status”。

## 2. 未完成项（按优先级）

### P0：箱子外全站维护页（未拍板）

**问题**：首次访问、没有 SW 缓存的玩家，在 Instabox 免费箱冷却时直接看到平台边缘返回的 409 JSON，游戏页面根本起不来。游戏内横幅只能覆盖“曾经打开过、缓存还在”的玩家。

**可选方案**：

1. Cloudflare Worker / 反向代理：箱子外接管入口，409/503 时返回品牌化维护页；需要 Workers 权限。
2. 独立静态域名 / GitHub Pages 兜底页：固定短链先探 health，失败显示维护页，不依赖 Instabox 边缘返回 HTML。
3. 外部监控 + DNS 切换：恢复慢、成本高，不作为首选。

**当前阻塞**：现有 Cloudflare token 只有 zone/DNS 权限；`workers/scripts` 与 `pages/projects` 返回 `Authentication error`。需要用户决定是否补权限/新域名，不能假装本轮已完成。

**验收标准**：无缓存浏览器访问主入口，冷却期也能看到维护页与预计恢复时间，而不是 JSON；恢复后能回到游戏。

### P1：0.9.98 发布后的账号 DB 测试未跑

本轮只跑了离线档、发布 gate 与线上 UI 冒烟，依赖数据库的账号接口测试没有在 Instabox 上执行。箱子健康、空闲窗口补：

```bash
npm run test:db:instabox
```

不要把它当成纯本地测试；它会连真实沙箱/数据库。

### P1：旧 monitor 实例可能覆盖 `current/status`

`.runtime/monitor/current/status` 可能被旧容器里的 monitor 写入（本轮见过 pid 1121 的 30 秒盯版状态与 supervisor 5317 的 300 秒实例并存）。跨容器租约已有方案，但旧实例清零、`SIGSTOP` 恢复演练、真实两容器接管尚未完成。

细节：`docs/20261208-0157-监控租约收尾与多容器迁移方案-豆包.md`。

### P2：秒级倒计时（可选）

当前是分钟粒度、20 秒刷新。做秒级需要把秒数放进 `aria-hidden="true"` 的独立元素，避免 `aria-live` 每秒播报，并重新验收 390px、320px、200% 字号和英文长文案。没有明确需求前不要改。

### P2：状态页不能提供单机 ETA

`status.instabox.sh` 是 Instabox 平台级状态页。单个免费箱 `machine_cooldown` 时，它可能仍显示 operational，也不提供本站的精确恢复时刻。它只能作为辅助入口，不能替代全站维护页，也不能替代 `/api/health` 的 409/503 判断。

### P2：备份 trash 尚未最终删除

`backup-trash-20261206/` 里有 46 份软删除备份，合计约 40,992,696 B；执行 `rm` 前必须先读 `docs/备份与保留策略.md`，并确认 0.9.62 全量、archive、manifest 三件必留文件未动。不要为了“清空间”直接删。

## 3. 已否决 / 暂不采用

| 方案 | 结论 | 原因 | 替代 |
|---|---|---|---|
| 维护横幅只读 HTTP `Retry-After` | **已否决（0.9.98）** | 真实 Instabox 409 往往只在 JSON 的 `retryAfterSeconds` 或 `message` 里给时间，头不保证存在；只读头会退化成没有时间的“维护中” | 三级解析 + 分钟倒计时 |
| 用 `status.instabox.sh` 替代全站维护页 | **已否决** | 平台级页面，单机 `machine_cooldown` 可能仍显示 operational，不能覆盖首次访问的 409 JSON | 箱子外 Worker/反代/独立静态页 |
| 现有 Cloudflare token 直接发 Worker | **暂不采用（权限阻塞）** | token 只有 zone/DNS，Workers/Pages API 报 `Authentication error`；没有权限就不应该绕过或伪造成功 | 补权限后再评估 |
| GitHub Pages 作为正式主入口 | **已否决** | 纯静态，没有账号、云存档、数据库、`/api/health` 服务；只能做预览/静态兜底 | Instabox 正式站 |
| 抱脸 Space 作为当前部署目标 | **已废弃** | 仍是 v0.9.0 静态旧版，令牌失效；不能代表当前产品 | GitHub Pages 预览 + Instabox 正式站 |
| 秒级倒计时（本轮不采用） | **暂缓** | `aria-live` 每秒播报会干扰读屏；当前分钟粒度已能回答“还要等多久” | 后续按可选需求做 |

## 4. 关键路径

| 路径 | 作用 |
|---|---|
| `index.html` | 游戏入口；维护横幅 DOM 在 `#maintenance-notice`，含 `#maintenance-text`、`#maintenance-status`、`#maintenance-retry`；90 处 `?v=` 由 bump 脚本同步 |
| `ui/00_shell.js` | 维护探测/恢复时间解析/倒计时：`checkMaintenanceNotice`、`showMaintenanceNotice`、`readMaintenanceRetrySeconds`、`buildMaintenanceText` |
| `ui/21_init.js` | 锁屏出现后 2.5 秒触发首次维护探测 |
| `style.css` | `#maintenance-notice`、`.mn-text`、`.mn-status`、`.mn-retry` |
| `i18n/zh-CN.js` / `i18n/en-US.js` | 维护文案、恢复时间模板、状态链接、重试按钮 |
| `sw.js` | PWA 缓存；`CACHE_VERSION` 必须与 `VERSION` 同步 |
| `tools/bump_version.py` | 一条命令同步 VERSION/package/index 标题/meta/90 处 `?v=`/SW 缓存版本 |
| `tools/build_bundle.mjs` | 构建 `dist/`，生成内容哈希 bundle、`dist/VERSION`、`dist/health.json` |
| `tools/release-chain.mjs` | 发布链：drift → gate → accept → upload → smoke → rollback armed |
| `tools/release-ready.mjs` | 发布前 gate/precheck、快照与差异检查 |
| `deploy/supervisor/` | monitor + selfheal 的 supervisor 模板 |
| `scripts/ensure-live-monitor.sh` | 配置丢失/服务停止时幂等恢复；`--once` 手工，`--daemon` 常驻 |
| `scripts/check-live-monitor-config.sh` | 只读 57 项监控配置自检 |
| `scripts/instabox-keepalive.mjs` | 每 5 分钟 SDK `cat /data/neon-heart/VERSION` 保活；冷却期退避 |
| `scripts/post-release-watch.sh` | 发后盯版（30s × 60，默认 30 分钟） |
| `.runtime/monitor/` | 监控状态、日志、租约、keepalive 状态；不要手工伪造 `status`/`owner` |
| `server/index.mjs` | Node 22 正式服务入口（静态站 + `/api/health` + 账号 API + HSTS/安全头） |
| `server/api.mjs`、`server/db.mjs`、`server/auth.mjs` | 账号、云存档、SQLite 数据层 |
| `test_server.js` | 本地开发服务器，默认 `127.0.0.1:4187` |
| `docs/` | 轮次报告、进度、待实现、发布清单 |
| `文档索引.md` | `docs/` 文档目录；新增 docs 必须补条目 |
| `经验/` | 分类经验，接手前先读，避免重复踩坑 |

**运行数据/远端路径**：

- Instabox 数据：`/data/neon-heart/data/`，发布备份 `site-backup-before-v<版本>-<时间戳>.tgz`。
- 生产服务：`neon-heart.service`（systemd），发布后重启。
- supervisor 主配置：`/opt/gem/supervisord.conf`，服务配置目录 `/opt/gem/supervisord/`。
- 本机监控运行目录：`/home/user/code/game1/.runtime/monitor/`。

## 5. 环境依赖

### 本机（当前 VM）

- Linux x86_64；`bash`、`curl`、`tar`、`sha256sum`、`flock`、`python3 3.12.11`。
- Node **22.23.4**、npm **10.9.9**；`@playwright/test 1.61.1`。
- Playwright Chromium 缓存：`/home/user/.cache/ms-playwright/` 下已有 `chromium-1228`、`chromium-1243`；当前实测可用 `chromium-1243/chrome-linux64/chrome`，启动失败时可设 `PW_EXECUTABLE_PATH`。
- 项目依赖已安装；干净环境先 `npm ci --no-audit --no-fund`。

### 平台/凭据

- Instabox SDK：`/home/user/instabox-cli/node_modules/@insforge/instabox-sdk`。
- 箱子 ID：`m_agqxoy6u363jxgfufg2onqxbm4`。
- `INSTABOX_API_KEY` 必须能在发布环境读取（或走本机辅助脚本）；不要写进仓库。
- 正式站地址：`https://8081-agqxoy6u363jxgfufg2onqxbm4.instabox.tech/`。
- 预览地址：`https://pixian5.github.io/game1/`；GitHub Actions 推 `gh-pages`。
- 远端：`github` = `https://github.com/pixian5/game1.git`；`gitcode` = `https://gitcode.com/laotongtian/game1.git`。两个都要推。
- `.env.local` 只在本机存在，包含 `NH_ERRORS_TOKEN`、`BASE` 等；它已被 gitignore，不要提交。
- 可选运行变量：`BARK_URL`（告警）、`PROD_BASE`、`PREVIEW_BASE`、`INSTABOX_BOX`、`INSTABOX_SDK`、`RELEASE_RETRY_ATTEMPTS`、`RELEASE_RETRY_DELAY_MS`。

### 权限边界

- Cloudflare token 目前只有 zone/DNS；Workers/Pages 部署不可用。
- AIO supervisor 配置在 `/opt/gem`，平台重置可能丢失；丢失后先跑 `bash scripts/ensure-live-monitor.sh --once`，不要手写 supervisor 配置。
- 不要把 macOS 路径（`/Users/...`、`/Applications`）带到这台 Linux VM；这是两套环境。

## 6. 验证命令

### 6.1 最小回归（改维护横幅/文案时）

```bash
cd /home/user/code/game1

npm run check:version
npm run check:ui          # 期望 en-US 覆盖 zh-CN 353 key
npm run check:i18n        # 期望英文包 2917 key，缺 0 / 多 0 / 占位符 0
npm run lint

npx playwright test playwright/maintenance-notice.spec.js --project=chromium --reporter=line
# 期望 7 passed
```

构建后实测：

```bash
npm run build
# 期望 dist/bundle.<hash>.js、dist/VERSION=0.9.98、dist/health.json=0.9.98
```

本地开发服务器：

```bash
node test_server.js        # http://127.0.0.1:4187
```

构建产物静态预览（示例）：

```bash
python3 -m http.server 4199 --directory dist
# 另开进程跑 Playwright，mock /api/health 为 409
```

### 6.2 全量离线校验

```bash
npm run verify:offline
```

覆盖译包语法、版本、剧情、UI、回归、路线、覆盖、i18n、存档、结局、监控租约、keepalive、发布回滚/重试/备份清理等；退出码 0 才算过。

### 6.3 发布闸门与发布

```bash
cd /home/user/code/game1

# 只读干跑，不碰线上
npm run release:gate
# 期望：RELEASE GATE OK | version 0.9.98 | files 77 | precheck 16/16 | verify 77/77 | diff 9/9

# 发布链 dry-run；确认计划后再 --go
npm run release:deploy
npm run release:deploy -- --go
```

发布前必须确认：

1. `VERSION`/`package.json`/`dist/VERSION` 都是 0.9.98（下一版则同步升）。
2. `git status` 干净，代码已推 GitHub 和 GitCode。
3. GitHub Pages 预览已经是目标版本；`release:deploy` 的 drift 闸门会检查 preview。
4. 监控配置自检 57/57；`/opt/gem` 丢失先恢复。

发布成功后：

```bash
curl -fsS https://8081-agqxoy6u363jxgfufg2onqxbm4.instabox.tech/VERSION
curl -fsS https://8081-agqxoy6u363jxgfufg2onqxbm4.instabox.tech/api/health
curl -fsS https://8081-agqxoy6u363jxgfufg2onqxbm4.instabox.tech/ | grep -o '<title>[^<]*</title>'
```

期望：`0.9.98`、health `{"ok":true,...,"version":"0.9.98","database":"ok"}`、标题含 `v0.9.98`。

### 6.4 监控

```bash
cd /home/user/code/game1

# 运行态自检：必须带 --periodic；裸跑在版本盯版窗口会因 30s 间隔报 FAIL
bash scripts/check-live-monitor-config.sh --periodic
# 期望：CONFIG CHECK | PASS | checks 57 | fail 0 | warn 0 | skip 0

sudo supervisorctl -c /opt/gem/supervisord.conf status neon-heart-live-monitor neon-heart-monitor-selfheal
cat .runtime/monitor/live-monitor.lease/owner
tail -20 .runtime/monitor/current/live-monitor.log
```

环境重置后恢复：

```bash
bash scripts/ensure-live-monitor.sh --once
# 或完整重建（会备份差异配置）
bash scripts/rebuild-monitor.sh
```

### 6.5 回滚

```bash
npm run release:rollback            # 默认 dry，只读
npm run release:rollback -- --go    # 真回滚，选择远程备份并重启
```

回滚入口会处理旧 bundle 残留；失败时不要手工删线上文件，先看 `release:rollback` 输出和备份路径。

## 7. 推荐发布顺序（下一版）

```bash
# 1) 升版本（当前 0.9.98 -> 下一版 0.9.99）
python3 tools/bump_version.py 0.9.99

# 2) 构建 + 全量校验
npm run build
npm run verify:offline

# 3) 提交并双推
git status --porcelain
git checkout -- docs/ending-paths.md 2>/dev/null || true   # 只还原 gate 自动改的时间戳
git add -A
git commit -m "feat: ...（0.9.99）"
git push github main
git push gitcode main

# 4) 等 GitHub Pages 预览变成 0.9.99
for i in $(seq 1 30); do
  v=$(curl -fsS --max-time 15 https://pixian5.github.io/game1/VERSION 2>/dev/null || true)
  echo "$(date +%H:%M:%S) ${v:-ERR}"
  [ "$v" = "0.9.99" ] && break
  sleep 15
done

# 5) gate + 发布
npm run release:gate
npm run release:deploy -- --go

# 6) 线上验收；最后提交文档
```

## 8. 已知坑（交接重点）

1. **`docs/ending-paths.md` 会被 gate/pre-push 自动改时间戳**。提交前若只想提交自己的文件，先 `git checkout -- docs/ending-paths.md`；不要把它带进无关提交。
2. **pre-push 总闸约 100 秒**。输出“离线检查集（99.x 秒）”是正常的，不要误判卡死；失败要修，不要 `--no-verify`。
3. **发布前必须让预览先升版**。`release:deploy` 的 drift 闸门要求 preview 与 local 一致；只推代码不等待 GitHub Actions 会报 drift。
4. **监控自检裸跑会失败**。版本切换后 monitor 会进入 30s 盯版；`check-live-monitor-config.sh` 不带 `--periodic` 会认为 30s 非法，这是设计行为。运行态验收用 `--periodic`。
5. **`/opt/gem` 会随平台重置丢失**。不要手写 supervisor 配置；先 `ensure-live-monitor.sh --once`，必要时 `rebuild-monitor.sh`。
6. **状态页不是全站维护页**。`status.instabox.sh` 平台级，单箱冷却可能仍显示 operational；不要把“已加状态链接”当成“无缓存首次访问已解决”。
7. **Cloudflare token 权限不足**。没有 Workers/Pages 权限时，`workers/scripts`、`pages/projects` 会 `Authentication error`；不要伪造部署成功。
8. **`dist/` 是构建产物且被 gitignore**。不要直接改 `dist` 当源码；改 `ui/`、`style.css`、`i18n/`、`index.html` 后重新 `npm run build`。
9. **版本号 90 处 `?v=` 必须用 bump 脚本同步**。手改 `VERSION` 会导致 check:version / SW / 缓存检查失败。
10. **`NH_ERRORS_TOKEN` 不要提交**。`.env.local` 只在本机；生产 systemd 的 token 要一致。
11. **本地测试端口 4187，构建预览 4199**。不要占用 8081（正式服务）。
12. **`npm run test:db:instabox` 会碰真实数据库**。只在箱子健康、明确允许时跑；不要把它当离线回归。
13. **GitHub Pages 没有账号 API**。预览站只能验证静态 UI/游戏，不能验证云存档、登录、`/api/health` 的真实服务行为。
14. **HANDOFF 本身也要提交推送**。本文是仓库文档，不是临时笔记；更新后按用户规则中文 commit 并双远端推送。

## 9. 交接检查清单

- [ ] `git status` 干净，`VERSION` 与线上一致。
- [ ] `npm run verify:offline` 通过。
- [ ] `bash scripts/check-live-monitor-config.sh --periodic` 为 57/57。
- [ ] `/VERSION`、`/api/health`、首页标题、SW 缓存版本一致。
- [ ] `docs/` 新增文档已补 `文档索引.md`。
- [ ] README 的【当前开发进度】【下一步待实现】已更新。
- [ ] `经验/` 已补本轮可复用经验。
- [ ] 代码与文档均已推 `github` + `gitcode`。
- [ ] 未完成项、阻塞项、已否决方案已写回本文或对应 `下一步待实现` 文档。
