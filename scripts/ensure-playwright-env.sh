#!/usr/bin/env bash
# ===== Playwright 三内核环境自检（v0.9.224）=====
# 背景（2026-12-22 踩坑）：云电脑重启/换镜像后，WebKit（webkit-2311 / WPE）会因**依赖缺失**直接起不来：
#   1) `libavif.so.13` / `libgav1.so.0` / `libyuv.so.0` / `libmanette-0.2.so.0` / `libgstcodecparsers-1.0.so.0`
#      找不到 → `browserType.launch: Target page, context or browser has been closed`，
#      整套 webkit 用例 6ms 全红（本轮 128 条假失败就是这么来的）。
#      Playwright 1.61 的 webkit-2311 不像 webkit-2388 那样自带这些库，靠系统包提供；
#      另一条路是把 webkit-2388 里的同名库拷进 2311 的 `minibrowser-wpe/sys/lib`。
#   2) GStreamer 音频插件缺失（只有 plugins-base）→ WPE 的 WebAudio 启动失败，
#      i18n-english 两条「打开全部应用不报错」被 `InvalidStateError: Failed to start the audio device` 判红。
#      装 `gstreamer1.0-plugins-good` + `gstreamer1.0-pulseaudio` 后通过。
#
# 本脚本只做**检查 + 给出可复制的修复命令**，不自动 sudo 改系统（避免误伤用户机器）。
#
# 用法：
#   bash scripts/ensure-playwright-env.sh          # 只看，不动系统
#   bash scripts/ensure-playwright-env.sh --fix    # 缺包就 apt 装（需要 sudo）
#
# 退出码：0 环境齐；1 缺东西（或修复失败）。
set -u

# 内核根目录：镜像预设的 PLAYWRIGHT_BROWSERS_PATH 常指向只有 chromium-1169 的预装目录（跑不起来），
# 所以按「环境变量 → 用户缓存 → 预装目录」逐个试，取第一个真的含本地 playwright 期望 revision 的根。
EXPECT_VER="$(python3 -c "
import json
d = json.load(open('node_modules/playwright-core/browsers.json'))
print(next((b['revision'] for b in d['browsers'] if b['name']=='chromium'), ''))
" 2>/dev/null || true)"
pick_root() {
  for cand in "${PLAYWRIGHT_BROWSERS_PATH:-}" "$HOME/.cache/ms-playwright" "/opt/vm/preinstall/ms-playwright"; do
    [ -n "$cand" ] || continue
    if [ -n "$EXPECT_VER" ] && [ -d "$cand/chromium-$EXPECT_VER" ]; then echo "$cand"; return 0; fi
    if [ -z "$EXPECT_VER" ] && [ -d "$cand" ]; then echo "$cand"; return 0; fi
  done
  echo "${PLAYWRIGHT_BROWSERS_PATH:-$HOME/.cache/ms-playwright}"
}
BROWSERS_PATH="$(pick_root)"
FIX=0
[ "${1:-}" = "--fix" ] && FIX=1

missing=()
need_pkgs=()

# ── 声音服务自检（v0.9.227）───────────────────────────────────────────
# WebKit(WPE) 起 WebAudio 必须连上 PulseAudio；连不上就报
# `InvalidStateError: Failed to start the audio device`，只有 i18n 两条会红，极像产品缺陷。
# 包都装齐了 daemon 也可能没起（容器重启），所以这里额外探活，并在不需要 sudo 的情况下顺手拉起。
# daemon 的 socket 在「启动时那个 XDG_RUNTIME_DIR」下：当前会话变量未必对得上，
# 所以两个候选都探一次（会话默认 /run/user/<uid> 与固定 /tmp/pulse-run）
PULSE_DIR="${PULSE_DIR:-/tmp/pulse-run}"
pulse_ok() {
  for d in "${XDG_RUNTIME_DIR:-}" "$PULSE_DIR"; do
    [ -n "$d" ] || continue
    if XDG_RUNTIME_DIR="$d" pactl info >/dev/null 2>&1; then PULSE_DIR="$d"; return 0; fi
  done
  return 1
}
pulse_ensure() {
  if pulse_ok; then
    echo "[env] ✓ 声音服务就绪（XDG_RUNTIME_DIR=$PULSE_DIR）"
    return 0
  fi
  if command -v pulseaudio >/dev/null 2>&1; then
    mkdir -p "$PULSE_DIR"
    XDG_RUNTIME_DIR="$PULSE_DIR" pulseaudio -D >/dev/null 2>&1 || true
    sleep 2
    XDG_RUNTIME_DIR="$PULSE_DIR" pactl load-module module-null-sink sink_name=dummy >/dev/null 2>&1 || true
    if pulse_ok; then
      echo "[env] ✓ 声音服务已拉起（空 sink dummy，XDG_RUNTIME_DIR=$PULSE_DIR）"
      return 0
    fi
  fi
  echo "[env] ⚠ 声音服务没起来：跑 webkit 前需要"
  echo "        export XDG_RUNTIME_DIR=$PULSE_DIR"
  echo "        pulseaudio -D && pactl load-module module-null-sink sink_name=dummy"
  echo "        否则 i18n 两条会报 InvalidStateError: Failed to start the audio device"
  return 1
}

# 库可以在系统里，也可以放在 webkit 自带的 lib / sys/lib 里（两种都算齐）
lib_present() {
  local lib="$1"
  ldconfig -p 2>/dev/null | grep -q "$lib" && return 0
  ls "$BROWSERS_PATH"/webkit-*/minibrowser-*/lib/"$lib" >/dev/null 2>&1 && return 0
  ls "$BROWSERS_PATH"/webkit-*/minibrowser-*/sys/lib/"$lib" >/dev/null 2>&1 && return 0
  return 1
}

for lib in libavif.so.13 libgav1.so.0 libyuv.so.0 libmanette-0.2.so.0 libgstcodecparsers-1.0.so.0; do
  lib_present "$lib" || missing+=("$lib")
done
if [ ${#missing[@]} -gt 0 ]; then
  need_pkgs+=("libavif15 libgav1-1 libyuv0 libmanette-0.2-0 libgstreamer-plugins-bad1.0-0")
fi

# GStreamer 音频插件：WebAudio 起不来会让 i18n 两条用例误报
# 另需 pulseaudio 本体（pulseaudio / pulseaudio-utils 提供 pulseaudio、pactl 命令）：
# 只装 gstreamer1.0-pulseaudio 时二进制仍缺失，WPE 照样报 InvalidStateError
for pkg in gstreamer1.0-plugins-good gstreamer1.0-pulseaudio pulseaudio pulseaudio-utils; do
  dpkg -s "$pkg" >/dev/null 2>&1 || need_pkgs+=("$pkg")
done

# 内核二进制：版本以本地 playwright 的 browsers.json 为准
if [ -f node_modules/playwright-core/browsers.json ]; then
  for name in chromium firefox webkit; do
    rev=$(python3 - "$name" <<'PY'
import json, sys
name = sys.argv[1]
d = json.load(open('node_modules/playwright-core/browsers.json'))
for b in d['browsers']:
    if b['name'] == name:
        print(b['revision'])
        break
PY
)
    [ -d "$BROWSERS_PATH/$name-$rev" ] || need_pkgs+=("__playwright_install_$name")
  done
fi

if [ ${#need_pkgs[@]} -eq 0 ]; then
  echo "[env] ✓ Playwright 三内核依赖齐备（BROWSERS_PATH=$BROWSERS_PATH）"
  # 依赖齐了声音服务也可能没起（容器重启过），这里探活/拉起
  pulse_ensure || exit 1
  exit 0
fi

echo "[env] BROWSERS_PATH=$BROWSERS_PATH"
[ ${#missing[@]} -gt 0 ] && echo "[env] 缺共享库：${missing[*]}"
echo "[env] 待补：${need_pkgs[*]}"
if [ "$FIX" = "1" ]; then
  # 有 apt 包要装时先 update：容器重建后 apt 索引为空，直接 install 会报
  # "Package ... has no installation candidate"（2026-12-22 实际踩到）
  apt_needed=0
  for item in "${need_pkgs[@]}"; do
    case "$item" in __playwright_install_*) ;; *) apt_needed=1 ;; esac
  done
  if [ "$apt_needed" = "1" ]; then
    echo "[env] apt-get update（索引过期会报 no installation candidate）"
    sudo apt-get update -qq || exit 1
  fi
  for item in "${need_pkgs[@]}"; do
    case "$item" in
      __playwright_install_*)
        name="${item#__playwright_install_}"
        PLAYWRIGHT_BROWSERS_PATH="$BROWSERS_PATH" npx playwright install "$name" || exit 1
        ;;
      *)
        # shellcheck disable=SC2086
        sudo apt-get install -y --no-install-recommends $item || exit 1
        ;;
    esac
  done
  echo "[env] ✓ 已安装"
  pulse_ensure || exit 1
  echo "[env] 再跑一次本脚本可确认"
  exit 0
fi
pulse_ensure || true
echo "[env] 加 --fix 可自动安装（需要 sudo）"
exit 1
