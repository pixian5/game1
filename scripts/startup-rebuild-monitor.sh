#!/usr/bin/env bash
# ===== 启动时监控重建 =====
# 由 ~/.bashrc / ~/.profile 的登录钩子后台调用，解决“新容器启动时
# supervisord 还没就绪，ensure 直接返回，之后没有进程再补配置”的问题。
#
# 流程：
#   1. 快速路径：两份 /opt/gem/supervisord 配置存在且一致、两个服务 RUNNING，直接退出；
#   2. 等待 supervisord 就绪（默认最多 120 秒，避免登录钩子早于平台服务）；
#   3. 配置缺失/漂移 -> 执行 rebuild-monitor.sh --quiet --no-hooks；
#      配置正常但服务没起 -> 执行 ensure-live-monitor.sh --quiet --force；
#   4. 用单容器锁 + 超时冷却，避免每个交互 shell 重复等待/重建。
#
# 注意：平台没有持久 boot hook，本脚本只能由登录 shell / agent 会话触发；
# 它不修改 /opt/gem/supervisord.conf，也不删除 .runtime 状态和租约。
#
# 用法：
#   bash scripts/startup-rebuild-monitor.sh
#   bash scripts/startup-rebuild-monitor.sh --quiet
#   bash scripts/startup-rebuild-monitor.sh --dry-run
#   bash scripts/startup-rebuild-monitor.sh --wait 30
set -uo pipefail
LC_ALL=C

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SUPERVISORD_CONF="${MONITOR_SUPERVISORD_CONF:-/opt/gem/supervisord.conf}"
SUPERVISORD_DIR="${MONITOR_SUPERVISORD_DIR:-/opt/gem/supervisord}"
MON_SRC="$ROOT/deploy/supervisor/neon-heart-live-monitor.conf"
SELF_SRC="$ROOT/deploy/supervisor/neon-heart-monitor-selfheal.conf"
MON_DST="$SUPERVISORD_DIR/neon-heart-live-monitor.conf"
SELF_DST="$SUPERVISORD_DIR/neon-heart-monitor-selfheal.conf"
MON_SERVICE="neon-heart-live-monitor"
SELF_SERVICE="neon-heart-monitor-selfheal"
RUNTIME_DIR="$ROOT/.runtime/monitor"
LOG="${MONITOR_STARTUP_LOG:-$RUNTIME_DIR/startup.log}"
STATE="${MONITOR_STARTUP_STATE:-$RUNTIME_DIR/startup.state}"
LOCK="${MONITOR_STARTUP_LOCK:-/tmp/neon-heart-startup-$(id -u).lock}"
WAIT="${MONITOR_STARTUP_TIMEOUT:-120}"
COOLDOWN="${MONITOR_STARTUP_COOLDOWN:-60}"

QUIET=0
DRY_RUN=0
while [ "$#" -gt 0 ]; do
  arg="$1"
  case "$arg" in
    --quiet) QUIET=1 ;;
    --dry-run) DRY_RUN=1 ;;
    --wait)
      # 允许测试/手工缩短等待；参数后必须跟数字。
      shift
      WAIT="${1:-}"
      ;;
    --wait=*) WAIT="${arg#--wait=}" ;;
    -h|--help)
      sed -n '2,/^set -uo pipefail$/p' "$0" | sed '$d' | sed 's/^# \{0,1\}//'
      exit 0
      ;;
    *) echo "未知参数：$arg" >&2; exit 2 ;;
  esac
  [ "$#" -gt 0 ] && shift
done

case "$WAIT" in ''|*[!0-9]*) echo "等待秒数必须是非负整数：$WAIT" >&2; exit 2 ;; esac
case "$COOLDOWN" in ''|*[!0-9]*) echo "冷却秒数必须是非负整数：$COOLDOWN" >&2; exit 2 ;; esac

say() { [ "$QUIET" -eq 1 ] || printf '%s\n' "$*"; }
log_line() {
  [ "$DRY_RUN" -eq 1 ] && return 0
  mkdir -p "$(dirname "$LOG")" 2>/dev/null || true
  printf '%s | %s\n' "$(date '+%F %T %z')" "$*" >> "$LOG" 2>/dev/null || true
}

# 日志超过 200KB 轮转一次，避免每次登录都写同一份日志。
rotate_log() {
  [ -f "$LOG" ] || return 0
  [ "$(stat -c %s "$LOG" 2>/dev/null || echo 0)" -gt 204800 ] || return 0
  mv -f "$LOG" "$LOG.1" 2>/dev/null || true
}

write_state() {
  [ "$DRY_RUN" -eq 1 ] && return 0
  mkdir -p "$(dirname "$STATE")" 2>/dev/null || true
  printf '%s %s\n' "$1" "$(date +%s)" > "$STATE" 2>/dev/null || true
}

# 最近一次等待超时就冷却一段时间，避免每个 shell 都卡满等待窗口。
recent_timeout() {
  [ -f "$STATE" ] || return 1
  local result ts now
  read -r result ts < "$STATE" 2>/dev/null || return 1
  [ "$result" = "timeout" ] || return 1
  case "$ts" in ''|*[!0-9]*) return 1 ;; esac
  now="$(date +%s)"
  [ $((now - ts)) -lt "$COOLDOWN" ]
}

SUDO=()
if [ "$(id -u)" -ne 0 ]; then
  SUDO=(sudo -n)
fi

supervisor_ready() {
  [ -f "$SUPERVISORD_CONF" ] || return 1
  command -v supervisorctl >/dev/null 2>&1 || return 1
  "${SUDO[@]}" supervisorctl -c "$SUPERVISORD_CONF" pid >/dev/null 2>&1
}

config_state() {
  CONFIG_DIFF=0
  CONFIG_MISSING=0
  local pair src dst
  for pair in "$MON_SRC|$MON_DST" "$SELF_SRC|$SELF_DST"; do
    src="${pair%%|*}"
    dst="${pair#*|}"
    if [ ! -f "$dst" ]; then
      CONFIG_MISSING=1
      continue
    fi
    if ! cmp -s "$src" "$dst"; then
      CONFIG_DIFF=1
    fi
  done
}

services_running() {
  supervisor_ready || return 1
  local mon self
  mon="$("${SUDO[@]}" supervisorctl -c "$SUPERVISORD_CONF" status "$MON_SERVICE" 2>&1 || true)"
  self="$("${SUDO[@]}" supervisorctl -c "$SUPERVISORD_CONF" status "$SELF_SERVICE" 2>&1 || true)"
  case "$mon" in *RUNNING*) ;; *) return 1 ;; esac
  case "$self" in *RUNNING*) ;; *) return 1 ;; esac
  return 0
}

# 只在本地容器内串行；/tmp 不跨容器，避免别的容器重建时把本容器挡掉。
if [ "$DRY_RUN" -eq 0 ] && command -v flock >/dev/null 2>&1; then
  exec 7>"$LOCK" 2>/dev/null || true
  if ! flock -n 7 2>/dev/null; then
    say "STARTUP REBUILD | SKIP | 已有启动重建在执行"
    log_line "SKIP | lock busy"
    exit 0
  fi
fi

if recent_timeout; then
  say "STARTUP REBUILD | SKIP | 上次等待 supervisor 超时，冷却 ${COOLDOWN}s"
  log_line "SKIP | recent timeout cooldown ${COOLDOWN}s"
  exit 0
fi

rotate_log
log_line "START | conf=$SUPERVISORD_CONF | wait=${WAIT}s"
config_state

# 快速路径：配置和服务都正常时，不等待、不重建，普通开 shell 几乎无感。
if [ "$CONFIG_MISSING" -eq 0 ] && [ "$CONFIG_DIFF" -eq 0 ] && services_running; then
  say "STARTUP REBUILD | FAST | 配置正常且服务 RUNNING"
  log_line "FAST | 配置正常且服务 RUNNING"
  write_state ok
  exit 0
fi

if [ "$DRY_RUN" -eq 1 ]; then
  action="ensure"
  [ "$CONFIG_MISSING" -eq 1 ] || [ "$CONFIG_DIFF" -eq 1 ] && action="rebuild"
  say "STARTUP REBUILD | DRY | action=$action | missing=$CONFIG_MISSING diff=$CONFIG_DIFF"
  exit 0
fi

# 配置缺失时，即使 supervisord 还没起来也先等；新容器常见的是“先有 shell、后有 supervisor”。
deadline=$(( $(date +%s) + WAIT ))
while ! supervisor_ready; do
  if [ "$(date +%s)" -ge "$deadline" ]; then
    say "STARTUP REBUILD | WAIT TIMEOUT | ${WAIT}s 内 supervisor 未就绪"
    log_line "WAIT TIMEOUT | ${WAIT}s | conf=$SUPERVISORD_CONF"
    write_state timeout
    exit 1
  fi
  sleep 2
done
say "STARTUP REBUILD | READY | supervisord 已就绪"
log_line "READY"

# 等待期间可能有别的进程补了配置，重新判断一次。
config_state

if [ "$CONFIG_MISSING" -eq 1 ] || [ "$CONFIG_DIFF" -eq 1 ]; then
  action="rebuild"
else
  action="ensure"
fi

rc=0
if [ "$action" = "rebuild" ]; then
  say "STARTUP REBUILD | REBUILD | 缺少或漂移的监控配置"
  if bash "$ROOT/scripts/rebuild-monitor.sh" --quiet --no-hooks; then
    log_line "REBUILD | PASS"
  else
    rc=$?
    log_line "REBUILD | FAIL | rc=$rc | 回退 ensure"
    say "STARTUP REBUILD | WARN | rebuild 失败，回退 ensure"
    if bash "$ROOT/scripts/ensure-live-monitor.sh" --quiet --force; then
      rc=0
      log_line "ENSURE FALLBACK | PASS"
    else
      rc=$?
      log_line "ENSURE FALLBACK | FAIL | rc=$rc"
    fi
  fi
else
  say "STARTUP REBUILD | ENSURE | 配置正常，服务未起"
  if bash "$ROOT/scripts/ensure-live-monitor.sh" --quiet --force; then
    log_line "ENSURE | PASS"
  else
    rc=$?
    log_line "ENSURE | FAIL | rc=$rc"
  fi
fi

if [ "$rc" -eq 0 ]; then
  say "STARTUP REBUILD | PASS | action=$action"
  log_line "RESULT | PASS | action=$action"
  write_state ok
else
  say "STARTUP REBUILD | FAIL | action=$action | rc=$rc"
  log_line "RESULT | FAIL | action=$action | rc=$rc"
  write_state fail
fi
exit "$rc"
