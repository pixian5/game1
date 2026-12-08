# 0.9.88 发布 Runbook（一张纸）

> **0.9.89 实发校准（2026-12-07 11:10）**：本 Runbook 的步骤与总行已在 `0.9.87 → 0.9.89` 真发中走通，证据见 [RELEASE 0.9.89](20261207-1110-RELEASE-0.9.89-正式站发布-豆包.md)。实际版本号按当次 `VERSION` 替换；0.9.89 的 `release:ready` 仍是 `backup ok | rollback-dry ok`，但它验的是 0.9.62 救命包，不等于发布链自动回滚到上一版 0.9.87，别把这两个口径混用。
>
> **2026-12-08 发布闸门接入配置自检（最新计数）**：precheck 从 14 项增至 15 项（新增第 1 步 `monitor-config`，57 项监控配置自检）。有 AIO supervisor 的真发必须看到 `PRECHECK 15/15 OK` 与 `precheck 15/15`；GitHub Actions 无 supervisor 时出现 `PRECHECK 14/15 OK (1 SKIP: 监控配置自检...)` 属预期，不要按失败处理。`release:deploy` 会设 `MONITOR_CONFIG_REQUIRED=1`，生产发布链不允许跳过；强制缺失时 `PRECHECK 14/15 FAIL` 并退出 1。
>
> **0.9.93 历史计数与回滚强制（已被 2026-12-08 的 15 项口径取代）**：precheck 从 13 项增至 14 项（新增 `release:force:test`），真发必须看到 `PRECHECK 14/14 OK` 与 `precheck 14/14`。站点 health 已坏时用 `npm run release:rollback -- --target <版本> --go --force` 跳过回滚前 health 200 预检；恢复后仍验 `/VERSION`，健康超时只告警。

> **0.9.91 计数与回滚校准**：precheck 从 11 项增至 13 项（新增 `release:rollback:test`、`release:previous-rollback:test`）；`release:ready` 从 5 步变 6 步，输出拆为 `legacy-backup / legacy-rollback`（0.9.62 救命包）与 `previous-rollback`（线上当前版本本地快照，真实恢复预检）。真发必须看到 `PRECHECK 13/13 OK` 与 `precheck 13/13`。`previous-rollback` 不冒充远程备份；发布链自动回滚仍用上传前新建的远程包。

> **0.9.90 计数校准**：precheck 从 10 项增至 11 项（新增 `release:auto-rollback:test`）。下文 `precheck 10/10` 是 0.9.90 之前的历史输出；0.9.90 当时要求 `PRECHECK 11/11 OK` 与 `precheck 11/11`。0.9.91 起以本文顶部最新计数为准（2026-12-08 为 15 项）。
>
> **版本口径**：对外公告版本是 **0.9.88**；截至写稿仓库 `VERSION=0.9.87`，下面用 **0.9.87** 作为当前候选的实测输出。真发前若 bump 到 0.9.88，命令、期望版本和所有总行同步替换，不能一边 `VERSION=0.9.87` 一边按 0.9.88 验收。

## 总览

| # | 步骤 | 预计 | 过关标志（看到这行才算过） |
|---|---|---|---|
| 0 | `release:drift` | **6s** | `VERSION DRIFT \| local 0.9.87 \| preview 0.9.87 \| online 0.9.62 \| behind 25 \| state DRIFT`（exit 1 是预期） |
| 1 | `release:gate` | **14s** | `RELEASE GATE OK \| version 0.9.87 \| files 77 \| precheck 10/10 \| verify 77/77 \| diff 9/9` |
| 2 | `release:accept` | **6s** | `RELEASE ACCEPT OK \| version 0.9.87 \| smoke 6/6 \| base https://pixian5.github.io/game1/` |
| 3 | `release:ready --base <正式站>` | **20s** | `RELEASE READY \| gate ok \| verdict low \| dryrun ok \| legacy-backup ok \| legacy-rollback ok \| previous-rollback ok \| online ok \| READY` |
| 4 | `release:deploy -- --go` | **90s**（60–120s） | `RELEASE CHAIN \| steps 6 \| dryrun no \| abort-on-fail y \| rollback-auto y \| ready 0.9.87` |
| 5 | 起 `post-release-watch.sh` | **1s** | 首行 `POST-RELEASE WATCH \| ... \| checks 60`，随后 `[001/060] ... result=PASS` |
| 6 | 盯 30 分钟 | **1800s** | `POST-RELEASE WATCH SUMMARY \| pass 60/60 (100.0%) \| max_ttfb <n>ms \| failures 0` |
| 7 | 收工复核 | **10s** | `VERSION=0.9.87` + `SMOKE OK 6/6 \| ... \| version 0.9.87` |
| 8 | `release:rollback -- --go`（条件） | **53s + 20s** | `ROLLBACK OK \| served 0.9.62 \| backup ...`，再验两条（见 §5） |

正常收工：`6+14+6+16+90+1+1800+10 = 1943s ≈ 32m23s`，预算 **33 分钟**。走回滚另加约 **73s**，总预算约 **34 分钟**。

## 0. 版本漂移（6s，只读）

```bash
npm run release:drift
```

**算过**（发前预期是“本地/预览领先线上”）：

```text
VERSION DRIFT | local 0.9.87 | preview 0.9.87 | online 0.9.62 | behind 25 | state DRIFT
```

`release:drift` 在 `state DRIFT` 时退出码 **1**，这是发前预期，不是失败。`tag none`、`仓库没有 git tag` 也是当前事实，不参与漂移判定。若 `local`/`preview` 不是 0.9.87、`local vs preview` 不是 0 patch，或 `online` 高于目标，才是异常。

## 1. 发前三条（逐条看总行）

### 1.1 `release:gate`（14s）

```bash
npm run release:gate
```

**算过**：最后出现

```text
RELEASE GATE OK | version 0.9.87 | files 77 | precheck 10/10 | verify 77/77 | diff 9/9
```

**不算过**：出现 `✗ RELEASE GATE FAIL`、`PRECHECK x/10` 不是 10/10、`SNAPSHOT VERIFY` 不是 77/77、`RELEASE DIFF` 不是 9/9，或命令退出码非 0。立即停，不进入下一条。

### 1.2 `release:accept`（6s）

```bash
npm run release:accept
```

**算过**：最后出现

```text
RELEASE ACCEPT OK | version 0.9.87 | smoke 6/6 | base https://pixian5.github.io/game1/
```

其中 `SMOKE OK 6/6 | base ... | version 0.9.87` 也要在日志里。默认验的是 **gh-pages 预览**，不是正式 Instabox；正式站发完后才用 `--base` 指向正式站复验。

**不算过**：`SMOKE FAIL`、`SMOKE OK` 不是 6/6、版本不是 0.9.87、退出码非 0。立即停。

### 1.3 `release:ready`（约 20s）

```bash
npm run release:ready -- --base https://8081-agqxoy6u363jxgfufg2onqxbm4.instabox.tech/
```

**算过**：最后出现

```text
RELEASE READY | gate ok | verdict low | dryrun ok | legacy-backup ok | legacy-rollback ok | previous-rollback ok | online ok | READY
```

同时应看到：

```text
RELEASE VERDICT | risk low | add 5 | del 1 | bytes +0.33% | big 0 | go
✓ previous-rollback ok | v<线上版本> | source release/snapshot-<线上版本>.zip | entry bundle.<sha8>.js | mode hashed | prod-touched n
✓ online ok | https://.../ | VERSION <线上版本>
```

`previous-rollback` 用线上当前版本的本地快照真实执行恢复命令，不是 Instabox 远程备份；`READY` 表示“可以发”，不表示“已经发”。

**不算过**：`NOT READY`、`verdict` 不是 `low`、`legacy-backup fail`、`legacy-rollback fail`、`previous-rollback fail`、`online fail`。`release:ready` 会重新跑一遍 gate，约 20s 是包含这次重复门禁的实测值。

## 2. 发（约 90s）

```bash
set -o pipefail
npm run release:deploy -- --go 2>&1 | tee /tmp/release-0.9.87.log
```

`--go` 才写正式 Instabox；不带 `--go` 只是 dry-run。发布链会跑 drift → gate → accept → 远程备份 → staging 上传/逐文件 sha256 → 切换/重启 → 正式站 5 步 smoke；upload 或 smoke 失败会自动从本次远程备份回滚。

**算过**：先看到

```text
UPLOAD OK | version 0.9.87 | backup /data/neon-heart/data/site-backup-before-v0.9.87-<stamp>.tgz
```

再看到

```text
ONLINE SMOKE | ver 0.9.87 | steps 5/5 | sw-switch <y|n> | fail 0
ROLLBACK | not-needed（冒烟通过，保留本次发布）
```

最后出现最终总行：

```text
RELEASE CHAIN | steps 6 | dryrun no | abort-on-fail y | rollback-auto y | ready 0.9.87
```

`sw-switch y` 表示冒烟期间发生了 SW 接管，不单独算失败；`steps 5/5` 和 `fail 0` 才是关键。

**不算过**：`✗ RELEASE CHAIN ABORT`、最终行 `steps <6` 或 `blocked 0.9.87`、`UPLOAD` 没有 `OK`、`ONLINE SMOKE` 不是 `steps 5/5` 或 `fail 0`。若已 `UPLOAD OK`，失败路径会自动回滚；看到 `ROLLBACK OK | served 0.9.62` 才继续（见 §5），看到 `✗ ROLLBACK FAILED` 立即停。

发布链 dry-run 本轮实测 49s；真发多出 77 个 dist 文件 + `server/index.mjs` 的上传、远程 sha256、切换和重启，所以按 **90s** 预算，慢网最多给 **120s**。

## 3. 发完立刻起监控（1s，然后 1800s）

```bash
set -o pipefail
scripts/post-release-watch.sh \
  --base https://8081-agqxoy6u363jxgfufg2onqxbm4.instabox.tech/ \
  --version 0.9.87 2>&1 | tee /tmp/post-release-watch-0.9.87.log
```

默认每 **30s** 一次，共 **60 次**，检查首页 200、`VERSION` 等于 0.9.87、首页引用 0.9.87、主包和 `style.css` 200。

**正常**：每次出现

```text
[001/060] page=200 version=0.9.87/0.9.87 version_ok=1 index_ok=1 main=200 css=200 ttfb=<n>ms result=PASS
```

结束时出现

```text
POST-RELEASE WATCH SUMMARY | pass 60/60 (100.0%) | max_ttfb <n>ms | failures 0
POST-RELEASE WATCH | checks 60 | redline 0 | dry-run n/a | rollback-cmd npm run release:rollback -- --go
```

**要警惕**：任何 `result=FAIL`，尤其是 `version_ok=0`、`index_ok=0`、`main=000`、`css=404`；或结束行 `pass` 不是 60/60、`failures` 不为 0。连续 3 次会立刻出现：

```text
REDLINE | 连续 3 次失败（页面/VERSION/主包/CSS）
建议回滚 npm run release:rollback -- --go
```

并退出码 **2**。1–2 次非连续失败但随后恢复、最终 `redline 0`：先按“警戒”处理，不要立刻回滚；用 6 次短窗口复测并看是否同一资源，连续复现再回滚。

## 4. 判定表

| 现象 | 判定 | 动作 |
|---|---|---|
| 三条发前命令全过 + 发布链 `steps 6 ... ready 0.9.87` + 监控 `60/60`、`redline 0` + 收工两条全过 | **成功收工** | 记录 `ready` 行、`pass 60/60`、`max_ttfb`，发公告 |
| 发布链在 `upload` 前失败（`steps <4`，没有 `UPLOAD OK`） | **通常未上线** | 停，不进监控；若日志已有 `ROLLBACK OK`，按“已自动回滚”做两条复验，否则修复后重跑 |
| 发布链在 upload/smoke 失败，出现 `ROLLBACK OK \| served 0.9.62` | **已自动回滚** | 直接做 §5 的两条复验；不要重复回滚 |
| 发布链 `✗ ROLLBACK FAILED`（exit 3） | **回滚失败** | 停，保留日志，先跑 `npm run release:rollback -- --go`；仍失败才人工恢复，不要宣布收工 |
| 监控 `REDLINE` / 连续 3 次页面非 200 / 版本不符 / 主包或 CSS 非 200 | **必须回滚** | 走 §5，回滚后两条复验 |
| 监控只有 1–2 次非连续 `FAIL`，随后恢复，`redline 0`，版本正确 | **警戒，不立即回滚** | 6 次短窗口复测；同一资源再连续 3 次失败才回滚 |
| 收工复核 `VERSION` 不是 0.9.87，或 `SMOKE OK` 不是 6/6 | **未收工** | 重跑一次；仍失败按回滚处理 |

## 5. 回滚与回滚后的两条复验

**发布链还在跑时**：upload/smoke 失败会自动回滚，成功标志是

```text
ROLLBACK OK | served 0.9.62 | backup /data/neon-heart/data/site-backup-before-v0.9.87-<stamp>.tgz
```

**发布已成功、30 分钟监控才红线时**：先 dry，确认“备份总数 / 前 5 份 / 本次落点 / 线上版本不变”：

```bash
npm run release:rollback
```

dry 会连 Instabox 只读扫描（`ls`、`stat`、`tar -xOf`），不会下载、解包、重启或写线上。必须看到类似：

```text
ROLLBACK SCAN | backups 51 | scanned 51 | target 0.9.62
ROLLBACK TOP | 1 | site-backup-before-v0.9.87-20261206153909.tgz | version 0.9.62 | time 2026-12-06 15:39:09 | bytes 3334611
ROLLBACK TOP | 2 | ...（前 5 份逐条列出：名字 / 版本 / 时间 / 字节）
ROLLBACK PICK | site-backup-before-v0.9.87-20261206153909.tgz | version 0.9.62 | reason newest-and-version-match
DRYRUN SHOW | listed 51 | pick site-backup-before-v0.9.87-20261206153909.tgz | zero-side-effect y
ROLLBACK SWITCH | mode dry | target 0.9.62 | online-before 0.9.62 | online-after 0.9.62 | touches-online n | eta 53s
```

dry 判过 4 条：`pick` 不是 `none`；落点版本是 `0.9.62`；`online-before`/`online-after` 都是 `0.9.62`；`touches-online n`。任一不满足先停。

真回滚：

```bash
npm run release:rollback -- --go
```

它会在 Instabox 的 `/data/neon-heart/data/site-backup-before-v*.tgz` 里从新到旧找 `VERSION=0.9.62` 的最近备份，`tar` 恢复、重启 `neon-heart.service`，再验 `/VERSION`。成功行：

```text
ROLLBACK OK | served 0.9.62 | backup /data/neon-heart/data/site-backup-before-v0.9.87-<stamp>.tgz
```

若 dry 已出现 `ROLLBACK PICK | none`（exit 3），或 `--go` 在 `ROLLBACK SCAN | backups <n> | target 0.9.62` 后报找不到备份，说明备份未命中；此时线上未被修改，停下来查备份，不要宣布回滚完成。真回滚不再需要手工 `cd /data/neon-heart && tar xzf ...`。

**回滚后只认这两条**：

1. 版本回到 0.9.62：

```bash
curl -fsS "https://8081-agqxoy6u363jxgfufg2onqxbm4.instabox.tech/VERSION?ts=$(date +%s)"
# 期望：0.9.62
```

2. 正式站 6 项冒烟全过且版本为 0.9.62：

```bash
npm run smoke -- --base https://8081-agqxoy6u363jxgfufg2onqxbm4.instabox.tech/
# 期望：SMOKE OK 6/6 | base https://.../ | version 0.9.62
```

两条任一不过：不要宣布回滚完成，按回滚失败人工处理。

## 6. 收工口径（10s）

只有同时满足以下四条才算“发完”：

1. 发布链最终行是 `RELEASE CHAIN | steps 6 | dryrun no | ... | ready 0.9.87`；
2. 监控是 `pass 60/60`、`failures 0`、`redline 0`；
3. 最终 `/VERSION` 是 0.9.87：

```bash
curl -fsS "https://8081-agqxoy6u363jxgfufg2onqxbm4.instabox.tech/VERSION?ts=$(date +%s)"
# 期望：0.9.87
```

4. 最终正式站 6 项冒烟全过：

```bash
npm run smoke -- --base https://8081-agqxoy6u363jxgfufg2onqxbm4.instabox.tech/
# 期望：SMOKE OK 6/6 | base https://.../ | version 0.9.87
```

## 7. 干跑记录（2026-12-06）

| 命令 | 实测 | 结果 |
|---|---|---|
| `release:drift` | 6s | `state DRIFT`，exit 1（预期） |
| `release:gate` | 14s | `RELEASE GATE OK ...`，exit 0 |
| `release:accept` | 6s | `RELEASE ACCEPT OK ...`，exit 0 |
| `release:ready --base <正式站>` | 16s | `RELEASE READY ... READY`，exit 0 |
| `release:deploy -- --help` | <1s | 显示 `--go`/`--base`/`--preview`，exit 0 |
| `release:deploy -- --rollback 0.9.62` | <1s | 只打印 `ROLLBACK PLAN`，exit 0 |
| `release:rollback` | 9s | 只读扫描 51 份，列前 5；pick `site-backup-before-v0.9.87-20261206153909.tgz`；online-before/after 均 0.9.62，touches-online n |

上一轮 drill 修正：gate 15s→14s、ready 18s→16s、补 drift 段和预期 exit 1；`cmds 6 / pass 6 / mismatch 3 / fixed 3`。15:48 起 `release:rollback` dry 增加只读备份扫描与前 5/落点输出，实测 9s、线上 0.9.62 前后不变；不再把“dry 通过”当成“落点正确”。

`RELEASE RUNBOOK | steps 9 | est-min 33 | rollback-at watch-redline-3 | path docs/release-runbook-0.9.88.md`

## 附录 A：备份家底（2026-12-06 15:39 更新，只读审计 + 新增全量）

审计范围：Instabox `/data/neon-heart/data/site-backup-before-v*.tgz`；历史清单只执行 `ls`、`stat`、`gzip -t`、`tar -tzf`、`tar -xOf`。本轮新增备份从线上真实目录打包，未含 `data/`、`.backup/`、`.backup-notify` 等数据或密钥。

- **总数 51 份**：历史 50 份约 53MB + 本轮新增 1 份 3,334,611 B；51/51 的 gzip/tar 均可读。
- **当前线上 `/VERSION=0.9.62`；现有 1 份 `VERSION=0.9.62` 的全量备份**：`site-backup-before-v0.9.87-20261206153909.tgz`。
- 新增备份 **94 个条目 / 82 个文件**，含 `VERSION`、`index.html`、`bundle.js`、`sw.js`、`style.css`、`assets/`、`sitemap.xml`、`privacy.html`、`privacy-en.html`、`server/index.mjs` 等；解包到临时目录验证 `VERSION=0.9.62`，11 个关键文件与线上 SHA-256 全部一致。
- 新增备份**不含** `.backup/`、`.backup-notify`、`.backup-recipient`、`backup.sh*`；`SECRET_HITS=0`。
- **扫描命中**：15:48 起 `release:rollback` 的 dry 直接列备份；实测 `ROLLBACK SCAN | backups 51 | scanned 51 | target 0.9.62`，`ROLLBACK PICK` 第一候选即这份新备份，理由 `newest-and-version-match`。
- `DRYRUN SHOW | listed 51 | pick site-backup-before-v0.9.87-20261206153909.tgz | zero-side-effect y`；`online-before 0.9.62 / online-after 0.9.62`；`--go` **未执行**，本轮不改线上。
- 历史 0.9.30–0.9.62 的备份仍是 4–14 条目 thin 备份；最后一份历史全量是 `site-backup-before-v0.9.29-20261202-073327.tgz`（内容 0.9.28，91 条目）。
- 4 份嵌套备份（目标 0.9.25–0.9.28）的 `VERSION` 在 `neon-heart/VERSION`，实际内容 0.9.24–0.9.27；当前扫描只读根 `VERSION`，检测不到，且 `neon-heart/` 嵌套布局与 `rollbackGo` 不兼容。
- 前一个版本 0.9.61 有 1 份：`site-backup-before-v0.9.62-20261204062533.tgz`，332,603 B，14 条目，`VERSION=0.9.61`；仍是 thin，不含 server/assets。
- 发 0.9.87 时发布链还会生成自己的上传前备份；真发后需重跑本审计，确认新备份仍为全量后再收工。

| # | 备份文件（目标版本） | 内容 VERSION | 时间（CST） | 大小 | 条目 | 压缩完整 |
|---|---|---|---:|---:|---:|---|
| 1 | `site-backup-before-v0.9.87-20261206153909.tgz` | `0.9.62` | 2026-12-06 15:39:09 | 3,334,611 | 94 | ok |
| 2 | `site-backup-before-v0.9.62-20261204062533.tgz` | `0.9.61` | 2026-12-04 06:25:33 | 332,603 | 14 | ok |
| 3 | `site-backup-before-v0.9.61-20261204003355.tgz` | `0.9.60` | 2026-12-04 00:33:55 | 346,346 | 12 | ok |
| 4 | `site-backup-before-v0.9.61-20261204003347.tgz` | `0.9.60` | 2026-12-04 00:33:47 | 346,346 | 12 | ok |
| 5 | `site-backup-before-v0.9.60-20261203224927.tgz` | `0.9.60` | 2026-12-03 22:49:27 | 346,355 | 12 | ok |
| 6 | `site-backup-before-v0.9.60-20261203224112.tgz` | `0.9.60` | 2026-12-03 22:41:12 | 346,353 | 12 | ok |
| 7 | `site-backup-before-v0.9.60-20261203222052.tgz` | `0.9.60` | 2026-12-03 22:20:52 | 346,353 | 12 | ok |
| 8 | `site-backup-before-v0.9.60-20261203221933.tgz` | `0.9.59` | 2026-12-03 22:19:33 | 423,167 | 12 | ok |
| 9 | `site-backup-before-v0.9.59-20261203211447.tgz` | `0.9.59` | 2026-12-03 21:14:47 | 423,164 | 12 | ok |
| 10 | `site-backup-before-v0.9.59-20261203210200.tgz` | `0.9.59` | 2026-12-03 21:02:01 | 423,169 | 12 | ok |
| 11 | `site-backup-before-v0.9.59-20261203204857.tgz` | `0.9.58` | 2026-12-03 20:48:57 | 403,567 | 12 | ok |
| 12 | `site-backup-before-v0.9.58-20261203203914.tgz` | `0.9.57` | 2026-12-03 20:39:14 | 403,569 | 12 | ok |
| 13 | `site-backup-before-v0.9.57-20261203192219.tgz` | `0.9.57` | 2026-12-03 19:22:20 | 403,568 | 12 | ok |
| 14 | `site-backup-before-v0.9.57-20261203192142.tgz` | `0.9.57` | 2026-12-03 19:21:42 | 403,562 | 12 | ok |
| 15 | `site-backup-before-v0.9.57-20261203192102.tgz` | `0.9.54` | 2026-12-03 19:21:02 | 396,605 | 7 | ok |
| 16 | `site-backup-before-v0.9.54-20261203-1601.tgz` | `0.9.53` | 2026-12-03 16:01:38 | 396,537 | 6 | ok |
| 17 | `site-backup-before-v0.9.53-20261203-0711.tgz` | `0.9.52` | 2026-12-03 15:11:02 | 395,295 | 6 | ok |
| 18 | `site-backup-before-v0.9.52-20261203-1425.tgz` | `0.9.51` | 2026-12-03 14:23:11 | 395,297 | 6 | ok |
| 19 | `site-backup-before-v0.9.51-20261203-1334.tgz` | `0.9.50` | 2026-12-03 13:34:19 | 395,292 | 6 | ok |
| 20 | `site-backup-before-v0.9.50-20261203-0428.tgz` | `0.9.49` | 2026-12-03 12:28:42 | 392,128 | 6 | ok |
| 21 | `site-backup-before-v0.9.49-20261203-0919.tgz` | `0.9.47` | 2026-12-03 09:19:10 | 385,733 | 6 | ok |
| 22 | `site-backup-before-v0.9.47-20261202-223548.tgz` | `0.9.46` | 2026-12-03 06:35:48 | 385,694 | 6 | ok |
| 23 | `site-backup-before-v0.9.46-20261202-215841.tgz` | `0.9.45` | 2026-12-03 05:58:41 | 385,694 | 6 | ok |
| 24 | `site-backup-before-v0.9.45-20261202-211448.tgz` | `0.9.44` | 2026-12-03 05:14:48 | 365,779 | 5 | ok |
| 25 | `site-backup-before-v0.9.44-20261202-203956.tgz` | `0.9.43` | 2026-12-03 04:39:56 | 365,779 | 5 | ok |
| 26 | `site-backup-before-v0.9.43-20261202-195456.tgz` | `0.9.42` | 2026-12-03 03:54:56 | 365,779 | 5 | ok |
| 27 | `site-backup-before-v0.9.42-20261202-192427.tgz` | `0.9.41` | 2026-12-03 03:24:27 | 365,779 | 5 | ok |
| 28 | `site-backup-before-v0.9.41-20261203-024949.tgz` | `0.9.40` | 2026-12-03 02:49:50 | 365,779 | 5 | ok |
| 29 | `site-backup-before-v0.9.40-20261203-021158.tgz` | `0.9.39` | 2026-12-03 02:11:59 | 365,784 | 5 | ok |
| 30 | `site-backup-before-v0.9.39-20261202-172936.tgz` | `0.9.38` | 2026-12-03 01:29:36 | 362,483 | 4 | ok |
| 31 | `site-backup-before-v0.9.38-20261202-164045.tgz` | `0.9.37` | 2026-12-03 00:40:45 | 362,485 | 4 | ok |
| 32 | `site-backup-before-v0.9.37-20261202-153006.tgz` | `0.9.36` | 2026-12-02 23:30:06 | 362,484 | 4 | ok |
| 33 | `site-backup-before-v0.9.36-20261202-145934.tgz` | `0.9.35` | 2026-12-02 22:59:34 | 362,191 | 4 | ok |
| 34 | `site-backup-before-v0.9.35-20261202-133230.tgz` | `0.9.34` | 2026-12-02 21:32:30 | 361,999 | 4 | ok |
| 35 | `site-backup-before-v0.9.34-20261202-122757.tgz` | `0.9.33` | 2026-12-02 20:27:57 | 359,942 | 4 | ok |
| 36 | `site-backup-before-v0.9.33-20261202-192932.tgz` | `0.9.32` | 2026-12-02 19:29:34 | 359,299 | 4 | ok |
| 37 | `site-backup-before-v0.9.32-20261202-102952.tgz` | `0.9.31` | 2026-12-02 18:29:56 | 359,300 | 4 | ok |
| 38 | `site-backup-before-v0.9.31-20261202-093352.tgz` | `0.9.30` | 2026-12-02 17:33:53 | 359,065 | 4 | ok |
| 39 | `site-backup-before-v0.9.30-20261202-082826.tgz` | `0.9.29` | 2026-12-02 16:28:26 | 359,067 | 4 | ok |
| 40 | `site-backup-before-v0.9.29-20261202-073327.tgz` | `0.9.28` | 2026-12-02 15:33:28 | 3,381,866 | 91 | ok |
| 41 | `site-backup-before-v0.9.28-20261202-055751.tgz` | `0.9.27` | 2026-12-02 13:57:51 | 3,383,254 | 95 | ok |
| 42 | `site-backup-before-v0.9.27-20261202-043750.tgz` | `0.9.26` | 2026-12-02 12:37:50 | 3,380,270 | 95 | ok |
| 43 | `site-backup-before-v0.9.26-20261202-040459.tgz` | `0.9.25` | 2026-12-02 12:05:00 | 3,377,726 | 95 | ok |
| 44 | `site-backup-before-v0.9.25-20261201-163318.tgz` | `0.9.24` | 2026-12-02 00:33:18 | 3,373,546 | 95 | ok |
| 45 | `site-backup-before-v0.9.19-20261128-170553.tgz` | `0.9.18` | 2026-11-29 01:05:55 | 3,338,126 | 88 | ok |
| 46 | `site-backup-before-v0.9.18-20261128-160153.tgz` | `0.9.17` | 2026-11-29 00:01:55 | 3,336,936 | 88 | ok |
| 47 | `site-backup-before-v0.9.17-20261128-150058.tgz` | `0.9.16` | 2026-11-28 23:00:59 | 3,336,241 | 88 | ok |
| 48 | `site-backup-before-v0.9.16-20261128-141248.tgz` | `0.9.15` | 2026-11-28 22:12:50 | 3,334,526 | 87 | ok |
| 49 | `site-backup-before-v0.9.15-20261128-134414.tgz` | `0.9.14` | 2026-11-28 21:44:17 | 3,333,915 | 87 | ok |
| 50 | `site-backup-before-v0.9.14-20261128-124450.tgz` | `0.9.13` | 2026-11-28 20:44:51 | 3,329,199 | 86 | ok |
| 51 | `site-backup-before-v0.9.13-20261128-021457.tgz` | `0.9.12` | 2026-11-28 10:14:58 | 3,322,496 | 85 | ok |

判定：新增前 `BACKUP AUDIT | backups 50 | has-prev y | oldest 2026-11-28 | dry-ok n`；新增后 `FULL BACKUP | files 82 | bytes 3334611 | verify pass | path /data/neon-heart/data/site-backup-before-v0.9.87-20261206153909.tgz`。

`RUNBOOK DRILL | cmds 6 | pass 6 | mismatch 3 | fixed 3 | path docs/release-runbook-0.9.88.md`


## 附录 B：51 份备份分类与处置（2026-12-06 16:31，只读）

`BACKUP TRIAGE | full 13 | thin 38 | bad 0 | keep 1 | free-mb 54.5`

- 51 份合计 **57,842,103 B**；full 13 份 **43,562,712 B**，thin 38 份 **14,279,391 B**，bad 0。
- **真能恢复 0.9.62 的只有 1 份**：`site-backup-before-v0.9.87-20261206153909.tgz`（full/root 布局/94 条目/3,334,611 B）。
- **必须留 1 份，可删 50 份**；释放 **54.51 MB**。4 份嵌套全量含 `.backup/id_ed25519` 私钥，优先处理但删前先确认密钥已不被现用脚本引用。
- 完整 51 行清单（文件名/VERSION/时间/大小/条目/类/0.9.62 可恢复/备注）：[20261206-1631-BACKUP-TRIAGE-51份备份处置清单-豆包.md](20261206-1631-BACKUP-TRIAGE-51份备份处置清单-豆包.md)。
