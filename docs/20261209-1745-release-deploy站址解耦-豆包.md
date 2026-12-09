# release-deploy 默认站址解耦（0.9.106）

- 日期：2026-12-09 17:45
- 版本：0.9.106（0.9.105 → 0.9.106，未部署）
- 范围：只改 `tools/release-deploy.mjs` 一个文件

## 背景

交接待办第 1 项收尾。0.9.100 建立 `site.config.json`；0.9.101 收敛 7 个只读工具；0.9.102–0.9.104 收敛三个 shell 脚本；0.9.105 收敛 `tools/release-chain.mjs`。本轮处理发布预演工具 `tools/release-deploy.mjs`，它仍写死 `DEFAULT_BASE = process.env.PROD_BASE || 'https://8081-...instabox.tech'`。

## 改动

- 新增 `import { getSiteOrigin } from './site-origin.mjs'`。
- 删除写死字面量，改为：`PROD_BASE` 环境变量优先，否则 `getSiteOrigin()`（`SITE_ORIGIN` > `site.config.json`）。
- 不加尾斜杠：`normalizeOptions` 里 `new URL(base).href` 会自行补 `/`，与旧行为一致。
- 解析失败走既有 `fail()`，提示「可设 PROD_BASE，或检查 site.config.json」，退出码 1。
- 只读预演、`--dry-run`/`--base`/`--from`/`--rollback`/`--ci` 语义未变。

## 验证

`SITE_ORIGIN=https://probe.invalid node tools/release-deploy.mjs --rollback 0.9.62`（只打印计划、零网络）：

```
ROLLBACK PLAN | version 0.9.62 | package release/0.9.62/site.tar.gz | bytes 3323777 | target https://probe.invalid/
```

证明站址来自 `SITE_ORIGIN` 覆盖、`new URL` 已补尾斜杠、8081 字面量不存在、rc=0；未触碰线上。

## 未做 / 下一步

- 未部署、未改域名。
- 剩余 8081 字面量：`release-final.mjs`、`sw-switch-0958.mjs`、`deploy-0957.cjs`、`rollback-online.mjs`。
