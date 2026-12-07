#!/usr/bin/env bash
# ===== 持续监控恢复演练（固化版）=====
# 用本地假站 + 假 Bark 跑完整链路：
#   503 连续 3 次 → 只发 1 次失败告警 → 恢复 200 → 发恢复通知 → alert 清零。
# 隔离运行：复制脚本到独立 repo，独立 state/lock，不碰生产 current 和正式站。
#
# 用法：
#   bash scripts/test-live-monitor-recovery.sh
#   npm run test:monitor-recovery
set -euo pipefail
LC_ALL=C

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
STAMP="$(date +%Y%m%d-%H%M%S)"
DRILL="$ROOT/.runtime/monitor/recovery-drill/$STAMP"
REPO="$DRILL/repo"
STATE="$REPO/.runtime/monitor/state"
FAIL_FLAG="$DRILL/fail"
BARK_LOG="$DRILL/bark.log"
MOCK_LOG="$DRILL/mock.log"
VERSION="$(tr -d '[:space:]' < "$ROOT/VERSION")"

mkdir -p "$REPO/scripts" "$REPO/.runtime/monitor" "$DRILL"
cp "$ROOT/scripts/live-monitor.sh" "$ROOT/scripts/live-monitor-lease.sh" "$ROOT/scripts/post-release-watch.sh" "$REPO/scripts/"
cp "$ROOT/VERSION" "$REPO/VERSION"
: > "$BARK_LOG"
touch "$FAIL_FLAG"

MOCK_PID=""
MON_PID=""

cleanup() {
  if [ -n "$MON_PID" ] && kill -0 "$MON_PID" 2>/dev/null; then
    kill -TERM "$MON_PID" 2>/dev/null || true
    wait "$MON_PID" 2>/dev/null || true
  fi
  if [ -n "$MOCK_PID" ] && kill -0 "$MOCK_PID" 2>/dev/null; then
    kill -TERM "$MOCK_PID" 2>/dev/null || true
    wait "$MOCK_PID" 2>/dev/null || true
  fi
}
trap cleanup EXIT

fail() {
  echo "RECOVERY DRILL | FAIL | $* | evidence $DRILL" >&2
  exit 1
}

status_line() {
  cat "$STATE/status" 2>/dev/null || true
}

wait_status() {
  local pattern="$1" timeout="${2:-25}" i
  for ((i=0; i<timeout*5; i++)); do
    if status_line | grep -Eq "$pattern"; then
      return 0
    fi
    sleep 0.2
  done
  return 1
}

python3 "$ROOT/test/fixtures/live-monitor-mock.py" \
  --fail-file "$FAIL_FLAG" --bark-log "$BARK_LOG" --version "$VERSION" \
  > "$MOCK_LOG" 2>&1 &
MOCK_PID=$!

for ((i=0; i<50; i++)); do
  grep -q 'MOCK READY' "$MOCK_LOG" && break
  sleep 0.2
done
READY="$(grep -m1 'MOCK READY' "$MOCK_LOG" || true)"
[ -n "$READY" ] || fail "mock server 未就绪"
SITE_PORT="$(printf '%s\n' "$READY" | sed -n 's/.*site=\([0-9][0-9]*\).*/\1/p')"
BARK_PORT="$(printf '%s\n' "$READY" | sed -n 's/.*bark=\([0-9][0-9]*\).*/\1/p')"
[ -n "$SITE_PORT" ] && [ -n "$BARK_PORT" ] || fail "mock 端口解析失败：$READY"

BARK_URL="http://127.0.0.1:${BARK_PORT}/bark" \
MONITOR_TEST_FAST=1 \
MONITOR_LOCK="$REPO/.runtime/monitor/drill.lock" \
  bash "$REPO/scripts/live-monitor.sh" \
    --base "http://127.0.0.1:${SITE_PORT}/" \
    --version "$VERSION" \
    --interval 1 \
    --state-dir "$STATE" \
    --no-wake >/dev/null 2>&1 &
MON_PID=$!

wait_status 'checks [3-9][0-9]* .*alert 1' 30 || fail "3 次失败后没有进入 alert=1：$(status_line)"
grep -q 'ALERT SENT | .*连续 3 次失败' "$STATE/live-monitor.log" || fail "缺少失败告警日志"
[ "$(grep -c '连续 3 次失败' "$BARK_LOG" || true)" -eq 1 ] || fail "失败告警应恰好 1 条"

# 故障消失，下一轮应恢复并只发一次恢复通知。
rm -f "$FAIL_FLAG"
wait_status 'pass [1-9][0-9]* .*alert 0' 20 || fail "恢复后没有进入 pass>0/alert=0：$(status_line)"
grep -q 'ALERT SENT | .*已恢复' "$STATE/live-monitor.log" || fail "缺少恢复通知日志"
[ "$(grep -c '已恢复' "$BARK_LOG" || true)" -eq 1 ] || fail "恢复通知应恰好 1 条"

kill -TERM "$MON_PID" 2>/dev/null || true
wait "$MON_PID" 2>/dev/null || true
MON_PID=""
status_line | grep -q '^stopped ' || fail "停止后状态不是 stopped：$(status_line)"

grep -q '^stopped ' "$STATE/status"
echo "RECOVERY DRILL | PASS | fail 3 | alert 1 | recovered pass 1 | alert 0 | bark 2 | evidence $DRILL"
