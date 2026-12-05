#!/usr/bin/env bash
# 一条命令把 gh-pages 预览退到指定版本：
#   ./scripts/rollback-online.sh --target 0.9.85
# 默认只操作 GitHub Pages 预览，不碰正式 Instabox。
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
exec node "$ROOT/scripts/rollback-online.mjs" "$@"
