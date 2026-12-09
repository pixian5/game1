#!/usr/bin/env bash
# ===== 发后 30 分钟监控（POST-RELEASE WATCH）=====
# 发完立即跑：默认每 30 秒一次，共 60 次（30 分钟）。
# 检查：首页 200、VERSION 等于目标版本、首页确实引用目标版本、主包与主 CSS 200。
# 红线：连续 3 次失败（非 200、版本不符、资源 404/500）→ 打印回滚建议并 exit 2。
#
# 用法：
#   scripts/post-release-watch.sh
#   scripts/post-release-watch.sh --base https://.../ --version 0.9.88
#   scripts/post-release-watch.sh --dry-run --base https://pixian5.github.io/game1/
#
# 说明：本作实际主包是带内容哈希的 bundle.<sha8>.js，不是 main.js；
# 脚本会从首页自动发现，找不到时回退 main.js，仍会按资源失败处理。
set -uo pipefail
LC_ALL=C

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BASE="${WATCH_BASE:-}"
EXPECTED="${WATCH_VERSION:-$(tr -d '[:space:]' < "$ROOT/VERSION" 2>/dev/null || true)}"
INTERVAL=30
CHECKS=60
DRY_RUN=0
CHECKS_SET=0
INTERVAL_SET=0
ROLLBACK_CMD="${ROLLBACK_CMD:-npm run release:rollback -- --go}"
MAIN_OVERRIDE="${WATCH_MAIN_JS:-}"
CSS_PATH="${WATCH_CSS:-style.css}"

usage(){
  cat <<'EOF'
用法：
  scripts/post-release-watch.sh
  scripts/post-release-watch.sh --base https://.../ --version 0.9.88
  scripts/post-release-watch.sh --dry-run --base https://pixian5.github.io/game1/

参数：
  --base <url>       目标站，默认正式 Instabox
  --version <v>      目标版本，默认读本地 VERSION
  --interval <sec>   检查间隔，默认 30
  --checks <n>       检查次数，默认 60
  --dry-run          短窗口演练：默认 6 次、间隔 1 秒
EOF
}

while [ $# -gt 0 ]; do
  case "$1" in
    --base) BASE="${2:-}"; shift 2 ;;
    --base=*) BASE="${1#*=}"; shift ;;
    --version) EXPECTED="${2:-}"; shift 2 ;;
    --version=*) EXPECTED="${1#*=}"; shift ;;
    --interval) INTERVAL="${2:-}"; INTERVAL_SET=1; shift 2 ;;
    --interval=*) INTERVAL="${1#*=}"; INTERVAL_SET=1; shift ;;
    --checks) CHECKS="${2:-}"; CHECKS_SET=1; shift 2 ;;
    --checks=*) CHECKS="${1#*=}"; CHECKS_SET=1; shift ;;
    --dry-run) DRY_RUN=1; shift ;;
    --help|-h) usage; exit 0 ;;
    *) echo "未知参数：$1" >&2; usage >&2; exit 64 ;;
  esac
done

# 未显式指定时，从站点唯一配置解析（SITE_ORIGIN 环境变量 > site.config.json），不再写死 8081。
if [ -z "$BASE" ]; then
  if ! BASE="$(node "$ROOT/tools/site-origin.mjs" 2>/dev/null)" || [ -z "$BASE" ]; then
    echo "无法解析站点地址：请用 --base/WATCH_BASE 指定，或检查 site.config.json" >&2
    exit 64
  fi
fi

# dry-run 默认只跑 6 次短窗口；显式传入 --checks/--interval 时尊重显式值。
if [ "$DRY_RUN" -eq 1 ]; then
  [ "$CHECKS_SET" -eq 1 ] || CHECKS=6
  [ "$INTERVAL_SET" -eq 1 ] || INTERVAL=1
fi

case "$EXPECTED" in
  ''|*[!0-9.]*) echo "版本号非法：$EXPECTED" >&2; exit 64 ;;
esac
case "$CHECKS" in
  ''|*[!0-9]*) echo "--checks 必须为正整数" >&2; exit 64 ;;
esac
case "$INTERVAL" in
  ''|*[!0-9]*) echo "--interval 必须为非负整数秒" >&2; exit 64 ;;
esac
[ "$CHECKS" -gt 0 ] || { echo "--checks 必须大于 0" >&2; exit 64; }

BASE="${BASE%/}/"
TMP="$(mktemp -d "${TMPDIR:-/tmp}/post-release-watch.XXXXXX")"
trap 'rm -rf "$TMP"' EXIT
INDEX="$TMP/index.html"
VERSION_BODY="$TMP/version.txt"

# 从首页发现真实主包；这是发版后的关键 JS，不是固定 main.js。
MAIN="$MAIN_OVERRIDE"
if [ -z "$MAIN" ]; then
  if curl -fsS --max-time 15 -o "$INDEX" "${BASE}index.html" 2>/dev/null; then
    MAIN="$(grep -oE 'bundle(\.[0-9a-f]{8})?\.js|main\.js' "$INDEX" | head -n 1 || true)"
  fi
fi
[ -n "$MAIN" ] || MAIN="main.js"

MAIN="${MAIN#/}"
CSS_PATH="${CSS_PATH#/}"
MAX_TTFB=0
PASS=0
FAIL_STREAK=0
FAIL_RUNS=0

fetch_code(){
  # 返回 "HTTP_CODE TTFB_SECONDS"；网络失败按 000 处理，不中断循环。
  local url="$1" out="$2" result
  result="$(curl -sS --retry 2 --retry-delay 1 --max-time 15 -o "$out" -w '%{http_code} %{time_starttransfer}' "$url" 2>/dev/null)" || result="000 0"
  printf '%s\n' "$result"
}

fetch_head(){
  # 关键静态资源只取响应头，避免 477KB 主包在慢网下被 --max-time 截断误判 000。
  local url="$1" result
  result="$(curl -sS --retry 2 --retry-delay 1 --max-time 15 -I -o /dev/null -w '%{http_code} %{time_starttransfer}' "$url" 2>/dev/null)" || result="000 0"
  printf '%s\n' "$result"
}

echo "POST-RELEASE WATCH | base ${BASE} | expected ${EXPECTED} | interval ${INTERVAL}s | checks ${CHECKS}"
echo "main=${MAIN} css=${CSS_PATH}"

for ((i=1; i<=CHECKS; i++)); do
  read -r PAGE_CODE PAGE_TTFB <<< "$(fetch_code "${BASE}index.html" "$INDEX")"
  read -r VER_CODE _ <<< "$(fetch_code "${BASE}VERSION" "$VERSION_BODY")"
  read -r MAIN_CODE _ <<< "$(fetch_head "${BASE}${MAIN}")"
  read -r CSS_CODE _ <<< "$(fetch_head "${BASE}${CSS_PATH}")"

  VERSION_VALUE="$(tr -d '[:space:]' < "$VERSION_BODY" 2>/dev/null || true)"
  VERSION_DISPLAY="$VERSION_VALUE"
  if [ "${#VERSION_DISPLAY}" -gt 32 ]; then VERSION_DISPLAY="${VERSION_DISPLAY:0:29}..."; fi
  VERSION_OK=0
  [ "$PAGE_CODE" = "200" ] && [ "$VER_CODE" = "200" ] && [ "$VERSION_VALUE" = "$EXPECTED" ] && VERSION_OK=1
  INDEX_VERSION_OK=0
  if [ "$PAGE_CODE" = "200" ] && grep -qF "v${EXPECTED}" "$INDEX" 2>/dev/null; then INDEX_VERSION_OK=1; fi

  OK=1
  [ "$PAGE_CODE" = "200" ] || OK=0
  [ "$VERSION_OK" = "1" ] || OK=0
  [ "$INDEX_VERSION_OK" = "1" ] || OK=0
  [ "$MAIN_CODE" = "200" ] || OK=0
  [ "$CSS_CODE" = "200" ] || OK=0

  [[ "$PAGE_TTFB" =~ ^[0-9]+([.][0-9]+)?$ ]] || PAGE_TTFB=0
  MAX_TTFB="$(awk -v a="$MAX_TTFB" -v b="$PAGE_TTFB" 'BEGIN{print (b>a)?b:a}')"
  TTFB_MS="$(awk -v t="$PAGE_TTFB" 'BEGIN{printf "%.0f", t*1000}')"

  if [ "$OK" = "1" ]; then
    PASS=$((PASS + 1))
    FAIL_STREAK=0
    RESULT=PASS
  else
    FAIL_STREAK=$((FAIL_STREAK + 1))
    FAIL_RUNS=$((FAIL_RUNS + 1))
    RESULT=FAIL
  fi

  printf '[%03d/%03d] page=%s version=%s/%s version_ok=%s index_ok=%s main=%s css=%s ttfb=%sms result=%s\n' \
    "$i" "$CHECKS" "$PAGE_CODE" "${VERSION_DISPLAY:-none}" "$EXPECTED" "$VERSION_OK" "$INDEX_VERSION_OK" "$MAIN_CODE" "$CSS_CODE" "$TTFB_MS" "$RESULT"

  if [ "$FAIL_STREAK" -ge 3 ]; then
    echo "REDLINE | 连续 ${FAIL_STREAK} 次失败（页面/VERSION/主包/CSS）"
    echo "建议回滚 ${ROLLBACK_CMD}"
    printf 'POST-RELEASE WATCH | checks %d | redline 1 | dry-run %s | rollback-cmd %s\n' \
      "$CHECKS" "$([ "$DRY_RUN" -eq 1 ] && echo fail || echo n/a)" "$ROLLBACK_CMD"
    exit 2
  fi

  [ "$i" -lt "$CHECKS" ] && sleep "$INTERVAL"
done

RATE="$(awk -v p="$PASS" -v n="$CHECKS" 'BEGIN{printf "%.1f", (n>0 ? p*100/n : 0)}')"
MAX_MS="$(awk -v t="$MAX_TTFB" 'BEGIN{printf "%.0f", t*1000}')"
echo "POST-RELEASE WATCH SUMMARY | pass ${PASS}/${CHECKS} (${RATE}%) | max_ttfb ${MAX_MS}ms | failures ${FAIL_RUNS}"
DRY_LABEL=n/a
if [ "$DRY_RUN" -eq 1 ]; then
  if [ "$PASS" -eq "$CHECKS" ]; then DRY_LABEL=pass; else DRY_LABEL=fail; fi
fi
printf 'POST-RELEASE WATCH | checks %d | redline 0 | dry-run %s | rollback-cmd %s\n' \
  "$CHECKS" "$DRY_LABEL" "$ROLLBACK_CMD"
if [ "$DRY_RUN" -eq 1 ] && [ "$PASS" -ne "$CHECKS" ]; then exit 1; fi
