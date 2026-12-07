#!/usr/bin/env bash
# ===== 跨容器租约演练 =====
# 验证：同一租约只有一个 owner；新鲜租约拒绝抢占；过期租约可 takeover；
#       并发 claim 只有一个成功；heartbeat 会刷新。
set -uo pipefail
LC_ALL=C

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
LIB="$ROOT/scripts/live-monitor-lease.sh"
TMP="$(mktemp -d "${TMPDIR:-/tmp}/neon-lease-drill.XXXXXX")"
trap 'rm -rf "$TMP"' EXIT

fail() {
  echo "LEASE TEST | FAIL | $*" >&2
  exit 1
}

LEASE_RUNTIME="$TMP/monitor"
LEASE_DIR="$LEASE_RUNTIME/live-monitor.lease"
LEASE_LOG="$LEASE_RUNTIME/lease.log"
LEASE_TTL=2
LEASE_HEARTBEAT_INTERVAL=1
LEASE_WAIT_INTERVAL=1
LEASE_OWNER_ID=owner-a
# shellcheck disable=SC1090
. "$LIB"
lease_init

lease_claim || fail "owner-a 首次 claim 失败"
lease_is_owner || fail "owner-a 不是 owner"
( LEASE_OWNER_ID=owner-b; lease_init; lease_claim ) >/dev/null 2>&1
[ $? -ne 0 ] || fail "新鲜租约被 owner-b 抢占"
LEASE_OWNER_ID=owner-a
lease_is_owner || fail "owner-a 的租约被误改"

lease_release || fail "owner-a 释放失败"
LEASE_OWNER_ID=owner-b
lease_init
lease_claim || fail "释放后 owner-b 无法 claim"
lease_is_owner || fail "owner-b 不是新 owner"

# 模拟 owner-b 失联：把 heartbeat 改成很旧的 epoch，owner-c 应 takeover。
printf '1 %s\n' "owner-b" > "$LEASE_DIR/heartbeat"
LEASE_OWNER_ID=owner-c
lease_init
lease_claim || fail "过期租约未被 owner-c takeover"
lease_is_owner || fail "owner-c takeover 后不是 owner"
LEASE_OWNER_ID=owner-b
lease_is_owner && fail "旧 owner-b 仍认为自己是 owner"

# 并发 claim：只有一个进程能成功。
CONC="$TMP/concurrent"
mkdir -p "$CONC"
WINNERS="$TMP/winners"
: > "$WINNERS"
for i in 1 2 3 4 5; do
  (
    LEASE_RUNTIME="$CONC"
    LEASE_DIR="$CONC/live-monitor.lease"
    LEASE_LOG="$CONC/lease.log"
    LEASE_TTL=30
    LEASE_OWNER_ID="owner-$i"
    # shellcheck disable=SC1090
    . "$LIB"
    lease_init
    if lease_claim; then
      echo "$i" >> "$WINNERS"
    fi
  ) &
done
wait
[ "$(wc -l < "$WINNERS" | tr -d ' ')" -eq 1 ] || fail "并发 claim 成功数不是 1：$(cat "$WINNERS")"
winner="$(cat "$WINNERS")"
[ "$(cat "$CONC/live-monitor.lease/owner")" = "owner-$winner" ] || fail "并发 owner 文件不一致"

# heartbeat 刷新：owner-d 启动心跳后，epoch 应向前走。
LEASE_RUNTIME="$TMP/heartbeat"
LEASE_DIR="$LEASE_RUNTIME/live-monitor.lease"
LEASE_LOG="$LEASE_RUNTIME/lease.log"
LEASE_TTL=5
LEASE_HEARTBEAT_INTERVAL=1
LEASE_OWNER_ID=owner-d
lease_init
lease_claim || fail "owner-d claim 失败"
old_hb="$(lease_heartbeat_epoch)"
( lease_heartbeat_loop "$$" ) &
HB_PID=$!
sleep 2
new_hb="$(lease_heartbeat_epoch)"
kill "$HB_PID" 2>/dev/null || true
wait "$HB_PID" 2>/dev/null || true
[ -n "$old_hb" ] && [ -n "$new_hb" ] || fail "heartbeat 没有写入"
[ "$new_hb" -gt "$old_hb" ] || fail "heartbeat 未刷新：$old_hb -> $new_hb"
lease_release

echo "LEASE TEST | PASS | fresh-reject | release-reclaim | stale-takeover | concurrent-winner $winner | heartbeat-refresh $old_hb->$new_hb"
