#!/usr/bin/env bash
# v0.9.19：每天一次把沙箱最新数据库快照拉到本机（cron 的实际入口）
# 设计要点：
#   1. 绝对路径，不依赖 cron 的精简 PATH；
#   2. 输出带时间戳，追加到 pull.log，超过 200KB 自动轮转一份 .1，避免无限增长；
#   3. 失败时保留非零退出码，便于 `crontab` 日志/人工排查发现。
set -uo pipefail
PROJECT_DIR=/home/user/code/game1
NODE_BIN=/opt/nodejs/22/bin/node
# cron 的 PATH 只有 /usr/bin:/bin，必须显式指定 age。
# 2026-11-29 实测：容器重启会把 /usr/local/bin 里的 age 清掉，导致拉取解密失败；
# 改成优先用持久卷上的 /home/user/bin/age，两者都没有就直接报错。
if [ -x /home/user/bin/age ]; then
  AGE_BIN=/home/user/bin/age
elif [ -x /usr/local/bin/age ]; then
  AGE_BIN=/usr/local/bin/age
else
  echo "ERROR: 找不到 age（/home/user/bin/age 与 /usr/local/bin/age 都不存在），无法解密备份" >&2
  exit 2
fi
export AGE_BIN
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
  # v0.9.19：拉取或解密失败要主动告警（例如沙箱公钥被替换时，本机解密会立刻失败）
  if [ "$rc" -ne 0 ] && [ -s /home/user/.backup-notify ]; then
    URL=$(head -n 1 /home/user/.backup-notify | tr -d '[:space:]')
    curl -fsS -m 12 -X POST "$URL" -H 'Content-Type: application/json' \
      -d "{\"title\":\"霓虹心事·备份拉取失败\",\"body\":\"本机拉取 rc=$rc，详见 pull.log\",\"group\":\"neon-heart\",\"level\":\"timeSensitive\"}" \
      >/dev/null 2>&1 || true
    echo "===== 已尝试 Bark 告警 ====="
  fi
  echo "===== $(date '+%Y-%m-%d %H:%M:%S %z') 结束 rc=$rc ====="
  exit $rc
} >> "$LOG_FILE" 2>&1
