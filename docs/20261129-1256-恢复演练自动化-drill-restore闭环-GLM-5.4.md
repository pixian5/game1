# 恢复演练自动化：`npm run drill:restore` 跑完层一闭环

- 时间：2026-11-29 12:56（UTC+8）
- 范围：只做「恢复演练自动化」这一项（0306 下一步的候选 1）；层二（生产切换回滚）仍人工
- 变更文件：`tools/drill_restore.mjs`（新增）、`deploy/instabox/drill_probe.mjs`（新增）、
  `package.json`（加 `drill:restore`）、`deploy/backup/pull-daily.sh`、`tools/pull_backup.mjs`、
  `deploy/backup/README.md`、`经验/06-部署与运维.md`

## 1. 实现

一条命令 `npm run drill:restore`，全程约 15–20 秒，输出 `PASS`/`FAIL`：

1. 沙箱取最新 `.db.age` 密文（`ls -1t`）→ base64 下载；
2. 本机 `age -d` 解密到 600 临时文件 → `PRAGMA integrity_check` + users/saves 计数；
3. 沙箱 `tar` 复制一份隔离站点到 `/data/home/drill`（排除 `data`/`.backup`/日志），
   上传明文库与 `drill_probe.mjs`；
4. 起 8099 实例（`NH_PORT/NH_HOST/NH_DB`）→ 注册演练账号 → 写 auto+slot1 两个存档槽（带 marker）；
5. 用 `backup_db.mjs` 对演练库做新快照（`VACUUM INTO`）→ 停实例 → 删库 → 快照替换 → 重启；
6. 用原 cookie 读回：`/api/auth/me` 200、`revision` 与两个槽的 marker 必须逐字一致；
7. 清理：停 8099、删 `/data/home/drill`、删本机明文。

只动隔离目录与 8099 端口，不碰线上站点与生产库。密钥不写进仓库：`INSTABOX_API_KEY` 优先，
否则从本机辅助脚本读取；age 私钥路径可用 `AGE_KEY` 覆盖。

## 2. 顺带修的真问题：容器重启会清掉 age

首次运行时 `/usr/local/bin/age` 直接 ENOENT——12:41 的容器重启把 `/usr/local/bin` 清空了。
这不只影响演练：**次日 13:00 的 `pull-daily.sh` 会在解密时失败**，属于会静默停摆的真故障。
处理：

- age 1.2.1 静态二进制改装到持久卷 `/home/user/bin/age`（`chmod +x`，实测 `age --version` 通过）；
- `deploy/backup/pull-daily.sh` 改为优先 `/home/user/bin/age`，其次 `/usr/local/bin/age`，
  两者都没有就明确报错退出（不再静默失败）；
- `tools/pull_backup.mjs` 与 `tools/drill_restore.mjs` 同样优先持久路径。

## 3. 验证

| 项 | 结果 |
|---|---|
| 第 1 次 `npm run drill:restore` | `PASS`，17.4s；快照 `game-20261129-033106.db.age` 61640 字节、解密库 integrity ok |
| 第 2 次（重复执行） | `PASS`，15.2s；`revision=1`、marker `drill_wi9ixshj-第3天` 逐字一致 |
| 清理 | 8099 无残留进程、`/data/home/drill` 不存在、本机 `/tmp/drill-restore-*` 无残留 |
| 生产实例 | 不受影响（`/data/neon-heart/server/index.mjs` pid 29991 仍在跑） |
| 演练记录 | `last_drill.txt` 仍是 2026-11-29 02:06 那次两层演练（本轮未改时间，等真正重跑两层时再 `mark-drill.sh`） |

## 4. 边界

- 只自动化层一（不停服）；层二涉及停服与回滚，仍需人工选时段（见 README 4.2）。
- 本轮没有重跑层二，也没有更新 `last_drill.txt`（季度到期提醒仍在，到期后按流程做两层再记录）。
- 不改备份频率、不动 26 小时阈值、不碰私钥。
