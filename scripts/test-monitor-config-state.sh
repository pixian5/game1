#!/usr/bin/env bash
# ===== 监控配置状态基线演练 =====
# 验证 owner 切换不会把旧 owner 的 fail 误判成新 owner 的恢复：
#   1. 首次无状态，pass 不发告警；
#   2. 旧 owner fail、新 owner pass：不发恢复；
#   3. 同 owner fail -> pass：发恢复；
#   4. 新 owner 首次 fail：仍发失败（真实故障不能吞）；
#   5. 同 owner pass -> fail：发失败；连续 fail：不重复；
#   6. 旧两字段状态没有 owner：不误发恢复；
#   7. 状态锁被占用时跳过，释放后恢复。
#
# 只读真实监控配置；状态和日志写临时目录；Bark 指向本地无效端口，
# 不向真实渠道发测试消息。用法：npm run test:monitor-config-state
set -uo pipefail
LC_ALL=C

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
CONF="/opt/gem/supervisord.conf"
if [ ! -f "$CONF" ]; then
  echo "CONFIG STATE DRILL | SKIP | 不是 AIO supervisor 环境"
  exit 0
fi

TMP="$(mktemp -d "${TMPDIR:-/tmp}/monitor-config-state.XXXXXX")"
STATE="$TMP/state"
LOG="$TMP/log"
LOCK="$TMP/lock"
trap 'rm -rf "$TMP"' EXIT

fail() {
  echo "CONFIG STATE DRILL | FAIL | $* | evidence $TMP" >&2
  exit 1
}

run_check() {
  local owner="$1" mode="${2:-pass}" conf="$CONF" rc=0
  [ "$mode" = "fail" ] && conf="/nonexistent/supervisord.conf"
  : > "$LOG"
  MONITOR_CONFIG_CHECK_STATE_FILE="$STATE" \
  MONITOR_CONFIG_CHECK_LOG="$LOG" \
  MONITOR_CONFIG_CHECK_LOCK="$LOCK" \
  MONITOR_CONFIG_CHECK_OWNER_ID="$owner" \
  MONITOR_SUPERVISORD_CONF="$conf" \
  BARK_URL="http://127.0.0.1:9" \
  bash "$ROOT/scripts/ensure-live-monitor.sh" --config-check >/dev/null 2>&1 || rc=$?
  return "$rc"
}

expect_state() {
  grep -q "^$1 " "$STATE" || fail "状态应为 $1，实际 $(cat "$STATE" 2>/dev/null || echo missing)"
}

expect_no_alert() {
  grep -q 'ALERT' "$LOG" && fail "不应有告警：$(cat "$LOG")"
  return 0
}

expect_alert() {
  grep -q "$1" "$LOG" || fail "缺少告警：$1"
}

# 1. 首次无状态，pass：只建基线，不告警。
rm -f "$STATE"
run_check test-a pass
[ "$?" -eq 0 ] || fail "首次 pass 退出码非 0"
expect_no_alert
expect_state pass
grep -q 'owner=test-a' "$STATE" || fail "状态缺 owner=test-a"

# 2. 旧 owner fail，新 owner pass：不得误发恢复。
printf 'fail 1 owner=test-b\n' > "$STATE"
run_check test-a pass
[ "$?" -eq 0 ] || fail "换 owner 后 pass 退出码非 0"
expect_no_alert
expect_state pass
grep -q 'action=none' "$LOG" || fail "换 owner 应记录 action=none"

# 3. 同 owner fail -> pass：发恢复。
printf 'fail 1 owner=test-a\n' > "$STATE"
run_check test-a pass
[ "$?" -eq 0 ] || fail "同 owner 恢复退出码非 0"
expect_alert '霓虹心事监控配置自检恢复'
grep -q 'action=alert-recover' "$LOG" || fail "缺少 alert-recover 状态记录"
expect_state pass

# 4. 新 owner 首次 fail：仍要发失败告警。
printf 'pass 1 owner=test-b\n' > "$STATE"
run_check test-a fail
[ "$?" -eq 1 ] || fail "缺失 supervisor 应返回 1"
expect_alert '霓虹心事监控配置自检失败'
grep -q 'action=alert-fail' "$LOG" || fail "缺少 alert-fail"
expect_state fail

# 4b. 旧 owner fail，新 owner 仍 fail：全局已经告警过，不重复。
printf 'fail 1 owner=test-b\n' > "$STATE"
run_check test-a fail
[ "$?" -eq 1 ] || fail "跨 owner 连续 fail 退出码应为 1"
expect_no_alert
grep -q 'action=none' "$LOG" || fail "跨 owner 连续 fail 应记录 action=none"
expect_state fail

# 5. 同 owner 连续 fail：不重复告警。
printf 'fail 1 owner=test-a\n' > "$STATE"
run_check test-a fail
[ "$?" -eq 1 ] || fail "连续 fail 退出码应为 1"
expect_no_alert
grep -q 'action=none' "$LOG" || fail "连续 fail 应记录 action=none"
expect_state fail

# 6. 旧两字段状态没有 owner：不误发恢复。
printf 'fail 1\n' > "$STATE"
run_check test-a pass
[ "$?" -eq 0 ] || fail "旧格式恢复退出码非 0"
expect_no_alert
grep -q 'previous=fail@unknown' "$LOG" || fail "旧格式应识别为 unknown owner"
expect_state pass

# 7. 状态锁被占用时跳过，不改状态、不发告警；释放后恢复执行。
if command -v flock >/dev/null 2>&1; then
  printf 'pass 1 owner=test-a\n' > "$STATE"
  flock "$LOCK" -c 'sleep 3' &
  holder=$!
  sleep 0.3
  run_check test-a pass
  [ "$?" -eq 0 ] || fail "状态锁占用时退出码应为 0"
  grep -q 'SKIP | 状态锁被占用' "$LOG" || fail "状态锁占用未记录 SKIP"
  expect_no_alert
  expect_state pass
  wait "$holder" 2>/dev/null || true
  run_check test-a pass
  [ "$?" -eq 0 ] || fail "状态锁释放后退出码非 0"
  grep -q '状态锁被占用' "$LOG" && fail "状态锁释放后仍被判定占用"
  expect_state pass
else
  echo "CONFIG STATE DRILL | SKIP | flock 不可用，跳过状态锁用例"
fi

echo "CONFIG STATE DRILL | PASS | owner-switch no-recovery | same-owner recovery | new-owner fail | no duplicate | legacy state | lock contention | evidence $TMP"
