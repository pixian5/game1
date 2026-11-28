#!/bin/sh
# ===== 霓虹心事 · 账号数据库每日备份（在 Instabox 沙箱上执行）=====
# 流程：SQLite 一致性快照 → 完整性校验 → age 公钥加密并删除明文 → 本地只留最近 14 份密文 → 记录最近成功时间 → 失败时 Bark 推手机
#
# v0.9.19 加密落地：
#   沙箱只放公钥（$SITE/.backup-recipient），私钥在本机 ~/neon-backup/backup-key.txt。
#   加密成功才删明文；加密失败保留明文并告警（宁可留 600 的明文，也不丢一份可用备份）。
# 触发：systemd 用户定时器 neon-heart-backup.timer，每天 03:30（UTC）；也可手动执行。
# 安装位置：/data/neon-heart/backup.sh（仓库留档：deploy/backup/backup.sh）
#
# v0.9.13 变更：
#   1. uw/ue 两台自有服务器已由用户删除，异地 rsync 推送停用（不再重试、不再把失败写进 rc）。
#   2. 异地改由开发机（持久卷）定期拉取：tools/pull_backup.mjs，拉的是同一批快照。
#   3. 失败时通过 Bark 推送到手机——此前的失败是排查别的问题时才发现的。
#
# 为什么不用 cp 直接复制 game.db：数据库处于预写日志模式，运行中最新的写入还在
# game.db-wal 里，直接复制主文件得到的可能是不一致甚至缺数据的快照。
# backup_db.mjs 用的是 SQLite 的 VACUUM INTO，得到的是一致性快照。
set -u

SITE=/data/neon-heart
DATA=$SITE/data
BACKUPS=$DATA/backups
LOG=$DATA/backup.log
NOTIFY=$SITE/.backup-notify
LAST_OK=$DATA/last_backup_success
KEEP_LOCAL=14
RECIPIENT=$SITE/.backup-recipient
AGE_BIN=${AGE_BIN:-age}

log(){ echo "$(date -u '+%Y-%m-%dT%H:%M:%SZ') $*" >> "$LOG"; }
notify_fail(){
  [ -f "$NOTIFY" ] || return 0
  url=$(head -n 1 "$NOTIFY" 2>/dev/null | tr -d '[:space:]')
  [ -n "$url" ] || return 0
  body=$(tail -n 4 "$LOG" 2>/dev/null | tr '\n' ' ' | sed 's/\\/\\\\/g; s/"/\\"/g')
  curl -fsS -m 15 -X POST "$url" -H 'Content-Type: application/json' \
    -d "{\"title\":\"霓虹心事·数据库备份失败\",\"body\":\"$body\",\"group\":\"neon-heart\",\"level\":\"timeSensitive\"}" \
    >/dev/null 2>&1 || true
}
# 新生成的快照文件只有本人可读（备份里含用户密码哈希与存档数据）
umask 077

mkdir -p "$BACKUPS"
# 日志太长时只保留最后 200 行，避免无限增长
if [ -f "$LOG" ] && [ "$(wc -l < "$LOG")" -gt 400 ]; then
  tail -n 200 "$LOG" > "$LOG.tmp" && mv "$LOG.tmp" "$LOG"
fi

STAMP=$(date -u '+%Y%m%d-%H%M%S')
OUT=$BACKUPS/game-$STAMP.db

# 1. 一致性快照（VACUUM INTO）
# 源库通过环境变量 NH_DB 指定，位置参数只给输出路径（与 server/backup_db.mjs 的用法一致）
if NH_DB=$DATA/game.db node "$SITE/server/backup_db.mjs" "$OUT" >> "$LOG" 2>&1; then
  log "OK 快照 $OUT（$(wc -c < "$OUT" | tr -d ' ') 字节）"
else
  log "FAIL 快照失败"
  rm -f "$OUT"
  notify_fail
  exit 1
fi

# 2. 完整性校验：坏文件不保留
CHECK=$(node -e "const {DatabaseSync}=require('node:sqlite'); const db=new DatabaseSync(process.argv[1],{readOnly:true}); console.log(db.prepare('PRAGMA integrity_check').get().integrity_check); console.log(db.prepare('SELECT COUNT(*) n FROM users').get().n);" "$OUT" 2>/dev/null | tr '\n' ' ')
case "$CHECK" in
  "ok "*) log "OK 校验通过（完整性 ok，用户数 ${CHECK#ok }）" ;;
  *) log "FAIL 校验未通过（$CHECK），丢弃本次快照"; rm -f "$OUT"; notify_fail; exit 1 ;;
esac

# 3. 加密：沙箱里只放公钥，私钥在本机与离线介质；加密成功才删明文
if [ ! -f "$RECIPIENT" ]; then
  log "FAIL 缺少备份公钥 $RECIPIENT，拒绝留下明文（先由本机写入公钥）"
  notify_fail
  exit 1
fi
RECIP=$(head -n 1 "$RECIPIENT" 2>/dev/null | tr -d '[:space:]')
case "$RECIP" in
  age1*) ;;
  *) log "FAIL 公钥格式异常（$RECIP）"; notify_fail; exit 1 ;;
esac
ENC=$OUT.age
if "$AGE_BIN" -r "$RECIP" -o "$ENC" "$OUT" >> "$LOG" 2>&1 && [ -s "$ENC" ]; then
  rm -f "$OUT"
  log "OK 已加密 $ENC（$(wc -c < "$ENC" | tr -d ' ') 字节），明文已删除"
else
  # 数据优先：加密失败不删明文，下一次成功运行会补删（见下方清理）
  log "FAIL 加密失败，保留明文 $OUT"
  rm -f "$ENC"
  notify_fail
  exit 1
fi

# 4. 本地只留最近 14 份密文
ls -1t "$BACKUPS"/game-*.db.age 2>/dev/null | tail -n +$((KEEP_LOCAL + 1)) | while read -r old; do rm -f "$old"; done
# 兜底：只删除「已经有对应密文」的明文，没有密文的明文继续留着并已告警
for plain in "$BACKUPS"/game-*.db; do
  [ -e "$plain" ] || continue
  [ -s "$plain.age" ] && rm -f "$plain"
done

# 4. 记录最近成功时间（供监控与拉取脚本判断「多久没成功」）
date -u '+%Y-%m-%dT%H:%M:%SZ' > "$LAST_OK"
log "OK 完成，最近成功时间已更新"

# 5. 异地推送已停用（v0.9.13）：若以后重新配置备份目标，在这里追加一步，
#    并在失败分支里调用 notify_fail，不要让失败只留在日志里。
exit 0
