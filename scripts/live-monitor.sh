#!/usr/bin/env bash
# ===== 持续监控（LIVE MONITOR）=====
# 每 N 秒对正式站做一次完整探活：首页/VERSION/入口主包/CSS + /api/health。
# 连续 3 次失败发 Bark 告警；恢复后再发一次恢复通知。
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
#   --help
set -uo pipefail
LC_ALL=C

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT" || exit 1

BASE="${MONITOR_BASE:-https://8081-agqxoy6u363jxgfufg2onqxbm4.instabox.tech/}"
VERSION="$(tr -d '[:space:]' < "$ROOT/VERSION" 2>/dev/null || true)"
INTERVAL=300
ONCE=0
WAKE=1
# 未显式 --version 时，每轮重读仓库 VERSION：新版本发布后不用重启监控。
VERSION_PINNED=0
STATE_DIR=""
BARK_URL="${BARK_URL:-}"
WAKE_HELPER="$ROOT/.runtime/bin/instabox-wake.mjs"
STARTED="$(date '+%F %T %z')"

usage() {
  sed -n '6,21p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'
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
    --help|-h) usage; exit 0 ;;
    *) echo "未知参数：$1" >&2; usage >&2; exit 64 ;;
  esac
done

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

# 本地告警配置（BARK_URL 等）放 .runtime，不进仓库。
if [ -z "$BARK_URL" ] && [ -f "$ROOT/.runtime/monitor.env" ]; then
  # shellcheck disable=SC1091
  . "$ROOT/.runtime/monitor.env"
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
# 测试可用 MONITOR_LOCK 指向独立锁，避免和常驻监控抢同一把锁。
LOCK="${MONITOR_LOCK:-$ROOT/.runtime/monitor/live-monitor.lock}"

# 单实例：同一台机器只允许一个持续监控。
exec 9>"$LOCK"
if ! flock -n 9; then
  echo "ALREADY RUNNING | lock $LOCK" >&2
  exit 0
fi

# 长跑时所有输出进持久日志；--once 也写日志，测试后 tail 查看。
exec >> "$LOG" 2>&1

echo $$ > "$PID_FILE"
ln -sfn "$STATE_DIR" "$ROOT/.runtime/monitor/current"

log() { printf '%s | %s\n' "$(date '+%F %T %z')" "$*"; }

CHECKS=0
PASSES=0
FAILS=0
STREAK=0
ALERT_ACTIVE=0
LAST_RESULT=none
LAST_DETAIL=""
STATE_LABEL="running"
[ "$ONCE" -eq 1 ] && STATE_LABEL="once"

update_status() {
  local state="$STATE_LABEL"
  printf '%s | pid %s | interval %ss | version %s | checks %s | pass %s | fail %s | streak %s | alert %s | last %s | started %s | updated %s\n' \
    "$state" "$$" "$INTERVAL" "$VERSION" "$CHECKS" "$PASSES" "$FAILS" "$STREAK" "$ALERT_ACTIVE" "$LAST_RESULT" "$STARTED" "$(date '+%F %T %z')" > "$STATUS"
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
  LAST_RESULT="stopped"
  STATE_LABEL="stopped"
  update_status
  log "LIVE MONITOR STOP | checks $CHECKS | pass $PASSES | fail $FAILS"
}
trap cleanup EXIT
trap 'exit 0' INT TERM

log "LIVE MONITOR START | base $BASE | version $VERSION | interval ${INTERVAL}s | once $ONCE | wake $WAKE"
update_status

while :; do
  # 自动模式跟随本地 VERSION；发布新版本后下一轮自动改用新版本，避免误报。
  if [ "$VERSION_PINNED" -eq 0 ]; then
    FILE_VERSION="$(tr -d '[:space:]' < "$ROOT/VERSION" 2>/dev/null || true)"
    if [ -n "$FILE_VERSION" ] && [ "$FILE_VERSION" != "$VERSION" ]; then
      log "VERSION RELOAD | $VERSION -> $FILE_VERSION"
      VERSION="$FILE_VERSION"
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

  # 额外验 /api/health：页面能开不代表数据库/账号服务正常。
  HEALTH="$(exec 9>&-; curl -fsS --max-time 10 "${BASE}api/health" 2>/dev/null || true)"
  HEALTH_OK=0
  if printf '%s' "$HEALTH" | grep -Eq '"ok"[[:space:]]*:[[:space:]]*true' \
    && printf '%s' "$HEALTH" | grep -Eq '"database"[[:space:]]*:[[:space:]]*"ok"'; then
    HEALTH_OK=1
  fi
  HEALTH_LABEL="ok"
  [ "$HEALTH_OK" -eq 1 ] || HEALTH_LABEL="fail"

  if [ "$RESULT" = "PASS" ] && [ "$RC" -eq 0 ] && [ "$HEALTH_OK" -eq 1 ]; then
    PASSES=$((PASSES + 1))
    STREAK=0
    LAST_RESULT=PASS
    if [ "$ALERT_ACTIVE" -eq 1 ]; then
      send_alert "霓虹心事 ${VERSION} 已恢复" "正式站连续检查恢复通过；${DETAIL}"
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
      send_alert "霓虹心事 ${VERSION} 连续 ${STREAK} 次失败" "正式站 ${BASE} 检查失败；${DETAIL}；health=${HEALTH_LABEL}；日志 ${LOG}"
      ALERT_ACTIVE=1
    fi
  fi

  LAST_DETAIL="$DETAIL"
  log "CHECK | ${DETAIL} | health=${HEALTH_LABEL} | rc=$RC | streak=$STREAK | pass=$PASSES fail=$FAILS"
  update_status

  [ "$ONCE" -eq 1 ] && break
  # 用后台 sleep + wait，SIGTERM 才能立刻打断，不必等满 300 秒。
  # 子进程关掉锁 fd 9，否则主进程退出后 sleep 仍持有 flock，阻塞下次启动。
  ( exec 9>&-; sleep "$INTERVAL" ) &
  SLEEP_PID=$!
  wait "$SLEEP_PID"
done
