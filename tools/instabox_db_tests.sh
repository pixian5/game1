#!/bin/sh
# ===== 在 Instabox 沙箱上运行依赖数据库的测试（本机入口）=====
# 用法：
#   npm run test:db:instabox             账号接口测试（125 项，约 15 秒）
#   npm run test:db:instabox -- all      再加「账号与云存档」浏览器端到端（约 1 分钟）
#   npm run test:db:instabox -- --check  只做前置检查，不 push、不跑测试
# 可用环境变量 INSTABOX_BOX 指定沙箱实例编号（默认是本项目一直用的那个）。
#
# 认证二选一：instabox login 登录，或设置环境变量 INSTABOX_API_KEY。
# 密钥不写在本脚本里（本仓库是公开的），请从用户的全局指令文件里取。
#
# 测的是远端正式源 main 分支的最新提交，所以必须先提交并推送，再运行本命令。
set -eu

cd "$(dirname "$0")/.."

BOX=${INSTABOX_BOX:-m_agqxoy6u363jxgfufg2onqxbm4}
MODE=${1:-api}
CHECK_ONLY=0

case "$MODE" in
  --check)
    CHECK_ONLY=1
    MODE=api
    ;;
  --help|-h)
    sed -n '2,14p' "$0"
    exit 0
    ;;
  api|all) ;;
  *)
    echo "用法：$0 [api|all|--check]" >&2
    exit 64
    ;;
esac

# 正式源固定用 GitHub；GitCode 只是镜像，可能落后。
REPO=${NH_REPO:-https://github.com/pixian5/game1.git}

fail() {
  code=$1
  shift
  echo "DB TEST PRECHECK | FAIL | $*" >&2
  exit "$code"
}

echo "DB TEST PRECHECK | repo ${REPO} | mode ${MODE} | check-only ${CHECK_ONLY}"

# 1. 本地文件与工具
for f in deploy/instabox/run-db-tests.sh package.json VERSION; do
  [ -f "$f" ] || fail 2 "缺少文件：$f"
done
command -v git >/dev/null 2>&1 || fail 2 "找不到 git 命令"
git rev-parse --is-inside-work-tree >/dev/null 2>&1 || fail 2 "当前目录不是 git 仓库"

VERSION_VALUE=$(tr -d '[:space:]' < VERSION)
LOCAL_HEAD=$(git rev-parse HEAD)
LOCAL_SHORT=$(printf '%s' "$LOCAL_HEAD" | cut -c1-7)
echo "DB TEST PRECHECK | local ${LOCAL_SHORT} | version ${VERSION_VALUE}"

# 2. 运行时代码不能有未提交改动；文档改动只警告
DIRTY_CODE=$(git status --porcelain -- server VERSION package.json package-lock.json index.html sw.js 2>/dev/null || true)
if [ -n "$DIRTY_CODE" ]; then
  printf '%s\n' "$DIRTY_CODE" | sed 's/^/  /' >&2
  fail 5 "运行时代码有未提交改动；远端测试不会包含这些改动，先提交并推送"
fi
if [ -n "$(git status --porcelain 2>/dev/null || true)" ]; then
  echo "DB TEST PRECHECK | warn dirty-worktree y（仅文档/非运行时代码，测试按远端 HEAD）"
fi

# 3. 正式源 main 必须与本地 HEAD 一致，避免测到旧提交
REMOTE_HEAD=$(git ls-remote "$REPO" refs/heads/main 2>/dev/null | awk 'NR==1 {print $1}')
[ -n "$REMOTE_HEAD" ] || fail 5 "读不到正式源 main：${REPO}"
REMOTE_SHORT=$(printf '%s' "$REMOTE_HEAD" | cut -c1-7)
if [ "$REMOTE_HEAD" != "$LOCAL_HEAD" ]; then
  fail 5 "正式源 main=${REMOTE_SHORT}，本地 HEAD=${LOCAL_SHORT}；先 git push github main"
fi
echo "DB TEST PRECHECK | remote-main ${REMOTE_SHORT} | synced y"

# 4. Instabox CLI 与沙箱可达性
command -v instabox >/dev/null 2>&1 || fail 2 "找不到 instabox 命令；安装并登录后再跑"
echo "DB TEST PRECHECK | cli $(command -v instabox)"

set +e
BOX_OUT=$(instabox exec "$BOX" --timeout 30 -- "printf '__DB_READY__'" 2>&1)
BOX_RC=$?
set -e

if [ "$BOX_RC" -ne 0 ]; then
  printf '%s\n' "$BOX_OUT" | tail -6 >&2
  case "$BOX_OUT" in
    *machine_cooldown*|*cooling*|*"can wake again"*|*'"status":409'*|*'status: 409'*)
      WAKE=$(printf '%s' "$BOX_OUT" | grep -oE '20[0-9]{2}-[0-9]{2}-[0-9]{2}T[0-9:]+Z' | head -1 || true)
      [ -n "$WAKE" ] && echo "DB TEST PRECHECK | cooldown-until ${WAKE}"
      fail 4 "沙箱在冷却，暂不能跑测试"
      ;;
    *unauthenticated*|*"session expired"*|*auth*)
      fail 3 "Instabox 认证失败；先 instabox login 或设置 INSTABOX_API_KEY"
      ;;
  esac
  fail 4 "沙箱探测失败 rc=${BOX_RC}"
fi

case "$BOX_OUT" in
  *__DB_READY__*) ;;
  *) fail 4 "沙箱探测输出异常（没有 __DB_READY__）" ;;
esac
echo "DB TEST PRECHECK | box ${BOX} | reachable y"

if [ "$CHECK_ONLY" -eq 1 ]; then
  echo "DB TEST PRECHECK | result pass | check-only y | push n | test n"
  exit 0
fi

# 5. 推送测试脚本并执行
PUSH_OUTPUT=$(instabox push "$BOX" deploy/instabox/run-db-tests.sh /data/home/run-db-tests.sh 2>&1) || {
  echo "$PUSH_OUTPUT" | tail -2 >&2
  case "$PUSH_OUTPUT" in
    *unauthenticated*|*"session expired"*)
      fail 3 "Instabox 认证失败；先 instabox login 或设置 INSTABOX_API_KEY"
      ;;
  esac
  fail 4 "测试脚本推送失败"
}

echo "DB TEST PRECHECK | result pass | push y | test y"
set +e
instabox exec "$BOX" --timeout 600 -- "sh /data/home/run-db-tests.sh $MODE"
RC=$?
set -e
exit "$RC"
