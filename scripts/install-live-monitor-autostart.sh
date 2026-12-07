#!/usr/bin/env bash
# ===== 安装持续监控自启（supervisor）=====
# 把仓库里的 monitor + selfheal 配置安装到 AIO 的 include 目录，并让 supervisord 立即加载。
# 实际安装/启动逻辑统一在 ensure-live-monitor.sh，避免两套代码漂移。
# 适用于没有 systemd、但由 /opt/gem/supervisord 托管的云主机。
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SUPERVISORD_CONF="/opt/gem/supervisord.conf"
MON_SRC="$ROOT/deploy/supervisor/neon-heart-live-monitor.conf"
SELF_SRC="$ROOT/deploy/supervisor/neon-heart-monitor-selfheal.conf"

[ -f "$MON_SRC" ] || { echo "缺少配置：$MON_SRC" >&2; exit 1; }
[ -f "$SELF_SRC" ] || { echo "缺少配置：$SELF_SRC" >&2; exit 1; }
[ -f "$SUPERVISORD_CONF" ] || {
  echo "找不到 $SUPERVISORD_CONF；这台机器不是 AIO supervisor 环境" >&2
  exit 1
}

# 先安装持久 shell 钩子；失败不阻断 supervisor 配置安装。
bash "$ROOT/scripts/install-shell-hooks.sh" --quiet || true

exec bash "$ROOT/scripts/ensure-live-monitor.sh" "$@"
