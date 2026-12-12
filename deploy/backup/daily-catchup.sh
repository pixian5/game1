#!/usr/bin/env bash
# v0.9.142（运维）：每日备份拉取的「当天补拉」判定。
#
# 背景：本机是容器，重建会清掉 cron 进程与 crontab；每天 13:00 的拉取可能整天不触发。
# selfheal 的 26 小时阈值太钝（昨天 18:23 拉过，今天 13:00 漏了，要到今晚 20:23 才报警），
# 所以这里按「本地日期」判断：只要今天已经过了 CATCHUP_AFTER_HOUR（默认 14 点），
# 而 last_pull 不是今天的，就补拉一次。
#
# 用法：
#   bash deploy/backup/daily-catchup.sh            # 需要补拉则执行，返回 0/2
#   DRY_RUN=1 bash deploy/backup/daily-catchup.sh  # 只判定并打印，不执行
# 退出码：0 不需要补拉或补拉成功；2 补拉失败；参数/文件异常按「不需要」处理，交给 selfheal 的 26h 兜底。
set -uo pipefail
TZ=Asia/Shanghai
export TZ

LOG_DIR=${SELFHEAL_LOG_DIR:-/home/user/backups/neon-heart}
LAST_PULL=${LAST_PULL_FILE:-$LOG_DIR/last_pull.txt}
PULL_CMD=${PULL_CMD:-/home/user/code/game1/deploy/backup/pull-daily.sh}
STATE=${CATCHUP_STATE:-$LOG_DIR/.catchup-attempt-at}
AFTER_HOUR=${CATCHUP_AFTER_HOUR:-14}
COOLDOWN=${CATCHUP_COOLDOWN_SECONDS:-1800}
NOW=${NOW_EPOCH:-$(date +%s)}
DRY_RUN=${DRY_RUN:-0}

say(){ echo "$*"; }

# 时间戳无法解析或文件不存在时交给 selfheal 的 STALE_HOURS 分支，不在这里重复拉。
if [ ! -s "$LAST_PULL" ]; then say "SKIP 没有 last_pull.txt"; exit 0; fi
TS=$(cut -d' ' -f1 "$LAST_PULL")
TS_S=$(date -d "$TS" +%s 2>/dev/null) || { say "SKIP 时间戳无法解析：$TS"; exit 0; }

TODAY=$(date -d "@$NOW" '+%F')
PULL_DAY=$(date -d "@$TS_S" '+%F')
HOUR=$(date -d "@$NOW" '+%H'); HOUR=$((10#$HOUR))

if [ "$PULL_DAY" = "$TODAY" ]; then say "SKIP 今天已拉取（$TS）"; exit 0; fi
if [ "$HOUR" -lt "$AFTER_HOUR" ]; then say "SKIP 今天还没到 ${AFTER_HOUR} 点（现在 ${HOUR} 点）"; exit 0; fi

# 失败重试冷却：避免 selfheal 每 2 分钟重跑一次 pull（每次要连沙箱，代价不小）。
if [ -f "$STATE" ]; then
  LAST=$(cat "$STATE" 2>/dev/null || echo 0)
  case "$LAST" in ''|*[!0-9]*) LAST=0 ;; esac
  if [ $((NOW - LAST)) -lt "$COOLDOWN" ]; then
    say "SKIP 距上次补拉尝试不足 $((COOLDOWN / 60)) 分钟"; exit 0
  fi
fi

if [ "$DRY_RUN" = "1" ]; then
  say "WOULD_PULL 上次拉取 $TS（$PULL_DAY），今天 $TODAY 还没拉"
  exit 0
fi

echo "$NOW" > "$STATE"
if bash "$PULL_CMD"; then
  say "PULLED 已补拉今日备份"
  exit 0
else
  say "FAILED 补拉失败（详见 pull.log）"
  exit 2
fi
