#!/usr/bin/env bash
# ===== 持续监控（LIVE MONITOR）=====
# 每 N 秒对正式站做一次完整探活：首页/VERSION/入口主包/CSS + /api/health。
# 连续 3 次失败发 Bark 告警；恢复后再发一次恢复通知。
# 盯版：线上版本切换时自动进入 30 分钟高频盯守（30s×60），结束发汇总；
#       本地 VERSION 已升、线上还没升时进入 pending 宽限，不误报故障。
# 只读线上，不发布、不回滚、不写站点；日志/状态固定写 .runtime/monitor/。
#
# 用法：
#   scripts/live-monitor.sh --version 0.9.93 --interval 300
#   scripts/live-monitor.sh --version 0.9.93 --interval 300 --once
#   scripts/live-monitor.sh --version 0.9.93 --no-wake
#
# 参数：
#   --base <url>       目标站，默认正式 Instabox
#   --version <v>      目标版本，默认读本地 VERSION
#   --interval <sec>   检查间隔，默认 300 秒；建议 300，兼做 Instabox 保活
#   --state-dir <dir>  运行态目录，默认 .runtime/monitor/<version>-<时间>
#   --once             只检查一次，用于自测
#   --no-wake          连续失败时不调用 Instabox 唤醒器
#   --no-version-watch 关闭版本切换后的 30 分钟高频盯版
#   --help
set -uo pipefail
LC_ALL=C

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT" || exit 1

BASE="${MONITOR_BASE:-}"
VERSION="$(tr -d '[:space:]' < "$ROOT/VERSION" 2>/dev/null || true)"
INTERVAL=300
ONCE=0
WAKE=1
# 盯版：线上版本切换后，临时改用更短间隔跑一段时间，再回到常驻间隔。
VERSION_WATCH=1
VERSION_WATCH_SECONDS="${MONITOR_VERSION_WATCH_SECONDS:-1800}"
VERSION_WATCH_INTERVAL="${MONITOR_VERSION_WATCH_INTERVAL:-30}"
PENDING_GRACE="${MONITOR_PENDING_GRACE:-900}"
# 未显式 --version 时，每轮重读仓库 VERSION：新版本发布后不用重启监控。
VERSION_PINNED=0
STATE_DIR=""
BARK_URL="${BARK_URL:-}"
WAKE_HELPER="$ROOT/.runtime/bin/instabox-wake.mjs"
STARTED="$(date '+%F %T %z')"

usage() {
  sed -n '8,22p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'
}

while [ $# -gt 0 ]; do
  case "$1" in
    --base) BASE="${2:-}"; shift 2 ;;
    --base=*) BASE="${1#*=}"; shift ;;
    --version) VERSION="${2:-}"; VERSION_PINNED=1; shift 2 ;;
    --version=*) VERSION="${1#*=}"; VERSION_PINNED=1; shift ;;
    --interval) INTERVAL="${2:-}"; shift 2 ;;
    --interval=*) INTERVAL="${1#*=}"; shift ;;
    --state-dir) STATE_DIR="${2:-}"; shift 2 ;;
    --state-dir=*) STATE_DIR="${1#*=}"; shift ;;
    --once) ONCE=1; shift ;;
    --no-wake) WAKE=0; shift ;;
    --no-version-watch) VERSION_WATCH=0; shift ;;
    --help|-h) usage; exit 0 ;;
    *) echo "未知参数：$1" >&2; usage >&2; exit 64 ;;
  esac
done

# 未显式指定时，从站点唯一配置解析（SITE_ORIGIN 环境变量 > site.config.json），不再写死 8081。
if [ -z "$BASE" ]; then
  if ! BASE="$(node "$ROOT/tools/site-origin.mjs" 2>/dev/null)" || [ -z "$BASE" ]; then
    echo "无法解析站点地址：请用 --base/MONITOR_BASE 指定，或检查 site.config.json" >&2
    exit 64
  fi
fi

if ! [[ "$VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
  echo "版本号非法：$VERSION" >&2
  exit 64
fi
MIN_INTERVAL=30
# 恢复演练用 1 秒间隔；生产默认仍强制 >=30 秒。
[ "${MONITOR_TEST_FAST:-0}" = "1" ] && MIN_INTERVAL=1
if ! [[ "$INTERVAL" =~ ^[0-9]+$ ]] || [ "$INTERVAL" -lt "$MIN_INTERVAL" ]; then
  echo "--interval 必须是 >=${MIN_INTERVAL} 的整数秒" >&2
  exit 64
fi
if ! [[ "$VERSION_WATCH_SECONDS" =~ ^[0-9]+$ ]] || [ "$VERSION_WATCH_SECONDS" -lt 1 ]; then
  echo "MONITOR_VERSION_WATCH_SECONDS 必须是正整数" >&2
  exit 64
fi
if ! [[ "$VERSION_WATCH_INTERVAL" =~ ^[0-9]+$ ]] || [ "$VERSION_WATCH_INTERVAL" -lt "$MIN_INTERVAL" ]; then
  echo "MONITOR_VERSION_WATCH_INTERVAL 必须是 >=${MIN_INTERVAL} 的整数秒" >&2
  exit 64
fi
if ! [[ "$PENDING_GRACE" =~ ^[0-9]+$ ]] || [ "$PENDING_GRACE" -lt 1 ]; then
  echo "MONITOR_PENDING_GRACE 必须是正整数" >&2
  exit 64
fi

# 本地告警配置（BARK_URL 等）放 .runtime，不进仓库。
if [ -z "$BARK_URL" ] && [ -f "$ROOT/.runtime/monitor.env" ]; then
  # shellcheck disable=SC1091
  . "$ROOT/.runtime/monitor.env"
fi

# 跨容器租约：多个 AIO 容器共享 /home/user，但 PID namespace 独立，flock 看不见对方。
# 先拿租约，拿到后才允许建运行目录；非 owner 常驻等待，不产生 state 目录。
LEASE_RUNTIME="${MONITOR_LEASE_RUNTIME:-$ROOT/.runtime/monitor}"
LEASE_TTL="${MONITOR_LEASE_TTL:-90}"
LEASE_HEARTBEAT_INTERVAL="${MONITOR_LEASE_HEARTBEAT:-15}"
LEASE_WAIT_INTERVAL="${MONITOR_LEASE_WAIT:-15}"
LEASE_LIB="$ROOT/scripts/live-monitor-lease.sh"
if [ ! -f "$LEASE_LIB" ]; then
  echo "缺少租约库：$LEASE_LIB" >&2
  exit 64
fi
# shellcheck disable=SC1091
. "$LEASE_LIB"
lease_init

if ! lease_claim; then
  if [ "$ONCE" -eq 1 ]; then
    lease_log "LEASE BUSY | once | owner $(lease_owner)"
    exit 0
  fi
  lease_wait_for_claim
fi

LEASE_HEARTBEAT_PID=""
( lease_heartbeat_loop "$$" ) 9>&- >/dev/null 2>&1 &
LEASE_HEARTBEAT_PID=$!
trap 'lease_cleanup' EXIT INT TERM

# 本地锁只防同容器重入；跨容器由上面的租约负责。
# 不能用共享 live-monitor.lock：FUSE flock 跨容器可见，会挡住合法 takeover。
# 测试仍可用 MONITOR_LOCK 指向独立锁。
LOCK="${MONITOR_LOCK:-$ROOT/.runtime/monitor/live-monitor.$(lease_safe_id "${LEASE_CONTAINER_ID}").lock}"
mkdir -p "$(dirname "$LOCK")"

# 同容器单实例：同一台机器只允许一个持续监控。
exec 9>"$LOCK"
if ! flock -n 9; then
  echo "ALREADY RUNNING | lock $LOCK" >&2
  lease_cleanup
  exit 0
fi

BASE="${BASE%/}/"
STAMP="$(date +%Y%m%d-%H%M%S)"
STATE_DIR="${STATE_DIR:-$ROOT/.runtime/monitor/$VERSION-$STAMP}"
mkdir -p "$STATE_DIR" "$ROOT/.runtime/monitor"
# --state-dir 可能是相对路径；current 符号链接必须指向绝对路径，否则解析会套一层。
STATE_DIR="$(cd "$STATE_DIR" && pwd)"
LOG="$STATE_DIR/live-monitor.log"
PID_FILE="$STATE_DIR/monitor.pid"
STATUS="$STATE_DIR/status"

# 长跑时所有输出进持久日志；--once 也写日志，测试后 tail 查看。
exec >> "$LOG" 2>&1

echo $$ > "$PID_FILE"
ln -sfn "$STATE_DIR" "$ROOT/.runtime/monitor/current"

log() { printf '%s | %s\n' "$(date '+%F %T %z')" "$*"; }

# 运行目录轮转：只保留最近 MONITOR_KEEP_RUNS 个（默认 30）。
# 轮转脚本自己保护 current/running/新目录和演练证据；失败不阻塞监控。
PRUNE_SCRIPT="$ROOT/scripts/prune-live-monitor-runs.sh"
if [ -f "$PRUNE_SCRIPT" ]; then
  PRUNE_KEEP="${MONITOR_KEEP_RUNS:-30}"
  if ! bash "$PRUNE_SCRIPT" --apply --quiet --keep "$PRUNE_KEEP" >> "$LOG" 2>&1; then
    log "PRUNE | 运行目录轮转失败，保留现有目录 | keep $PRUNE_KEEP"
  fi
fi

CHECKS=0
PASSES=0
FAILS=0
PENDING=0
STREAK=0
ALERT_ACTIVE=0
LAST_RESULT=none
LAST_DETAIL=""
STATE_LABEL="running"
[ "$ONCE" -eq 1 ] && STATE_LABEL="once"

# 盯版状态：expected=VERSION（仓库目标），live=线上 /VERSION。
LIVE_VERSION=""
LAST_LIVE_VERSION=""
VERSION_STATE=unknown
LAST_VERSION_STATE=""
PENDING_SINCE=0
VERSION_WATCH_UNTIL=0
VERSION_WATCH_TOTAL=0
VERSION_WATCH_PASS=0
VERSION_WATCH_FAIL=0
ACTIVE_INTERVAL="$INTERVAL"
VERSIONS_LOG="$STATE_DIR/versions.log"

mode_label() {
  if [ "$ONCE" -eq 1 ]; then echo once
  elif [ "$VERSION_WATCH_UNTIL" -gt 0 ]; then echo version-watch
  else echo steady
  fi
}

update_status() {
  local state="$STATE_LABEL"
  printf '%s | pid %s | interval %ss | version %s | live %s | vstate %s | mode %s | checks %s | pass %s | fail %s | pending %s | streak %s | alert %s | last %s | started %s | updated %s | owner %s\n' \
    "$state" "$$" "$ACTIVE_INTERVAL" "$VERSION" "${LIVE_VERSION:-unknown}" "$VERSION_STATE" "$(mode_label)" "$CHECKS" "$PASSES" "$FAILS" "$PENDING" "$STREAK" "$ALERT_ACTIVE" "$LAST_RESULT" "$STARTED" "$(date '+%F %T %z')" "$LEASE_OWNER_ID" > "$STATUS"
}

version_event() {
  printf '%s | expected %s | live %s | state %s | %s\n' \
    "$(date '+%F %T %z')" "$VERSION" "${LIVE_VERSION:-unknown}" "$VERSION_STATE" "$*" >> "$VERSIONS_LOG"
}

start_version_watch() {
  local from="$1" to="$2"
  if [ "$VERSION_WATCH" -ne 1 ]; then
    log "VERSION WATCH SKIP | $from -> $to | 已用 --no-version-watch 关闭"
    return
  fi
  VERSION_WATCH_UNTIL=$(( $(date +%s) + VERSION_WATCH_SECONDS ))
  VERSION_WATCH_TOTAL=0
  VERSION_WATCH_PASS=0
  VERSION_WATCH_FAIL=0
  ACTIVE_INTERVAL="$VERSION_WATCH_INTERVAL"
  if [ "$VERSION_WATCH_SECONDS" -ge 60 ]; then
    DURATION_LABEL="$((VERSION_WATCH_SECONDS / 60)) 分钟"
  else
    DURATION_LABEL="${VERSION_WATCH_SECONDS} 秒"
  fi
  log "VERSION WATCH START | $from -> $to | interval ${VERSION_WATCH_INTERVAL}s | duration ${VERSION_WATCH_SECONDS}s"
  version_event "VERSION WATCH START | $from -> $to"
  send_alert "霓虹心事 ${to} 版本切换" "线上 ${from} → ${to}；开始 ${DURATION_LABEL}盯版（${VERSION_WATCH_INTERVAL}s 一次）；日志 ${LOG}"
}

end_version_watch() {
  local reason="${1:-timeout}"
  [ "$VERSION_WATCH_UNTIL" -gt 0 ] || return 0
  log "VERSION WATCH END | reason $reason | version $VERSION | checks $VERSION_WATCH_TOTAL | pass $VERSION_WATCH_PASS | fail $VERSION_WATCH_FAIL"
  version_event "VERSION WATCH END | reason $reason | checks $VERSION_WATCH_TOTAL | pass $VERSION_WATCH_PASS | fail $VERSION_WATCH_FAIL"
  if [ "$VERSION_WATCH_TOTAL" -gt 0 ]; then
    send_alert "霓虹心事 ${VERSION} 盯版结束" "checks ${VERSION_WATCH_TOTAL}；pass ${VERSION_WATCH_PASS}；fail ${VERSION_WATCH_FAIL}；原因 ${reason}"
  fi
  VERSION_WATCH_UNTIL=0
  ACTIVE_INTERVAL="$INTERVAL"
}

send_alert() {
  local title="$1" body="$2"
  if [ -n "${BARK_URL:-}" ]; then
    if curl -fsS --max-time 10 -G "$BARK_URL" 9>&- \
      --data-urlencode "title=$title" \
      --data-urlencode "body=$body" \
      --data-urlencode "group=neon-heart" >/dev/null 2>&1; then
      log "ALERT SENT | $title"
    else
      log "ALERT FAIL | $title | Bark 请求失败"
    fi
  else
    log "ALERT | $title | $body | BARK_URL 未配置，只写日志"
  fi
}

cleanup() {
  end_version_watch stop
  LAST_RESULT="stopped"
  STATE_LABEL="stopped"
  update_status
  log "LIVE MONITOR STOP | checks $CHECKS | pass $PASSES | fail $FAILS | pending $PENDING"
  lease_cleanup
}
trap cleanup EXIT
trap 'exit 0' INT TERM

log "LIVE MONITOR START | base $BASE | version $VERSION | interval ${INTERVAL}s | once $ONCE | wake $WAKE | version-watch $VERSION_WATCH"
update_status

is_version() {
  [[ "$1" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]
}

version_lt() {
  [ "$1" != "$2" ] && [ "$(printf '%s\n%s\n' "$1" "$2" | sort -V | tail -n 1)" = "$2" ]
}

while :; do
  # 租约丢失（别的容器 takeover）后立即退出，避免两个实例同时检查。
  if ! lease_is_owner; then
    log "LEASE LOST | owner ${LEASE_OWNER_ID} | current $(lease_owner) | stop"
    exit 1
  fi

  # 到点先收盯版，避免 duration 被单次检查拖长。
  if [ "$VERSION_WATCH_UNTIL" -gt 0 ] && [ "$(date +%s)" -ge "$VERSION_WATCH_UNTIL" ]; then
    end_version_watch timeout
    update_status
  fi

  # 自动模式跟随本地 VERSION；发布新版本后下一轮自动改用新版本。
  if [ "$VERSION_PINNED" -eq 0 ]; then
    FILE_VERSION="$(tr -d '[:space:]' < "$ROOT/VERSION" 2>/dev/null || true)"
    if [ -n "$FILE_VERSION" ] && [ "$FILE_VERSION" != "$VERSION" ]; then
      log "VERSION RELOAD | $VERSION -> $FILE_VERSION"
      version_event "EXPECTED RELOAD | $VERSION -> $FILE_VERSION"
      VERSION="$FILE_VERSION"
      # 目标版本变了，待上线宽限从新一轮重新计时。
      PENDING_SINCE=0
      LAST_VERSION_STATE=""
      update_status
    fi
  fi

  CHECKS=$((CHECKS + 1))

  # 复用发后监控的单次检查，保证首页/VERSION/入口/CSS 口径一致。
  # 子进程不要继承锁 fd 9：主进程被 kill 后，残留检查进程不能继续占着 flock。
  OUT="$(exec 9>&-; bash "$ROOT/scripts/post-release-watch.sh" --base "$BASE" --version "$VERSION" --interval 0 --checks 1 2>&1)"
  RC=$?
  RESULT="$(printf '%s\n' "$OUT" | grep -oE 'result=(PASS|FAIL)' | tail -n 1 | cut -d= -f2)"
  DETAIL="$(printf '%s\n' "$OUT" | grep -E '^\[[0-9]{3}/[0-9]{3}\]' | tail -n 1)"
  [ -n "$DETAIL" ] || DETAIL="no-check-line rc=$RC"
  LIVE_VERSION="$(printf '%s\n' "$OUT" | sed -n 's/.*version=\([^/ ]*\)\/.*/\1/p' | tail -n 1)"
  case "$LIVE_VERSION" in ''|none|unknown) LIVE_VERSION=unknown ;; esac

  # 三态：in-sync=线上等于目标；pending=线上落后（发布窗口）；drift=线上领先/错版。
  VERSION_STATE=unknown
  if is_version "$LIVE_VERSION"; then
    if [ "$LIVE_VERSION" = "$VERSION" ]; then
      VERSION_STATE=in-sync
    elif version_lt "$LIVE_VERSION" "$VERSION"; then
      VERSION_STATE=pending
    else
      VERSION_STATE=drift
    fi
  fi

  if [ "$VERSION_STATE" = "pending" ]; then
    [ "$PENDING_SINCE" -gt 0 ] || PENDING_SINCE="$(date +%s)"
  else
    PENDING_SINCE=0
  fi

  if [ "$VERSION_STATE" != "$LAST_VERSION_STATE" ]; then
    log "VERSION STATE | ${LAST_VERSION_STATE:-init} -> $VERSION_STATE | expected $VERSION | live $LIVE_VERSION"
    version_event "STATE CHANGE | ${LAST_VERSION_STATE:-init} -> $VERSION_STATE"
    LAST_VERSION_STATE="$VERSION_STATE"
  fi

  # 线上版本切换成目标版本：进入 30 分钟高频盯版。
  if [ "$VERSION_STATE" = "in-sync" ] && [ "$VERSION_WATCH_UNTIL" -eq 0 ] \
    && is_version "$LAST_LIVE_VERSION" && [ "$LAST_LIVE_VERSION" != "$VERSION" ]; then
    start_version_watch "$LAST_LIVE_VERSION" "$VERSION"
  fi

  # 盯版过程中发生回滚/错版，立即收尾；短暂网络失败（unknown）不中止盯版。
  if [ "$VERSION_WATCH_UNTIL" -gt 0 ] && [ "$VERSION_STATE" != "in-sync" ] && [ "$VERSION_STATE" != "unknown" ]; then
    end_version_watch "version-changed"
  fi

  # 额外验 /api/health：页面能开不代表数据库/账号服务正常。
  HEALTH="$(exec 9>&-; curl -fsS --max-time 10 "${BASE}api/health" 2>/dev/null || true)"
  HEALTH_OK=0
  if printf '%s' "$HEALTH" | grep -Eq '"ok"[[:space:]]*:[[:space:]]*true' \
    && printf '%s' "$HEALTH" | grep -Eq '"database"[[:space:]]*:[[:space:]]*"ok"'; then
    HEALTH_OK=1
  fi
  HEALTH_LABEL="ok"
  [ "$HEALTH_OK" -eq 1 ] || HEALTH_LABEL="fail"

  PAGE_DETAIL_OK=0
  if printf '%s' "$DETAIL" | grep -q 'page=200' \
    && printf '%s' "$DETAIL" | grep -q 'main=200' \
    && printf '%s' "$DETAIL" | grep -q 'css=200'; then
    PAGE_DETAIL_OK=1
  fi

  CHECK_KIND=FAIL
  FAIL_REASON=""
  if [ "$RESULT" = "PASS" ] && [ "$RC" -eq 0 ] && [ "$HEALTH_OK" -eq 1 ]; then
    CHECK_KIND=PASS
  elif [ "$VERSION_STATE" = "pending" ] && [ "$PAGE_DETAIL_OK" -eq 1 ] && [ "$HEALTH_OK" -eq 1 ]; then
    # 本地已升版、线上还是旧版：页面/主包/CSS/health 都正常时给发布宽限，不按故障告警。
    if [ $(( $(date +%s) - PENDING_SINCE )) -lt "$PENDING_GRACE" ]; then
      CHECK_KIND=PENDING
    else
      FAIL_REASON="新版本 ${VERSION} 超过 ${PENDING_GRACE}s 未上线，线上仍 ${LIVE_VERSION}"
    fi
  elif [ "$VERSION_STATE" = "drift" ]; then
    FAIL_REASON="线上版本 ${LIVE_VERSION} 高于仓库目标 ${VERSION}"
  fi

  if [ "$CHECK_KIND" = "PASS" ]; then
    PASSES=$((PASSES + 1))
    STREAK=0
    LAST_RESULT=PASS
    if [ "$ALERT_ACTIVE" -eq 1 ]; then
      send_alert "霓虹心事 ${VERSION} 已恢复" "正式站连续检查恢复通过；${DETAIL}"
      ALERT_ACTIVE=0
    fi
  elif [ "$CHECK_KIND" = "PENDING" ]; then
    PENDING=$((PENDING + 1))
    STREAK=0
    LAST_RESULT=PENDING
    if [ "$ALERT_ACTIVE" -eq 1 ]; then
      send_alert "霓虹心事 ${VERSION} 已恢复（旧版在线）" "线上仍 ${LIVE_VERSION}，页面/health 正常，等待新版本上线；${DETAIL}"
      ALERT_ACTIVE=0
    fi
  else
    FAILS=$((FAILS + 1))
    STREAK=$((STREAK + 1))
    LAST_RESULT=FAIL

    # 连续失败先尝试唤醒 Instabox，避免免费箱冷却导致“假故障”。
    if [ "$STREAK" -ge 2 ] && [ "$WAKE" -eq 1 ] && [ -f "$WAKE_HELPER" ]; then
      WAKE_OUT="$(exec 9>&-; node "$WAKE_HELPER" 2>&1 || true)"
      log "WAKE TRY | $WAKE_OUT"
    fi

    if [ "$STREAK" -ge 3 ] && [ "$ALERT_ACTIVE" -eq 0 ]; then
      ALERT_BODY="正式站 ${BASE} 检查失败；${DETAIL}；health=${HEALTH_LABEL}"
      [ -n "$FAIL_REASON" ] && ALERT_BODY="${ALERT_BODY}；${FAIL_REASON}"
      send_alert "霓虹心事 ${VERSION} 连续 ${STREAK} 次失败" "${ALERT_BODY}；日志 ${LOG}"
      ALERT_ACTIVE=1
    fi
  fi

  # 盯版窗口内统计本次结果（PENDING 视为页面可用，但版本尚未切换）。
  if [ "$VERSION_WATCH_UNTIL" -gt 0 ]; then
    VERSION_WATCH_TOTAL=$((VERSION_WATCH_TOTAL + 1))
    if [ "$CHECK_KIND" = "FAIL" ]; then
      VERSION_WATCH_FAIL=$((VERSION_WATCH_FAIL + 1))
    else
      VERSION_WATCH_PASS=$((VERSION_WATCH_PASS + 1))
    fi
  fi

  LAST_DETAIL="$DETAIL"
  log "CHECK | ${DETAIL} | health=${HEALTH_LABEL} | live=${LIVE_VERSION} | vstate=${VERSION_STATE} | rc=$RC | streak=$STREAK | pass=$PASSES fail=$FAILS pending=$PENDING"
  update_status

  # 这一轮跑完刚好到点，收盯版并回到常驻间隔。
  if [ "$VERSION_WATCH_UNTIL" -gt 0 ] && [ "$(date +%s)" -ge "$VERSION_WATCH_UNTIL" ]; then
    end_version_watch timeout
    update_status
  fi

  LAST_LIVE_VERSION="$LIVE_VERSION"

  [ "$ONCE" -eq 1 ] && break
  # 用后台 sleep + wait，SIGTERM 才能立刻打断，不必等满常驻间隔。
  # 子进程关掉锁 fd 9，否则主进程退出后 sleep 仍持有 flock，阻塞下次启动。
  ( exec 9>&-; sleep "$ACTIVE_INTERVAL" ) &
  SLEEP_PID=$!
  wait "$SLEEP_PID"
done
