#!/usr/bin/env bash
# v0.9.19（运维）：幂等拉起自检守护，并在拉起时立刻做一次自检。
# 调用点：
#   1) ~/.bashrc（人工 shell 登录/新终端）
#   2) 项目 AGENTS.md 规定的「会话开局」命令（agent 会话）
#   3) 任何需要确认「备份拉取还在跑」的场合
#
# 设计：pid 文件 + cmdline 双重校验，避免「pid 被别的进程复用」时误判为已在运行。
set -uo pipefail
DIR=$(cd "$(dirname "$0")" && pwd)
LOG_DIR=/home/user/backups/neon-heart
PIDF=$LOG_DIR/cron-watchdog.pid
mkdir -p "$LOG_DIR"

running(){
  [ -f "$PIDF" ] || return 1
  local p
  p=$(cat "$PIDF" 2>/dev/null || true)
  [ -n "$p" ] || return 1
  kill -0 "$p" 2>/dev/null || return 1
  tr '\0' ' ' < "/proc/$p/cmdline" 2>/dev/null | grep -q 'cron-watchdog' || return 1
  return 0
}

if running; then
  # 守护在，但可能刚好空闲；立刻补一次自检，保证调用点本身有意义
  bash "$DIR/selfheal.sh" --quiet
  exit $?
fi

setsid nohup bash "$DIR/cron-watchdog.sh" >> "$LOG_DIR/watchdog.log" 2>&1 < /dev/null &
echo $! > "$PIDF"
sleep 0.3
if running; then
  echo "watchdog 已拉起（pid $(cat "$PIDF")）"
else
  echo "watchdog 拉起失败" >&2
  exit 1
fi
# 拉起后立即自检一次，不用等第一个 120 秒
bash "$DIR/selfheal.sh" --quiet
