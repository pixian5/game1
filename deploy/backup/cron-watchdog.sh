#!/usr/bin/env bash
# v0.9.19（运维）：自检守护——每 120 秒跑一次 selfheal，容器运行期间持续保证
#   cron 进程在、crontab 条目在、备份拉取不陈旧。
# 本身不处理「容器重建后谁拉起我」：由 ensure-watchdog.sh（shell 钩子/会话开局）负责。
set -uo pipefail
DIR=$(cd "$(dirname "$0")" && pwd)
LOG_DIR=/home/user/backups/neon-heart
PIDF=/tmp/neon-heart-cron-watchdog.pid   # 放 /tmp：FUSE 卷会把 pid 文件回滚成旧值
LOG=$LOG_DIR/watchdog.log
mkdir -p "$LOG_DIR"
# 关闭从父进程继承来的锁 fd（selfheal 调 ensure 拉起本守护会带过来）；
# 不关的话 sleep 子进程会一直持有 selfheal 的 flock，后续自检全部被拒（实测踩过）
exec 9>&- 2>/dev/null || true

# 单实例保护：若已有同脚本实例在跑，把 pid 文件指向它并退出。
# 否则两个实例会互相覆盖 pid 文件，selfheal 每轮都报「pid 文件不一致」（实测踩过）
SELF=$(readlink -f "${BASH_SOURCE[0]}" 2>/dev/null || echo "$0")
# 必须同时排除自己和自己的子进程：命令替换会 fork 出同 cmdline 的子 shell，
# 只比 argv 会把它们误认成「已有实例」（实测 other=瞬态pid、cmdline 为空）
OTHER=$(ps -eo pid=,ppid=,args= 2>/dev/null | awk -v me="$$" -v s="$SELF" '$1 != me && $2 != me && $3 == "bash" && $4 == s {print $1; exit}')
if [ -n "$OTHER" ]; then
  echo "$OTHER" > "$PIDF"
  echo "$(date '+%F %T %z') 已有实例 $OTHER 在跑（cmd: $(ps -o args= -p "$OTHER" 2>/dev/null | head -1)），本实例 $$ 退出" >> "$LOG"
  exit 0
fi

# 自己写 pid：setsid 之后 $! 不等于本进程 pid，由 ensure 用 $! 记录会写错
echo $$ > "$PIDF"

# 日志轮转（200KB）
if [ -f "$LOG" ] && [ "$(stat -c %s "$LOG" 2>/dev/null || echo 0)" -gt 204800 ]; then
  mv -f "$LOG" "$LOG.1"
fi

while true; do
  # selfheal 自己写主日志；这里只兜住它的 stdout/stderr（异常时才有内容）
  bash "$DIR/selfheal.sh" --quiet >> "$LOG" 2>&1
  sleep 120
done
