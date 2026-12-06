# DRIFT CLOSE：0.9.62→0.9.87 的 25 个 patch 收敛

- 结论：**全部可控，0 个未覆盖运行时文件。**
- 关键口径纠正：`drift 25` 指 **25 个 patch 版本**（0.9.63–0.9.87），不是 25 个文件；`release:drift` 实际列出 **199 个文件**（线上 `1fe5cc3` → 预览 `82d2849`）。
- 分组覆盖：199/199 已归组核对；运行时 11/11 覆盖；uncovered 运行时 0。

```text
DRIFT CLOSE | drift 25 | covered 199 | uncovered 0 | risk low
```

## 1. 按目录归组

| 组 | 文件数 | 内容/例子 | 影响面 §9 覆盖 | 预期变更 | 风险 |
|---|---:|---|---|---|---|
| `docs/` | 133 | 历史进度、发布报告、索引、经验 | 覆盖（文档类，不改运行时） | 是 | 低 |
| `tools/` + `scripts/` + `release/` | 37 | 发布链、gate、rollback、缓存测试工具、发布记录 | 覆盖（release/tooling 类） | 是 | 低 |
| 运行时核心 | 11 | `VERSION`、`package*.json`、`index.html`、`pwa.js`、`sw.js`、`ui/25_account.js`、`i18n` 2 个、`functions` 2 个 | 覆盖（§5/§6/§9） | 是 | 低 |
| `test/` | 5 | 0.9.62/0.9.70 发布夹具、`test_server.js` | 覆盖（测试夹具） | 是 | 低 |
| `.github/` | 2 | precheck、首屏预算 workflow | 覆盖（CI 类） | 是 | 低 |
| 根/其他 | 11 | `404.html`、`_headers`、`_redirects`、`robots.txt`、`sitemap.xml`、`server/index.mjs`、`deploy/manifests/v0.9.62.json` 等 | 覆盖（静态/部署配置；静态预检已验证） | 是 | 低 |
| **合计** | **199** | | | | |

## 2. 运行时 11 个逐个结论

| 文件 | 变更 | 覆盖 | 风险 |
|---|---|---|---|
| `VERSION`、`package.json`、`package-lock.json` | 0.9.62→0.9.87 版本号 | §9 | 低，版本一致性已过 |
| `index.html` | title/meta、`?v=0.9.87` 参数；无 DOM/布局/剧情 | §9 | 低 |
| `pwa.js` | 页面 load 主动 `reg.update()`、版本化注册、`updateViaCache:'none'` | §9 | 低，缓存头已实证 |
| `sw.js` | `TARGET_SIDE_MIN`、`lowerVersionCaches`、`switchClients`、`_sw_switch` | §9 | 低，0.9.62→0.9.87 升级 0 异常 |
| `ui/25_account.js` | 纯静态部署时账号入口禁用 | §5 | 低，静态站预期 |
| `i18n/en-US.js`、`i18n/zh-CN.js` | 两条“账号服务未启用”文案 | §5 | 低 |
| `functions/_middleware.js`、`functions/api/health.js` | 静态健康响应/安全头 | §6 | 低，静态预检 7 头通过 |

## 3. uncovered 判断

**运行时 uncovered = 0。** 没有发现“文档没写且代码真漏”的项。

文档层面的两个小缺口，已判定为**文档漏写，不是发布遗漏**：

1. `tools/sw-header-proof.mjs`、`tools/sw-stale-proof.mjs`：0.9.87 新增的缓存头/旧 SW 测试工具，只在本地跑，不进入 `dist`；§9 已补第 7 条。
2. `scripts/rollback-online.mjs` 的 `health.json` 404→`VERSION` 回退：属于发布后工具修复（commit `f4e53df`），不在 `82d2849` 的 199 文件里；§2.5.10 与经验文档已记录，不影响本次 0.9.87 运行时。

另：`docs/20261206-1140-*` 三份文档是提交 `f4e53df` 新增，当前预览仍指向 `82d2849`；CI 更新预览后会进入 docs 组，不改变运行时清单。

## 4. 结论

```text
DRIFT CLOSE | drift 25 | covered 199 | uncovered 0 | risk low
```

- 25 个 patch 全部有归属：0.9.62–0.9.86 由原影响面文档覆盖，0.9.87 由 §9 增量覆盖。
- 199 个文件全部按目录归组；运行时 11/11 逐个核对，无存档、数值、剧情、布局变更。
- 没有需要先处理的 uncovered；可以进入真发，但仍建议按 preflight 的 `npm run release:deploy -- --go` 执行并观察自动回滚。
