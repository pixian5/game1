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
RUNTIME="$ROOT/.runtime/monitor"
LEASE_DIR="$RUNTIME/live-monitor.lease"
LEASE_LOG="$RUNTIME/lease.log"
CURRENT_STATUS="$RUNTIME/current/status"
STAMP="$(date +%Y%m%d-%H%M%S)"
DRILL="$RUNTIME/selfheal-drill/$STAMP"
RESULT="$DRILL/result.txt"
PAUSE="$RUNTIME/selfheal.disabled"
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

# 当前租约 owner；共享目录可能暂时不存在，返回空字符串即可。
lease_owner_now() {
  [ -f "$LEASE_DIR/owner" ] && cat "$LEASE_DIR/owner" 2>/dev/null || true
}

# 从 current/status 取 owner 字段；status 缺失时返回空。
status_owner_now() {
  [ -f "$CURRENT_STATUS" ] || return 0
  awk '{for(i=1;i<=NF;i++) if($i=="owner"){print $(i+1); exit}}' "$CURRENT_STATUS" 2>/dev/null || true
}

# 运行目录以版本号开头；排除 stale-locks/selfheal-drill 等辅助目录。
count_run_dirs() {
  find "$RUNTIME" -maxdepth 1 -type d -name '[0-9]*' 2>/dev/null | wc -l | tr -d ' '
}

count_empty_run_dirs() {
  find "$RUNTIME" -maxdepth 1 -type d -name '[0-9]*' -empty 2>/dev/null | wc -l | tr -d ' '
}

# owner id 以当前容器 hostname 开头；用于区分“本容器是 owner”和“本容器 standby”。
owner_is_ours() {
  [ -n "${1:-}" ] || return 1
  case "$1" in
    *"$(hostname)"*) return 0 ;;
    *) return 1 ;;
  esac
}

# 恢复后的完整性断言：不抢租约、不覆盖 status、不新增空目录、不留暂停标记。
assert_after_restore() {
  local owner_after status_owner_after dirs_after empty_after mon_count self_count
  owner_after="$(lease_owner_now)"
  status_owner_after="$(status_owner_now)"
  dirs_after="$(count_run_dirs)"
  empty_after="$(count_empty_run_dirs)"
  mon_count="$(pgrep -f "$ROOT/scripts/[l]ive-monitor.sh" 2>/dev/null | wc -l | tr -d ' ')"
  self_count="$(pgrep -f "$ROOT/scripts/[e]nsure-live-monitor.sh --daemon" 2>/dev/null | wc -l | tr -d ' ')"

  [ "$mon_count" -eq 1 ] || fail "恢复后 live-monitor 进程数不是 1：$mon_count"
  [ "$self_count" -eq 1 ] || fail "恢复后 selfheal 进程数不是 1：$self_count"
  [ "$(mon_pid)" = "$CONF_PID" ] || fail "恢复后监控 PID 不是配置恢复后的 PID：$CONF_PID -> $(mon_pid)"

  if [ "$PAUSE_WAS" -eq 0 ] && [ -e "$PAUSE" ]; then
    fail "原无暂停标记，恢复后仍残留 $PAUSE"
  fi
  if [ "$PAUSE_WAS" -eq 1 ] && [ ! -e "$PAUSE" ]; then
    fail "原有暂停标记，恢复后被误删 $PAUSE"
  fi

  # status 和租约必须指向同一个 owner，避免旧实例继续写状态。
  if [ -n "$owner_after" ] && [ -n "$status_owner_after" ] && [ "$owner_after" != "$status_owner_after" ]; then
    fail "status owner 与租约 owner 不一致：$status_owner_after != $owner_after"
  fi

  # 只在测试前本容器是 standby 时，断言本次演练没有抢 owner、没有写状态、没有造空目录。
  if [ "$STANDBY_BEFORE" -eq 1 ]; then
    [ "$owner_after" = "$LEASE_OWNER_BEFORE" ] || fail "自愈演练改变了租约 owner：$LEASE_OWNER_BEFORE -> $owner_after"
    [ "$status_owner_after" = "$STATUS_OWNER_BEFORE" ] || fail "自愈演练覆盖了 current/status owner：$STATUS_OWNER_BEFORE -> $status_owner_after"
    [ "$dirs_after" -eq "$DIRS_BEFORE" ] || fail "备用监控新增了运行目录：$DIRS_BEFORE -> $dirs_after"
    [ "$empty_after" -eq "$EMPTY_BEFORE" ] || fail "备用监控新增了空运行目录：$EMPTY_BEFORE -> $empty_after"
    grep -q "\[$CONF_PID\].*LEASE WAIT" "$LEASE_LOG" 2>/dev/null || fail "备用监控未记录 LEASE WAIT（pid $CONF_PID）"
    ASSERTION_SUMMARY="procs ${mon_count}/${self_count} | dirs ${DIRS_BEFORE}->${dirs_after} | owner-keep | status-keep | lease-wait"
  else
    ASSERTION_SUMMARY="procs ${mon_count}/${self_count} | dirs ${DIRS_BEFORE}->${dirs_after} | owner-mode"
  fi
}

# 记录演练前基线；后面的断言用这份快照判断是否发生越权接管或状态覆盖。
LEASE_OWNER_BEFORE="$(lease_owner_now)"
STATUS_OWNER_BEFORE="$(status_owner_now)"
DIRS_BEFORE="$(count_run_dirs)"
EMPTY_BEFORE="$(count_empty_run_dirs)"
STANDBY_BEFORE=0
if [ -n "$LEASE_OWNER_BEFORE" ] && ! owner_is_ours "$LEASE_OWNER_BEFORE"; then
  STANDBY_BEFORE=1
fi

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

# 先显式恢复，再做完整性断言；避免只验证“进程起来”，却没发现备用实例抢 owner 或覆盖 status。
trap - EXIT
cleanup || true
assert_after_restore

{
  echo "SELFHEAL DRILL PASS $(date '+%F %T %z')"
  echo "initial: $INIT_PID"
  echo "after-stop: $STOP_PID"
  echo "after-config-loss: $CONF_PID"
  echo "idempotent: $IDEMPOTENT_PID"
  echo "stop-status: $STOP_FIXED"
  echo "conf-status: $CONF_FIXED"
  echo "assertions: $ASSERTION_SUMMARY"
} | tee "$RESULT"

echo "SELFHEAL DRILL | PASS | stop->$STOP_PID | conf-loss->$CONF_PID | idempotent $IDEMPOTENT_PID | assertions $ASSERTION_SUMMARY | evidence $DRILL"
