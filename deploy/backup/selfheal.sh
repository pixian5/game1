#!/usr/bin/env bash
# v0.9.19（运维）：本机自检——容器重建后恢复 cron 进程与条目，并确认每日备份拉取在跑
#
# 背景：本机是容器（PID 1 = dumb-init，没有 systemd）。容器重建后：
#   - cron 进程不会自启（service cron status → not running）
#   - crontab 存在 /var/spool 里，不在持久卷，一起丢失（crontab -l → no crontab）
#   - 结果是「每天 13:00 拉备份」静默停摆，直到有人发现
#
# 本脚本做六件事，全部幂等：
#   1) cron 进程不在 → sudo -n service cron start
#   2) crontab 缺条目 → 重写（先删同名旧条目再追加，不堆叠）
#   3) 守护进程不在或 pid 文件与实际进程不一致 → 调 ensure-watchdog.sh 恢复/修正
#      游戏侧 monitor/keepalive 守护不在 → 调 ensure-live-monitor.sh 恢复（v0.9.143）
#      （不依赖 uptime：2026-11-29 05:31–05:33 实测过「uptime 没变但进程与 crontab 被平台清掉」）
#   4) last_pull.txt 超过 26 小时（或不存在）→ 立即补拉一次；
#      否则只要当天过了 14 点还没拉过，也补拉一次（v0.9.142，容器重建常把 13:00 的 cron 打掉）
#   5) 任一步失败 → 写日志 + Bark 告警（6 小时限流，避免刷屏）
#   6) 恢复演练超 90 天未记录 → 写 DRILL + Bark 提醒（7 天冷却），不算失败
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
DRILL_STATE=$LOG_DIR/last_drill.txt      # 最近一次恢复演练（首行 ISO 时间 + 备注）
DRILL_ALERT=$LOG_DIR/.drill-alert-at     # 演练提醒冷却，避免每 2 分钟推一次
DRILL_DAYS=90                            # 季度 = 90 天（滚动，不按自然季度）
DRILL_ALERT_COOLDOWN=604800              # 7 天

QUIET=0
[ "${1:-}" = "--quiet" ] && QUIET=1
mkdir -p "$LOG_DIR"

# 日志超过 200KB 轮转一份
if [ -f "$LOG" ] && [ "$(stat -c %s "$LOG" 2>/dev/null || echo 0)" -gt 204800 ]; then
  mv -f "$LOG" "$LOG.1"
fi

# v0.9.147：容器重建后多个容器会同时写同一份 selfheal.log，
# 只看到 "DONE ok" 无法判断是本机还是 lease owner 写的；日志统一带短主机名。
HOST_TAG=$(hostname -s 2>/dev/null | sed 's/-sandbox$//' | awk -F- '{print $NF}' || true)
[ -n "${HOST_TAG:-}" ] || HOST_TAG=unknown
log(){ echo "$(date '+%Y-%m-%d %H:%M:%S %z') [$HOST_TAG] $*" >> "$LOG"; }
# 守护每 120 秒跑一轮，全 OK 时只落一行汇总，避免日志被噪声灌满
logv(){ [ "$QUIET" = 1 ] || log "$@"; }
say(){ [ "$QUIET" = 1 ] || echo "$*"; }

# 单实例：watchdog 与人工调用撞车时，后到的直接退出
exec 9> "$LOCK"
# 用非阻塞锁：/home/user 是 FUSE 持久卷，flock 的等待模式（-w）在这个文件系统上会卡在
# fuse_setlk（实测 D 状态 5 分钟不返回），只能用 -n。
if ! flock -n 9; then
  # 有别的自检在跑（正常）；但如果长期这样，说明锁 fd 被继承了，日志里要能看见
  log "WARN 锁被占用（另一个自检在跑），本次跳过"
  say "另一个自检正在进行，跳过本次"
  exit 0
fi

# 心跳基准：必须在写本轮任何日志之前取，否则会读到刚刚写的行，永远"新鲜"
PREV_DONE_TS=0
if [ -s "$LOG" ]; then
  PD=$(grep -F ' DONE ' "$LOG" | tail -n 1 | awk '{print $1" "$2}')
  PREV_DONE_TS=$(date -d "$PD" +%s 2>/dev/null || echo 0)
fi
NOW_S=$(date +%s)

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

# ---------- 3) 守护存活（不依赖 uptime） ----------
# 平台清理非持久层时，cron、crontab、watchdog 会一起消失，但容器 uptime 可能不变；
# 所以每轮都查两件事：真实 watchdog 进程在不在、pid 文件与真实进程是否一致。
PIDF=/tmp/neon-heart-cron-watchdog.pid   # 放 /tmp：/home/user 是 FUSE 卷，元数据会回滚出旧值（实测 pid 反复变回已退出进程的 4218）
WDIR=$PROJECT/deploy/backup
real_watchdog_pid(){
  # 按 argv 位置精确匹配，避免调用方命令行里出现脚本路径时误判
  # 用 pgrep 锚定整条命令行：ps+awk 在管道快照里会把瞬态的 awk 自己匹配进来（实测 other=瞬态pid、cmdline 为空）
  # ps+awk 必须同时排除「自己」和「自己的子进程」：命令替换/管道会 fork 出同 cmdline 的子 shell，
  # 只比 argv 会把它们误认成「另一个守护」（实测 other=瞬态pid、cmdline 为空）
  ps -eo pid=,ppid=,args= 2>/dev/null | awk -v me="$$" -v s="$WDIR/cron-watchdog.sh" '$1 != me && $2 != me && $3 == "bash" && $4 == s {print $1; exit}'

}
REAL_PID=$(real_watchdog_pid)
FILE_PID=$(cat "$PIDF" 2>/dev/null | tr -d '[:space:]' || true)
if [ -z "$REAL_PID" ]; then
  log "MISS 守护进程不在（pid 文件 ${FILE_PID:-无}），调 ensure-watchdog.sh 拉起"
  bash "$WDIR/ensure-watchdog.sh" 9>&- >/dev/null 2>&1
  sleep 0.6
  REAL_PID=$(real_watchdog_pid)
  if [ -n "$REAL_PID" ]; then
    echo "$REAL_PID" > "$PIDF"
    recovered "守护已重新拉起（pid $REAL_PID）"
  else
    failed "守护拉起失败"
  fi
elif [ "$FILE_PID" != "$REAL_PID" ]; then
  # 进程在但 pid 文件写错（setsid 后 $! 曾经踩过这个坑）：修正文件即可，不重启
  echo "$REAL_PID" > "$PIDF"
  recovered "守护在跑但 pid 文件不一致（文件 ${FILE_PID:-空} → 实际 $REAL_PID），已修正"
else
  logv "OK 守护在跑（pid $REAL_PID）"
fi

# ---------- 3b) 游戏监控/保活守护 ----------
# 容器重建会把 /opt/gem/supervisord 下的配置一起清掉（2026-12-12 17:53 实测 monitor 与 selfheal 服务消失），
# 结果是 Instabox keepalive 与 max-run 重置没人做，免费箱跑到 480 分钟会进 5–135 分钟冷却。
# 备份自检比游戏 monitor 更容易被 shell 钩子触发，所以这里顺带把它拉回来（幂等，已在跑就跳过）。
if pgrep -f 'ensure-live-monitor.sh --daemon' >/dev/null 2>&1; then
  logv "OK 游戏监控守护在运行"
else
  log "MISS 游戏监控守护不在（supervisor 配置可能被重建清掉），尝试恢复"
  bash "$PROJECT/scripts/ensure-live-monitor.sh" --quiet >/dev/null 2>&1 || true
  if pgrep -f 'ensure-live-monitor.sh --daemon' >/dev/null 2>&1; then
    recovered "游戏监控守护已恢复"
  else
    failed "游戏监控守护恢复失败"
  fi
fi

# ---------- 4) 自检心跳（进程在但循环卡死也要能发现） ----------
# pid 一致只证明进程活着，不证明它还在跑循环（实测见过 watchdog 卡在 wait、pid 却正常）。
# 心跳 = selfheal.log 最后一行的时刻；超过 6 分钟没有新行，判「循环停了」，连进程组一起重启。
if [ "$PREV_DONE_TS" -gt 0 ]; then
  IDLE=$(( NOW_S - PREV_DONE_TS ))
  if [ "$IDLE" -gt 360 ]; then
    # 守护如果刚被上一段拉起（<60 秒），心跳还没来得及刷新，别立刻再重启一次
    STARTED=$(ps -o etimes= -p "${REAL_PID:-0}" 2>/dev/null | tr -d ' ')
    if [ -n "$STARTED" ] && [ "$STARTED" -lt 60 ]; then
      logv "OK 心跳过期但守护刚启动 ${STARTED}s，视为已恢复"
    else
    log "MISS 自检心跳停了 $((IDLE / 60)) 分钟（守护在但循环没跑），重启守护"
    if [ -n "${REAL_PID:-}" ]; then
      kill "$REAL_PID" 2>/dev/null
      sleep 1
      kill -9 -- "-$REAL_PID" 2>/dev/null || kill -9 "$REAL_PID" 2>/dev/null
    fi
    bash "$WDIR/ensure-watchdog.sh" 9>&- >/dev/null 2>&1
    sleep 0.8
    NEW_PID=$(real_watchdog_pid)
    if [ -n "$NEW_PID" ]; then
      echo "$NEW_PID" > "$PIDF"
      recovered "守护心跳已恢复（重启为 pid $NEW_PID）"
      REAL_PID=$NEW_PID
    else
      failed "守护心跳恢复失败"
    fi
    fi
  else
    logv "OK 自检心跳（上一轮 $((IDLE / 60)) 分钟前）"
  fi
fi

# ---------- 5) 拉取新鲜度 ----------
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
else
  # v0.9.142：26 小时阈值之外的「当天漏拉」兜底。
  # 容器重建频繁，13:00 的 cron 可能整天没跑；这里按本地日期判断，过 14 点还没拉就补一次。
  # 只在 STALE=0 时检查，避免与上面的补拉重复；失败有 30 分钟冷却，不会每 2 分钟连跑。
  CATCHUP_OUT=$(bash "$PROJECT/deploy/backup/daily-catchup.sh" 2>&1); CATCHUP_RC=$?
  case "$CATCHUP_OUT" in
    PULLED*) recovered "每日补拉完成（$TS → 新）" ;;
    WOULD_PULL*) log "CATCHUP $CATCHUP_OUT" ;;
    FAILED*) failed "每日补拉失败（详见 pull.log）" ;;
  esac
fi

# ---------- 6) 恢复演练到期（季度提醒，不阻塞自检） ----------
# 演练本身是手工两层流程（见 deploy/backup/README.md 与 2026-11-29 02:07 的演练报告），
# 这里只负责「超 90 天没记录完成」时提醒一次：写 DRILL 日志 + Bark（7 天冷却），不算失败。
DRILL_OK=1
if [ -s "$DRILL_STATE" ]; then
  DRILL_TS=$(head -n 1 "$DRILL_STATE" | cut -d' ' -f1)
  if DRILL_S=$(date -d "$DRILL_TS" +%s 2>/dev/null); then
    DRILL_AGE=$(( $(date +%s) - DRILL_S ))
    if [ "$DRILL_AGE" -le $((DRILL_DAYS * 86400)) ]; then
      DRILL_OK=0
      logv "OK 恢复演练（上次 ${DRILL_TS}，$((DRILL_AGE / 86400)) 天前）"
    else
      log "DRILL 恢复演练已超期 $((DRILL_AGE / 86400)) 天（应每季度一次，上次 ${DRILL_TS}）"
    fi
  else
    log "DRILL last_drill.txt 时间戳无法解析：$DRILL_TS"
  fi
else
  log "DRILL 还没有恢复演练记录（应每季度一次，先在 deploy/backup/README.md 按流程做一次）"
fi
if [ "$DRILL_OK" = 1 ]; then
  DNOW=$(date +%s); DLAST=0
  [ -f "$DRILL_ALERT" ] && DLAST=$(cat "$DRILL_ALERT" 2>/dev/null || echo 0)
  case "$DLAST" in ''|*[!0-9]*) DLAST=0 ;; esac
  if [ $((DNOW - DLAST)) -lt "$DRILL_ALERT_COOLDOWN" ]; then
    log "DRILL 提醒跳过（距上次提醒不足 7 天）"
  elif [ ! -s "$NOTIFY" ]; then
    log "DRILL 提醒跳过（未配置 $NOTIFY）"
  else
    URL=$(head -n 1 "$NOTIFY" | tr -d '[:space:]')
    if curl -fsS -m 12 -X POST "$URL" -H 'Content-Type: application/json' \
        -d '{"title":"霓虹心事·恢复演练到期","body":"距上次恢复演练已超 90 天，请按 deploy/backup/README.md 的流程安排一次（层一临时实例 + 层二切换回滚）","group":"neon-heart","level":"active"}' >/dev/null 2>&1; then
      echo "$DNOW" > "$DRILL_ALERT"
      log "DRILL 已推送 Bark 提醒"
    else
      log "DRILL Bark 推送失败"
    fi
  fi
fi

# ---------- 7) 汇总与告警 ----------
if [ "$FAILS" -eq 0 ]; then
  # quiet 模式（守护调用）只留一行；手动调用保留逐项明细
  if [ "$QUIET" = 1 ]; then
    log "DONE ok（cron/条目/守护/心跳/新鲜度/演练周期全部正常）"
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
