#!/usr/bin/env bash
# v0.9.19（运维）：记录一次「恢复演练已完成」，供 selfheal 的季度检查读取。
# 用法：
#   bash deploy/backup/mark-drill.sh "层一临时闭环 + 层二生产切换回滚，md5 与基线一致"
# 写 /home/user/backups/neon-heart/last_drill.txt（首行 ISO 时间 + 备注）。
# selfheal 每轮检查：超过 90 天没更新 → 写 DRILL 日志 + Bark 提醒（7 天冷却）。
set -uo pipefail
LOG_DIR=/home/user/backups/neon-heart
STATE=$LOG_DIR/last_drill.txt
mkdir -p "$LOG_DIR"
NOTE=${1:-"恢复演练完成（详见 deploy/backup/README.md 第四节）"}
printf '%s %s\n' "$(date '+%Y-%m-%dT%H:%M:%S%z')" "$NOTE" > "$STATE"
echo "已记录恢复演练：$(cat "$STATE")"
echo "下次到期：$(date -d "+90 days" '+%Y-%m-%d')（90 天后）"
