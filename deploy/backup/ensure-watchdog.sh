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
PIDF=/tmp/neon-heart-cron-watchdog.pid   # 与 selfheal 一致：避开 FUSE 卷的元数据回滚
mkdir -p "$LOG_DIR"

running(){
  # 先信 pid 文件（且校验 cmdline，防 pid 复用）；失效时按进程命令行兜底，
  # 因为 setsid 后启动瞬间记录的 $! 可能不是守护自身（这个坑实测踩过：文件写 4404，真实进程 8390）
  local p
  if [ -f "$PIDF" ]; then
    p=$(cat "$PIDF" 2>/dev/null || true)
    if [ -n "$p" ] && kill -0 "$p" 2>/dev/null && tr '\0' ' ' < "/proc/$p/cmdline" 2>/dev/null | grep -q 'cron-watchdog'; then
      echo "$p"; return 0
    fi
  fi
  # 用绝对路径匹配，避免调用方命令行里恰好出现文件名（例如带该路径的排查命令）时误判
  p=$(ps -eo pid=,ppid=,args= 2>/dev/null | awk -v me="$$" -v s="$DIR/cron-watchdog.sh" '$1 != me && $2 != me && $3 == "bash" && $4 == s {print $1; exit}')
  if [ -n "$p" ]; then
    echo "$p" > "$PIDF"
    echo "$p"; return 0
  fi
  return 1
}

if running >/dev/null; then
  # 守护在，但可能刚好空闲；立刻补一次自检，保证调用点本身有意义
  bash "$DIR/selfheal.sh" --quiet
  exit $?
fi

setsid nohup bash "$DIR/cron-watchdog.sh" >> "$LOG_DIR/watchdog.log" 2>&1 < /dev/null 9>&- &
sleep 0.6
if RUN_PID=$(running); then
  echo "watchdog 已拉起（pid $RUN_PID）"
else
  echo "watchdog 拉起失败" >&2
  exit 1
fi
# 拉起后立即自检一次，不用等第一个 120 秒
bash "$DIR/selfheal.sh" --quiet
