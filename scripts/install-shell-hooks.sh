#!/usr/bin/env bash
# ===== 安装/修复持久 shell 自愈钩子 =====
# 目的：AIO 某些启动分支会用 /opt/gem/bashrc 覆盖 ~/.bashrc；登录 shell 的 ~/.profile
# 不会被覆盖，因此在 .profile 里保留一个兜底钩子，并在登录时补回 .bashrc 钩子。
# 只追加带标记的块，不覆盖用户已有内容。
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TARGET_HOME="${HOME:?HOME 未设置}"
BASHRC="$TARGET_HOME/.bashrc"
PROFILE="$TARGET_HOME/.profile"
MARK_BASHRC="# neon-heart-monitor-selfheal (managed)"
MARK_PROFILE="# neon-heart-monitor-selfheal-login (managed)"
STARTUP="$ROOT/scripts/startup-rebuild-monitor.sh"
QUIET=0
BASHRC_ONLY=0
for arg in "$@"; do
  case "$arg" in
    --quiet) QUIET=1 ;;
    --bashrc-only) BASHRC_ONLY=1 ;;
    *) echo "未知参数：$arg" >&2; exit 2 ;;
  esac
done

say() { [ "$QUIET" -eq 1 ] || printf '%s\n' "$*"; }

# 旧版托管块调用 ensure；新版本改为启动重建入口。只替换托管命令，
# 不删除用户自己的内容。timeout 从 20s 放宽到 150s，覆盖等待 supervisord 的时间。
migrate_to_startup() {
  local file="$1"
  if grep -Fq "$ROOT/scripts/ensure-live-monitor.sh" "$file"; then
    sed -i "s|$ROOT/scripts/ensure-live-monitor.sh|$STARTUP|g; s|timeout 20|timeout 150|g" "$file"
    say "UPDATE | $file"
  fi
  # 旧 .profile 的注释里写的是“自愈”，迁移时同步成“启动重建”，避免误导。
  if grep -Fq "再后台限时自愈" "$file"; then
    sed -i "s|再后台限时自愈|再后台限时启动重建|g" "$file"
  fi
}

install_bashrc() {
  touch "$BASHRC"
  if grep -Fq "$MARK_BASHRC" "$BASHRC"; then
    migrate_to_startup "$BASHRC"
    return 0
  fi
  {
    printf '\n%s\n' "$MARK_BASHRC"
    printf '%s\n' "[ -x \"$STARTUP\" ] && ( nohup /usr/bin/timeout 150 \"$STARTUP\" --quiet >/dev/null 2>&1 & )"
  } >> "$BASHRC"
  say "INSTALL | $BASHRC"
}

install_profile() {
  touch "$PROFILE"
  if grep -Fq "$MARK_PROFILE" "$PROFILE"; then
    migrate_to_startup "$PROFILE"
    return 0
  fi
  {
    printf '\n%s\n' "$MARK_PROFILE"
    printf '%s\n' "# 登录时先补回可能被 AIO 模板覆盖的 .bashrc 钩子，再后台限时启动重建；不阻塞登录。"
    printf '%s\n' "if [ -x \"$ROOT/scripts/install-shell-hooks.sh\" ]; then"
    printf '%s\n' "  \"$ROOT/scripts/install-shell-hooks.sh\" --quiet --bashrc-only || true"
    printf '%s\n' "fi"
    printf '%s\n' "if [ -x \"$STARTUP\" ]; then"
    printf '%s\n' "  ( nohup /usr/bin/timeout 150 \"$STARTUP\" --quiet >/dev/null 2>&1 & )"
    printf '%s\n' "fi"
  } >> "$PROFILE"
  say "INSTALL | $PROFILE"
}

install_bashrc
[ "$BASHRC_ONLY" -eq 1 ] || install_profile
exit 0
