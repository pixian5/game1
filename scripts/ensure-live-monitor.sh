#!/usr/bin/env bash
# ===== 持续监控自愈 =====
# 幂等确保两件事：
#   1. /opt/gem/supervisord/ 下的 monitor + selfheal 配置存在且与仓库模板一致；
#   2. supervisor 里的 neon-heart-live-monitor 与 neon-heart-monitor-selfheal 处于运行态。
#
# 触发点（平台没有可持久化的开机钩子）：
#   - ~/.bashrc（人工开 shell）
#   - ~/.profile（login shell 兜底，补回 .bashrc 钩子）
#   - AGENTS.md 会话开局命令（agent 会话）
#   - 自身 --daemon 循环（supervisor 托管，每 60 秒一轮）
#
# 用法：
#   bash scripts/ensure-live-monitor.sh            # 单次检查/修复
#   bash scripts/ensure-live-monitor.sh --daemon   # 常驻循环，给 supervisor 用
#   bash scripts/ensure-live-monitor.sh --quiet    # 少打屏
#   bash scripts/ensure-live-monitor.sh --config-check  # 手工立即跑一次配置自查
#
# 常驻模式每 MONITOR_CONFIG_CHECK_INTERVAL 秒（默认 1800）跑一次
# check-live-monitor-config.sh --periodic；默认只在租约 owner 容器执行，
# 失败/恢复各发一次 Bark，结果写 .runtime/monitor/config-check.log。
# 状态文件带 owner 字段；owner 切换时只重建基线，不把旧 owner 的 fail 当成
# 新 owner 的恢复，避免状态抖动和误告警。同一宿主用 config-check.lock 防止
# 两个检查进程同时读写状态；跨容器仍由租约 owner-only 限制。
set -uo pipefail
LC_ALL=C

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SUPERVISORD_CONF="/opt/gem/supervisord.conf"
SUPERVISORD_DIR="/opt/gem/supervisord"
MON_SRC="$ROOT/deploy/supervisor/neon-heart-live-monitor.conf"
SELF_SRC="$ROOT/deploy/supervisor/neon-heart-monitor-selfheal.conf"
MON_DST="$SUPERVISORD_DIR/neon-heart-live-monitor.conf"
SELF_DST="$SUPERVISORD_DIR/neon-heart-monitor-selfheal.conf"
MON_SERVICE="neon-heart-live-monitor"
SELF_SERVICE="neon-heart-monitor-selfheal"
RUNTIME_DIR="$ROOT/.runtime/monitor"
LOG="$RUNTIME_DIR/selfheal.log"
PAUSE="$RUNTIME_DIR/selfheal.disabled"
LOCK="$RUNTIME_DIR/selfheal.lock"
MON_LOCK="$RUNTIME_DIR/live-monitor.lock"
INTERVAL="${MONITOR_SELFHEAL_INTERVAL:-60}"
# 防止环境变量写错导致 0 秒忙循环或 sleep 报错。
case "$INTERVAL" in
  ''|*[!0-9]*) INTERVAL=60 ;;
esac
[ "$INTERVAL" -ge 5 ] || INTERVAL=5

# 周期配置自查：默认 30 分钟；最短 60 秒，避免忙循环。
CONFIG_CHECK_INTERVAL="${MONITOR_CONFIG_CHECK_INTERVAL:-1800}"
case "$CONFIG_CHECK_INTERVAL" in
  ''|*[!0-9]*) CONFIG_CHECK_INTERVAL=1800 ;;
esac
[ "$CONFIG_CHECK_INTERVAL" -ge 60 ] || CONFIG_CHECK_INTERVAL=60
CONFIG_CHECK_OWNER_ONLY="${MONITOR_CONFIG_CHECK_OWNER_ONLY:-1}"
case "$CONFIG_CHECK_OWNER_ONLY" in
  0|1) ;;
  *) CONFIG_CHECK_OWNER_ONLY=1 ;;
esac
CONFIG_CHECK_LOG="${MONITOR_CONFIG_CHECK_LOG:-$RUNTIME_DIR/config-check.log}"
CONFIG_CHECK_STATE_FILE="${MONITOR_CONFIG_CHECK_STATE_FILE:-$RUNTIME_DIR/config-check.state}"
CONFIG_CHECK_LOCK="${MONITOR_CONFIG_CHECK_LOCK:-$RUNTIME_DIR/config-check.lock}"
CONFIG_CHECK_OWNER_ID="${MONITOR_CONFIG_CHECK_OWNER_ID:-$(hostname 2>/dev/null || true)}"
CONFIG_CHECK_OWNER_ID="${CONFIG_CHECK_OWNER_ID:-unknown}"
CONFIG_CHECK_LOCK_HELD=0
CONFIG_CHECK_LAST_RUN=0
CONFIG_CHECK_LAST_STATE=""
CONFIG_CHECK_LAST_OWNER=""
CONFIG_CHECK_ONLY=0
LEASE_OWNER_FILE="$RUNTIME_DIR/live-monitor.lease/owner"
BARK_URL="${BARK_URL:-}"

# Instabox 免费箱保活：每 5 分钟走 SDK 执行一次远端命令；当本次 run 剩余不足
# 20 分钟时由 helper 主动 pause+resume 重置 max-run 计时，避免 5–135 分钟冷却。
# helper 自己还会写冷却状态，冷却期内不会重复请求。
KEEPALIVE="${MONITOR_KEEPALIVE:-1}"
case "$KEEPALIVE" in
  0|1) ;;
  *) KEEPALIVE=1 ;;
esac
KEEPALIVE_INTERVAL="${MONITOR_KEEPALIVE_INTERVAL:-300}"
case "$KEEPALIVE_INTERVAL" in
  ''|*[!0-9]*) KEEPALIVE_INTERVAL=300 ;;
esac
[ "$KEEPALIVE_INTERVAL" -ge 60 ] || KEEPALIVE_INTERVAL=60
KEEPALIVE_HELPER="$ROOT/scripts/instabox-keepalive.mjs"
KEEPALIVE_LOG="${MONITOR_KEEPALIVE_LOG:-$RUNTIME_DIR/keepalive.log}"
KEEPALIVE_LAST_RUN=0

MODE="once"
QUIET=0
SKIP_SELFHEAL=0
FORCE=0

for arg in "$@"; do
  case "$arg" in
    --daemon) MODE="daemon" ;;
    --quiet) QUIET=1 ;;
    --once) MODE="once" ;;
    --skip-selfheal) SKIP_SELFHEAL=1 ;;
    --force) FORCE=1 ;;
    --config-check) CONFIG_CHECK_ONLY=1 ;;
    -h|--help)
      sed -n '2,/^set -uo pipefail$/p' "$0" | sed '$d' | sed 's/^# \{0,1\}//'
      exit 0
      ;;
    *)
      echo "未知参数：$arg" >&2
      exit 2
      ;;
  esac
done

mkdir -p "$RUNTIME_DIR"
CONFIG_CHECK_LAST_STATE="$(awk 'NR==1{print $1}' "$CONFIG_CHECK_STATE_FILE" 2>/dev/null || true)"
CONFIG_CHECK_LAST_OWNER="$(awk 'NR==1{print $3}' "$CONFIG_CHECK_STATE_FILE" 2>/dev/null | sed 's/^owner=//' || true)"

log() {
  local line
  line="$(date '+%F %T %z') | [$$] | $*"
  printf '%s\n' "$line" >> "$LOG"
  [ "$QUIET" -eq 1 ] || printf '%s\n' "$line"
}

# 日志超过 200KB 轮转一次，避免常驻循环把磁盘写满。
rotate_log() {
  [ -f "$LOG" ] || return 0
  [ "$(stat -c %s "$LOG" 2>/dev/null || echo 0)" -gt 204800 ] || return 0
  mv -f "$LOG" "$LOG.1"
}

config_log() {
  local line
  line="$(date '+%F %T %z') | [$$] | $*"
  printf '%s\n' "$line" >> "$CONFIG_CHECK_LOG"
}

rotate_config_log() {
  [ -f "$CONFIG_CHECK_LOG" ] || return 0
  [ "$(stat -c %s "$CONFIG_CHECK_LOG" 2>/dev/null || echo 0)" -gt 204800 ] || return 0
  mv -f "$CONFIG_CHECK_LOG" "$CONFIG_CHECK_LOG.1"
}

rotate_keepalive_log() {
  [ -f "$KEEPALIVE_LOG" ] || return 0
  [ "$(stat -c %s "$KEEPALIVE_LOG" 2>/dev/null || echo 0)" -gt 204800 ] || return 0
  mv -f "$KEEPALIVE_LOG" "$KEEPALIVE_LOG.1"
}

keepalive_log() {
  local line
  line="$(date '+%F %T %z') | [$$] | $*"
  printf '%s\n' "$line" >> "$KEEPALIVE_LOG"
}

acquire_config_lock() {
  # 同一宿主只允许一个配置检查进程同时读状态、跑自检、写状态、发告警。
  # 跨容器不依赖 flock：仍由租约 owner-only 决定谁执行。
  if ! command -v flock >/dev/null 2>&1; then
    return 0
  fi
  if ! { exec 9>"$CONFIG_CHECK_LOCK"; } 2>/dev/null; then
    return 1
  fi
  if ! flock -n 9; then
    exec 9>&-
    return 1
  fi
  CONFIG_CHECK_LOCK_HELD=1
  return 0
}

release_config_lock() {
  [ "$CONFIG_CHECK_LOCK_HELD" -eq 1 ] || return 0
  flock -u 9 2>/dev/null || true
  exec 9>&-
  CONFIG_CHECK_LOCK_HELD=0
}

refresh_config_state() {
  # 不依赖进程启动时的内存值：owner 可能在本守护运行期间切换，或状态被
  # 另一个检查进程更新；进入判断前重新读取磁盘状态。
  CONFIG_CHECK_LAST_STATE="$(awk 'NR==1{print $1}' "$CONFIG_CHECK_STATE_FILE" 2>/dev/null || true)"
  CONFIG_CHECK_LAST_OWNER="$(awk 'NR==1{print $3}' "$CONFIG_CHECK_STATE_FILE" 2>/dev/null | sed 's/^owner=//' || true)"
}

write_config_state() {
  # 临时文件带 PID，避免两个检查进程同时写时互相覆盖；owner 字段用于
  # 区分不同容器的基线，owner 切换时不拿旧状态做失败/恢复判断。
  local tmp="${CONFIG_CHECK_STATE_FILE}.tmp.$$"
  printf '%s %s owner=%s\n' "$1" "$(date +%s)" "$CONFIG_CHECK_OWNER_ID" > "$tmp" &&
    mv -f "$tmp" "$CONFIG_CHECK_STATE_FILE"
}

load_bark_url() {
  # monitor.env 是本机 600 权限的运维配置，只从中读取 BARK_URL。
  if [ -z "${BARK_URL:-}" ] && [ -f "$ROOT/.runtime/monitor.env" ]; then
    # shellcheck disable=SC1091
    . "$ROOT/.runtime/monitor.env"
  fi
}

send_config_alert() {
  local title="$1" body="$2"
  load_bark_url
  if [ -n "${BARK_URL:-}" ]; then
    if curl -fsS --max-time 10 -G "$BARK_URL" 9>&- \
      --data-urlencode "title=$title" \
      --data-urlencode "body=$body" \
      --data-urlencode "group=neon-heart" >/dev/null 2>&1; then
      config_log "ALERT SENT | $title"
    else
      config_log "ALERT FAIL | $title | Bark 请求失败"
    fi
  else
    config_log "ALERT | $title | $body | BARK_URL 未配置，只写日志"
  fi
}

config_check_owner_ok() {
  # 默认只在租约 owner 容器执行，避免多容器重复告警；没有租约时先在本地检查。
  [ "$CONFIG_CHECK_OWNER_ONLY" -eq 1 ] || return 0
  [ -f "$LEASE_OWNER_FILE" ] || return 0
  local owner
  owner="$(cat "$LEASE_OWNER_FILE" 2>/dev/null || true)"
  [ -n "$owner" ] || return 0
  case "$owner" in
    *"$(hostname)"*) return 0 ;;
    *) return 1 ;;
  esac
}

run_config_check() {
  local output rc summary state old_state old_owner action
  if ! acquire_config_lock; then
    config_log "SKIP | 状态锁被占用，另一个配置检查正在运行"
    return 0
  fi
  rotate_config_log
  refresh_config_state
  output="$(bash "$ROOT/scripts/check-live-monitor-config.sh" --quiet --periodic 9>&- 2>&1)"
  rc=$?
  summary="$(printf '%s\n' "$output" | grep -E '^CONFIG CHECK \|' | tail -1 || true)"
  [ -n "$summary" ] || summary="CONFIG CHECK | FAIL | 无汇总输出 | rc $rc"
  if [ "$rc" -ne 0 ]; then
    printf '%s\n' "$output" | while IFS= read -r line; do
      [ -n "$line" ] && config_log "DETAIL | $line"
    done
  fi
  config_log "RESULT | $summary"
  if [ "$rc" -eq 0 ]; then state=pass; else state=fail; fi
  old_state="$CONFIG_CHECK_LAST_STATE"
  old_owner="$CONFIG_CHECK_LAST_OWNER"
  action="none"

  # 状态机按“全局健康状态”判断：旧状态已经是 fail 时，换 owner 后继续
  # fail 不重复告警；旧 owner 的 fail 也不能让新 owner 的 pass 误报恢复。
  # owner 只用于确认“恢复”是否发生在同一容器内。
  if [ "$state" = fail ]; then
    if [ "$old_state" != "fail" ]; then
      action="alert-fail"
    fi
  elif [ "$old_owner" = "$CONFIG_CHECK_OWNER_ID" ] && [ "$old_state" = "fail" ]; then
    action="alert-recover"
  fi

  case "$action" in
    alert-fail)
      send_config_alert "霓虹心事监控配置自检失败" "$summary；日志 $CONFIG_CHECK_LOG"
      ;;
    alert-recover)
      send_config_alert "霓虹心事监控配置自检恢复" "$summary；日志 $CONFIG_CHECK_LOG"
      ;;
  esac
  config_log "STATE | owner=$CONFIG_CHECK_OWNER_ID | previous=${old_state:-none}@${old_owner:-unknown} | result=$state | action=$action"
  write_config_state "$state"
  CONFIG_CHECK_LAST_STATE="$state"
  CONFIG_CHECK_LAST_OWNER="$CONFIG_CHECK_OWNER_ID"
  release_config_lock
  return "$rc"
}

maybe_config_check() {
  [ "$MODE" = "daemon" ] || return 0
  local now
  now="$(date +%s)"
  [ $((now - CONFIG_CHECK_LAST_RUN)) -ge "$CONFIG_CHECK_INTERVAL" ] || return 0
  CONFIG_CHECK_LAST_RUN="$now"
  if [ -e "$PAUSE" ]; then
    config_log "SKIP | 自愈暂停标记存在：$PAUSE"
    return 0
  fi
  if ! config_check_owner_ok; then
    config_log "SKIP | 本容器不是租约 owner，周期自查只在 owner 执行"
    return 0
  fi
  run_config_check
}

# 到点执行一次 Instabox SDK 保活。helper 带共享状态，冷却期内会直接 SKIP，
# 不会因为多个容器/高频循环反复请求平台。
maybe_keepalive() {
  [ "$MODE" = "daemon" ] || return 0
  [ "$KEEPALIVE" -eq 1 ] || return 0
  [ -f "$KEEPALIVE_HELPER" ] || return 0
  local now output rc summary
  now="$(date +%s)"
  [ $((now - KEEPALIVE_LAST_RUN)) -ge "$KEEPALIVE_INTERVAL" ] || return 0
  KEEPALIVE_LAST_RUN="$now"
  rotate_keepalive_log
  output="$(exec 9>&-; MONITOR_KEEPALIVE_INTERVAL="$KEEPALIVE_INTERVAL" node "$KEEPALIVE_HELPER" --if-due 2>&1)"
  rc=$?
  summary="$(printf '%s\n' "$output" | tr '\n' ' ' | sed 's/[[:space:]]\+/ /g' | sed 's/^ //; s/ $//')"
  # 未到点/冷却状态由 helper 自己维护，SKIP 不刷日志。
  case "$summary" in
    KEEPALIVE\ SKIP*) return 0 ;;
  esac
  keepalive_log "RESULT | rc=$rc | ${summary:-no-output}"
  return 0
}

# 手工只跑一次配置自查，不安装配置、不启停服务；返回自检退出码。
if [ "$CONFIG_CHECK_ONLY" -eq 1 ]; then
  run_config_check
  exit $?
fi

# 兼容 root 与普通 user；supervisor 里以 user 运行，需要 sudo -n。
SUDO=()
if [ "$(id -u)" -ne 0 ]; then
  SUDO=(sudo -n)
fi

# 单次安装/启动过程加非阻塞锁。/home/user 是 FUSE 卷，flock 只能用 -n，
# 等待模式实测会卡在 fuse_setlk 的 D 状态。
acquire_lock() {
  exec 8>"$LOCK"
  if ! flock -n 8; then
    return 1
  fi
  return 0
}

release_lock() {
  exec 8>&-
}

INSTALL_CHANGED=0

install_one() {
  local src="$1" dst="$2"
  [ -f "$src" ] || { log "ERROR | 缺少模板 $src"; return 1; }
  if cmp -s "$src" "$dst" 2>/dev/null; then
    return 0
  fi
  if ! "${SUDO[@]}" install -m 0644 "$src" "$dst"; then
    log "ERROR | 安装失败 $dst"
    return 1
  fi
  INSTALL_CHANGED=1
  log "INSTALL | $(basename "$dst")"
  return 0
}

reload_supervisor() {
  if ! "${SUDO[@]}" supervisorctl -c "$SUPERVISORD_CONF" reread >/dev/null 2>&1; then
    log "ERROR | supervisorctl reread 失败"
    return 1
  fi
  # update 可能因为进程已存在返回非零；以最终 status 为准，不在这里硬失败。
  "${SUDO[@]}" supervisorctl -c "$SUPERVISORD_CONF" update >/dev/null 2>&1 || true
  return 0
}

service_status() {
  "${SUDO[@]}" supervisorctl -c "$SUPERVISORD_CONF" status "$1" 2>&1 || true
}

# FUSE 上偶发进程已死但 flock 仍被旧 inode 占住；只有确认没有可见持有者时才换锁。
lock_is_held() {
  flock -n "$MON_LOCK" -c ':' >/dev/null 2>&1
  # 成功拿到锁返回 0；拿不到返回非 0。
  [ $? -ne 0 ]
}

lock_visible_owner() {
  local f t pid
  for f in /proc/[0-9]*/fd/*; do
    t="$(readlink "$f" 2>/dev/null)" || continue
    [ "$t" = "$MON_LOCK" ] || continue
    pid="${f#/proc/}"; pid="${pid%%/*}"
    [ "$pid" = "$$" ] && continue
    return 0
  done
  return 1
}

reset_stale_monitor_lock() {
  [ -f "$MON_LOCK" ] || return 0
  lock_is_held || return 0
  if lock_visible_owner; then
    log "WARN | monitor 锁有可见持有者，不重置"
    return 1
  fi
  if pgrep -f "$ROOT/scripts/live-monitor.sh" >/dev/null 2>&1; then
    log "WARN | 仍有可见 live-monitor 进程，不重置锁"
    return 1
  fi
  local stale="$MON_LOCK.stale-$(date +%Y%m%d-%H%M%S)"
  mv -f "$MON_LOCK" "$stale" || return 1
  : > "$MON_LOCK"
  log "LOCK RESET | 旧锁无可见持有者，已移到 $(basename "$stale")"
  return 0
}

# supervisorctl pid 输出 0 表示没有进程；非 0 时再看 /proc，防止状态过渡期误拉起。
service_pid() {
  "${SUDO[@]}" supervisorctl -c "$SUPERVISORD_CONF" pid "$1" 2>/dev/null | tr -dc '0-9'
}

# supervisor 的 STARTING/BACKOFF 有短暂过渡；update 后立刻查可能拿到旧状态。
wait_service_up() {
  local service="$1" i st
  for ((i=0; i<10; i++)); do
    st="$(service_status "$service")"
    case "$st" in
      *"RUNNING"*|*"STARTING"*) return 0 ;;
    esac
    sleep 0.5
  done
  return 1
}

# 只要真实监控进程存在，就不让 supervisor 再拉起第二个；supervisor 的 BACKOFF 可能只是状态失真。
monitor_process_alive() {
  pgrep -f "$ROOT/scripts/[l]ive-monitor.sh" >/dev/null 2>&1
}

ensure_service() {
  local service="$1" st
  st="$(service_status "$service")"
  case "$st" in
    *"RUNNING"*|*"STARTING"*)
      return 0
      ;;
  esac

  # ERROR (no such process) 说明配置没被 supervisor 读到；先 reread/update。
  if printf '%s' "$st" | grep -q 'no such process'; then
    reload_supervisor || return 1
  fi

  # supervisor 的状态可能因 /opt/gem 配置重建而短暂失真；只要进程真在跑，就不要重复 start。
  if [ "$service" = "$MON_SERVICE" ]; then
    local pgrep_rc=0
    monitor_process_alive || pgrep_rc=$?
    if [ "$pgrep_rc" -eq 0 ]; then
      log "WARN | $service supervisor 状态为 $st，但已有 live-monitor 进程；本轮不重复启动"
      return 0
    fi
  fi

  # status 可能是 update 的瞬时中间态；只要 supervisor 记录的 pid 还活着，就不要重复 start，
  # 也绝对不能在这个状态下换锁，否则会把活进程正在用的锁移走。
  local pid
  pid="$(service_pid "$service")"
  if [ -n "$pid" ] && [ "$pid" -gt 0 ] 2>/dev/null && kill -0 "$pid" 2>/dev/null; then
    log "WARN | $service 状态为 $st，但 pid $pid 仍存活；本轮不重启"
    return 0
  fi

  # 监控专用的 FUSE 僵尸锁：状态已不是 RUNNING，且没有存活 pid，才安全换锁。
  if [ "$service" = "$MON_SERVICE" ]; then
    reset_stale_monitor_lock || true
  fi

  # BACKOFF/FATAL 可能是 update 的瞬时中间态；先给 supervisor 一点时间自愈。
  case "$st" in
    *"BACKOFF"*|*"FATAL"*) sleep 1 ;;
  esac

  # 启动前最后一道闸：只要真有监控进程，绝不再 start，避免锁冲突和日志刷屏。
  if [ "$service" = "$MON_SERVICE" ] && monitor_process_alive; then
    log "WARN | $service 已有 live-monitor 进程，跳过 start"
    return 0
  fi

  "${SUDO[@]}" supervisorctl -c "$SUPERVISORD_CONF" start "$service" >/dev/null 2>&1 || true
  if wait_service_up "$service"; then
    log "START | $service"
    return 0
  fi

  # 再给一次机会：start 可能被 supervisor 的 backoff 窗口拒绝，下一轮通常能起。
  "${SUDO[@]}" supervisorctl -c "$SUPERVISORD_CONF" start "$service" >/dev/null 2>&1 || true
  if wait_service_up "$service"; then
    log "START | $service"
    return 0
  fi

  # start 失败也可能只是 supervisor 的 backoff 窗口；真实进程仍在就按成功处理。
  if [ "$service" = "$MON_SERVICE" ] && monitor_process_alive; then
    log "OK | $service supervisor 状态异常，但实际 monitor 进程仍在运行"
    return 0
  fi

  log "ERROR | $service 未运行：$(service_status "$service")"
  return 1
}

# 登录钩子可能比 supervisord 先起来；短暂等待，避免第一次 ensure 白跑。
wait_for_supervisor() {
  local i=0
  while [ "$i" -lt 8 ]; do
    if [ -f "$SUPERVISORD_CONF" ] && "${SUDO[@]}" supervisorctl -c "$SUPERVISORD_CONF" pid >/dev/null 2>&1; then
      return 0
    fi
    i=$((i + 1))
    sleep 1
  done
  return 1
}

ensure_once() {
  if [ -e "$PAUSE" ] && [ "$FORCE" -eq 0 ]; then
    return 0
  fi
  if ! wait_for_supervisor; then
    return 0
  fi

  if ! acquire_lock; then
    return 0
  fi

  local rc=0
  INSTALL_CHANGED=0
  if [ ! -d "$SUPERVISORD_DIR" ]; then
    "${SUDO[@]}" mkdir -p "$SUPERVISORD_DIR" || { log "ERROR | 无法创建 $SUPERVISORD_DIR"; release_lock; return 1; }
  fi
  install_one "$MON_SRC" "$MON_DST" || rc=1
  install_one "$SELF_SRC" "$SELF_DST" || rc=1

  # 只有模板真的变化才 reread/update；否则每 60 秒都动 supervisor 会反复重启。
  if [ "$rc" -eq 0 ] && [ "$INSTALL_CHANGED" -eq 1 ]; then
    reload_supervisor || rc=1
  fi

  # 先监控后守护；任何一次 reread/update 都可能暂时影响另一个 program，
  # 末尾再各确认一次，避免“检查时还在、update 后已被停掉”。
  ensure_service "$MON_SERVICE" || rc=1
  if [ "$SKIP_SELFHEAL" -eq 0 ]; then
    ensure_service "$SELF_SERVICE" || rc=1
  fi
  ensure_service "$MON_SERVICE" || rc=1
  if [ "$SKIP_SELFHEAL" -eq 0 ]; then
    ensure_service "$SELF_SERVICE" || rc=1
  fi
  release_lock
  return "$rc"
}

rotate_log
# 一次性 shell 钩子加 --quiet 时不写起止日志，避免每次开 shell 都刷屏；守护和手工调试照常记录。
if [ "$MODE" = "daemon" ] || [ "$QUIET" -eq 0 ]; then
  log "SELFHEAL START | mode $MODE | interval ${INTERVAL}s | config-check ${CONFIG_CHECK_INTERVAL}s | owner-only ${CONFIG_CHECK_OWNER_ONLY} | keepalive ${KEEPALIVE_INTERVAL}s | pid $$"
fi

if [ "$MODE" = "once" ]; then
  ensure_once
  rc=$?
  if [ "$rc" -eq 0 ]; then
    if [ "$MODE" = "daemon" ] || [ "$QUIET" -eq 0 ]; then
      log "SELFHEAL OK | $(service_status "$MON_SERVICE" | head -1)"
    fi
  else
    log "SELFHEAL FAIL"
  fi
  exit "$rc"
fi

# daemon：supervisor 托管；即使 /opt/gem 暂时没起来也不退出，等下一轮重试。
while true; do
  ensure_once || true
  maybe_keepalive || true
  maybe_config_check || true
  sleep "$INTERVAL"
done
