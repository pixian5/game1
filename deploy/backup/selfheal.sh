#!/usr/bin/env bash
# v0.9.19（运维）：本机自检——容器重建后恢复 cron 进程与条目，并确认每日备份拉取在跑
#
# 背景：本机是容器（PID 1 = dumb-init，没有 systemd）。容器重建后：
#   - cron 进程不会自启（service cron status → not running）
#   - crontab 存在 /var/spool 里，不在持久卷，一起丢失（crontab -l → no crontab）
#   - 结果是「每天 13:00 拉备份」静默停摆，直到有人发现
#
# 本脚本做四件事，全部幂等：
#   1) cron 进程不在 → sudo -n service cron start
#   2) crontab 缺条目 → 重写（先删同名旧条目再追加，不堆叠）
#   3) last_pull.txt 超过 26 小时（或不存在）→ 立即补拉一次
#   4) 任一步失败 → 写日志 + Bark 告警（6 小时限流，避免刷屏）
#
# 用法：
#   bash deploy/backup/selfheal.sh            # 有输出
#   bash deploy/backup/selfheal.sh --quiet    # 供 watchdog / shell 钩子调用
# 退出码：0 正常；2 有失败项（已尝试告警）
set -uo pipefail

PROJECT=/home/user/code/game1
LOG_DIR=/home/user/backups/neon-heart
LOG=$LOG_DIR/selfheal.log
LOCK=$LOG_DIR/.selfheal.lock
ALERT_STATE=$LOG_DIR/.selfheal-alert-at
NOTIFY=/home/user/.backup-notify
POLL_LOG=$LOG_DIR/last_pull.txt
CRON_LINE='0 13 * * * /bin/bash /home/user/code/game1/deploy/backup/pull-daily.sh'
STALE_HOURS=26
ALERT_COOLDOWN=21600   # 6 小时

QUIET=0
[ "${1:-}" = "--quiet" ] && QUIET=1
mkdir -p "$LOG_DIR"

# 日志超过 200KB 轮转一份
if [ -f "$LOG" ] && [ "$(stat -c %s "$LOG" 2>/dev/null || echo 0)" -gt 204800 ]; then
  mv -f "$LOG" "$LOG.1"
fi

log(){ echo "$(date '+%Y-%m-%d %H:%M:%S %z') $*" >> "$LOG"; }
# 守护每 120 秒跑一轮，全 OK 时只落一行汇总，避免日志被噪声灌满
logv(){ [ "$QUIET" = 1 ] || log "$@"; }
say(){ [ "$QUIET" = 1 ] || echo "$*"; }

# 单实例：watchdog 与人工调用撞车时，后到的直接退出
exec 9> "$LOCK"
if ! flock -n 9; then
  say "另一个自检正在进行，跳过本次"
  exit 0
fi

FAILS=0
recovered(){ log "RECOVER $*"; say "已恢复：$*"; }
failed(){ log "FAIL $*"; say "失败：$*"; FAILS=$((FAILS + 1)); }

# ---------- 1) cron 进程 ----------
if service cron status >/dev/null 2>&1; then
  logv "OK cron 进程在运行"
else
  log "MISS cron 未运行（容器重建后的常态），尝试启动"
  sudo -n service cron start >/dev/null 2>&1
  sleep 1
  if service cron status >/dev/null 2>&1; then
    recovered "cron 进程已启动"
  else
    failed "cron 启动失败（sudo 不可用或服务损坏）"
  fi
fi

# ---------- 2) crontab 条目 ----------
if crontab -l 2>/dev/null | grep -qF 'deploy/backup/pull-daily.sh'; then
  logv "OK crontab 条目在"
else
  log "MISS crontab 缺每日拉取条目，重写"
  { crontab -l 2>/dev/null | grep -vF 'deploy/backup/pull-daily.sh' || true; echo "$CRON_LINE"; } | crontab -
  if crontab -l 2>/dev/null | grep -qF 'deploy/backup/pull-daily.sh'; then
    recovered "crontab 条目已写入"
  else
    failed "crontab 写入失败"
  fi
fi

# ---------- 3) 拉取新鲜度 ----------
STALE=1
TS='(无)'
if [ -s "$POLL_LOG" ]; then
  TS=$(cut -d' ' -f1 "$POLL_LOG")
  if TS_S=$(date -d "$TS" +%s 2>/dev/null); then
    AGE=$(( $(date +%s) - TS_S ))
    if [ "$AGE" -gt $((STALE_HOURS * 3600)) ]; then
      STALE=1
      log "STALE 最近一次拉取在 $((AGE / 3600)) 小时前（阈值 ${STALE_HOURS}h）"
    else
      STALE=0
      logv "OK 拉取新鲜（$TS）"
    fi
  else
    log "WARN last_pull.txt 时间戳无法解析：$TS"
  fi
else
  log "MISS 没有 last_pull.txt（可能从未成功拉取）"
fi

if [ "$STALE" = 1 ]; then
  if bash "$PROJECT/deploy/backup/pull-daily.sh"; then
    recovered "已补拉一次备份（$TS → 新）"
  else
    failed "补拉失败（详见 pull.log）"
  fi
fi

# ---------- 4) 汇总与告警 ----------
if [ "$FAILS" -eq 0 ]; then
  # quiet 模式（守护调用）只留一行；手动调用保留逐项明细
  if [ "$QUIET" = 1 ]; then
    log "DONE ok（cron/条目/新鲜度全部正常）"
  else
    log "DONE ok"
  fi
  say "自检通过"
  exit 0
fi

log "DONE 失败 $FAILS 项"

NOW=$(date +%s)
LAST=0
[ -f "$ALERT_STATE" ] && LAST=$(cat "$ALERT_STATE" 2>/dev/null || echo 0)
case "$LAST" in ''|*[!0-9]*) LAST=0 ;; esac
if [ $((NOW - LAST)) -lt "$ALERT_COOLDOWN" ]; then
  log "ALERT 跳过（距上次告警不足 6 小时）"
elif [ ! -s "$NOTIFY" ]; then
  log "ALERT 跳过（未配置 $NOTIFY）"
else
  URL=$(head -n 1 "$NOTIFY" | tr -d '[:space:]')
  BODY=$(tail -n 6 "$LOG" | tr '\n' ' ' | sed 's/\\/\\\\/g; s/"/\\"/g')
  if curl -fsS -m 12 -X POST "$URL" -H 'Content-Type: application/json' \
      -d "{\"title\":\"霓虹心事·本机自检失败\",\"body\":\"$BODY\",\"group\":\"neon-heart\",\"level\":\"timeSensitive\"}" >/dev/null 2>&1; then
    echo "$NOW" > "$ALERT_STATE"
    log "ALERT 已推送 Bark"
  else
    log "ALERT Bark 推送失败"
  fi
fi
exit 2
