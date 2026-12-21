# WebKit 整套假失败（缺库 / 缺音频插件）+ Playwright 环境自检（v0.9.224）

时间：2026-12-22 06:40　模型：豆包

## 现象

0.9.223 三内核全量跑到 webkit 阶段时，**128 条用例全部 6ms 秒红**，报
`browserType.launch: Target page, context or browser has been closed`；
修好启动后还有 2 条 i18n 用例红，报 `InvalidStateError: Failed to start the audio device`（12 次重复）。

## 根因（两条，都是环境）

1. **缺共享库**：Playwright 1.61 的 `webkit-2311` 不像 `webkit-2388` 自带依赖，它需要系统提供
   `libavif.so.13` / `libgav1.so.0` / `libyuv.so.0` / `libmanette-0.2.so.0` / `libgstcodecparsers-1.0.so.0`。
   缺任一个，WPE 的 `MiniBrowser` 起不来 → 整套 webkit 秒红。
2. **缺 GStreamer 音频插件**：只有 `plugins-base` 时 WPE 的 WebAudio 起不来，界面只要播一次音就抛
   `InvalidStateError`，把「打开全部应用不报错」这类用例判死。

另有一个隐蔽坑：镜像把 `PLAYWRIGHT_BROWSERS_PATH` 预设成 `/opt/vm/preinstall/ms-playwright`，
那里只有 `chromium-1169`，与本地 playwright 期望的 revision 不匹配，必须显式指到 `~/.cache/ms-playwright`。

## 修法

- 系统层：`sudo apt-get install -y libgstreamer-plugins-bad1.0-0 gstreamer1.0-plugins-good gstreamer1.0-pulseaudio`
  （`libgstreamer-plugins-bad1.0-0` 提供 `libgstcodecparsers`）；另外把 `webkit-2388` 里的
  `libavif/libgav1/libyuv/libmanette/libgstcodecparsers` 拷进 `webkit-2311/minibrowser-wpe/sys/lib`。
- 仓库层：新增 `scripts/ensure-playwright-env.sh`
  —— 检查 5 个共享库（系统或 webkit 自带两种位置都算）、两个 GStreamer 包、三内核目录；
  按「环境变量 → 用户缓存 → 预装目录」自动挑真正含期望 revision 的根；`--fix` 才动系统。

## 结果

- 修复后 0.9.223 单跑 webkit：**116 passed / 2 failed（那 2 条就是音频）**；
- 装插件后 i18n 两条：**2 passed / 31.1s**；
- 0.9.224 三内核全量：**407 passed / 0 failed / 21 skipped / 40.5 分钟（EXIT=0）**；总闸 14 步全过。

## 发布未成（环境抖动，已自动回滚）

0.9.224 首次发布：`ONLINE SMOKE 0.9.224 / 5/5 / fail 0` 通过，但紧接着
`POSTCHECK | ver 0.9.224 | health ? | fail 1 | verdict fail` —— `/health.json` 那一瞬取不到（免费箱抖动），
发布链按设计中止并**自动回滚**：`ROLLBACK OK | served 0.9.223 | health ok`。
线上现为 **0.9.223 / 5181447**，代码与文档已推到双远端（`9d9f897`），0.9.224 待下次发版重试。
