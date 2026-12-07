# PRUNE MULTI-KEEP 0.9.92（备份清理多保留点，2026-12-07 14:05）

## 结论

- 已修复 `release:backup:prune` 在“当前版本还没有全量备份”时误把 0.9.62 救命包放进待删列表、随后 `ABORT` 的问题。
- 新逻辑改为多保留点：**current（target 全量，如有）+ previous（低于 target 的最高全量）+ required 0.9.62 + explicit（`--keep-version`）+ unsure（嵌套 full 带私钥，默认保留）**；其余才是候选。
- 当前正式站 2 份备份实跑 dry：`keep 2 | candidates 0`，正确保留 0.9.62 与 0.9.89，不再 abort。
- `--soft` 已去掉旧 51/46/4 份硬编码，按实际 inventory 搬到新的 `backup-trash-YYYYMMDD-HHMMSS/`；当前 0 候选时输出 `nothing-to-do`，并完成 0.9.62 恢复演练。
- 本轮只改工具、测试与文档，**正式站未发布、未重启、未删任何备份**；正式 Instabox 仍 `0.9.91`；GitHub Pages 已自动跟随 main 到 `0.9.92`，本地源码版本 `0.9.92`。

## 复现

修复前，清理工具只保留 target 版本的全量。当前线上 `0.9.91` 还没有自己的全量备份，`--target 0.9.91` 时 keep=0，0.9.62 进入候选，触发硬保护：

```text
KEEP GUARD | required 3 | assert y | abort-on-062 n | selftest n/a
✗ PRUNE FAIL: ABORT：待删列表含 0.9.62 全量（site-backup-before-v0.9.87-20261206153909.tgz）
```

`--target 0.9.89` 同样会因 0.9.62 进候选而 abort。

## 修改

- `tools/backup-prune.mjs`
  - 新增纯函数 `selectKeep()`：按 current / previous / required / explicit / unsure 五类生成保留集，同名去重，保留原因写入日志。
  - `current` 允许缺失；缺失时只提示 `current-version-has-no-full-backup`，不阻断，上一版继续作为回滚点。
  - `previous` 自动选低于 target 的最高版本 root 全量；同版本优先干净包、可读包、较新时间。
  - `keepGuardDecision()` 从“只防 0.9.62 文件名/SHA”扩展为“防整个 keep 集合的文件名/SHA 副本”。
  - `keepReadable` 从只验第一份 keep 改为逐份验证包内 `VERSION`。
  - `--soft` 改为通用搬运：按实际候选数/字节校验，trash 默认带时间戳；不再依赖 `SOFT_EXPECT` 的 51/46/4 固定值。
  - 新增 `--keep-version`（可重复）、`--no-keep-unsure`、`--trash`。
  - docs 引用拦截从“任何命令式行”收窄为“rm/mv/unlink/truncate/shred 等破坏性命令”，避免历史日志里的 `backup=`/`tar` 记录误伤。
  - `--go` 删除后逐份复验全部 keep，并核对剩余数量。
- `package.json` / `package-lock.json`
  - 新增 `release:backup:prune:test`，并接入 `verify:offline`。
- 版本号：`0.9.91 → 0.9.92`，已同步 `VERSION`、`package.json`、`package-lock.json`、`index.html`（标题/meta/90 处 `?v=`）、`sw.js`。

## 验证

### 自测

```text
SELFTEST | cases 6/6 | no-current-keeps-previous y | current-keeps-current y | explicit-keep y | guard y | unsure y
```

### 当前正式站 dry（target 取线上 0.9.91）

```text
KEEP GUARD | required 3 | assert y | abort-on-keep y | selftest n/a
PRUNE SCAN | backups 2 | online 0.9.91 | target 0.9.91 | keep 2 | candidates 0
PRUNE PLAN | current none | previous 0.9.89 | required 0.9.62 | explicit none | unsure keep
PRUNE KEEP | current 0.9.91 | none | note current-version-has-no-full-backup
PRUNE KEEP | site-backup-before-v0.9.91-20261207124817.tgz | version 0.9.89 | entries 108 | bytes 3949023 | reason previous:0.9.89
PRUNE KEEP | site-backup-before-v0.9.87-20261206153909.tgz | version 0.9.62 | entries 94 | bytes 3334611 | reason required:0.9.62
PRUNE GUARD | keep 2 | keep-excluded y | overlap 0 | keep-readable y
PRUNE REFS | blocking 0 | doc-info 0 | scanned-files 649
PRUNE DRY | candidates 0 | refs-block 0 | keep-guard y | bytes-free 0
```

日志：`/tmp/prune-dry-0.9.92-final.log`。

### 软清理无事可做路径

```text
SOFT PRUNE | nothing-to-do | active 2 | bytes 7283634 | keep 2 | restore-drill y (0.9.62/ok)
```

日志：`/tmp/prune-soft-noop-0.9.92-final.log`。

### 显式 target 0.9.89

`--target 0.9.89` 也不再 abort：0.9.89 作为 current、0.9.62 作为 previous/required，`candidates 0`。

### 其他校验

```text
npm run check:sw-version  → SW 缓存版本一致：neon-heart-v0.9.92 = package.json 0.9.92
npm run lint              → exit 0
bash scripts/online-smoke.sh --base https://pixian5.github.io/game1/ --slow
                           → ONLINE SMOKE | ver 0.9.92 | steps 5/5 | sw-switch n | fail 0
```

## 边界

- 没有执行 `--go`，没有永久删除任何备份；`backup-trash-20261206/`、`backup-trash-20261207/`、archive、manifest 均未动。
- 没有发布 0.9.92 到正式站；GitHub Pages 已自动跟随 main 到 0.9.92，`ONLINE SMOKE | ver 0.9.92 | steps 5/5 | sw-switch n | fail 0`；正式站仍 0.9.91。
- `--soft` 的真实搬运路径本次因 0 候选未触发；逻辑用 `--self-test` 覆盖了多保留点选择，当前 0 候选走的是 no-op + 恢复演练。
- 仍建议：`backup-trash-20261207/` 里的原私钥包在确认不需要后永久删除，并轮换该备份密钥。
