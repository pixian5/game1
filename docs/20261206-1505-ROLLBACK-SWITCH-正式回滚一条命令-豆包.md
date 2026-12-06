# ROLLBACK SWITCH：正式站回滚一条命令（2026-12-06 15:05）

## 结论

`npm run release:rollback` 已接入正式 Instabox 回滚，默认 **dry**，只有 `--go` 才写线上。dry 实测 **3s**，线上 `/VERSION` 前后均为 **0.9.62**，`touches-online n`；`--go` 本轮未执行，未改任何线上状态。

## 命令

```bash
npm run release:rollback             # dry：只打印计划 + 线上版本前后对照
npm run release:rollback -- --go     # 真回滚到 0.9.62
```

- `package.json`：`release:rollback` → `bash scripts/rollback-online.sh --env prod`。
- `scripts/rollback-online.sh`：保留旧 gh-pages 预览行为；`--env prod` 时转正式站。
- `tools/release-chain.mjs`：新增 `--rollback <版本> --apply`，复用原有 `rollbackGo`；按修改时间从新到旧扫描 Instabox 的 `data/site-backup-before-v*.tgz`，选第一份 `VERSION` 等于目标的备份，恢复后重启 `neon-heart.service` 并验 `/VERSION`。
- `scripts/post-release-watch.sh`：红线提示改为 `npm run release:rollback -- --go`。

## dry 实测

```text
ROLLBACK PLAN | version 0.9.62 | source /data/neon-heart/data/site-backup-before-v*.tgz | select VERSION=0.9.62 | target https://8081-...instabox.tech/
ROLLBACK STEPS | scan backups → tar restore → restart neon-heart.service → wait health → GET /VERSION | eta 53s | touches-online n
ROLLBACK REF | local release/0.9.62/site.tar.gz (3323777 B)（仅参照，真回滚用远程备份）
ROLLBACK SWITCH | mode dry | target 0.9.62 | online-before 0.9.62 | online-after 0.9.62 | touches-online n | eta 53s
```

`DRY_EXIT=0`。dry 只做一次线上 `GET /VERSION`（前后各一次）和本地包 `stat`，不连 Instabox SDK、不下载、不列远程备份目录、不改任何文件。

## 判定与失败路径

- dry 算过：`online-before` 与 `online-after` 都等于目标（当前 0.9.62），`touches-online n`，exit 0。
- `--go` 成功：`ROLLBACK SCAN | backups <n> | target 0.9.62` 后出现 `ROLLBACK BACKUP | ...`，再出现 `ROLLBACK OK | served 0.9.62 | backup ...`。
- 备份未命中：只打印扫描结果后 `RELEASE CHAIN FAIL`，退出码 3；此时尚未写线上。
- 恢复是覆盖式 `tar`，不删除新版本独有文件；回滚后仍按 runbook §5 做 `/VERSION` 与 6 项 smoke 两条复验。

## 验证

| 项 | 结果 |
|---|---|
| `bash -n scripts/rollback-online.sh` | 通过 |
| `node --check tools/release-chain.mjs` / `release-deploy.mjs` | 通过 |
| `npm run release:rollback` | 3s，exit 0，线上 0.9.62 → 0.9.62 |
| `npm run release:rollback -- --help` | 显示 `--go` 用法 |
| `npm run release:gate` | 10/10，`RELEASE GATE OK | version 0.9.87 | files 77` |
| `npm run lint` | 通过 |
| `npm run release:ready -- --base <正式站>` | `READY`，gate/verdict/backup/rollback-dry/online 全过 |
| `scripts/post-release-watch.sh --dry-run` | 6/6，`rollback-cmd npm run release:rollback -- --go`，exit 0 |
| `--go` 真回滚 | **未执行**（会改线上）；只做了代码路径与命令存在性确认 |

本轮未改 app 运行时，未 bump 版本；正式站仍 0.9.62，预览仍 0.9.87。
