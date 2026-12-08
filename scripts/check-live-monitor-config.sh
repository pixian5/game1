#!/usr/bin/env bash
# ===== 监控配置自检（只读）=====
# 检查仓库模板、已部署 supervisor 配置、shell 钩子、monitor.env 权限、
# 关键阈值和当前运行态。只读，不安装、不启停服务。
#
# 用法：
#   bash scripts/check-live-monitor-config.sh
#   bash scripts/check-live-monitor-config.sh --quiet
#   bash scripts/check-live-monitor-config.sh --allow-no-supervisor  # 非 AIO 环境跳过 supervisor 检查
#   bash scripts/check-live-monitor-config.sh --periodic  # 周期自查：允许盯版窗口的 30–300s 状态间隔
#
# 退出码：0=PASS，1=FAIL。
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
ENV_FILE="$ROOT/.runtime/monitor.env"
STATUS_FILE="${MONITOR_STATUS_FILE:-$RUNTIME_DIR/current/status}"
LEASE_DIR="$RUNTIME_DIR/live-monitor.lease"
LEASE_OWNER_FILE="$LEASE_DIR/owner"
LEASE_HEARTBEAT_FILE="$LEASE_DIR/heartbeat"

QUIET=0
ALLOW_NO_SUPERVISOR=0
PERIODIC=0
for arg in "$@"; do
  case "$arg" in
    --quiet) QUIET=1 ;;
    --allow-no-supervisor) ALLOW_NO_SUPERVISOR=1 ;;
    --periodic) PERIODIC=1 ;;
    -h|--help)
      sed -n '2,12p' "$0" | sed 's/^# \{0,1\}//'
      exit 0
      ;;
    *) echo "未知参数：$arg" >&2; exit 2 ;;
  esac
done

CHECKS=0
FAILS=0
WARNS=0
SKIPS=0

section() { [ "$QUIET" -eq 0 ] && printf '\n== %s ==\n' "$*"; }
pass()    { CHECKS=$((CHECKS + 1)); [ "$QUIET" -eq 0 ] && printf 'OK   | %s\n' "$*"; return 0; }
fail()    { CHECKS=$((CHECKS + 1)); FAILS=$((FAILS + 1)); printf 'FAIL | %s\n' "$*"; return 0; }
warn()    { WARNS=$((WARNS + 1)); printf 'WARN | %s\n' "$*"; return 0; }
skip()    { CHECKS=$((CHECKS + 1)); SKIPS=$((SKIPS + 1)); [ "$QUIET" -eq 0 ] && printf 'SKIP | %s\n' "$*"; return 0; }

check_file() {
  local label="$1" path="$2"
  if [ -f "$path" ]; then pass "$label: $path"; else fail "$label 缺失: $path"; fi
}

check_exec() {
  local label="$1" path="$2"
  if [ -x "$path" ]; then pass "$label 可执行: $path"; else fail "$label 不可执行: $path"; fi
}

check_src() {
  local label="$1" file="$2" pattern="$3"
  if grep -Fq -- "$pattern" "$ROOT/$file" 2>/dev/null; then
    pass "$label"
  else
    fail "$label（$file 未匹配：$pattern）"
  fi
}

check_cfg() {
  local label="$1" file="$2" pattern="$3"
  if grep -Fq -- "$pattern" "$file" 2>/dev/null; then
    pass "$label"
  else
    fail "$label（$file 未匹配：$pattern）"
  fi
}

check_cfg_regex() {
  local label="$1" file="$2" pattern="$3"
  if grep -Eq -- "$pattern" "$file" 2>/dev/null; then
    pass "$label"
  else
    fail "$label（$file 未匹配正则：$pattern）"
  fi
}

check_mode() {
  local label="$1" path="$2" expected="$3" mode
  mode="$(stat -c '%a' "$path" 2>/dev/null || echo '?')"
  if [ "$mode" = "$expected" ]; then
    pass "$label mode=$mode"
  else
    fail "$label mode=$mode expected=$expected"
  fi
}

check_cmp() {
  local label="$1" left="$2" right="$3"
  if cmp -s "$left" "$right"; then
    pass "$label"
  else
    fail "$label 不一致: $left != $right"
  fi
}

SUDO=()
# 非 AIO 环境且明确允许没有 supervisor 时，不必因为 sudo 不存在而误报 FAIL。
if [ "$ALLOW_NO_SUPERVISOR" -eq 1 ] && [ ! -f "$SUPERVISORD_CONF" ]; then
  :
elif [ "$(id -u)" -ne 0 ]; then
  if ! sudo -n true >/dev/null 2>&1; then
    fail "sudo -n 不可用，无法读取 supervisor 状态"
    SUDO=()
  else
    SUDO=(sudo -n)
  fi
fi

SUPERVISOR_READY=0
supervisor_status() {
  "${SUDO[@]}" supervisorctl -c "$SUPERVISORD_CONF" status "$1" 2>&1 || true
}

check_service() {
  local service="$1" st
  if [ "$SUPERVISOR_READY" -ne 1 ]; then
    skip "$service（supervisor 不可用）"
    return
  fi
  st="$(supervisor_status "$service")"
  case "$st" in
    *RUNNING*|*STARTING*) pass "$service: $(printf '%s' "$st" | head -1)" ;;
    *) fail "$service 未运行: $(printf '%s' "$st" | head -1)" ;;
  esac
}

section "仓库模板"
check_file "live-monitor 模板" "$MON_SRC"
check_file "selfheal 模板" "$SELF_SRC"
check_exec "live-monitor 脚本" "$ROOT/scripts/live-monitor.sh"
check_exec "ensure 脚本" "$ROOT/scripts/ensure-live-monitor.sh"
check_exec "启动重建脚本" "$ROOT/scripts/startup-rebuild-monitor.sh"
check_exec "shell 钩子安装器" "$ROOT/scripts/install-shell-hooks.sh"
if [ -f "$MON_SRC" ]; then
  check_cfg_regex "monitor 命令路径" "$MON_SRC" '^command=/bin/bash .*/scripts/live-monitor\.sh --interval 300$'
  check_cfg "monitor 工作目录" "$MON_SRC" "directory=$ROOT"
  check_cfg "monitor 用户" "$MON_SRC" 'user=user'
  check_cfg "monitor 自启" "$MON_SRC" 'autostart=true'
  check_cfg "monitor 异常重启" "$MON_SRC" 'autorestart=unexpected'
  check_cfg "monitor 进程组停止" "$MON_SRC" 'stopasgroup=true'
  check_cfg "monitor 进程组强杀" "$MON_SRC" 'killasgroup=true'
fi
if [ -f "$SELF_SRC" ]; then
  check_cfg_regex "selfheal 命令路径" "$SELF_SRC" '^command=/bin/bash .*/scripts/ensure-live-monitor\.sh --daemon --quiet$'
  check_cfg "selfheal 工作目录" "$SELF_SRC" "directory=$ROOT"
  check_cfg "selfheal 用户" "$SELF_SRC" 'user=user'
  check_cfg "selfheal 自启" "$SELF_SRC" 'autostart=true'
  check_cfg "selfheal 异常重启" "$SELF_SRC" 'autorestart=true'
  check_cfg "selfheal 60 秒间隔" "$SELF_SRC" 'MONITOR_SELFHEAL_INTERVAL="60"'
  check_cfg "selfheal 进程组停止" "$SELF_SRC" 'stopasgroup=true'
  check_cfg "selfheal 进程组强杀" "$SELF_SRC" 'killasgroup=true'
fi

section "supervisor 部署"
if [ ! -f "$SUPERVISORD_CONF" ]; then
  if [ "$ALLOW_NO_SUPERVISOR" -eq 1 ]; then
    skip "supervisor 配置不存在（非 AIO 环境）"
  else
    fail "supervisor 配置不存在: $SUPERVISORD_CONF"
  fi
elif ! command -v supervisorctl >/dev/null 2>&1; then
  fail "找不到 supervisorctl"
elif ! "${SUDO[@]}" supervisorctl -c "$SUPERVISORD_CONF" pid >/dev/null 2>&1; then
  fail "supervisorctl 无法连接: $SUPERVISORD_CONF"
else
  SUPERVISOR_READY=1
  check_file "已部署 monitor 配置" "$MON_DST"
  check_file "已部署 selfheal 配置" "$SELF_DST"
  if [ -f "$MON_DST" ]; then
    check_cmp "monitor 配置与模板一致" "$MON_SRC" "$MON_DST"
    check_mode "monitor 配置权限" "$MON_DST" "644"
  fi
  if [ -f "$SELF_DST" ]; then
    check_cmp "selfheal 配置与模板一致" "$SELF_SRC" "$SELF_DST"
    check_mode "selfheal 配置权限" "$SELF_DST" "644"
  fi
  check_service "$MON_SERVICE"
  check_service "$SELF_SERVICE"
fi

section "shell 钩子"
check_file ".bashrc" "$HOME/.bashrc"
check_file ".profile" "$HOME/.profile"
check_cfg ".bashrc 自愈标记" "$HOME/.bashrc" "# neon-heart-monitor-selfheal (managed)"
check_cfg ".bashrc 启动重建命令" "$HOME/.bashrc" "$ROOT/scripts/startup-rebuild-monitor.sh"
check_cfg ".profile 登录标记" "$HOME/.profile" "# neon-heart-monitor-selfheal-login (managed)"
check_cfg ".profile 安装器" "$HOME/.profile" "$ROOT/scripts/install-shell-hooks.sh"
check_cfg ".profile 启动重建命令" "$HOME/.profile" "$ROOT/scripts/startup-rebuild-monitor.sh"

section "敏感配置"
if [ -f "$ENV_FILE" ]; then
  check_mode "monitor.env 权限" "$ENV_FILE" "600"
else
  warn "monitor.env 不存在，Bark 告警会退化为只写日志"
fi

section "阈值不变量"
check_src "租约 TTL 默认 90s" "scripts/live-monitor.sh" 'LEASE_TTL="${MONITOR_LEASE_TTL:-90}"'
check_src "租约心跳默认 15s" "scripts/live-monitor.sh" 'LEASE_HEARTBEAT_INTERVAL="${MONITOR_LEASE_HEARTBEAT:-15}"'
check_src "standby 等待默认 15s" "scripts/live-monitor.sh" 'LEASE_WAIT_INTERVAL="${MONITOR_LEASE_WAIT:-15}"'
check_src "发版宽限默认 900s" "scripts/live-monitor.sh" 'PENDING_GRACE="${MONITOR_PENDING_GRACE:-900}"'
check_src "盯版时长默认 1800s" "scripts/live-monitor.sh" 'VERSION_WATCH_SECONDS="${MONITOR_VERSION_WATCH_SECONDS:-1800}"'
check_src "盯版间隔默认 30s" "scripts/live-monitor.sh" 'VERSION_WATCH_INTERVAL="${MONITOR_VERSION_WATCH_INTERVAL:-30}"'
check_src "常规检查默认 300s" "scripts/live-monitor.sh" 'INTERVAL=300'
check_src "最小检查间隔 30s" "scripts/live-monitor.sh" 'MIN_INTERVAL=30'
check_src "自愈默认 60s" "scripts/ensure-live-monitor.sh" 'INTERVAL="${MONITOR_SELFHEAL_INTERVAL:-60}"'
check_src "运行目录保留 30 个" "scripts/prune-live-monitor-runs.sh" 'KEEP="${MONITOR_KEEP_RUNS:-30}"'
check_src "运行目录最小年龄 600s" "scripts/prune-live-monitor-runs.sh" 'MIN_AGE="${MONITOR_RUN_MIN_AGE_SECONDS:-600}"'
check_src "发布监控默认 60 次" "scripts/post-release-watch.sh" 'CHECKS=60'
check_src "发布监控默认 30s" "scripts/post-release-watch.sh" 'INTERVAL=30'
check_src "发布监控红线 3 次" "scripts/post-release-watch.sh" 'FAIL_STREAK" -ge 3'

section "当前运行态"
if [ ! -L "$RUNTIME_DIR/current" ]; then
  fail "current 符号链接不存在"
else
  CURRENT_TARGET="$(readlink -f "$RUNTIME_DIR/current" 2>/dev/null || true)"
  if [ -n "$CURRENT_TARGET" ] && [ -d "$CURRENT_TARGET" ]; then
    pass "current 目标存在: $CURRENT_TARGET"
  else
    fail "current 目标不存在或断链"
  fi
fi

if [ ! -f "$STATUS_FILE" ]; then
  fail "current/status 不存在"
else
  STATE="$(awk -F'|' 'NR==1{gsub(/^[[:space:]]+|[[:space:]]+$/, "", $1); print $1}' "$STATUS_FILE")"
  [ "$STATE" = "running" ] && pass "status 状态 running" || fail "status 状态不是 running: ${STATE:-unknown}"

  STATUS_INTERVAL="$(grep -oE 'interval [0-9]+s' "$STATUS_FILE" | head -1 | grep -oE '[0-9]+' || true)"
  if [ "$STATUS_INTERVAL" = "300" ]; then
    pass "status 间隔 300s"
  elif [ "$PERIODIC" -eq 1 ] && [[ "$STATUS_INTERVAL" =~ ^[0-9]+$ ]] && [ "$STATUS_INTERVAL" -ge 30 ] && [ "$STATUS_INTERVAL" -le 300 ]; then
    pass "status 间隔 ${STATUS_INTERVAL}s（周期自查允许盯版窗口）"
  else
    fail "status 间隔异常: ${STATUS_INTERVAL:-unknown}s"
  fi

  STATUS_OWNER="$(awk -F'owner ' 'NF>1{print $2}' "$STATUS_FILE" | tail -1)"
  LEASE_OWNER="$(cat "$LEASE_OWNER_FILE" 2>/dev/null || true)"
  if [ -n "$STATUS_OWNER" ] && [ "$STATUS_OWNER" = "$LEASE_OWNER" ]; then
    pass "status owner 与租约 owner 一致"
  else
    fail "status owner 与租约 owner 不一致"
  fi
fi

if [ ! -f "$LEASE_OWNER_FILE" ] || [ ! -f "$LEASE_HEARTBEAT_FILE" ]; then
  fail "租约 owner/heartbeat 缺失"
else
  LEASE_OWNER="$(cat "$LEASE_OWNER_FILE" 2>/dev/null || true)"
  HB="$(awk 'NR==1{print $1}' "$LEASE_HEARTBEAT_FILE" 2>/dev/null || true)"
  if [[ "$HB" =~ ^[0-9]+$ ]]; then
    AGE=$(( $(date +%s) - HB ))
    LEASE_TTL="${MONITOR_LEASE_TTL:-90}"
    if [ "$AGE" -le "$LEASE_TTL" ]; then
      pass "租约心跳新鲜: ${AGE}s <= ${LEASE_TTL}s"
    else
      fail "租约心跳过期: ${AGE}s > ${LEASE_TTL}s"
    fi
  else
    fail "租约 heartbeat 不是时间戳: ${HB:-unknown}"
  fi
  [ -n "$LEASE_OWNER" ] && pass "租约 owner 非空" || fail "租约 owner 为空"
fi

printf '\nCONFIG CHECK | %s | checks %d | fail %d | warn %d | skip %d\n' \
  "$([ "$FAILS" -eq 0 ] && echo PASS || echo FAIL)" \
  "$CHECKS" "$FAILS" "$WARNS" "$SKIPS"

[ "$FAILS" -eq 0 ]
