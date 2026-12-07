#!/usr/bin/env bash
# ===== 持续监控跨容器租约（LIVE MONITOR LEASE）=====
# 用途：多个 AIO 容器共享 /home/user，但 PID namespace 独立，flock 不可见。
# 用共享目录上的原子 mkdir + owner 文件 + heartbeat 选一个 owner。
#
# 约定：
#   - 租约目录 .runtime/monitor/live-monitor.lease/
#   - owner 文件：当前 owner id
#   - heartbeat 文件：epoch + owner id，owner 每 15 秒刷新
#   - heartbeat 超过 TTL（默认 90 秒）视为过期，允许 takeover
#
# 该文件只提供函数，由 live-monitor.sh source 使用；也可被测试脚本 source。
set -uo pipefail
LC_ALL=C

lease_now() { date +%s; }

lease_safe_id() {
  printf '%s' "$1" | tr -c 'A-Za-z0-9_.:-' '_' | cut -c1-120
}

lease_log() {
  local line
  mkdir -p "$LEASE_RUNTIME" 2>/dev/null || true
  if [ -f "$LEASE_LOG" ] && [ "$(stat -c %s "$LEASE_LOG" 2>/dev/null || echo 0)" -gt 204800 ]; then
    mv -f "$LEASE_LOG" "$LEASE_LOG.1" 2>/dev/null || true
  fi
  line="$(date '+%F %T %z') | [$$] | $*"
  printf '%s\n' "$line" >> "$LEASE_LOG" 2>/dev/null || true
  # 只写租约日志，不刷 supervisor stdout；live-monitor 自己的日志另行写。
}

lease_init() {
  LEASE_RUNTIME="${LEASE_RUNTIME:-${ROOT:-$PWD}/.runtime/monitor}"
  LEASE_DIR="${LEASE_DIR:-$LEASE_RUNTIME/live-monitor.lease}"
  LEASE_LOG="${LEASE_LOG:-$LEASE_RUNTIME/lease.log}"
  LEASE_TTL="${LEASE_TTL:-90}"
  LEASE_HEARTBEAT_INTERVAL="${LEASE_HEARTBEAT_INTERVAL:-15}"
  LEASE_WAIT_INTERVAL="${LEASE_WAIT_INTERVAL:-15}"

  [[ "$LEASE_TTL" =~ ^[0-9]+$ ]] && [ "$LEASE_TTL" -ge 2 ] || LEASE_TTL=90
  [[ "$LEASE_HEARTBEAT_INTERVAL" =~ ^[0-9]+$ ]] && [ "$LEASE_HEARTBEAT_INTERVAL" -ge 1 ] || LEASE_HEARTBEAT_INTERVAL=15
  [[ "$LEASE_WAIT_INTERVAL" =~ ^[0-9]+$ ]] && [ "$LEASE_WAIT_INTERVAL" -ge 1 ] || LEASE_WAIT_INTERVAL=15
  # heartbeat 必须明显短于 TTL，否则正常 owner 会被误判过期。
  [ "$LEASE_HEARTBEAT_INTERVAL" -lt "$LEASE_TTL" ] || LEASE_HEARTBEAT_INTERVAL=$((LEASE_TTL / 3))
  [ "$LEASE_HEARTBEAT_INTERVAL" -ge 1 ] || LEASE_HEARTBEAT_INTERVAL=1

  if [ -z "${LEASE_CONTAINER_ID:-}" ]; then
    local host boot
    host="$(hostname 2>/dev/null || echo unknown)"
    boot="$(cat /proc/sys/kernel/random/boot_id 2>/dev/null || echo no-boot)"
    LEASE_CONTAINER_ID="$(lease_safe_id "${host}-${boot}")"
  fi
  if [ -z "${LEASE_OWNER_ID:-}" ]; then
    LEASE_OWNER_ID="$(lease_safe_id "${LEASE_CONTAINER_ID}-$$-${RANDOM}")"
  fi
  mkdir -p "$LEASE_RUNTIME" 2>/dev/null || true
}

lease_owner() {
  [ -f "$LEASE_DIR/owner" ] && cat "$LEASE_DIR/owner" 2>/dev/null || true
}

lease_heartbeat_epoch() {
  [ -f "$LEASE_DIR/heartbeat" ] || return 0
  awk 'NR==1{print $1}' "$LEASE_DIR/heartbeat" 2>/dev/null || true
}

# 有合法 heartbeat 按 heartbeat 判断；刚创建但还没写 owner/heartbeat 的租约，
# 用目录 mtime 给一个 TTL 的宽限，避免两个 claimant 同时抢。
lease_fresh() {
  local hb now age mt
  now="$(lease_now)"
  hb="$(lease_heartbeat_epoch)"
  if [[ "$hb" =~ ^[0-9]+$ ]]; then
    age=$((now - hb))
    [ "$age" -le "$LEASE_TTL" ]
    return
  fi
  mt="$(stat -c %Y "$LEASE_DIR" 2>/dev/null || echo 0)"
  [ "$mt" -gt 0 ] || return 1
  age=$((now - mt))
  [ "$age" -le "$LEASE_TTL" ]
}

lease_is_owner() {
  [ -d "$LEASE_DIR" ] || return 1
  [ "$(lease_owner)" = "$LEASE_OWNER_ID" ] || return 1
  # 目录被 takeover 后，旧 owner 的路径可能已经指向新目录；inode 必须仍是自己那一份。
  if [ -n "${LEASE_INODE:-}" ] && [ "$(stat -c %i "$LEASE_DIR" 2>/dev/null || echo 0)" != "$LEASE_INODE" ]; then
    return 1
  fi
  lease_fresh
}

lease_write_heartbeat() {
  local tmp="$LEASE_DIR/heartbeat.tmp.$$"
  [ -d "$LEASE_DIR" ] || return 1
  if [ -n "${LEASE_INODE:-}" ] && [ "$(stat -c %i "$LEASE_DIR" 2>/dev/null || echo 0)" != "$LEASE_INODE" ]; then
    return 1
  fi
  printf '%s %s\n' "$(lease_now)" "$LEASE_OWNER_ID" > "$tmp" 2>/dev/null || return 1
  mv -f "$tmp" "$LEASE_DIR/heartbeat" 2>/dev/null || { rm -f "$tmp"; return 1; }
}

lease_write_metadata() {
  local owner_tmp="$LEASE_DIR/owner.tmp.$$" hb_tmp="$LEASE_DIR/heartbeat.tmp.$$"
  printf '%s\n' "$LEASE_OWNER_ID" > "$owner_tmp" 2>/dev/null || return 1
  printf '%s %s\n' "$(lease_now)" "$LEASE_OWNER_ID" > "$hb_tmp" 2>/dev/null || return 1
  mv -f "$owner_tmp" "$LEASE_DIR/owner" 2>/dev/null || { rm -f "$owner_tmp" "$hb_tmp"; return 1; }
  mv -f "$hb_tmp" "$LEASE_DIR/heartbeat" 2>/dev/null || return 1
  return 0
}

# 尝试成为 owner。成功 0；已有新鲜 owner 返回 1。
lease_claim() {
  mkdir -p "$LEASE_RUNTIME" 2>/dev/null || return 1

  if mkdir "$LEASE_DIR" 2>/dev/null; then
    if lease_write_metadata; then
      LEASE_INODE="$(stat -c %i "$LEASE_DIR" 2>/dev/null || echo 0)"
      lease_log "LEASE ACQUIRE | owner $LEASE_OWNER_ID | mode new"
      return 0
    fi
    rm -rf "$LEASE_DIR" 2>/dev/null || true
    return 1
  fi

  # 自己已经是 owner（同一进程重入）只刷新 heartbeat。
  if [ "$(lease_owner)" = "$LEASE_OWNER_ID" ]; then
    lease_write_heartbeat && return 0
  fi

  # 新鲜租约不抢；刚创建还没写文件也受 mtime 宽限保护。
  if lease_fresh; then
    return 1
  fi

  # 过期租约：先原子搬走，再 mkdir。多个 standby 同时抢时只有一个 mv 成功。
  local old_owner stale
  old_owner="$(lease_owner)"
  stale="$LEASE_RUNTIME/live-monitor.lease.stale-$(date +%Y%m%d-%H%M%S)-$$"
  if mv "$LEASE_DIR" "$stale" 2>/dev/null; then
    rm -rf "$stale" 2>/dev/null || true
    if mkdir "$LEASE_DIR" 2>/dev/null && lease_write_metadata; then
      LEASE_INODE="$(stat -c %i "$LEASE_DIR" 2>/dev/null || echo 0)"
      lease_log "LEASE ACQUIRE | owner $LEASE_OWNER_ID | mode takeover | previous ${old_owner:-unknown}"
      return 0
    fi
  fi
  return 1
}

lease_release() {
  [ -d "$LEASE_DIR" ] || return 0
  if [ "$(lease_owner)" != "$LEASE_OWNER_ID" ]; then
    return 0
  fi
  # 先原子改名再删自己那一份；绝不直接 rm 当前路径，避免误删刚 takeover 的新租约。
  local release_tmp="$LEASE_RUNTIME/live-monitor.lease.released-$(date +%Y%m%d-%H%M%S)-$$"
  if [ -n "${LEASE_INODE:-}" ] && [ "$(stat -c %i "$LEASE_DIR" 2>/dev/null || echo 0)" != "$LEASE_INODE" ]; then
    return 0
  fi
  if ! mv "$LEASE_DIR" "$release_tmp" 2>/dev/null; then
    return 0
  fi
  if [ -n "${LEASE_INODE:-}" ] && [ "$(stat -c %i "$release_tmp" 2>/dev/null || echo 0)" = "$LEASE_INODE" ]; then
    rm -rf "$release_tmp" 2>/dev/null || true
    lease_log "LEASE RELEASE | owner $LEASE_OWNER_ID"
  else
    # 极小概率：检查 inode 后、mv 前被 takeover；把新租约放回，不能删。
    if mv "$release_tmp" "$LEASE_DIR" 2>/dev/null; then
      lease_log "LEASE RELEASE RACE | restored newer lease"
    else
      lease_log "LEASE RELEASE RACE | newer lease left at $release_tmp"
    fi
  fi
  return 0
}

# 等到拿到租约；只在不定期 owner 变化时写日志，避免 15 秒刷屏。
lease_wait_for_claim() {
  local last_owner=""
  while ! lease_claim; do
    local owner
    owner="$(lease_owner)"
    if [ "${owner:-unknown}" != "$last_owner" ]; then
      lease_log "LEASE WAIT | owner ${owner:-unknown} | heartbeat $(lease_heartbeat_epoch) | ttl ${LEASE_TTL}s"
      last_owner="${owner:-unknown}"
    fi
    sleep "$LEASE_WAIT_INTERVAL"
  done
}

# 心跳子进程：父进程退出或租约被抢后自动退出。
lease_heartbeat_loop() {
  local parent_pid="$1"
  while kill -0 "$parent_pid" 2>/dev/null; do
    if ! lease_is_owner; then
      lease_log "LEASE HEARTBEAT STOP | owner lost | self $LEASE_OWNER_ID"
      return 0
    fi
    lease_write_heartbeat || { lease_log "LEASE HEARTBEAT FAIL | owner $LEASE_OWNER_ID"; return 1; }
    sleep "$LEASE_HEARTBEAT_INTERVAL"
  done
  return 0
}

lease_cleanup() {
  if [ -n "${LEASE_HEARTBEAT_PID:-}" ]; then
    kill -TERM "$LEASE_HEARTBEAT_PID" 2>/dev/null || true
    wait "$LEASE_HEARTBEAT_PID" 2>/dev/null || true
  fi
  lease_release
}
