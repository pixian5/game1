#!/usr/bin/env bash
# ===== 持续监控自愈演练 =====
# 在生产 supervisor 上验证三条：
#   1. 监控被人为 stop 后，ensure 能重新拉起；
#   2. /opt/gem/supervisord/neon-heart-live-monitor.conf 丢失后，ensure 能补回并启动；
#   3. 配置和进程都正常时，ensure 幂等，不重启正在跑的监控。
#
# 演练期间会临时停掉 selfheal 守护，避免它和测试抢着拉起监控；
# 退出时无论成功失败都会恢复 selfheal 和监控。
#
# 用法：npm run test:monitor-selfheal
set -euo pipefail
LC_ALL=C

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SUPERVISORD_CONF="/opt/gem/supervisord.conf"
SUPERVISORD_DIR="/opt/gem/supervisord"
MON_CONF="$SUPERVISORD_DIR/neon-heart-live-monitor.conf"
MON_SRC="$ROOT/deploy/supervisor/neon-heart-live-monitor.conf"
MON_SERVICE="neon-heart-live-monitor"
SELF_SERVICE="neon-heart-monitor-selfheal"
STAMP="$(date +%Y%m%d-%H%M%S)"
DRILL="$ROOT/.runtime/monitor/selfheal-drill/$STAMP"
RESULT="$DRILL/result.txt"
PAUSE="$ROOT/.runtime/monitor/selfheal.disabled"
PAUSE_WAS=0
[ -e "$PAUSE" ] && PAUSE_WAS=1

mkdir -p "$DRILL"

if [ ! -f "$SUPERVISORD_CONF" ]; then
  echo "SELFHEAL DRILL | SKIP | 不是 AIO supervisor 环境"
  exit 0
fi
if [ ! -f "$MON_SRC" ]; then
  echo "SELFHEAL DRILL | FAIL | 缺少模板 $MON_SRC" >&2
  exit 1
fi

if [ "$(id -u)" -eq 0 ]; then
  SUDO=()
else
  SUDO=(sudo -n)
fi

status_of() {
  "${SUDO[@]}" supervisorctl -c "$SUPERVISORD_CONF" status "$1" 2>&1 || true
}

fail() {
  echo "SELFHEAL DRILL | FAIL | $* | evidence $DRILL" >&2
  exit 1
}

cleanup() {
  # 测试期间用暂停标记隔离 .bashrc 钩子；退出时先清标记，再恢复守护。
  if [ "$PAUSE_WAS" -eq 0 ]; then
    rm -f "$PAUSE"
  else
    : > "$PAUSE"
  fi
  local i
  for i in 1 2 3 4 5; do
    bash "$ROOT/scripts/ensure-live-monitor.sh" --quiet >/dev/null 2>&1 || true
    if status_of "$MON_SERVICE" | grep -q 'RUNNING' && status_of "$SELF_SERVICE" | grep -q 'RUNNING'; then
      return 0
    fi
    sleep 2
  done
}
trap cleanup EXIT

wait_running() {
  local service="$1" timeout="${2:-20}" i st
  for ((i=0; i<timeout*5; i++)); do
    st="$(status_of "$service")"
    if printf '%s' "$st" | grep -q 'RUNNING'; then
      printf '%s\n' "$st"
      return 0
    fi
    sleep 0.2
  done
  return 1
}

mon_pid() {
  status_of "$MON_SERVICE" | sed -n 's/.*pid \([0-9][0-9]*\).*/\1/p' | head -1
}

# 关掉 selfheal，并用暂停标记阻止 .bashrc 钩子并发 ensure；测试内部用 --force 绕过暂停。
: > "$PAUSE"
"${SUDO[@]}" supervisorctl -c "$SUPERVISORD_CONF" stop "$SELF_SERVICE" >/dev/null 2>&1 || true

bash "$ROOT/scripts/ensure-live-monitor.sh" --quiet --skip-selfheal --force
wait_running "$MON_SERVICE" >/dev/null || fail "初始 ensure 后监控未运行：$(status_of "$MON_SERVICE")"
INIT_PID="$(mon_pid)"
[ -n "$INIT_PID" ] || fail "拿不到初始 PID"

# 场景 1：人为 stop。
"${SUDO[@]}" supervisorctl -c "$SUPERVISORD_CONF" stop "$MON_SERVICE" >/dev/null 2>&1 || true
status_of "$MON_SERVICE" | grep -q 'STOPPED' || fail "stop 后状态不是 STOPPED：$(status_of "$MON_SERVICE")"
bash "$ROOT/scripts/ensure-live-monitor.sh" --quiet --skip-selfheal --force
STOP_FIXED="$(wait_running "$MON_SERVICE" 20)" || fail "stop 后 ensure 未拉起：$(status_of "$MON_SERVICE")"
STOP_PID="$(mon_pid)"
[ -n "$STOP_PID" ] && [ "$STOP_PID" != "$INIT_PID" ] || fail "stop 后 PID 未变化（$INIT_PID）"

# 场景 2：配置丢失（模拟 /opt/gem 被重置后 supervisor 不认识该 program）。
"${SUDO[@]}" rm -f "$MON_CONF"
"${SUDO[@]}" supervisorctl -c "$SUPERVISORD_CONF" reread >/dev/null 2>&1 || true
"${SUDO[@]}" supervisorctl -c "$SUPERVISORD_CONF" update >/dev/null 2>&1 || true
status_of "$MON_SERVICE" | grep -q 'no such process' || fail "删配置后 supervisor 仍认识该 program：$(status_of "$MON_SERVICE")"
[ ! -f "$MON_CONF" ] || fail "演练未能删除 $MON_CONF"

bash "$ROOT/scripts/ensure-live-monitor.sh" --quiet --skip-selfheal --force
[ -f "$MON_CONF" ] || fail "ensure 没有补回 $MON_CONF"
CONF_FIXED="$(wait_running "$MON_SERVICE" 20)" || fail "配置补回后监控未运行：$(status_of "$MON_SERVICE")"
CONF_PID="$(mon_pid)"
[ -n "$CONF_PID" ] || fail "配置补回后拿不到 PID"

# 场景 3：幂等。配置一致、进程 RUNNING 时，ensure 不应重启。
bash "$ROOT/scripts/ensure-live-monitor.sh" --quiet --skip-selfheal --force
IDEMPOTENT_PID="$(mon_pid)"
[ "$IDEMPOTENT_PID" = "$CONF_PID" ] || fail "幂等调用重启了监控（$CONF_PID -> $IDEMPOTENT_PID）"

{
  echo "SELFHEAL DRILL PASS $(date '+%F %T %z')"
  echo "initial: $INIT_PID"
  echo "after-stop: $STOP_PID"
  echo "after-config-loss: $CONF_PID"
  echo "idempotent: $IDEMPOTENT_PID"
  echo "stop-status: $STOP_FIXED"
  echo "conf-status: $CONF_FIXED"
} | tee "$RESULT"

echo "SELFHEAL DRILL | PASS | stop->$STOP_PID | conf-loss->$CONF_PID | idempotent $IDEMPOTENT_PID | evidence $DRILL"
