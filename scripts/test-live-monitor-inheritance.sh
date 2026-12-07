#!/usr/bin/env bash
# ===== 持续监控锁 fd 继承验收（固化版）=====
# 验证两件事：
#   1. 主进程持有 flock 锁 fd 时，sleep/检查子进程不会继承这把锁；
#   2. 主进程被 SIGKILL 后，残留 sleep 子进程不会继续占锁，同锁可以立即重启。
#
# 隔离运行：复制脚本到独立 repo，独立 state/lock，不碰生产 current 和正式站。
#
# 用法：
#   bash scripts/test-live-monitor-inheritance.sh
#   npm run test:monitor-inheritance
set -euo pipefail
LC_ALL=C

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
STAMP="$(date +%Y%m%d-%H%M%S)"
DRILL="$ROOT/.runtime/monitor/inheritance-drill/$STAMP"
REPO="$DRILL/repo"
STATE="$DRILL/state"
RESTART_STATE="$DRILL/restart-state"
LOCK="$DRILL/live-monitor.lock"
FAIL_FLAG="$DRILL/fail"          # 故意不创建，假站正常响应
BARK_LOG="$DRILL/bark.log"
MOCK_LOG="$DRILL/mock.log"
MON_LOG="$DRILL/monitor.out"
RESTART_LOG="$DRILL/restart.out"
VERSION="$(tr -d '[:space:]' < "$ROOT/VERSION")"

mkdir -p "$REPO/scripts" "$STATE" "$RESTART_STATE" "$DRILL"
cp "$ROOT/scripts/live-monitor.sh" "$ROOT/scripts/live-monitor-lease.sh" "$ROOT/scripts/post-release-watch.sh" "$REPO/scripts/"
cp "$ROOT/VERSION" "$REPO/VERSION"
: > "$BARK_LOG"

MOCK_PID=""
MON_PID=""
SLEEP_PID=""

cleanup() {
  [ -n "$MON_PID" ] && kill -TERM "$MON_PID" 2>/dev/null || true
  if [ -n "$SLEEP_PID" ]; then
    kill -TERM "$SLEEP_PID" 2>/dev/null || true
    sleep 0.2
    kill -KILL "$SLEEP_PID" 2>/dev/null || true
  fi
  [ -n "$MOCK_PID" ] && kill -TERM "$MOCK_PID" 2>/dev/null || true
  wait 2>/dev/null || true
}
trap cleanup EXIT

fail() {
  echo "INHERITANCE CHECK | FAIL | $* | evidence $DRILL" >&2
  exit 1
}

status_line() { cat "$STATE/status" 2>/dev/null || true; }

wait_status() {
  local pattern="$1" timeout="${2:-35}" i
  for ((i=0; i<timeout*10; i++)); do
    status_line | grep -Eq "$pattern" && return 0
    sleep 0.1
  done
  return 1
}

# 递归列出某 PID 的全部后代。`( ... ) &` 会先起 bash 子壳再 fork sleep，
# 只看直接子进程会漏掉真正的 sleep。
descendants() {
  local parent="$1" child
  for child in $(pgrep -P "$parent" 2>/dev/null || true); do
    printf '%s\n' "$child"
    descendants "$child"
  done
}

# 找某个 PID 的全部 fd 中指向锁文件的项。
lock_fds() {
  local pid="$1" fd target
  for fd in /proc/"$pid"/fd/*; do
    [ -e "$fd" ] || continue
    target="$(readlink "$fd" 2>/dev/null || true)"
    [ "$target" = "$LOCK" ] && printf '%s:%s\n' "$pid" "${fd##*/}"
  done
}

python3 "$ROOT/test/fixtures/live-monitor-mock.py" \
  --fail-file "$FAIL_FLAG" --bark-log "$BARK_LOG" --version "$VERSION" \
  > "$MOCK_LOG" 2>&1 &
MOCK_PID=$!

for ((i=0; i<50; i++)); do
  grep -q 'MOCK READY' "$MOCK_LOG" 2>/dev/null && break
  sleep 0.2
done
READY="$(grep -m1 'MOCK READY' "$MOCK_LOG" || true)"
[ -n "$READY" ] || fail "mock server 未就绪"
SITE_PORT="$(printf '%s\n' "$READY" | sed -n 's/.*site=\([0-9][0-9]*\).*/\1/p')"
BARK_PORT="$(printf '%s\n' "$READY" | sed -n 's/.*bark=\([0-9][0-9]*\).*/\1/p')"
[ -n "$SITE_PORT" ] && [ -n "$BARK_PORT" ] || fail "mock 端口解析失败：$READY"

BARK_URL="http://127.0.0.1:${BARK_PORT}/bark" \
MONITOR_TEST_FAST=1 \
MONITOR_LOCK="$LOCK" \
  bash "$REPO/scripts/live-monitor.sh" \
    --base "http://127.0.0.1:${SITE_PORT}/" \
    --version "$VERSION" \
    --interval 30 \
    --state-dir "$STATE" \
    --no-wake > "$MON_LOG" 2>&1 &
MON_PID=$!

wait_status 'pass 1 .*fail 0' 35 || fail "监控未完成首检：$(status_line)"
[ -e "$LOCK" ] || fail "锁文件未创建"

# 主进程应持有锁；子进程一个都不该持有。
MON_LOCK_FDS="$(lock_fds "$MON_PID" || true)"
[ -n "$MON_LOCK_FDS" ] || fail "主进程没有持有锁 fd（锁模型异常）"

# 等到 sleep 子进程出现（interval 30，窗口足够）。
for ((i=0; i<100; i++)); do
  for pid in $(descendants "$MON_PID"); do
    # 只抓主循环的 `sleep 30`，不要把租约库的 `sleep 1` 心跳当成主循环子进程。
    [ "$(ps -o comm= -p "$pid" 2>/dev/null || true)" = "sleep" ]       && [ "$(ps -o args= -p "$pid" 2>/dev/null || true)" = "sleep 30" ]       && SLEEP_PID="$pid" && break
  done
  [ -n "$SLEEP_PID" ] && break
  sleep 0.1
done
[ -n "$SLEEP_PID" ] || fail "没有捕获到 sleep 子进程"

VIOLATIONS=""
for pid in $(descendants "$MON_PID"); do
  found="$(lock_fds "$pid" || true)"
  [ -z "$found" ] || VIOLATIONS="${VIOLATIONS}${found} "
done

# 再连续采样 5 秒，覆盖检查子进程（post-release-watch/curl）的短生命周期。
for ((i=0; i<100; i++)); do
  for pid in $(descendants "$MON_PID"); do
    found="$(lock_fds "$pid" || true)"
    [ -z "$found" ] || VIOLATIONS="${VIOLATIONS}${found} "
  done
  sleep 0.05
done

[ -z "$VIOLATIONS" ] || fail "发现子进程继承锁 fd：$VIOLATIONS"

# 强杀主进程，留下 interval 30 的 sleep 子进程；同锁立即重启必须成功。
kill -KILL "$MON_PID"
wait "$MON_PID" 2>/dev/null || true
MON_PID=""

if [ -n "$SLEEP_PID" ] && kill -0 "$SLEEP_PID" 2>/dev/null; then
  echo "LEFTOVER CHILD | pid $SLEEP_PID | 仍在运行，用于验证锁是否被继承"
else
  fail "sleep 子进程未存活，无法验证强杀后的锁释放"
fi

# 强杀后原租约仍是新鲜的；重启使用独立租约目录，专门验证本地锁已释放，
# 避免被 LEASE BUSY 提前退出而假通过。
BARK_URL="http://127.0.0.1:${BARK_PORT}/bark" \
MONITOR_TEST_FAST=1 \
MONITOR_LOCK="$LOCK" \
MONITOR_LEASE_RUNTIME="$DRILL/restart-lease" \
  bash "$REPO/scripts/live-monitor.sh" \
    --base "http://127.0.0.1:${SITE_PORT}/" \
    --version "$VERSION" \
    --once \
    --state-dir "$RESTART_STATE" \
    --no-wake > "$RESTART_LOG" 2>&1
RC=$?

[ "$RC" -eq 0 ] || fail "强杀后同锁重启失败（rc=$RC）：$(tail -3 "$RESTART_LOG")"
grep -q 'ALREADY RUNNING' "$RESTART_LOG" && fail "强杀后同锁重启被残留子进程占锁：$(cat "$RESTART_LOG")"

# 断言完成后清掉演练用的 sleep，避免每次测试都留下 5 分钟残留。
if [ -n "$SLEEP_PID" ] && kill -0 "$SLEEP_PID" 2>/dev/null; then
  kill -TERM "$SLEEP_PID" 2>/dev/null || true
  sleep 0.2
  kill -KILL "$SLEEP_PID" 2>/dev/null || true
fi

echo "INHERITANCE CHECK | PASS | monitor lock fd only in parent | descendants clean | restart after SIGKILL rc=0 | leftover-child $SLEEP_PID (cleaned) | evidence $DRILL"
