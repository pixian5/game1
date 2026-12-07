#!/usr/bin/env bash
# ===== 安装持续监控自启（supervisor）=====
# 把仓库里的 supervisor 配置安装到 AIO 的 include 目录，并让 supervisord 立即加载。
# 适用于没有 systemd、但由 /opt/gem/supervisord 托管的云主机。
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SRC="$ROOT/deploy/supervisor/neon-heart-live-monitor.conf"
DST="/opt/gem/supervisord/neon-heart-live-monitor.conf"
SUPERVISORD_CONF="/opt/gem/supervisord.conf"
SERVICE="neon-heart-live-monitor"

if [ ! -f "$SRC" ]; then
  echo "缺少配置：$SRC" >&2
  exit 1
fi
if [ ! -f "$SUPERVISORD_CONF" ]; then
  echo "找不到 $SUPERVISORD_CONF；这台机器不是 AIO supervisor 环境" >&2
  exit 1
fi

if [ "$(id -u)" -eq 0 ]; then
  SUDO=""
else
  SUDO="sudo"
fi

$SUDO install -m 0644 "$SRC" "$DST"
$SUDO supervisorctl -c "$SUPERVISORD_CONF" reread
$SUDO supervisorctl -c "$SUPERVISORD_CONF" update
$SUDO supervisorctl -c "$SUPERVISORD_CONF" status "$SERVICE"
