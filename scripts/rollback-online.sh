#!/usr/bin/env bash
# 一条命令回滚（默认 dry，只打印；--go 才写线上）：
#   npm run release:rollback                  # 正式站 dry：只读扫描备份并列前5/落点/待移动入口，不下载、不改线上
#   npm run release:rollback -- --go          # 正式站真回滚到 0.9.62
#   npm run release:rollback -- --target 0.9.91 --go --force # 应急：health 不 200 也强制恢复上一版
#   ./scripts/rollback-online.sh --target 0.9.85        # 预览回滚 dry：只打印计划，不写线上
#   ./scripts/rollback-online.sh --target 0.9.85 --go   # 预览回滚真演练（会推 gh-pages）
# 正式站内部复用 tools/release-chain.mjs 的 rollbackGo，不另写恢复逻辑。
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ORIG_ARGS=("$@")
ENV_NAME="preview"
GO="0"
DRY="0"
FORCE="0"
TARGET="0.9.62"
BASE="${PROD_BASE:-}"

while [[ $# -gt 0 ]]; do
  case "$1" in
    --env)
      ENV_NAME="${2:-}"; shift 2 ;;
    --env=*)
      ENV_NAME="${1#--env=}"; shift ;;
    --go)
      GO="1"; shift ;;
    --dry|--dry-run)
      DRY="1"; shift ;;
    --force|--skip-health)
      # 应急回滚：跳过“回滚前 health 必须 200”的预检；必须和 --go 一起用。
      FORCE="1"; shift ;;
    --target)
      TARGET="${2:-}"; shift 2 ;;
    --target=*)
      TARGET="${1#--target=}"; shift ;;
    --base)
      BASE="${2:-}"; shift 2 ;;
    --base=*)
      BASE="${1#--base=}"; shift ;;
    --help|-h)
      echo "用法：npm run release:rollback [-- --target <版本>] [--dry] [--go] [--force]"
      echo "默认 dry，只读扫描备份并打印前 5 份、落点与待移动入口文件；--go 才恢复正式站并重启 neon-heart.service。"
      echo "--force：应急回滚时跳过回滚前 /api/health 200 预检；只能和 --go 一起用，恢复后仍验 /VERSION；健康超时只告警。"
      echo "预览回滚：./scripts/rollback-online.sh --target <版本>（dry，只打印）；真演练加 --go"
      exit 0 ;;
    *)
      # 预览模式保留原有参数（--target / --pre / --source 等）；正式模式拒绝未知参数。
      if [[ "$ENV_NAME" != "prod" ]]; then shift; continue; fi
      echo "未知参数：$1" >&2; exit 2 ;;
  esac
done

if [[ "$GO" == "1" && "$DRY" == "1" ]]; then
  echo "--go 不能和 --dry 同时使用" >&2; exit 2
fi

if [[ "$FORCE" == "1" && "$GO" != "1" ]]; then
  echo "--force 只能和 --go 一起使用" >&2; exit 2
fi

if [[ "$ENV_NAME" != "prod" ]]; then
  # v0.9.282 修正：原先预览分支不看 --go 就直推 gh-pages，等于「想 dry 检查一下」会把预览站降级
  # （2026-12-25 实测：--target 0.9.280 不带 --go，照样 ROLLBACK PUSH 并让预览站变成 0.9.280）。
  # 现在预览也遵守「--go 才写线上」，不加就只打印计划。
  if [[ "$GO" != "1" ]]; then
    echo "预览回滚 dry（未加 --go，不写线上）：target ${TARGET}"
    echo "  真执行会：复用/构建 release/${TARGET}/site.tar.gz → 推 gh-pages → 校验 /VERSION、SW 切版、冷启读数"
    echo "  演练请加 --go：./scripts/rollback-online.sh --target ${TARGET} --go"
    echo "ROLLBACK SWITCH | mode dry | target ${TARGET} | touches-online n"
    exit 0
  fi
  # 透传时剔掉本脚本自己的 --go/--env，mjs 只认 --target/--base 这类业务参数。
  PASS=()
  skip=0
  for a in "${ORIG_ARGS[@]}"; do
    if [[ $skip -eq 1 ]]; then skip=0; continue; fi
    case "$a" in
      --go) continue ;;
      --env|--env=*) [[ "$a" == "--env" ]] && skip=1; continue ;;
      *) PASS+=("$a") ;;
    esac
  done
  exec node "$ROOT/scripts/rollback-online.mjs" "${PASS[@]}"
fi

# 未显式指定时，从站点唯一配置解析（SITE_ORIGIN 环境变量 > site.config.json），不再写死 8081。
if [[ -z "$BASE" ]]; then
  if ! BASE="$(node "$ROOT/tools/site-origin.mjs" 2>/dev/null)" || [[ -z "$BASE" ]]; then
    echo "无法解析站点地址：请用 --base/PROD_BASE 指定，或检查 site.config.json" >&2
    exit 64
  fi
fi

[[ "$BASE" == */ ]] || BASE="$BASE/"

if [[ "$GO" == "1" ]]; then
  # 真恢复：release-chain 在 Instabox 最近备份中挑 VERSION=目标 的包，tar 恢复 + 重启 + 验 /VERSION。
  ARGS=(--rollback "$TARGET" --base "$BASE" --apply)
  [[ "$FORCE" == "1" ]] && ARGS+=(--force)
  exec node "$ROOT/tools/release-chain.mjs" "${ARGS[@]}"
fi

# dry：只读线上 /VERSION（前后各一次），并只读扫描 Instabox 备份（ls/stat/tar -xOf），
# 打印前 5 份、落点与待移动入口；不下载、不写线上、不重启、不动备份目录。
BEFORE="$(curl -fsS --max-time 8 "${BASE}VERSION?ts=$(date +%s)" 2>/dev/null || true)"
[[ -n "$BEFORE" ]] || BEFORE="unreachable"
node "$ROOT/tools/release-chain.mjs" --rollback "$TARGET" --base "$BASE" --dry
AFTER="$(curl -fsS --max-time 8 "${BASE}VERSION?ts=$(date +%s)" 2>/dev/null || true)"
[[ -n "$AFTER" ]] || AFTER="unreachable"
echo "ROLLBACK SWITCH | mode dry | target ${TARGET} | online-before ${BEFORE} | online-after ${AFTER} | touches-online n | eta 53s"
