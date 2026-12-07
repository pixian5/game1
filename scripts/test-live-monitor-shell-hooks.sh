#!/usr/bin/env bash
# ===== 验证持久 shell 钩子安装器 =====
# 不启动/停止生产监控，只在临时 HOME 里验证追加、幂等和 .bashrc 被模板覆盖后的补回。
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
MARK_BASHRC="# neon-heart-monitor-selfheal (managed)"
MARK_PROFILE="# neon-heart-monitor-selfheal-login (managed)"
export HOME="$TMP"

printf 'export TERM=xterm-256color\n' > "$TMP/.bashrc"
printf '# user profile\n' > "$TMP/.profile"

bash "$ROOT/scripts/install-shell-hooks.sh" --quiet
grep -Fq "$MARK_BASHRC" "$TMP/.bashrc"
grep -Fq "nohup" "$TMP/.bashrc" || { echo "FAIL | .bashrc 钩子未使用 nohup"; exit 1; } || { echo "FAIL | .bashrc 未安装钩子"; exit 1; }
grep -Fq "$MARK_PROFILE" "$TMP/.profile" || { echo "FAIL | .profile 未安装钩子"; exit 1; }
grep -Fq "nohup" "$TMP/.profile" || { echo "FAIL | .profile 钩子未使用 nohup"; exit 1; }
[ "$(grep -Fc "$MARK_BASHRC" "$TMP/.bashrc")" -eq 1 ] || { echo "FAIL | .bashrc 重复安装"; exit 1; }
[ "$(grep -Fc "$MARK_PROFILE" "$TMP/.profile")" -eq 1 ] || { echo "FAIL | .profile 重复安装"; exit 1; }

# 再跑一次必须幂等，不能重复追加。
bash "$ROOT/scripts/install-shell-hooks.sh" --quiet
[ "$(grep -Fc "$MARK_BASHRC" "$TMP/.bashrc")" -eq 1 ] || { echo "FAIL | .bashrc 不幂等"; exit 1; }
[ "$(grep -Fc "$MARK_PROFILE" "$TMP/.profile")" -eq 1 ] || { echo "FAIL | .profile 不幂等"; exit 1; }

# 模拟 AIO 用模板覆盖 .bashrc，登录钩子应把 .bashrc 钩子补回来。
printf 'export TERM=xterm-256color\n' > "$TMP/.bashrc"
bash "$ROOT/scripts/install-shell-hooks.sh" --quiet --bashrc-only
grep -Fq "$MARK_BASHRC" "$TMP/.bashrc"
grep -Fq "nohup" "$TMP/.bashrc" || { echo "FAIL | .bashrc 钩子未使用 nohup"; exit 1; } || { echo "FAIL | .bashrc 覆盖后未补回"; exit 1; }

echo "SHELL HOOKS | PASS | bashrc/profile installed | idempotent | template-overwrite repaired"
