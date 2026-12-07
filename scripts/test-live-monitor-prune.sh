#!/usr/bin/env bash
# ===== 监控运行目录轮转演练 =====
# 用临时目录验证：只保留最近 N 个；current/running/新目录/演练目录不受影响。
set -uo pipefail
LC_ALL=C

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PRUNE="$ROOT/scripts/prune-live-monitor-runs.sh"
TMP="$(mktemp -d "${TMPDIR:-/tmp}/neon-prune-drill.XXXXXX")"
RT="$TMP/monitor"
trap 'rm -rf "$TMP"' EXIT
mkdir -p "$RT"

fail() {
  echo "PRUNE TEST | FAIL | $*" >&2
  exit 1
}

run_name() {
  printf '0.9.93-20260101-%06d' "$1"
}

make_run() {
  local name="$1" age="$2" state="${3:-stopped}"
  local dir="$RT/$name"
  mkdir -p "$dir"
  printf '%s | pid 0 | interval 300s | test\n' "$state" > "$dir/status"
  printf 'test log\n' > "$dir/live-monitor.log"
  touch -d "${age} seconds ago" "$dir"
}

# 9 个运行目录：001 最老且是 current，002 是 running，003 是刚更新的目录。
# 其余 004..009 都是可轮转的旧目录；selfheal-drill/stale-locks 必须保留。
make_run "$(run_name 1)" 32400 stopped
make_run "$(run_name 2)" 28800 running
make_run "$(run_name 3)" 20 stopped
make_run "$(run_name 4)" 25200 stopped
make_run "$(run_name 5)" 21600 stopped
make_run "$(run_name 6)" 18000 stopped
make_run "$(run_name 7)" 14400 stopped
make_run "$(run_name 8)" 10800 stopped
make_run "$(run_name 9)" 7200 stopped
ln -s "$RT/$(run_name 1)" "$RT/current"
mkdir -p "$RT/selfheal-drill" "$RT/stale-locks"
printf 'keep\n' > "$RT/selfheal-drill/evidence.txt"

before="$(find "$RT" -maxdepth 1 -type d -name '0.9.93-*' | wc -l)"
dry="$(bash "$PRUNE" --runtime "$RT" --keep 3 --min-age 600)"
dry_count="$(find "$RT" -maxdepth 1 -type d -name '0.9.93-*' | wc -l)"
[ "$dry_count" -eq "$before" ] || fail "dry-run 不应删除目录：$before -> $dry_count"
printf '%s\n' "$dry" | grep -q 'candidates 4' || fail "dry-run 候选数不为 4：$dry"

bash "$PRUNE" --runtime "$RT" --keep 3 --min-age 600 --apply >/dev/null || fail "apply 执行失败"
after="$(find "$RT" -maxdepth 1 -type d -name '0.9.93-*' | wc -l)"
[ "$after" -eq 5 ] || fail "apply 后应保留 5 个目录，实际 $after"

for keep in 1 2 3 8 9; do
  [ -d "$RT/$(run_name "$keep")" ] || fail "应保留目录 $keep"
done
for gone in 4 5 6 7; do
  [ ! -e "$RT/$(run_name "$gone")" ] || fail "应删除目录 $gone"
done
[ -d "$RT/selfheal-drill" ] || fail "删除了 selfheal-drill"
[ -d "$RT/stale-locks" ] || fail "删除了 stale-locks"
[ -L "$RT/current" ] || fail "删除了 current 符号链接"
[ "$(readlink -f "$RT/current")" = "$RT/$(run_name 1)" ] || fail "current 指向被改变"
[ -f "$RT/prune.log" ] || fail "没有写 prune.log"

echo "PRUNE TEST | PASS | before $before | after $after | removed 4 | keep 3 | current/running/recent/drill protected"
