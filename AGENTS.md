# 项目约定（agent 会话必读）

## 会话开局必做（30 秒内）

```bash
bash /home/user/code/game1/deploy/backup/ensure-watchdog.sh
bash /home/user/code/game1/scripts/ensure-live-monitor.sh --quiet
```

两条分开跑：备份 watchdog 失败不应阻止监控自愈。

第一段做三件事：cron 进程没在跑就启动、crontab 缺每日拉备份条目就补上、`last_pull.txt` 超过 26 小时就立刻补拉一次；最后确保自检守护（每 120 秒一轮）在后台运行。任何一步失败会写 `~/backups/neon-heart/selfheal.log` 并推 Bark 告警。

第二段确保持续监控自愈：`/opt/gem/supervisord/` 里的 monitor 配置丢了就重新安装，`neon-heart-live-monitor` 或 `neon-heart-monitor-selfheal` 没在跑就拉起。它和 `~/.bashrc` 钩子、supervisor 常驻守护是同一套逻辑，可重复执行。

## 为什么需要它

本机是容器（PID 1 = dumb-init，无 systemd），entrypoint 由平台托管、不可改。容器重建后 `/var/spool/cron` 丢失、cron 进程不自启，每日 13:00 的备份拉取会**静默停摆**，且没有任何报错。平台没有可用的启动钩子，因此自检的触发点是：
1. `~/.bashrc` 钩子（人工开 shell 时；备份 watchdog 与监控 ensure 并列）
2. 本文件规定的会话开局命令（agent 会话时）
3. 守护进程本身（备份 watchdog 每 120 秒；监控 selfheal 每 60 秒）

## 持续监控速查

- 自愈入口：`bash scripts/ensure-live-monitor.sh`（`--quiet` 少打屏，`--daemon` 给 supervisor 用）
- 自愈守护：`deploy/supervisor/neon-heart-monitor-selfheal.conf`，supervisor 托管，每 60 秒检查一次
- 生产监控：`neon-heart-live-monitor`，配置 `/opt/gem/supervisord/neon-heart-live-monitor.conf`
- 暂停自愈：`touch .runtime/monitor/selfheal.disabled`（恢复时删除该文件）
- 日志：`.runtime/monitor/selfheal.log`；演练：`npm run test:monitor-selfheal`
- 注意：`/opt/gem` 和 supervisor 配置都会随容器重置丢失；`~/.bashrc` 钩子和本文件会话开局命令负责第一次恢复，之后由 selfheal 守护持续保活。
- supervisor 假 `BACKOFF` 时按真实 `live-monitor.sh` 进程判断；FUSE 僵尸锁由 ensure 自动换锁，旧锁归档在 `.runtime/monitor/stale-locks/`。

## 备份链路速查

- 本机入口：`deploy/backup/pull-daily.sh`（cron 13:00），日志 `~/backups/neon-heart/pull.log`
- 新鲜度：`~/backups/neon-heart/last_pull.txt` 首行时间戳
- 自检：`bash deploy/backup/selfheal.sh`（`npm run selfheal`）
- 守护：`deploy/backup/cron-watchdog.sh`（pid 在 `~/backups/neon-heart/cron-watchdog.pid`）
- 告警：`~/.backup-notify` 首行 Bark URL（600 权限，不入库）
