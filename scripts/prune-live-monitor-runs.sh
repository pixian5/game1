#!/usr/bin/env bash
# ===== 监控运行目录轮转（PRUNE LIVE MONITOR RUNS）=====
# 只处理 .runtime/monitor/<版本>-<时间> 形式的运行目录，默认保留最近 30 个。
#
# 安全边界：
#   - 不删 current 符号链接指向的目录；
#   - 不删 status 首列为 running 的目录（可能是其它容器实例）；
#   - 不删 600 秒内新建/更新过的目录，避免误伤正在启动的实例；
#   - 不碰 selfheal-drill / inheritance-drill / recovery-drill / version-drill；
#   - 不碰 stale-locks / archive / 锁文件 / 日志文件。
#
# 用法：
#   scripts/prune-live-monitor-runs.sh                 # 只看计划，不删（默认 dry-run）
#   scripts/prune-live-monitor-runs.sh --apply         # 真正删除超期目录
#   scripts/prune-live-monitor-runs.sh --keep 30       # 保留最近 N 个
#   scripts/prune-live-monitor-runs.sh --min-age 600   # 至少 600 秒的目录才可删
#   scripts/prune-live-monitor-runs.sh --runtime <dir> # 指定运行目录，测试用
set -uo pipefail
LC_ALL=C

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
RUNTIME_DIR="$ROOT/.runtime/monitor"
KEEP="${MONITOR_KEEP_RUNS:-30}"
MIN_AGE="${MONITOR_RUN_MIN_AGE_SECONDS:-600}"
APPLY=0
QUIET=0

usage() {
  sed -n '2,22p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'
}

while [ $# -gt 0 ]; do
  case "$1" in
    --apply) APPLY=1; shift ;;
    --dry-run) APPLY=0; shift ;;
    --quiet) QUIET=1; shift ;;
    --keep) KEEP="${2:-}"; shift 2 ;;
    --keep=*) KEEP="${1#*=}"; shift ;;
    --min-age) MIN_AGE="${2:-}"; shift 2 ;;
    --min-age=*) MIN_AGE="${1#*=}"; shift ;;
    --runtime) RUNTIME_DIR="${2:-}"; shift 2 ;;
    --runtime=*) RUNTIME_DIR="${1#*=}"; shift ;;
    -h|--help) usage; exit 0 ;;
    *) echo "未知参数：$1" >&2; exit 64 ;;
  esac
done

# 只接受正整数，避免空值/0/负值造成“全删”或无效轮转。
[[ "$KEEP" =~ ^[0-9]+$ ]] && [ "$KEEP" -ge 1 ] || { echo "KEEP 必须是 >=1 的整数：$KEEP" >&2; exit 64; }
[[ "$MIN_AGE" =~ ^[0-9]+$ ]] || { echo "MIN_AGE 必须是非负整数：$MIN_AGE" >&2; exit 64; }
[ -n "$RUNTIME_DIR" ] || { echo "RUNTIME_DIR 不能为空" >&2; exit 64; }
# 拒绝明显危险的目标：根目录或过短路径。
case "$(readlink -f "$RUNTIME_DIR" 2>/dev/null || echo "$RUNTIME_DIR")" in
  /|/home|/home/user|/tmp) echo "拒绝轮转危险路径：$RUNTIME_DIR" >&2; exit 64 ;;
esac
[ -d "$RUNTIME_DIR" ] || { echo "运行目录不存在：$RUNTIME_DIR" >&2; exit 0; }

PRUNE_LOG="$RUNTIME_DIR/prune.log"
NOW="$(date +%s)"

log_prune() {
  local line
  line="$(date '+%F %T %z') | $*"
  printf '%s\n' "$line" >> "$PRUNE_LOG"
  [ "$QUIET" -eq 1 ] || printf '%s\n' "$line"
}

# 运行目录名必须严格匹配“语义版本-YYYYMMDD-HHMMSS”，
# 防止把 selfheal-drill、stale-locks 或用户目录当成运行目录。
is_run_dir() {
  local base="$1"
  [[ "$base" =~ ^[0-9]+\.[0-9]+\.[0-9]+-[0-9]{8}-[0-9]{6}$ ]]
}

# 取目录状态首列；没有 status 视为 stopped（可轮转）。
run_state() {
  local dir="$1" state
  [ -f "$dir/status" ] || { echo stopped; return; }
  state="$(sed -n '1s/^[[:space:]]*\([^|]*\).*/\1/p' "$dir/status" 2>/dev/null | xargs)"
  printf '%s' "${state:-stopped}"
}

# 按 mtime 从新到旧列出运行目录；目录名里带时间，但 mtime 更可靠。
mapfile -t ALL < <(
  find "$RUNTIME_DIR" -maxdepth 1 -mindepth 1 -type d -printf '%T@\t%p\n' 2>/dev/null \
    | sort -rn \
    | cut -f2- \
    | while IFS= read -r dir; do
        is_run_dir "$(basename "$dir")" && printf '%s\n' "$dir"
      done
)

CURRENT="$(readlink -f "$RUNTIME_DIR/current" 2>/dev/null || true)"
BEFORE_BYTES="$(du -sb "$RUNTIME_DIR" 2>/dev/null | awk '{print $1}' || echo 0)"
KEPT=0
REMOVED=0
SKIPPED_CURRENT=0
SKIPPED_RUNNING=0
SKIPPED_RECENT=0
REMOVED_PATHS=()

for idx in "${!ALL[@]}"; do
  dir="${ALL[$idx]}"
  base="$(basename "$dir")"
  is_run_dir "$base" || continue

  # 最新的 KEEP 个一律保留。
  if [ "$idx" -lt "$KEEP" ]; then
    KEPT=$((KEPT + 1))
    continue
  fi

  # current 目标无论多旧都保留，避免删掉正在使用的运行目录。
  if [ -n "$CURRENT" ] && [ "$(readlink -f "$dir" 2>/dev/null || true)" = "$CURRENT" ]; then
    SKIPPED_CURRENT=$((SKIPPED_CURRENT + 1))
    continue
  fi

  # 其它容器可能仍显示 running；当前 PID namespace 看不到它，保守跳过。
  if [ "$(run_state "$dir")" = "running" ]; then
    SKIPPED_RUNNING=$((SKIPPED_RUNNING + 1))
    continue
  fi

  # 新目录可能是另一个实例刚启动的，至少等 MIN_AGE 秒再评估。
  mtime="$(stat -c %Y "$dir" 2>/dev/null || echo "$NOW")"
  age=$((NOW - mtime))
  if [ "$age" -lt "$MIN_AGE" ]; then
    SKIPPED_RECENT=$((SKIPPED_RECENT + 1))
    continue
  fi

  REMOVED_PATHS+=("$dir")
done

if [ "$APPLY" -eq 0 ]; then
  log_prune "PRUNE DRY RUN | runtime $RUNTIME_DIR | keep $KEEP | min_age ${MIN_AGE}s | candidates ${#REMOVED_PATHS[@]} | kept $KEPT | skipped_current $SKIPPED_CURRENT | skipped_running $SKIPPED_RUNNING | skipped_recent $SKIPPED_RECENT"
  for dir in "${REMOVED_PATHS[@]}"; do
    [ "$QUIET" -eq 1 ] || printf 'WOULD REMOVE | %s\n' "$dir"
  done
  exit 0
fi

for dir in "${REMOVED_PATHS[@]}"; do
  base="$(basename "$dir")"
  # 双重校验：再次确认名字、父目录和 current，绝不递归删除意外路径。
  is_run_dir "$base" || { log_prune "SKIP UNSAFE | $dir"; continue; }
  [ "$(dirname "$dir")" = "$RUNTIME_DIR" ] || { log_prune "SKIP OUTSIDE | $dir"; continue; }
  if [ -n "$CURRENT" ] && [ "$(readlink -f "$dir" 2>/dev/null || true)" = "$CURRENT" ]; then
    SKIPPED_CURRENT=$((SKIPPED_CURRENT + 1))
    continue
  fi
  if rm -rf -- "$dir"; then
    REMOVED=$((REMOVED + 1))
    log_prune "REMOVE | $dir"
  else
    log_prune "REMOVE FAIL | $dir"
  fi
done

AFTER_BYTES="$(du -sb "$RUNTIME_DIR" 2>/dev/null | awk '{print $1}' || echo 0)"
FREED=$((BEFORE_BYTES - AFTER_BYTES))
[ "$FREED" -ge 0 ] || FREED=0
log_prune "PRUNE APPLY | runtime $RUNTIME_DIR | keep $KEEP | removed $REMOVED | freed ${FREED}B | candidates ${#REMOVED_PATHS[@]} | skipped_current $SKIPPED_CURRENT | skipped_running $SKIPPED_RUNNING | skipped_recent $SKIPPED_RECENT"
