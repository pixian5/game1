#!/usr/bin/env bash
# ===== 验证持久 shell 钩子安装器 =====
# 不启动/停止生产监控，只在临时 HOME 里验证追加、幂等、旧 ensure 钩子迁移，
# 以及 .bashrc 被 AIO 模板覆盖后的补回。
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
MARK_BASHRC="# neon-heart-monitor-selfheal (managed)"
MARK_PROFILE="# neon-heart-monitor-selfheal-login (managed)"
STARTUP="$ROOT/scripts/startup-rebuild-monitor.sh"
export HOME="$TMP"

printf 'export TERM=xterm-256color\n' > "$TMP/.bashrc"
printf '# user profile\n' > "$TMP/.profile"

bash "$ROOT/scripts/install-shell-hooks.sh" --quiet
grep -Fq "$MARK_BASHRC" "$TMP/.bashrc"
grep -Fq "$STARTUP" "$TMP/.bashrc" || { echo "FAIL | .bashrc 未使用启动重建入口"; exit 1; }
grep -Fq "timeout 150" "$TMP/.bashrc" || { echo "FAIL | .bashrc 启动重建超时不是 150s"; exit 1; }
grep -Fq "$MARK_PROFILE" "$TMP/.profile" || { echo "FAIL | .profile 未安装钩子"; exit 1; }
grep -Fq "$STARTUP" "$TMP/.profile" || { echo "FAIL | .profile 未使用启动重建入口"; exit 1; }
grep -Fq "nohup" "$TMP/.profile" || { echo "FAIL | .profile 钩子未使用 nohup"; exit 1; }
[ "$(grep -Fc "$MARK_BASHRC" "$TMP/.bashrc")" -eq 1 ] || { echo "FAIL | .bashrc 重复安装"; exit 1; }
[ "$(grep -Fc "$MARK_PROFILE" "$TMP/.profile")" -eq 1 ] || { echo "FAIL | .profile 重复安装"; exit 1; }

# 再跑一次必须幂等，不能重复追加。
bash "$ROOT/scripts/install-shell-hooks.sh" --quiet
[ "$(grep -Fc "$MARK_BASHRC" "$TMP/.bashrc")" -eq 1 ] || { echo "FAIL | .bashrc 不幂等"; exit 1; }
[ "$(grep -Fc "$MARK_PROFILE" "$TMP/.profile")" -eq 1 ] || { echo "FAIL | .profile 不幂等"; exit 1; }

# 模拟旧版本已写入 ensure 托管块，安装器应原地迁移到启动重建，不重复追加。
{
  printf '%s\n' "$MARK_BASHRC"
  printf '%s\n' "[ -x \"$ROOT/scripts/ensure-live-monitor.sh\" ] && ( nohup /usr/bin/timeout 20 \"$ROOT/scripts/ensure-live-monitor.sh\" --quiet >/dev/null 2>&1 & )"
} > "$TMP/.bashrc"
{
  printf '%s\n' "$MARK_PROFILE"
  printf '%s\n' "if [ -x \"$ROOT/scripts/install-shell-hooks.sh\" ]; then"
  printf '%s\n' "  \"$ROOT/scripts/install-shell-hooks.sh\" --quiet --bashrc-only || true"
  printf '%s\n' "fi"
  printf '%s\n' "if [ -x \"$ROOT/scripts/ensure-live-monitor.sh\" ]; then"
  printf '%s\n' "  ( nohup /usr/bin/timeout 20 \"$ROOT/scripts/ensure-live-monitor.sh\" --quiet >/dev/null 2>&1 & )"
  printf '%s\n' "fi"
} > "$TMP/.profile"
bash "$ROOT/scripts/install-shell-hooks.sh" --quiet
grep -Fq "$STARTUP" "$TMP/.bashrc" || { echo "FAIL | 旧 .bashrc 未迁移"; exit 1; }
grep -Fq "$STARTUP" "$TMP/.profile" || { echo "FAIL | 旧 .profile 未迁移"; exit 1; }
! grep -Fq "$ROOT/scripts/ensure-live-monitor.sh" "$TMP/.bashrc" || { echo "FAIL | .bashrc 仍残留旧 ensure 命令"; exit 1; }
! grep -Fq "$ROOT/scripts/ensure-live-monitor.sh" "$TMP/.profile" || { echo "FAIL | .profile 仍残留旧 ensure 命令"; exit 1; }
! grep -Fq "timeout 20" "$TMP/.bashrc" || { echo "FAIL | .bashrc 仍残留旧超时"; exit 1; }

# 模拟 AIO 用模板覆盖 .bashrc，登录钩子应把 .bashrc 钩子补回来。
printf 'export TERM=xterm-256color\n' > "$TMP/.bashrc"
bash "$ROOT/scripts/install-shell-hooks.sh" --quiet --bashrc-only
grep -Fq "$MARK_BASHRC" "$TMP/.bashrc"
grep -Fq "$STARTUP" "$TMP/.bashrc" || { echo "FAIL | .bashrc 覆盖后未补回启动重建"; exit 1; }

echo "SHELL HOOKS | PASS | bashrc/profile installed | idempotent | legacy-migrated | template-overwrite repaired"
