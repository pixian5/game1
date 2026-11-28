# 项目约定（agent 会话必读）

## 会话开局必做（30 秒内）

```bash
cd /home/user/code/game1 && bash deploy/backup/ensure-watchdog.sh
```

它做三件事：cron 进程没在跑就启动、crontab 缺每日拉备份条目就补上、`last_pull.txt` 超过 26 小时就立刻补拉一次；最后确保自检守护（每 120 秒一轮）在后台运行。任何一步失败会写 `~/backups/neon-heart/selfheal.log` 并推 Bark 告警。

## 为什么需要它

本机是容器（PID 1 = dumb-init，无 systemd），entrypoint 由平台托管、不可改。容器重建后 `/var/spool/cron` 丢失、cron 进程不自启，每日 13:00 的备份拉取会**静默停摆**，且没有任何报错。平台没有可用的启动钩子，因此自检的触发点是：
1. `~/.bashrc` 钩子（人工开 shell 时）
2. 本文件规定的会话开局命令（agent 会话时）
3. 守护进程本身（一旦拉起，持续每 120 秒自检）

## 备份链路速查

- 本机入口：`deploy/backup/pull-daily.sh`（cron 13:00），日志 `~/backups/neon-heart/pull.log`
- 新鲜度：`~/backups/neon-heart/last_pull.txt` 首行时间戳
- 自检：`bash deploy/backup/selfheal.sh`（`npm run selfheal`）
- 守护：`deploy/backup/cron-watchdog.sh`（pid 在 `~/backups/neon-heart/cron-watchdog.pid`）
- 告警：`~/.backup-notify` 首行 Bark URL（600 权限，不入库）
