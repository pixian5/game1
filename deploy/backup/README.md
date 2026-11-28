# 霓虹心事 · 账号数据库备份方案（v0.9.13 重写）

> 2026-11-24 建立；2026-11-28 重写。线上 Instabox 沙箱里的账号数据库（用户、会话、云存档、审计日志）
> 每天自动做一致性快照并做完整性校验，本地保留 14 份，失败时推送 Bark 到手机。
> **原方案里「推送到两台自有服务器」的部分已移除**：`uw`、`ue` 已由用户删除（2026-11-28），不再作为备份目标。

## 一、架构

```
Instabox 沙箱 /data/neon-heart
data/game.db  ──┐
                ├─ backup_db.mjs（VACUUM INTO 一致快照）
                ├─ PRAGMA integrity_check + 用户数校验
                ├─ 本地保留最近 14 份（data/backups/）
                ├─ 写 data/last_backup_success 时间戳
                └─ 任一步失败 → curl POST Bark（读 .backup-notify）

开发机
npm run backup:pull  ← 取沙箱最新快照 → /home/user/backups/neon-heart/，落地即校验，保留 14 份
```

| 组件 | 位置 | 作用 |
|---|---|---|
| `backup.sh` | 沙箱 `/data/neon-heart/backup.sh`（仓库 `deploy/backup/backup.sh`） | 快照 → 校验 → 清理 → 记录 → 失败通知 |
| `neon-heart-backup.service` / `.timer` | 沙箱 `~/.config/systemd/user/` | 每天 03:30 UTC（北京时间 11:30）触发；错过后补跑 |
| `.backup-notify` | 沙箱 `/data/neon-heart/.backup-notify`（600） | 首行是 Bark 地址；为空则不通知 |
| `tools/pull_backup.mjs` | 仓库 | `npm run backup:pull` / `backup:list`，把快照拉到开发机并校验 |

## 二、搭建（沙箱端）

```bash
# 1. 脚本与通知地址
cp deploy/backup/backup.sh /data/neon-heart/backup.sh && chmod 700 /data/neon-heart/backup.sh
printf 'https://api.day.app/<key>' > /data/neon-heart/.backup-notify && chmod 600 /data/neon-heart/.backup-notify

# 2. 定时器
cp deploy/backup/neon-heart-backup.service deploy/backup/neon-heart-backup.timer ~/.config/systemd/user/
sudo loginctl enable-linger x
systemctl --user daemon-reload
systemctl --user enable --now neon-heart-backup.timer

# 3. 立即跑一次
systemctl --user start neon-heart-backup.service
systemctl --user show neon-heart-backup.service -p Result -p ExecMainStatus --value   # success / 0
tail -4 /data/neon-heart/data/backup.log
```

## 三、日常检查

```bash
npm run backup:list     # 沙箱上有几份、最近成功时间、目录占用
npm run backup:pull     # 拉最新一份到本地并校验（完整性 / 用户数 / 云存档数）
```

沙箱上也可直接看：

```bash
grep -v Warning /data/neon-heart/data/backup.log | tail -8
systemctl --user list-timers --all | grep neon-heart
```

日志里出现 `FAIL` 要处理：`快照失败` 多半是磁盘满或库文件损坏；`校验失败` 说明快照不可用，别覆盖旧快照。

## 四、恢复流程（2026-11-28 演练通过）

适用场景：沙箱被销毁、数据库损坏、误删用户数据。

```bash
# 1. 取回最新快照（也可手动指定目录：OUT_DIR=/tmp/x npm run backup:pull）
npm run backup:pull

# 2. 先在临时实例上验证，不要直接覆盖线上
mkdir -p /tmp/restore_test && cp /home/user/backups/neon-heart/game-*.db /tmp/restore_test/game.db
NH_DB=/tmp/restore_test/game.db NH_PORT=4200 NH_HOST=127.0.0.1 NH_SITE_ROOT=dist node server/index.mjs &
curl http://127.0.0.1:4200/api/health          # 期望 database: ok

# 3. 在临时实例上做一次注册，确认库可读可写
curl -X POST http://127.0.0.1:4200/api/auth/register \
  -H 'Content-Type: application/json' -H 'X-Requested-With: neon-account' \
  -d '{"username":"restore_check","password":"RestoreTest12345"}'

# 4. 确认无误后替换线上（会中断服务几秒）
#    停服务 → 移走旧库及 -wal/-shm → 放入快照 → 启动
```

演练记录（2026-11-28）：拉回 `game-20261128-015532.db`（61440 字节，完整性 ok，用户 0），
临时实例健康检查 `database: ok`，注册返回 user + recoveryCode + session，`users=1`；演练后已删除临时目录。

## 五、踩过的坑

| 现象 | 原因 | 处理 |
|---|---|---|
| `backup_db.mjs` 报「目标已存在，拒绝覆盖 …game.db」 | 它的用法是 `NH_DB=<源库> node server/backup_db.mjs <输出路径>`；源库走环境变量，不是第一个参数 | `NH_DB=$DATA/game.db node server/backup_db.mjs "$OUT"` |
| 拉取脚本报「沙箱上没有任何快照文件」 | `instabox-run.js` 的输出是**首行 `EXIT:n`、其后才是 stdout** | 找首个 `EXIT:` 行后切片；拼多条命令容易解析错，改成三次独立调用 |
| 备份单元长期 `failed` | 11-27 那次还在往已删除的 `uw`/`ue` 推送，SSH 超时 | 换新脚本后 `systemctl --user reset-failed` + `start`，`Result=success` |
| 定时器到点不跑 | 沙箱被暂停期间 systemd 定时器停摆 | `Persistent=true` 会在恢复后补跑一次 |

## 六、已知限制

1. **沙箱暂停期间定时器不运行**，恢复后补跑一次；沙箱被销毁则沙箱内的快照也不在，
   但开发机上的 `npm run backup:pull` 副本仍在（前提是有人定期拉）。
2. **拉取没有定时**：目前是手动 `npm run backup:pull`。若要有真正的异地冗余，需要把它挂到一台常开的机器上。
3. **备份没有做静态加密**。库里目前没有真实用户；有真实用户之前建议评估加密（密钥必须由用户自己保管，
   否则沙箱没了密钥也没了，备份就打不开）。
4. **游戏服务已由 systemd 托管**（`neon-heart.service`），但沙箱真正重启后能否自动回来，
   仍缺一次自然重启的实证。
