#!/usr/bin/env bash
# v0.9.19：幂等安装「每天拉一次备份」的 cron 条目
# 用法：bash deploy/backup/install-pull-cron.sh
#
# 背景：本机是容器化环境（PID 1 = dumb-init，没有 systemd），cron 可用但不会随容器自启。
# 所以：安装脚本会先尝试启动 cron，再写入 crontab；容器重建后需要重跑本脚本一次。
set -uo pipefail
LINE='0 13 * * * /bin/bash /home/user/code/game1/deploy/backup/pull-daily.sh'

# 1) cron 必须先活着，否则条目写了也不会执行
if ! service cron status >/dev/null 2>&1; then
  sudo -n service cron start >/dev/null 2>&1 || true
fi
if ! service cron status >/dev/null 2>&1; then
  echo 'cron 启动失败，请手动检查：service cron status' >&2
  exit 1
fi

# 2) 幂等：先删掉同名旧条目，再追加（重复执行不会堆叠）
{ crontab -l 2>/dev/null | grep -v 'deploy/backup/pull-daily.sh' || true; echo "$LINE"; } | crontab -

echo '已写入 crontab：'
crontab -l | grep 'pull-daily.sh'
echo 'cron 状态：'
service cron status 2>&1 | head -1
