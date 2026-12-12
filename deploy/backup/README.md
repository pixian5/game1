# 霓虹心事 · 账号数据库备份方案（v0.9.19 加密落地）

> 2026-11-24 建立；2026-11-28 重写；2026-11-29 加密落地。
> 线上 Instabox 沙箱里的账号数据库（用户、会话、云存档、审计日志）每天自动做一致性快照与完整性校验，
> **再用 age 公钥加密，沙箱只留密文、只存公钥**；本地保留 14 份密文，失败时推送 Bark 到手机。
> **原方案里「推送到两台自有服务器」的部分已移除**：`uw`、`ue` 已由用户删除（2026-11-28），不再作为备份目标。

## 一、架构

```
Instabox 沙箱 /data/neon-heart
data/game.db  ──┐
                ├─ backup_db.mjs（VACUUM INTO 一致快照）
                ├─ PRAGMA integrity_check + 用户数校验
                ├─ age -r <公钥> 加密为 game-<ts>.db.age，**删明文**
                ├─ 本地保留最近 14 份密文（data/backups/）
                ├─ 写 data/last_backup_success 时间戳
                └─ 任一步失败 → curl POST Bark（读 .backup-notify）

开发机
npm run backup:pull  ← 取沙箱最新密文 → /home/user/backups/neon-heart/
                        私钥解密到临时文件（600）校验 integrity 后立刻删明文，本地留密文
```

| 组件 | 位置 | 作用 |
|---|---|---|
| `backup.sh` | 沙箱 `/data/neon-heart/backup.sh`（仓库 `deploy/backup/backup.sh`） | 快照 → 校验 → 清理 → 记录 → 失败通知 |
| `neon-heart-backup.service` / `.timer` | 沙箱 `~/.config/systemd/user/` | 每天 03:30 UTC（北京时间 11:30）触发；错过后补跑 |
| `.backup-notify` | 沙箱 `/data/neon-heart/.backup-notify`（600） | 首行是 Bark 地址；为空则不通知 |
| `tools/pull_backup.mjs` | 仓库 | `npm run backup:pull` / `backup:list`，把快照拉到开发机并校验 |
| `.backup-recipient` | 沙箱 `/data/neon-heart/.backup-recipient`（644） | age **公钥**（只有加密能力） |
| `backup-key.txt` | 开发机 `~/neon-backup/backup-key.txt`（600） | age **私钥**；必须另存一份离线介质，丢失=备份永久不可读 |

## 二、搭建（沙箱端）

```bash
# 0. 公钥（本机生成密钥对后，只把公钥写进沙箱；私钥不要上传）
printf 'age1...\n' > /data/neon-heart/.backup-recipient && chmod 644 /data/neon-heart/.backup-recipient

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

## 四、恢复流程（2026-11-29 生产切换演练通过）

适用场景：沙箱被销毁、数据库损坏、误删用户数据。

演练分两层：**先在临时实例上验证「备份 → 恢复 → 数据还在」，再做一次生产切换与回滚**，量出真实停服窗口。

### 4.1 临时实例闭环（不停服，2026-11-29 通过）

```bash
# 准备一份隔离站点 + 用某个快照作为库
mkdir -p /data/home/drill/data
cd /data/neon-heart && tar cf - --exclude=data --exclude=.backup --exclude='*.log' . | tar xf - -C /data/home/drill
# 0.9.19 起快照是密文，沙箱没有私钥：在开发机解密成 600 的临时文件，再传到沙箱的 drill/data/game.db
age -d -i ~/neon-backup/backup-key.txt ~/backups/neon-heart/game-<ts>.db.age > /tmp/restore.db
chmod 600 /tmp/restore.db && node -e "const{DatabaseSync}=require('node:sqlite');console.log(new DatabaseSync('/tmp/restore.db',{readOnly:true}).prepare('PRAGMA integrity_check').get().integrity_check)"

# 起临时实例
cd /data/home/drill && setsid nohup env NH_PORT=8099 NH_HOST=127.0.0.1 NH_DB=/data/home/drill/data/game.db \
  node --no-warnings server/index.mjs > instance.log 2>&1 < /dev/null &
curl -s http://127.0.0.1:8099/api/health     # database: ok

# 在临时实例上造真实数据：注册 + 写云存档（带可校验的 marker）
# 再用 backup_db 对 drill 库做快照，替换库后重启实例，读回存档
```

**一条命令跑完（v0.9.19 起）**：`npm run drill:restore` —— 自动取沙箱最新密文快照、本机解密并
`integrity_check`、沙箱隔离实例（`/data/home/drill` + 8099）写入 → 快照 → 替换 → 读回，
约 15–20 秒，输出 `PASS`/`FAIL`；结束自动停实例、删隔离目录与本机明文。
只动隔离目录与 8099 端口，不碰线上站点与生产库。

实测（18:05 UTC）：快照库起实例 → 注册 `drill_mx0q0ihm` → 存档 `revision=1`、marker `drill-mx0q0ihm-第3天`
→ `VACUUM INTO` 生成新快照（users 1 / saves 1 / integrity ok）→ 替换库重启 → 读回 **revision 与 marker 完全一致**。

### 4.2 生产切换与回滚（停服 22 秒，2026-11-29 18:06 UTC / 北京 02:06）

选在**当天 03:30 UTC 备份完成之后、玩家最少的时段**（UTC 18–19 点，北京凌晨 2–3 点）。

```bash
# 切换
systemctl --user stop neon-heart.service
cp -p data/game.db data/game.db.pre-drill-$(date -u +%Y%m%d-%H%M%S)   # 回滚保险
rm -f data/game.db-wal data/game.db-shm
age -d -i ~/neon-backup/backup-key.txt data/backups/game-<最新>.db.age > data/game.db && chmod 600 data/game.db
systemctl --user start neon-heart.service
curl -s http://127.0.0.1:8081/api/health        # database: ok

# 回滚（演练或真实故障回退）
systemctl --user stop neon-heart.service
rm -f data/game.db data/game.db-wal data/game.db-shm
mv data/game.db.pre-drill-* data/game.db
systemctl --user start neon-heart.service
md5sum data/game.db                              # 必须与演练前一致
```

实测时间线：

| 时刻（UTC） | 事件 |
|---|---|
| 18:06:10 | 停服（第一段） |
| 18:06:10 | 原库留档 `game.db.pre-drill-20261128-180610`（61440 字节） |
| 18:06:11 | 快照就位、服务已起、health `database: ok`、库内 users 0 / audit 1 / integrity ok |
| 18:06:19 | 外网 health 200 |
| 18:06:32 | 停服回滚 → 同一秒恢复 health 200，md5 回到基线 `a017fe0669598cf46d5edf58b42e2ab4` |
| — | 两段停服各约 1 秒，全流程 22 秒 |

注意：切换瞬间外网会返回平台占位页 `This URL is not published`，服务起来后恢复 200（隧道重连约 10–20 秒）。
这不是服务故障，监测时不要误判。

### 4.3 结论

- 备份可用：`integrity_check ok`，写入 → 备份 → 恢复 → 读回逐字一致；
- 回滚有效：md5 与表计数完全回到基线；
- 停服窗口可接受：真实停服约 1 秒/段，外网可见中断 < 30 秒；
- 缺口：`backup.sh` 本身不带恢复说明，恢复一律以本文档为准。

### 4.4 季度演练（每 90 天一次）与记录

演练是手工流程，不自动化，但到期不做就等于「能恢复」只是旧结论。2026-11-29 起：

- **记录**：`/home/user/backups/neon-heart/last_drill.txt`（首行 `ISO 时间 + 备注`）；
- **检查**：`selfheal.sh` 每轮读它，超过 90 天没更新 → 写 `DRILL` 日志 + Bark 提醒
  （7 天冷却，不计入失败项，不阻塞自检）；
- **完成标记**：按 4.1–4.2 做完后执行
  `bash deploy/backup/mark-drill.sh "层一临时闭环 + 层二生产切换回滚，md5 与基线一致"`，
  脚本写入当前时间并打印下次到期日；
- **首次记录**：2026-11-29 02:06（本次两层演练）。

验收标准固定：**回滚后 md5 与演练前基线完全一致**（不是「能启动就行」）。

## 五、踩过的坑

| 现象 | 原因 | 处理 |
|---|---|---|
| `backup_db.mjs` 报「目标已存在，拒绝覆盖 …game.db」 | 它的用法是 `NH_DB=<源库> node server/backup_db.mjs <输出路径>`；源库走环境变量，不是第一个参数 | `NH_DB=$DATA/game.db node server/backup_db.mjs "$OUT"` |
| 拉取脚本报「沙箱上没有任何快照文件」 | `instabox-run.js` 的输出是**首行 `EXIT:n`、其后才是 stdout** | 找首个 `EXIT:` 行后切片；拼多条命令容易解析错，改成三次独立调用 |
| 备份单元长期 `failed` | 11-27 那次还在往已删除的 `uw`/`ue` 推送，SSH 超时 | 换新脚本后 `systemctl --user reset-failed` + `start`，`Result=success` |
| 定时器到点不跑 | 沙箱被暂停期间 systemd 定时器停摆 | `Persistent=true` 会在恢复后补跑一次 |

## 六、已知限制

1. **沙箱暂停期间定时器不运行**，恢复后补跑一次；沙箱被销毁则沙箱内的快照也不在，
   但开发机上的副本仍在（v0.9.19 起每天 13:00 由 cron 自动拉取，且 `deploy/backup/selfheal.sh`
   每 120 秒自检 cron 与拉取新鲜度，容器重建后第一次 shell/会话即自动恢复；
   0.9.142 起 `selfheal.sh` 还会调 `daily-catchup.sh`：今天过了 14 点、`last_pull` 仍不是今天的，就补拉一次
   （失败 30 分钟冷却）。对「容器反复重建、13:00 那一下刚好没有 cron」的情况有效；整天无会话时仍无机会执行）。
2. **私钥是单点**：`~/neon-backup/backup-key.txt` 必须另存离线介质（U 盘/密码管理器），
   丢失 = 全部备份永久不可读。建议每季度用一份密文做一次解密验证（`age -d` + `integrity_check`）。
3. **正在使用的 `game.db` 仍是明文**：加密只保护历史快照，运行中的库被读取仍会泄漏（要覆盖只能上 SQLCipher，成本大，未做）。
4. **恢复演练是手工流程**，不自动化；每 90 天按 4.1–4.2 走一次（重点是「回滚后 md5 与基线一致」），
   到期由 `selfheal.sh` 的 `DRILL` 检查提醒，完成用 `mark-drill.sh` 记录（见 4.4）。
5. **沙箱重启自启与 HSTS 一年均已实测**（v0.9.18/0.9.19），不再是缺口。
