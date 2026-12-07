# 自动发布挂 GitHub Actions（2026-12-07 19:28）

> 结论：**已挂载**。`.github/workflows/precheck.yml` 的 `release` job 末尾新增“自动发布正式站”步骤；main push 且本地 `VERSION` 领先正式站时，自动执行 `npm run release:deploy -- --go`。本轮不改产品源码，版本仍 `0.9.93`。

## 1. 为什么放在 release job 末尾

没有新建独立 workflow，而是复用现有 `deploy-precheck` 的 `release` job：

- 该 job 已经完成 `npm ci`、`npm run build`、发布包构建、本地 gate、gh-pages 预览发布、预览健康断言和 `release:accept`。
- 自动发布放在这些步骤之后，能保证预览已经是目标版本，`release:deploy` 的 drift gate 不会因预览滞后而误判。
- 不重复 build、不重复发预览，也不会和 preview 发布抢时序。

## 2. 触发与守卫

只在 `push` 到 `main` 时执行，且必须同时满足：

```text
本地 VERSION 读取成功
正式站 /VERSION 可访问
本地 VERSION > 线上 VERSION
INSTABOX_API_KEY 非空
```

分支行为：

| 场景 | 行为 |
|---|---|
| 本地 = 线上 | `AUTO DEPLOY SKIP | 线上已经是 x.y.z`，exit 0 |
| 本地 > 线上 | 临时安装 SDK，执行 `release:deploy --go` |
| 本地 < 线上 | `::error::线上高于本地，拒绝降级发布`，exit 1 |
| 线上 /VERSION 不可达 | `AUTO DEPLOY SKIP`，exit 0，不误写线上 |
| 缺少 Secret | `::error::缺少 INSTABOX_API_KEY secret`，exit 1 |
| 发布链失败 | 打印 `release:deploy 退出码 N`，原样 exit N |

> 线上不可达时选择跳过而不是失败，是为了避免 Instabox 冷却期把整个 CI 判红；恢复后可重跑 job 或手动 `workflow_dispatch`。

## 3. Secret 与 SDK

- GitHub Actions Secret 已写入：`INSTABOX_API_KEY`（值不落盘、不写文档）。
- CI 不把 SDK 写进 `package.json`，避免为 CI 改运行时依赖；在自动发布步骤内临时安装固定版本：

```bash
npm install --no-save --no-audit --no-fund @insforge/instabox-sdk@0.5.3
```

- `release-chain.mjs` 通过 `INSTABOX_SDK` 读取工作区 `node_modules/@insforge/instabox-sdk`。
- `release` job 超时从 15 分钟调到 30 分钟，容纳第二次 gate、上传、正式站冒烟。

## 4. 验证

已完成：

```text
YAML 解析 OK | jobs precheck/ready/release | release steps 20
同版本跳过：AUTO DEPLOY | local 0.9.93 | online 0.9.93 → SKIP，exit 0
低版本进入：AUTO DEPLOY | local 0.9.93 | online 0.9.92 → 进入发布链
高版本拒绝：AUTO DEPLOY | local 0.9.93 | online 0.9.94 → exit 1
发布失败透传：release:deploy 退出码 1 → 步骤 exit 1
SDK 可安装：npm view @insforge/instabox-sdk@0.5.3 → 0.5.3
GitHub Secrets：INSTABOX_API_KEY 已存在
```

GitHub Actions 真跑（提交 `284e0bd`，run `47810986956`）：

```text
deploy-precheck | completed success
release job | completed success
step 21 自动发布正式站（VERSION 领先线上时） | completed success
AUTO DEPLOY | local 0.9.93 | online 0.9.93
AUTO DEPLOY SKIP | 线上已经是 0.9.93
```

这条真实 run 证明 GitHub runner 能直连 Instabox `/VERSION`，且同版本守卫生效，没有重复发布。

失败路径实测时用 dummy key 跑到 upload，SDK 在写线上前拒绝，`RELEASE CHAIN ABORT | malformed API key`，退出码 1；正式站未被写入。

## 5. 边界

- 还没有做一次“新版本自动发布”的真实端到端：当前线上已是 `0.9.93`，同版本只会走跳过分支。首次真实触发要等下一次 `VERSION` bump 后的 main push。
- 自动发布依赖 GitHub Actions 能访问 Instabox API；若 runner 到 Instabox 网络不通，步骤会按“不可达”跳过，不会误发。
- 自动发布失败不会自动重试；job 红了需要看日志或手动重跑。
- Instabox 冷却期（409）会走到“不可达”分支；恢复后重跑 job 即可，不会在冷却期反复打 API。
- 本轮只改 workflow、文档与 GitHub Secret，不改 app 运行时、玩法、存档 schema、账号 API。

## 6. 相关文件

- `.github/workflows/precheck.yml`
- `tools/release-chain.mjs`
- `docs/20261207-1824-RELEASE-0.9.93-正式站发布-豆包.md`
- `经验/06-部署与运维.md`
