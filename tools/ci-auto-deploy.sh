#!/usr/bin/env bash
# ===== CI 自动发布正式站：冷却感知的等待 + 版本比对 =====
# 被 .github/workflows/precheck.yml 的「自动发布正式站」步骤调用，也可以本地跑自测。
#
# 背景（0.9.115）：旧逻辑只要正式站 /VERSION 探不到就打印 AUTO DEPLOY SKIP 并 exit 0，
# 结果是箱子冷却期推送的版本永远发不出去，Actions 却是绿的（0.9.111–0.9.113 连丢三次）。
# 现在的行为：
#   1. 每 PROBE_INTERVAL_SECONDS 秒探一次；首次窗口 WAIT_MINUTES 分钟，
#      若响应带 retryAfterSeconds（Instabox 冷却）就按提示延长，但不超过 MAX_WAIT_MINUTES；
#   2. 探到 200 且是纯 x.y.z 就继续走版本比对；
#   3. 等满仍探不到 → 报错退出（非 0），让“线上没发出去”在 Actions 里是红的；
#   4. 发布前再看一眼远端 main 的 VERSION，若已前进（比如等待期间又推了新版本），
#      本次直接让位，避免旧版本后发把线上顶回去。
#
# 环境变量：
#   PROD_BASE                 正式站根地址（必填）
#   WAIT_MINUTES              首次等待窗口（分钟），默认 20
#   MAX_WAIT_MINUTES          冷却提示允许延长到的上限（分钟），默认 170
#   WAIT_SECONDS              直接指定首次等待秒数（自测用，优先于 WAIT_MINUTES）
#   MAX_WAIT_SECONDS          直接指定总上限秒数（自测用，优先于 MAX_WAIT_MINUTES）
#   PROBE_INTERVAL_SECONDS    探测间隔秒数，默认 60
#   MAIN_VERSION_URL          远端 main 的 VERSION 地址（自测时可指向本地假服务）
#   AUTO_DEPLOY_DRY_RUN=1     只打印“将要发布”，不真的装 SDK / 跑发布链（自测用）
#   INSTABOX_API_KEY          真实发布必需的平台密钥（dry run 不检查）
set -uo pipefail

LOCAL="${LOCAL_VERSION:-$(tr -d '[:space:]' < VERSION)}"
PROD_BASE="${PROD_BASE:?缺少 PROD_BASE}"
PROBE_URL="${PROD_BASE%/}/VERSION"
PROBE_INTERVAL="${PROBE_INTERVAL_SECONDS:-60}"
WAIT_MINUTES="${WAIT_MINUTES:-20}"
MAX_WAIT_MINUTES="${MAX_WAIT_MINUTES:-170}"
WAIT_SECONDS="${WAIT_SECONDS:-$((WAIT_MINUTES * 60))}"
MAX_WAIT_SECONDS="${MAX_WAIT_SECONDS:-$((MAX_WAIT_MINUTES * 60))}"
MAIN_VERSION_URL="${MAIN_VERSION_URL:-https://raw.githubusercontent.com/pixian5/game1/main/VERSION}"
DRY_RUN="${AUTO_DEPLOY_DRY_RUN:-0}"

is_version() {
  [[ "$1" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]
}

format_ts() {
  date -u -d "@$1" '+%Y-%m-%dT%H:%M:%SZ' 2>/dev/null || echo "$1"
}

if ! is_version "$LOCAL"; then
  echo "::error::VERSION 内容非法：${LOCAL}"
  exit 1
fi

STARTED_AT=$(date +%s)
DEADLINE=$(( STARTED_AT + WAIT_SECONDS ))
HARD_CAP=$(( STARTED_AT + MAX_WAIT_SECONDS ))
ATTEMPT=0
ONLINE=""
LAST_STATUS=""
LAST_HINT=0

# ---- 等待正式站可用 ----
while : ; do
  ATTEMPT=$((ATTEMPT + 1))
  BODY_FILE="$(mktemp)"
  LAST_STATUS="$(curl -sS -o "$BODY_FILE" -w '%{http_code}' --max-time 15 "${PROBE_URL}?ts=$(date +%s)" 2>/dev/null || echo 000)"
  BODY_FULL="$(head -c 4096 "$BODY_FILE")"
  BODY="$(printf '%s' "$BODY_FULL" | tr -d '[:space:]' | head -c 64)"
  rm -f "$BODY_FILE"
  if [ "$LAST_STATUS" = "200" ] && is_version "$BODY"; then
    ONLINE="$BODY"
    echo "AUTO DEPLOY | local ${LOCAL} | online ${ONLINE} | probe 第 ${ATTEMPT} 次命中"
    break
  fi
  # v0.9.124：Instabox 冷却响应会带 retryAfterSeconds（实测可到 100+ 分钟）。
  # 只固定等 20 分钟会把「已知何时恢复」的冷却误判成超时；这里按提示延长窗口，
  # 但不超过 MAX_WAIT_SECONDS，防止异常响应把 job 拖死。
  HINT="$(printf '%s' "$BODY_FULL" | sed -n 's/.*"retryAfterSeconds"[[:space:]]*:[[:space:]]*\([0-9][0-9]*\).*/\1/p' | head -n 1)"
  NOW=$(date +%s)
  if [ -n "$HINT" ] && [ "$HINT" -gt 0 ] 2>/dev/null; then
    LAST_HINT="$HINT"
    HINT_DEADLINE=$(( NOW + HINT + 15 ))
    if [ "$HINT_DEADLINE" -gt "$DEADLINE" ]; then
      if [ "$HINT_DEADLINE" -le "$HARD_CAP" ]; then
        DEADLINE="$HINT_DEADLINE"
        echo "AUTO DEPLOY WAIT | 冷却提示 ${HINT}s，等待窗口延长至 $(format_ts "$DEADLINE")"
      else
        DEADLINE="$HARD_CAP"
        echo "AUTO DEPLOY WAIT | 冷却提示 ${HINT}s，超过总上限 ${MAX_WAIT_SECONDS}s，按上限等到 $(format_ts "$HARD_CAP")"
      fi
    fi
  fi
  if [ "$NOW" -ge "$DEADLINE" ]; then
    WAITED=$(( NOW - STARTED_AT ))
    echo "AUTO DEPLOY WAIT TIMEOUT | 第 ${ATTEMPT} 次探测 HTTP ${LAST_STATUS}，已等 ${WAITED} 秒（上限 ${MAX_WAIT_SECONDS} 秒，最后冷却提示 ${LAST_HINT}s）"
    break
  fi
  echo "AUTO DEPLOY WAIT | 第 ${ATTEMPT} 次探测 HTTP ${LAST_STATUS}（冷却/不可达），${PROBE_INTERVAL} 秒后重试"
  sleep "$PROBE_INTERVAL"
done

if [ -z "$ONLINE" ]; then
  WAITED=$(( $(date +%s) - STARTED_AT ))
  echo "::error::正式站 ${WAITED} 秒内仍不可达（最后 HTTP ${LAST_STATUS}），本次未发布；恢复后重跑本 job 或 workflow_dispatch 即可补发"
  if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then
    {
      echo '### 自动发布正式站：等待超时'
      echo ''
      echo '```'
      echo "AUTO DEPLOY WAIT TIMEOUT | local ${LOCAL} | last-http ${LAST_STATUS} | waited ${WAITED}s | last-hint ${LAST_HINT}s"
      echo '```'
      echo ''
      echo '箱子冷却没有在等待窗口内结束，线上仍是旧版本。恢复后重跑本 job 或 workflow_dispatch。'
    } >> "$GITHUB_STEP_SUMMARY"
  fi
  exit 1
fi

# ---- 版本比对 ----
if [ "$LOCAL" = "$ONLINE" ]; then
  echo "AUTO DEPLOY SKIP | 线上已经是 ${LOCAL}"
  exit 0
fi
HIGHEST="$(printf '%s\n%s\n' "$ONLINE" "$LOCAL" | sort -V | tail -n 1)"
if [ "$HIGHEST" != "$LOCAL" ]; then
  echo "::error::线上 ${ONLINE} 高于本地 ${LOCAL}，拒绝降级发布"
  exit 1
fi

# ---- 让位检查：等待期间 main 可能又前进了 ----
REMOTE_MAIN="$(curl -fsS --max-time 15 "$MAIN_VERSION_URL" 2>/dev/null | tr -d '[:space:]' || true)"
if is_version "$REMOTE_MAIN"; then
  NEWEST="$(printf '%s\n%s\n' "$REMOTE_MAIN" "$LOCAL" | sort -V | tail -n 1)"
  if [ "$NEWEST" != "$LOCAL" ]; then
    echo "AUTO DEPLOY SKIP | 远端 main 已是 ${REMOTE_MAIN}，本次 ${LOCAL} 让位给更新的运行"
    exit 0
  fi
else
  echo "AUTO DEPLOY NOTE | 远端 main 版本未知（${REMOTE_MAIN:-empty}），继续发布 ${LOCAL}"
fi

if [ "$DRY_RUN" = "1" ]; then
  echo "AUTO DEPLOY DRY RUN | 将要发布 ${ONLINE} → ${LOCAL}（不执行发布链）"
  exit 0
fi

if [ -z "${INSTABOX_API_KEY:-}" ]; then
  echo "::error::缺少 INSTABOX_API_KEY secret，无法自动发布"
  exit 1
fi

# SDK 不进 package.json，避免为 CI 改运行时依赖；固定版本临时安装。
npm install --no-save --no-audit --no-fund @insforge/instabox-sdk@0.5.3
# 不用 set -e（前面要捕获 curl 失败），这里显式把发布链退出码透传出去。
#
# 0.9.122：日志落盘并 tee 出来（以前只进 job 日志，匿名看不到，页面上只剩退出码），
# 失败时解析出「哪一步 / 为什么 / 重试了几次」写进 Step Summary，日志本身由 workflow 传成 artifact。
DEPLOY_LOG="${RELEASE_DEPLOY_LOG:-${RUNNER_TEMP:-/tmp}/release-deploy.log}"
mkdir -p "$(dirname "$DEPLOY_LOG")" 2>/dev/null || true
echo "AUTO DEPLOY | release:deploy 日志：${DEPLOY_LOG}"
npm run release:deploy -- --go 2>&1 | tee "$DEPLOY_LOG"
RC=${PIPESTATUS[0]}
if [ "$RC" -ne 0 ]; then
  FAILED_LINE="$(node tools/ci-deploy-summary.mjs "$DEPLOY_LOG" "$RC" 2>&1 >/dev/null | grep -m1 '^FAILED STEP |' || true)"
  echo "::error::自动发布失败，release:deploy 退出码 ${RC}${FAILED_LINE:+；${FAILED_LINE}}"
  if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then
    node tools/ci-deploy-summary.mjs "$DEPLOY_LOG" "$RC" >> "$GITHUB_STEP_SUMMARY" 2>/dev/null || {
      echo '' >> "$GITHUB_STEP_SUMMARY"
      echo "摘要生成失败，完整日志见 artifact：${DEPLOY_LOG}" >> "$GITHUB_STEP_SUMMARY"
    }
    {
      echo ''
      echo "完整日志：artifact release-deploy-log（${DEPLOY_LOG}）"
    } >> "$GITHUB_STEP_SUMMARY"
  fi
  exit "$RC"
fi

echo "AUTO DEPLOY | local ${LOCAL} | online ${ONLINE} | result PASS"
if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then
  {
    echo '### 自动发布正式站'
    echo ''
    echo '```'
    echo "AUTO DEPLOY | local ${LOCAL} | online ${ONLINE} | result PASS"
    echo '```'
  } >> "$GITHUB_STEP_SUMMARY"
fi
