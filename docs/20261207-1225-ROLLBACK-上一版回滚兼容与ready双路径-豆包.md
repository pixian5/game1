> **后续（2026-12-07 12:48，v0.9.91）**：正式站已从 `0.9.89` 发到 `0.9.91`；发后只读 dry-run 已命中包内 `0.9.89` 的远程备份 `site-backup-before-v0.9.91-20261207124817.tgz`。本文“未发布 / 远程没有包内 0.9.89 的备份”为写稿时状态。详见 [RELEASE 0.9.91](20261207-1248-RELEASE-0.9.91-正式站发布-豆包.md)。

# ROLLBACK：上一版回滚兼容 hashed bundle 与 release:ready 双路径（v0.9.91）

- 时间：2026-12-07 12:24（北京时间）
- 版本：`0.9.90 → 0.9.91`（本地已构建，未发布）
- 线上：正式站与 GitHub Pages 预览仍 `0.9.89`（写稿时；12:48 已发 `0.9.91`）
- 范围：`tools/release-chain.mjs`、`tools/release-final.mjs`、新增 `tools/previous-rollback-check.mjs`、`tools/ghost-fix-negative-test.mjs`、`tools/deploy-precheck.mjs`、`package.json`

## 结论

上一轮发现的“`release:ready` 只验 0.9.62、发布链自动回滚用上一版远程备份”口径问题，本轮拆成两条显式路径；同时修复了一个更严重的真实回滚硬伤：

**原 `rollbackRestoreCommand()` 只接受根 `bundle.js`。0.9.78+ 的产物是 `bundle.<sha8>.js`，没有根 `bundle.js`。因此 0.9.90 发布失败时，自动回滚到 0.9.89 会在入口检查处失败，手工回滚到 0.9.87/0.9.89 也会失败。** 上一轮自动回滚负例使用假 sandbox，只验证了控制流，没有执行真实 shell，所以没有暴露这个问题。

修复后：

- legacy `bundle.js` 与 hashed `bundle.<sha8>.js` 都能恢复；hashed 入口必须被 `index.html` 引用，且根目录只能有一个 `bundle*.js`。
- 真实 0.9.89 快照在临时目录恢复成功：`entry bundle.792655da.js | mode hashed`。
- 真实 0.9.87 快照（hashed）与 0.9.62 回滚包（legacy）都通过。
- `release:ready` 输出拆为 `legacy-backup / legacy-rollback` 与 `previous-rollback`，不再把 0.9.62 的预演冒充上一版。
- precheck 从 11 项增加到 13 项，新增 `release:rollback:test`（5 个 shell 级用例）与 `release:previous-rollback:test`（上一版预检自测）。

## 问题证据

原始入口检查：

```bash
if [ -f bundle.js ] && [ "$(find . -maxdepth 1 -type f -name 'bundle*.js' | wc -l)" -eq 1 ]; then
```

0.9.89 快照根目录只有：

```text
bundle.792655da.js
```

`index.html` 引用：

```text
bundle.792655da.js
```

所以 `[ -f bundle.js ]` 为假，恢复命令会回退旧入口并 `exit 1`；自动回滚随后抛 `exitCode=3`。

## 修复内容

### 1. `tools/release-chain.mjs`

`rollbackRestoreCommand()` 改为：

- 统计根目录 `bundle*.js` 数量，必须恰好 1 个；
- 入口是 `bundle.js` 时走 legacy，不要求 index 引用；
- 入口是 `bundle.<hash>.js` 时，要求 `index.html` 包含该文件名；
- 失败时仍把 `.rollback-old-<ts>/` 里的旧入口移回，并 `exit 1`；
- `previewRollbackReplace()` 的说明从“只允许 bundle.js”改为“单一入口，legacy 或 hashed”。

### 2. 新增 `tools/previous-rollback-check.mjs`

输入 `--version`，优先找 `release/snapshot-<version>.zip`，其次找 `release/<version>/site.tar.gz`：

1. 解包并校验包内 `VERSION`；
2. 用临时目录打成 tar.gz；
3. 造一个带旧入口的临时站点；
4. 直接执行生产同款 `rollbackRestoreCommand()`；
5. 断言恢复后 `VERSION` 正确、根目录只有一个 bundle、index 引用一致、`systemctl restart` 被调用。

`--self-test` 覆盖 hashed 正例、hashed 入口与 index 不一致负例、legacy 正例，不碰线上。

### 3. `tools/release-final.mjs`

`release:ready` 从 5 步改为 6 步：

1. gate
2. dry-run + verdict
3. legacy 0.9.62 备份包
4. legacy 0.9.62 回滚 dry
5. previous-online：读取线上 `/VERSION`，用对应本地快照执行真实恢复预检
6. 线上版本对账

总行：

```text
RELEASE READY | gate ok | verdict low | dryrun ok | legacy-backup ok | legacy-rollback ok | previous-rollback ok | online ok | READY
```

`--ci` 仍不取线上，previous-online 明确跳过（CI 没有 `release/snapshot-*.zip`）。

### 4. 测试接入

- `release:rollback:test`：原 `ghost-fix-negative-test.mjs` 从 3 个用例扩到 5 个，新增 hashed 正例与 hashed/index 不一致负例。
- `release:previous-rollback:test`：`previous-rollback-check.mjs --self-test`。
- 两项都接入 `deploy-precheck` 与 `verify:offline`。

## 验证结果

### 真实 0.9.89 快照

```text
PREVIOUS ROLLBACK OK | v0.9.89 | source release/snapshot-0.9.89.zip | files 77 | bytes 3355621 | entry bundle.792655da.js | mode hashed | prod-touched n
```

### 0.9.87 / 0.9.62

```text
PREVIOUS ROLLBACK OK | v0.9.87 | source release/snapshot-0.9.87.zip | files 77 | bytes 3355484 | entry bundle.77c61e10.js | mode hashed | prod-touched n
PREVIOUS ROLLBACK OK | v0.9.62 | source release/0.9.62/site.tar.gz | files 73 | bytes 3323777 | entry bundle.js | mode legacy | prod-touched n
```

### shell 级负例

```text
GHOST NEG TEST | tar-fail exit 1 | old-entries restored y | systemctl n
GHOST NEG TEST | unique-fail exit 1 | old-entries restored y | systemctl n | bundles bundle.77c61e10.js,bundle.extra.js,bundle.js
GHOST NEG TEST | unique-ok exit 0 | root bundle.js | stash bundle.77c61e10.js,index.html,style.css,sw.js | systemctl y
GHOST NEG TEST | hashed-ok exit 0 | root bundle.abc12345.js | stash bundle.77c61e10.js,index.html,style.css,sw.js | systemctl y
GHOST NEG TEST | hashed-mismatch exit 1 | old-index restored y | systemctl n
GHOST NEG TEST | result pass | prod-touched n
```

### 上一版预检自测

```text
PREVIOUS ROLLBACK TEST | hashed-ok | entry bundle.abc12345.js | mode hashed | files 5
PREVIOUS ROLLBACK TEST | hashed-bad fail | 恢复命令退出码 1
PREVIOUS ROLLBACK TEST | legacy-ok | entry bundle.js | mode legacy | files 5
PREVIOUS ROLLBACK TEST | result pass | prod-touched n
```

### 门禁

```text
PRECHECK 13/13 OK | lint 9.72s | release-auto-rollback 0.40s | release-rollback 3.74s | release-previous-rollback 2.55s | ...
RELEASE GATE OK | version 0.9.91 | files 77 | precheck 13/13 | verify 77/77 | diff 9/9
```

### release:ready

```text
▶ [5/6] previous-rollback
  ✓ previous-rollback ok | v0.9.89 | source release/snapshot-0.9.89.zip | 77 files | 3355621 B | entry bundle.792655da.js | mode hashed | prod-touched n

RELEASE READY | gate ok | verdict low | dryrun ok | legacy-backup ok | legacy-rollback ok | previous-rollback ok | online ok | READY
```

## 边界与未做

- **0.9.91 未发布（写稿时）**：当时没有执行 `release:accept`、`release:deploy -- --go`。后续 12:48 已正式发布 `0.9.91`。
- `previous-rollback` 用的是本地快照，不是 Instabox 远程备份。发布前远程没有“包内 0.9.89”的备份：远程最新 `site-backup-before-v0.9.89-20261207110529.tgz` 包内是 0.9.87；0.9.89 的远程备份要等下次上传 0.9.91 时才会创建；12:48 真发后已创建 `site-backup-before-v0.9.91-20261207124817.tgz`（3,950,843 B，包内 `0.9.89`）。真正自动回滚使用那份新备份，本轮没有伪造它存在。
- `npm run release:rollback` 默认目标仍是 0.9.62 救命包；要退上一版需显式 `--target <版本>`。0.9.91 发布后，远程已有包内 0.9.89 的备份，可直接 `--target 0.9.89`。
- 本轮没有连接 Instabox 执行真实回滚，避免在 0.9.91 发布前改动线上版本；真实恢复链路由 shell 级用例和真实快照验证。
- `release/snapshot-*.zip` 与 `release/report-*.md` 在 `.gitignore` 的 `release/` 下，不入库。
