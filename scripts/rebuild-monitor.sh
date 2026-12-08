#!/usr/bin/env bash
# ===== 霓虹心事监控重建脚本 =====
# 用于容器/VM 重置后，把监控从仓库模板重新装回 AIO supervisor：
#   1. 只差异备份当前 /opt/gem/supervisord 下与模板不一致的监控配置；一致则跳过；
#   2. 无条件安装 monitor + selfheal 模板；
#   3. supervisor reread/update，补回 shell 登录钩子；
#   4. 调用 ensure-live-monitor.sh --force 拉起两份服务；
#   5. 验证服务 RUNNING，并跑 55 项配置自检。
#
# 不删除 .runtime 下的状态、租约、运行目录，避免重建时误发恢复/失败告警。
# 不重建备份 watchdog；AGENTS.md 的会话开局仍单独执行 ensure-watchdog.sh。
#
# 清理策略：重建备份只保留最近 10 份；rebuild.log 超过 200KB 轮转，最多保留 3 份历史。
# 可用 MONITOR_REBUILD_BACKUP_KEEP / MONITOR_REBUILD_LOG_MAX_BYTES / MONITOR_REBUILD_LOG_KEEP 覆盖。
#
# 用法：
#   bash scripts/rebuild-monitor.sh
#   bash scripts/rebuild-monitor.sh --dry-run
#   bash scripts/rebuild-monitor.sh --no-check
#   bash scripts/rebuild-monitor.sh --keep-pause   # 不恢复自愈暂停标记
#
# 默认会把 selfheal.disabled 归档到本次备份目录并恢复自愈；--keep-pause 则保留。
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
REBUILD_LOG="$RUNTIME_DIR/rebuild.log"
REBUILD_LOCK="$RUNTIME_DIR/rebuild.lock"
PAUSE="$RUNTIME_DIR/selfheal.disabled"

# 清理策略：备份只保留最近 N 份；日志超过 200KB 轮转，最多保留 3 份历史。
# 可用环境变量覆盖，便于测试或临时调整，不改变默认行为。
BACKUP_KEEP="${MONITOR_REBUILD_BACKUP_KEEP:-10}"
LOG_MAX_BYTES="${MONITOR_REBUILD_LOG_MAX_BYTES:-204800}"
LOG_KEEP="${MONITOR_REBUILD_LOG_KEEP:-3}"

DRY_RUN=0
QUIET=0
NO_CHECK=0
NO_HOOKS=0
KEEP_PAUSE=0
for arg in "$@"; do
  case "$arg" in
    --dry-run) DRY_RUN=1 ;;
    --quiet) QUIET=1 ;;
    --no-check) NO_CHECK=1 ;;
    --no-hooks) NO_HOOKS=1 ;;
    --keep-pause) KEEP_PAUSE=1 ;;
    -h|--help)
      sed -n '2,/^set -uo pipefail$/p' "$0" | sed '$d' | sed 's/^# \{0,1\}//'
      exit 0
      ;;
    *) echo "未知参数：$arg" >&2; exit 2 ;;
  esac
done

say() { [ "$QUIET" -eq 1 ] || printf '%s\n' "$*"; }
log_line() {
  [ "$DRY_RUN" -eq 1 ] && return 0
  mkdir -p "$RUNTIME_DIR"
  printf '%s | %s\n' "$(date '+%F %T %z')" "$*" >> "$REBUILD_LOG"
}
die() { echo "MONITOR REBUILD | FAIL | $*" >&2; log_line "FAIL | $*"; exit 1; }

case "$BACKUP_KEEP" in ''|*[!0-9]*|0) die "MONITOR_REBUILD_BACKUP_KEEP 必须是正整数：$BACKUP_KEEP" ;; esac
case "$LOG_MAX_BYTES" in ''|*[!0-9]*) die "MONITOR_REBUILD_LOG_MAX_BYTES 必须是非负整数：$LOG_MAX_BYTES" ;; esac
case "$LOG_KEEP" in ''|*[!0-9]*) die "MONITOR_REBUILD_LOG_KEEP 必须是非负整数：$LOG_KEEP" ;; esac

# 日志轮转：只轮转自己的 rebuild.log，历史文件按时间倒序保留 LOG_KEEP 份。
rotate_rebuild_log() {
  [ -f "$REBUILD_LOG" ] || return 0
  local size
  size="$(wc -c < "$REBUILD_LOG" 2>/dev/null || echo 0)"
  [ "$size" -gt "$LOG_MAX_BYTES" ] || return 0
  local rotated="$REBUILD_LOG.$(date '+%Y%m%d-%H%M%S')"
  mv "$REBUILD_LOG" "$rotated" 2>/dev/null || return 1
  # 只匹配 rebuild.log.<时间戳>，避免误删别的日志。
  ls -1t "$REBUILD_LOG".* 2>/dev/null | tail -n "+$((LOG_KEEP + 1))" | while IFS= read -r old; do
    rm -f -- "$old"
  done
  return 0
}

# 备份清理：只删本脚本生成的 rebuild-backup-YYYYMMDD-HHMMSS-PID 目录，且只保留最近 N 份。
prune_rebuild_backups() {
  local keep="$1"
  local removed=0 path
  while IFS= read -r path; do
    [ -n "$path" ] || continue
    [ "$path" = "$BACKUP_DIR" ] && continue
    case "$(basename "$path")" in
      rebuild-backup-[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]-[0-9][0-9][0-9][0-9][0-9][0-9]-[0-9]*) ;;
      *) continue ;;
    esac
    rm -rf -- "$path" || return 1
    removed=$((removed + 1))
  done < <(
    find "$RUNTIME_DIR" -maxdepth 1 -type d -name 'rebuild-backup-*' -printf '%T@ %p\n' 2>/dev/null |
      sort -rn | awk -v keep="$keep" 'NR > keep {sub(/^[^ ]+ /, ""); print}'
  )
  [ "$removed" -eq 0 ] || {
    say "MONITOR REBUILD | PRUNE | backups removed=$removed keep=$keep"
    log_line "PRUNE | backups removed=$removed keep=$keep"
  }
  return 0
}

[ -f "$MON_SRC" ] || die "缺少模板 $MON_SRC"
[ -f "$SELF_SRC" ] || die "缺少模板 $SELF_SRC"
[ -f "$SUPERVISORD_CONF" ] || die "找不到 $SUPERVISORD_CONF；这台机器不是 AIO supervisor 环境"
grep -Fq '/opt/gem/supervisord/*.conf' "$SUPERVISORD_CONF" ||
  die "$SUPERVISORD_CONF 缺少 /opt/gem/supervisord/*.conf include"
command -v supervisorctl >/dev/null 2>&1 || die "找不到 supervisorctl"

if [ "$(id -u)" -eq 0 ]; then
  SUDO=()
else
  SUDO=(sudo -n)
fi
"${SUDO[@]}" supervisorctl -c "$SUPERVISORD_CONF" pid >/dev/null 2>&1 ||
  die "supervisorctl 不可用或需要交互 sudo；请先确认平台 supervisor 已启动"

if [ "$DRY_RUN" -eq 0 ]; then
  mkdir -p "$RUNTIME_DIR"
  if command -v flock >/dev/null 2>&1; then
    exec 7>"$REBUILD_LOCK"
    flock -n 7 || die "已有另一个监控重建在执行"
  fi
  if ! rotate_rebuild_log; then
    say "MONITOR REBUILD | WARN | rebuild.log 轮转失败"
    log_line "WARN | log rotate failed"
  fi
fi

STAMP="$(date '+%Y%m%d-%H%M%S')-$$"
BACKUP_DIR="$RUNTIME_DIR/rebuild-backup-$STAMP"
say "MONITOR REBUILD | START | root=$ROOT"
log_line "START | root=$ROOT | dry_run=$DRY_RUN | backup=$BACKUP_DIR"

run_cmd() {
  if [ "$DRY_RUN" -eq 1 ]; then
    say "DRY | $*"
    return 0
  fi
  "$@"
}

status_of() {
  "${SUDO[@]}" supervisorctl -c "$SUPERVISORD_CONF" status "$1" 2>&1 || true
}

pid_of() {
  status_of "$1" | sed -n 's/.* pid \([0-9][0-9]*\).*/\1/p' | head -1
}

state_of() {
  printf '%s\n' "$1" | grep -oE 'RUNNING|STARTING|BACKOFF|FATAL|STOPPED|EXITED' | head -1
}

# 1. 只差异备份：先比较部署配置与模板；一致且没有暂停标记时，不创建备份目录。
#    缺失配置没有旧文件可备份，直接安装；有差异时只复制有差异的那份。
CONFIG_DIFF=0
CONFIG_MISSING=0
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

NEED_BACKUP_DIR=0
[ "$CONFIG_DIFF" -eq 1 ] && NEED_BACKUP_DIR=1
[ -e "$PAUSE" ] && [ "$KEEP_PAUSE" -eq 0 ] && NEED_BACKUP_DIR=1

if [ "$NEED_BACKUP_DIR" -eq 0 ]; then
  BACKUP_DIR=""
  reason="配置与模板一致"
  [ "$CONFIG_MISSING" -eq 1 ] && reason="配置缺失且无旧文件可备份"
  say "MONITOR REBUILD | BACKUP | SKIP | $reason"
  log_line "BACKUP | SKIP | $reason"
else
  if [ "$DRY_RUN" -eq 0 ]; then
    mkdir -p "$BACKUP_DIR" || die "无法创建备份目录 $BACKUP_DIR"
  fi
  for pair in "$MON_SRC|$MON_DST" "$SELF_SRC|$SELF_DST"; do
    src="${pair%%|*}"
    dst="${pair#*|}"
    [ -f "$dst" ] || continue
    cmp -s "$src" "$dst" && continue
    backup_file="$BACKUP_DIR/$(basename "$dst")"
    if ! run_cmd cp -p "$dst" "$backup_file"; then
      die "备份失败 $dst -> $backup_file"
    fi
  done
  say "MONITOR REBUILD | BACKUP | $BACKUP_DIR"
  log_line "BACKUP | $BACKUP_DIR"
fi

# 显式重建默认恢复自愈：把暂停标记归档到本次备份目录，避免“服务起来了但下次崩溃无人拉起”。
# 如果确实要继续暂停，用 --keep-pause。
if [ -e "$PAUSE" ]; then
  if [ "$KEEP_PAUSE" -eq 1 ]; then
    say "MONITOR REBUILD | WARN | 保留 selfheal.disabled，后续自愈仍暂停"
    log_line "WARN | keep selfheal.disabled"
  elif [ "$DRY_RUN" -eq 1 ]; then
    say "DRY | mv $PAUSE $BACKUP_DIR/selfheal.disabled"
  else
    mv "$PAUSE" "$BACKUP_DIR/selfheal.disabled" || die "无法归档暂停标记 $PAUSE"
    say "MONITOR REBUILD | RESUME | selfheal.disabled 已归档到备份目录"
    log_line "RESUME | archived selfheal.disabled"
  fi
fi

# 只清理本脚本生成的备份目录；保留最近 BACKUP_KEEP 份，当前这次一定在保留范围内。
if [ "$DRY_RUN" -eq 1 ]; then
  say "DRY | prune rebuild-backup dirs (keep $BACKUP_KEEP)"
else
  prune_rebuild_backups "$BACKUP_KEEP" || {
    say "MONITOR REBUILD | WARN | 旧备份清理失败，继续重建"
    log_line "WARN | prune backups failed"
  }
fi

# 2. 无条件安装两份模板；不依赖 ensure 的差异判断。
if ! run_cmd "${SUDO[@]}" mkdir -p "$SUPERVISORD_DIR"; then
  die "无法创建 $SUPERVISORD_DIR"
fi
if ! run_cmd "${SUDO[@]}" install -m 0644 "$MON_SRC" "$MON_DST"; then
  die "安装失败 $MON_DST"
fi
if ! run_cmd "${SUDO[@]}" install -m 0644 "$SELF_SRC" "$SELF_DST"; then
  die "安装失败 $SELF_DST"
fi
say "MONITOR REBUILD | CONFIG | monitor + selfheal"
log_line "CONFIG | $MON_DST | $SELF_DST"

# 3. 让 supervisor 重新读取配置。update 在进程已存在时可能返回非零，以最终 status 为准。
if ! run_cmd "${SUDO[@]}" supervisorctl -c "$SUPERVISORD_CONF" reread; then
  die "supervisorctl reread 失败"
fi
run_cmd "${SUDO[@]}" supervisorctl -c "$SUPERVISORD_CONF" update || true
say "MONITOR REBUILD | SUPERVISOR | reread + update"
log_line "SUPERVISOR | reread + update"

# 4. 补回 shell 登录钩子；失败会由最终 55 项自检暴露。
if [ "$NO_HOOKS" -eq 0 ]; then
  if ! run_cmd bash "$ROOT/scripts/install-shell-hooks.sh" --quiet; then
    say "MONITOR REBUILD | WARN | shell 钩子安装失败"
    log_line "WARN | shell hooks failed"
  else
    say "MONITOR REBUILD | HOOKS | installed"
    log_line "HOOKS | installed"
  fi
fi

# 5. 用 force 绕过 selfheal.disabled：显式重建应当恢复服务。
if [ "$DRY_RUN" -eq 1 ]; then
  say "DRY | bash scripts/ensure-live-monitor.sh --quiet --force"
  ensure_rc=0
else
  bash "$ROOT/scripts/ensure-live-monitor.sh" --quiet --force
  ensure_rc=$?
fi
say "MONITOR REBUILD | ENSURE | rc=$ensure_rc"
log_line "ENSURE | rc=$ensure_rc"

# 6. 等服务进入 RUNNING。STARTING 也算在启动中，最多等 20 秒。
if [ "$DRY_RUN" -eq 1 ]; then
  monitor_status="RUNNING (dry-run)"
  self_status="RUNNING (dry-run)"
else
  for _ in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20; do
    monitor_status="$(status_of "$MON_SERVICE")"
    self_status="$(status_of "$SELF_SERVICE")"
    case "$monitor_status" in *RUNNING*) ;; *) sleep 1; continue ;; esac
    case "$self_status" in *RUNNING*) break ;; *) sleep 1 ;; esac
  done
fi
monitor_state="$(state_of "$monitor_status")"
self_state="$(state_of "$self_status")"
say "MONITOR REBUILD | SERVICES | monitor ${monitor_state:-missing} | selfheal ${self_state:-missing}"
log_line "SERVICES | monitor ${monitor_status:-missing} | selfheal ${self_status:-missing}"

rc=0
[ "$ensure_rc" -eq 0 ] || rc=1
case "$monitor_status" in *RUNNING*) ;; *) rc=1 ;; esac
case "$self_status" in *RUNNING*) ;; *) rc=1 ;; esac

# 7. 最终自检：既验配置/权限/钩子，也验运行态。
check_summary="SKIP"
if [ "$NO_CHECK" -eq 0 ]; then
  if [ "$DRY_RUN" -eq 1 ]; then
    say "DRY | bash scripts/check-live-monitor-config.sh --quiet"
    check_summary="DRY"
  else
    check_out="$(bash "$ROOT/scripts/check-live-monitor-config.sh" --quiet 2>&1)"
    check_rc=$?
    check_summary="$(printf '%s\n' "$check_out" | grep -E '^CONFIG CHECK \|' | tail -1 || true)"
    [ -n "$check_summary" ] || check_summary="CONFIG CHECK | FAIL | 无汇总输出 | rc $check_rc"
    [ "$check_rc" -eq 0 ] || rc=1
    say "MONITOR REBUILD | CHECK | $check_summary"
    log_line "CHECK | $check_summary"
    if [ "$check_rc" -ne 0 ]; then
      printf '%s\n' "$check_out" >&2
    fi
  fi
fi

monitor_pid="$( [ "$DRY_RUN" -eq 1 ] && echo '-' || pid_of "$MON_SERVICE" )"
self_pid="$( [ "$DRY_RUN" -eq 1 ] && echo '-' || pid_of "$SELF_SERVICE" )"
check_brief="$(printf '%s\n' "$check_summary" | sed 's/^CONFIG CHECK | //')"
backup_label="${BACKUP_DIR:-none}"
if [ "$rc" -eq 0 ]; then
  say "MONITOR REBUILD | PASS | monitor pid ${monitor_pid:-?} | selfheal pid ${self_pid:-?} | checks $check_brief | backup $backup_label"
  log_line "PASS | monitor ${monitor_pid:-?} | selfheal ${self_pid:-?} | $check_summary | backup $backup_label"
else
  say "MONITOR REBUILD | FAIL | ensure=$ensure_rc | $check_brief | backup $backup_label"
  log_line "FAIL | ensure=$ensure_rc | $check_summary | backup $backup_label"
fi
exit "$rc"
