#!/usr/bin/env bash
# 线上同源冒烟入口：只读线上 + 只写本机浏览器存档，不发布、不登录账号。
# 用法：scripts/online-smoke.sh [--base https://.../] [--slow]
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
exec node "$ROOT/scripts/online-smoke.mjs" "$@"
