#!/usr/bin/env bash
# ===== 空提交重触发 Pages 构建（v0.9.140） =====
# 用途：GitHub Pages 的「pages build and deployment」偶发失败时，站点会停在旧版；
#      往 gh-pages 推一个空提交即可让 Pages 重新构建（0.9.137 手工验证过）。
# 入参（环境变量）：
#   GH_TOKEN / REPOSITORY  必填；token 由 workflow 的 contents: write 权限提供
#   TARGET_VERSION / SHORT_SHA  选填，只用于提交信息
#   RUNNER_TEMP            选填，默认 /tmp
#   PAGES_RETRIGGER_DRY_RUN=1  克隆并生成本地空提交但不推送（演练用，仍需 GH_TOKEN 克隆）
set -euo pipefail

: "${REPOSITORY:?需要 REPOSITORY（owner/repo）}"
: "${GH_TOKEN:?需要 GH_TOKEN（contents: write）}"

TMP="${RUNNER_TEMP:-/tmp}/pages-retrigger"
REPO_URL="https://x-access-token:${GH_TOKEN}@github.com/${REPOSITORY}.git"

rm -rf "$TMP"
git clone --depth=1 --branch gh-pages "$REPO_URL" "$TMP"
git -C "$TMP" \
  -c user.name='github-actions[bot]' \
  -c user.email='41898282+github-actions[bot]@users.noreply.github.com' \
  commit --allow-empty -m "chore: 空提交重触发 Pages 构建（v${TARGET_VERSION:-?} ${SHORT_SHA:-?}）"

if [ "${PAGES_RETRIGGER_DRY_RUN:-0}" = "1" ]; then
  echo "DRY RUN：已在 $TMP 生成空提交，未推送"
  exit 0
fi

git -C "$TMP" push "$REPO_URL" HEAD:gh-pages
echo "✓ 已推送空提交到 gh-pages，等待 Pages 重新构建"
