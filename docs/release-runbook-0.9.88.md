# 0.9.88 发布 Runbook（一张纸）

> **版本口径**：对外公告版本是 **0.9.88**；截至写稿仓库 `VERSION=0.9.87`，下面用 **0.9.87** 作为当前候选的实测输出。真发前若 bump 到 0.9.88，命令、期望版本和所有总行同步替换，不能一边 `VERSION=0.9.87` 一边按 0.9.88 验收。

## 总览

| # | 步骤 | 预计 | 过关标志（看到这行才算过） |
|---|---|---|---|
| 0 | `release:drift` | **6s** | `VERSION DRIFT \| local 0.9.87 \| preview 0.9.87 \| online 0.9.62 \| behind 25 \| state DRIFT`（exit 1 是预期） |
| 1 | `release:gate` | **14s** | `RELEASE GATE OK \| version 0.9.87 \| files 77 \| precheck 10/10 \| verify 77/77 \| diff 9/9` |
| 2 | `release:accept` | **6s** | `RELEASE ACCEPT OK \| version 0.9.87 \| smoke 6/6 \| base https://pixian5.github.io/game1/` |
| 3 | `release:ready --base <正式站>` | **16s** | `RELEASE READY \| gate ok \| verdict low \| dryrun ok \| backup ok \| rollback-dry ok \| READY` |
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

### 1.3 `release:ready`（16s）

```bash
npm run release:ready -- --base https://8081-agqxoy6u363jxgfufg2onqxbm4.instabox.tech/
```

**算过**：最后出现

```text
RELEASE READY | gate ok | verdict low | dryrun ok | backup ok | rollback-dry ok | READY
```

同时应看到：

```text
RELEASE VERDICT | risk low | add 5 | del 1 | bytes +0.33% | big 0 | go
✓ online ok | https://.../ | VERSION 0.9.62
```

正式站此时仍是 0.9.62，`online VERSION 0.9.62` 是 **预期**，不是失败；`READY` 表示“可以发”，不表示“已经发”。

**不算过**：`NOT READY`、`verdict` 不是 `low`、`backup fail`、`rollback-dry fail`、`online fail`。`release:ready` 会重新跑一遍 gate，16s 是包含这次重复门禁的实测值。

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

**发布已成功、30 分钟监控才红线时**：先 dry，确认只打印、线上版本不变：

```bash
npm run release:rollback
```

`dry` 算过：`ROLLBACK SWITCH | mode dry | target 0.9.62 | online-before 0.9.62 | online-after 0.9.62 | touches-online n | eta 53s`，且 exit 0。`online-before`/`online-after` 任一不是 0.9.62，或出现 `touches-online y`，先停。

真回滚：

```bash
npm run release:rollback -- --go
```

它会在 Instabox 的 `/data/neon-heart/data/site-backup-before-v*.tgz` 里从新到旧找 `VERSION=0.9.62` 的最近备份，`tar` 恢复、重启 `neon-heart.service`，再验 `/VERSION`。成功行：

```text
ROLLBACK OK | served 0.9.62 | backup /data/neon-heart/data/site-backup-before-v0.9.87-<stamp>.tgz
```

若先看到 `ROLLBACK SCAN | backups <n> | target 0.9.62` 后报找不到备份，说明备份未命中；此时线上未被修改，停下来查备份，不要宣布回滚完成。真回滚不再需要手工 `cd /data/neon-heart && tar xzf ...`。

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
| `release:rollback` | 3s | 只打印计划；online-before/after 均 0.9.62，touches-online n |

上一轮 drill 修正：gate 15s→14s、ready 18s→16s、补 drift 段和预期 exit 1；`cmds 6 / pass 6 / mismatch 3 / fixed 3`。本轮新增 `release:rollback` dry，3s、线上 0.9.62 前后不变。

`RELEASE RUNBOOK | steps 9 | est-min 33 | rollback-at watch-redline-3 | path docs/release-runbook-0.9.88.md`

`RUNBOOK DRILL | cmds 6 | pass 6 | mismatch 3 | fixed 3 | path docs/release-runbook-0.9.88.md`
