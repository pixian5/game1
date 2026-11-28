#!/usr/bin/env bash
# v0.9.19：每天一次把沙箱最新数据库快照拉到本机（cron 的实际入口）
# 设计要点：
#   1. 绝对路径，不依赖 cron 的精简 PATH；
#   2. 输出带时间戳，追加到 pull.log，超过 200KB 自动轮转一份 .1，避免无限增长；
#   3. 失败时保留非零退出码，便于 `crontab` 日志/人工排查发现。
set -uo pipefail
PROJECT_DIR=/home/user/code/game1
NODE_BIN=/opt/nodejs/22/bin/node
LOG_DIR=/home/user/backups/neon-heart
LOG_FILE="$LOG_DIR/pull.log"

mkdir -p "$LOG_DIR"
if [ -f "$LOG_FILE" ] && [ "$(stat -c %s "$LOG_FILE" 2>/dev/null || echo 0)" -gt 204800 ]; then
  mv -f "$LOG_FILE" "$LOG_FILE.1"
fi

{
  echo "===== $(date '+%Y-%m-%d %H:%M:%S %z') 开始拉取 ====="
  cd "$PROJECT_DIR" || { echo "项目目录不存在：$PROJECT_DIR"; exit 1; }
  "$NODE_BIN" tools/pull_backup.mjs
  rc=$?
  echo "===== $(date '+%Y-%m-%d %H:%M:%S %z') 结束 rc=$rc ====="
  exit $rc
} >> "$LOG_FILE" 2>&1
