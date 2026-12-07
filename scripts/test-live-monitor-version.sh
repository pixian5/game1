#!/usr/bin/env bash
# ===== 持续监控「盯版」演练 =====
# 验证三件事：
#   1) 本地 VERSION 已升、线上还是旧版 → pending 宽限，不按故障告警；
#   2) 线上切到目标版本 → 自动进入 version-watch 高频盯版；
#   3) 盯版窗口结束 → 回到常驻间隔并写汇总。
# 隔离运行：独立 repo 副本、独立 state/lock，不碰生产 current 和正式站。
#
# 用法：
#   bash scripts/test-live-monitor-version.sh
#   npm run test:monitor-version
set -euo pipefail
LC_ALL=C

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
STAMP="$(date +%Y%m%d-%H%M%S)"
DRILL="$ROOT/.runtime/monitor/version-drill/$STAMP"
REPO="$DRILL/repo"
STATE="$REPO/.runtime/monitor/state"
FAIL_FLAG="$DRILL/fail"
VERSION_FILE="$DRILL/live-version"
BARK_LOG="$DRILL/bark.log"
MOCK_LOG="$DRILL/mock.log"
OLD_VERSION="0.9.93"
NEW_VERSION="0.9.94"

mkdir -p "$REPO/scripts" "$REPO/.runtime/monitor" "$DRILL"
cp "$ROOT/scripts/live-monitor.sh" "$ROOT/scripts/live-monitor-lease.sh" "$ROOT/scripts/post-release-watch.sh" "$REPO/scripts/"
printf '%s\n' "$NEW_VERSION" > "$REPO/VERSION"
printf '%s\n' "$OLD_VERSION" > "$VERSION_FILE"
: > "$BARK_LOG"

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
  echo "VERSION DRILL | FAIL | $* | evidence $DRILL" >&2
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
  --fail-file "$FAIL_FLAG" --bark-log "$BARK_LOG" \
  --version "$OLD_VERSION" --version-file "$VERSION_FILE" \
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
MONITOR_PENDING_GRACE=30 \
MONITOR_VERSION_WATCH_SECONDS=5 \
MONITOR_VERSION_WATCH_INTERVAL=1 \
  bash "$REPO/scripts/live-monitor.sh" \
    --base "http://127.0.0.1:${SITE_PORT}/" \
    --interval 1 \
    --state-dir "$STATE" \
    --no-wake >/dev/null 2>&1 &
MON_PID=$!

# 1) 旧版在线：进入 pending，不按故障告警。
wait_status 'vstate pending .*pending [1-9][0-9]* .*alert 0' 20 || fail "旧版在线没有进入 pending：$(status_line)"
grep -q 'VERSION STATE | init -> pending' "$STATE/live-monitor.log" || fail "缺少 pending 状态日志"
[ "$(grep -c '连续 3 次失败' "$BARK_LOG" 2>/dev/null || true)" -eq 0 ] || fail "pending 阶段不应发失败告警"

# 2) 线上切到目标版本：自动进入 version-watch。
printf '%s\n' "$NEW_VERSION" > "$VERSION_FILE"
wait_status 'live 0.9.94 .*vstate in-sync .*mode version-watch' 20 || fail "版本切换后没有进入 version-watch：$(status_line)"
grep -q 'VERSION WATCH START | 0.9.93 -> 0.9.94' "$STATE/live-monitor.log" || fail "缺少盯版启动日志"
grep -q '版本切换' "$BARK_LOG" || fail "缺少版本切换 Bark"
grep -q 'VERSION WATCH START' "$STATE/versions.log" || fail "versions.log 缺少盯版启动记录"

# 3) 盯版窗口结束后回到 steady，并发汇总。
wait_status 'live 0.9.94 .*mode steady' 20 || fail "盯版结束后没有回到 steady：$(status_line)"
grep -q 'VERSION WATCH END | reason timeout' "$STATE/live-monitor.log" || fail "缺少盯版结束日志"
grep -q '盯版结束' "$BARK_LOG" || fail "缺少盯版结束 Bark"
grep -q 'VERSION WATCH END' "$STATE/versions.log" || fail "versions.log 缺少盯版结束记录"

kill -TERM "$MON_PID" 2>/dev/null || true
wait "$MON_PID" 2>/dev/null || true
MON_PID=""
status_line | grep -q '^stopped ' || fail "停止后状态不是 stopped：$(status_line)"

echo "VERSION DRILL | PASS | pending 0.9.93 -> live 0.9.94 | version-watch started | ended steady | evidence $DRILL"
