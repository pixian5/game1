# 0.9.62 → 0.9.72 差异清单

- 对比范围：`1fe5cc3`（0.9.62 版本提交）..`0a337d6`（当前 HEAD）
- 条目数：**33 条**
- 说明：范围内有 34 个非合并提交；`3997f51` / `bc0a6ed` 为同内容重复提交，合并为 1 条；merge `79a367b` 不计。
- 版本：**0.9.72**；本文件只做差异核对，不代表已经部署。

## 性能

- 用 10 分钟直连采样补了网络基线，并列出是否换亚洲边缘的决策项。 — `fd935fa`
- 把首访 958ms 拆成资源加载与复用两段，先确认慢在链路而不是页面逻辑。 — `6de3749`
- 用 loopback 对照把 330ms 固定开销定责到 Instabox 入口/回程，应用侧暂无可优化项。 — `d70cbc3`
- 把首访中的非 TTFB 部分拆成四段，量化 bundle 下载与解析执行的占比。 — `b344b0e`
- 量化 core 最多可拆 54.2%，结论是换区前拆包也不足以稳过 2.5s 门槛。 — `8b2bb2c`
- 把 bundle 495ms 拆成 DNS/TCP/TLS/等待/下载五段，确认时间主要耗在服务器/边缘。 — `e5466b1`
- 补了 bundle 五次逐次等待数据，排除单次采样偏差。 — `6512171`
- 增加换区决策表，量化边缘等待 200ms / 254ms 对中位与 P95 的影响。 — `25387cc`
- 实测四家亚洲边缘的延迟，Cloudflare SIN / Vercel sin1 的预期值可双过门槛。 — `d77bfb3`

## CI

- 静态预检接入 GitHub Actions，push/PR 会先安装依赖、构建，再跑 `check:static-preflight`；两笔同内容提交合并记账。 — `3997f51` / `bc0a6ed`
- 新增 `precheck.yml`，push main/PR 自动跑 `npm ci`、构建与 `deploy:precheck`，并检查部署文档存在。 — `e8af392`
- release job 用真实 `SITE_ORIGIN` 重建发布包，上传 `site-<版本>-<sha>` artifact，PR 不产包。 — `3536082`
- release job 在 artifact 上传后接入部署/回滚演练，演练复用发布包、不重新 build。 — `d3f84d7`
- artifact 下载改为 GitHub API 查询 + 12×5 秒重试，修掉刚上传后短暂不可见的竞态。 — `fbc2453`

## 缓存与安全头

- 补齐 `404.html`、`_headers`、`_redirects` 等 Pages 前置产物，并让 OG/robots/sitemap 跟随 `SITE_ORIGIN`。 — `77d8076`
- 让 `/api/health` 自己返回 7 个安全头，并给 404 响应补 `X-Robots-Tag: noindex`。 — `2051797`
- 新增头一致性断言：health 与 account 的 7 个安全头、404 noindex 和 404 正文都要一致。 — `a3f51dd`
- 新增缓存策略断言：HTML/VERSION 禁强缓存、hashed 资源必须 ≥30 天 immutable、`_headers` 路径必须命中实际文件。 — `9d28691`

## 工具

- 增加纯静态模式下的账号探测与 `/api/health` 探针，未知 service 按账号服务不可用处理。 — `d8e9663`
- 新增 `npm run deploy:precheck`，把 lint、版本、静态预检和头一致性自检串成部署前总闸。 — `127a63d`
- 新增 `tools/build-release.mjs`，产出带 `manifest.json` 与 `SHA256SUMS` 的可核对发布包。 — `2106702`
- 新增本地部署/回滚演练脚本，支持从发布包目录启动、随机端口和结束关服务。 — `0444db2`

## 文档

- 记录 0.9.62 上线 8081 与线上复验结果，作为本轮上线前基线。 — `8d6cac3`
- 记录东京影子实例受 Instabox 区域/单机限制停手，避免重复试错。 — `e4824e1`
- 补 Cloudflare(SIN) 迁移清单与三个需要拍板的决策点，不执行切换。 — `b87a2b5`
- 核查纯静态托管可行性并列出 API 依赖，明确迁移前还缺什么。 — `634cd65`
- 记录静态预检 CI 通过结果，补齐 0.9.63 的运行证据。 — `3a0a7e5`
- 记录 Pages dev 本地模拟验证结果，并把临时产物加入忽略列表。 — `628b30b`
- 记录 0.9.68 precheck Actions 运行证据。 — `268d675`
- 记录 0.9.69 Actions 运行证据。 — `86b6c4e`
- 记录 0.9.71 CI artifact 运行证据。 — `2bdd477`
- 记录 0.9.72 CI 内演练、固定 0.9.70 回滚包与 `--from-dir` 用法。 — `8744c4f`
- 回填 0.9.72 最终 CI 演练结果，并同步 README、文档索引与部署清单。 — `0a337d6`
