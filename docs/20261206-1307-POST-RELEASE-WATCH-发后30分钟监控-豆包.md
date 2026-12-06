# 发后 30 分钟监控（POST-RELEASE WATCH）

> 后续变更（2026-12-06 15:05）：脚本默认回滚提示已从 `npm run release:deploy -- --rollback` 改为 `npm run release:rollback -- --go`；下方输出保留当时原文。

- 日期：2026-12-06 13:07（Asia/Shanghai）
- 版本：候选 0.9.87；对外说明按 0.9.88
- 脚本：`scripts/post-release-watch.sh`（新增）
- 结论：`POST-RELEASE WATCH | checks 6 | redline 0 | dry-run pass | rollback-cmd npm run release:deploy -- --rollback`

## 1. 脚本口径

默认发完立即跑，每 30 秒一次，共 60 次（30 分钟）：

```bash
scripts/post-release-watch.sh
scripts/post-release-watch.sh --base https://.../ --version 0.9.88
scripts/post-release-watch.sh --dry-run --base https://pixian5.github.io/game1/
```

每次检查：

- 首页 `index.html` 返回 200；
- `VERSION` 返回 200 且正文等于目标版本；
- 首页确实引用目标版本（防止 VERSION 对了但页面还是旧版）；
- 主包返回 200（本作实际是 `bundle.<sha8>.js`，脚本从首页自动发现；0.9.62 这类旧包也能识别 `bundle.js`）；
- 主 CSS `style.css` 返回 200。

关键资源用 `HEAD` 检查，避免在移动网络/跨洋链路上每次下载 477KB 主包，因 `--max-time` 截断而被误判为 000；页面与 `VERSION` 仍用 GET。

## 2. 红线

连续 3 次失败（页面非 200、VERSION 非 200/不等于目标版本、首页版本不符、主包或 CSS 非 200）即：

1. 打印 `REDLINE | 连续 3 次失败...`；
2. 打印 `建议回滚 npm run release:deploy -- --rollback`；
3. 退出码 `2`，不再继续剩余轮次。

正常结束打印：

```text
POST-RELEASE WATCH SUMMARY | pass 60/60 (100.0%) | max_ttfb <n>ms | failures 0
POST-RELEASE WATCH | checks 60 | redline 0 | dry-run n/a | rollback-cmd npm run release:deploy -- --rollback
```

`max_ttfb` 取每次首页请求的 `time_starttransfer` 最大值；`pass` 是完整通过次数，失败但不连续 3 次时仍会跑完 60 次并如实给出通过率。

## 3. gh-pages 预览 dry-run（0.9.87，6 次）

命令：

```bash
scripts/post-release-watch.sh --dry-run --base https://pixian5.github.io/game1/ --interval 0
```

结果：`6/6` 全 PASS，`max_ttfb 1764ms`，退出 0：

```text
POST-RELEASE WATCH | base https://pixian5.github.io/game1/ | expected 0.9.87 | interval 0s | checks 6
main=bundle.77c61e10.js css=style.css
[001/006] page=200 version=0.9.87/0.9.87 version_ok=1 index_ok=1 main=200 css=200 ttfb=962ms result=PASS
[002/006] page=200 version=0.9.87/0.9.87 version_ok=1 index_ok=1 main=200 css=200 ttfb=1194ms result=PASS
[003/006] page=200 version=0.9.87/0.9.87 version_ok=1 index_ok=1 main=200 css=200 ttfb=1764ms result=PASS
[004/006] page=200 version=0.9.87/0.9.87 version_ok=1 index_ok=1 main=200 css=200 ttfb=1105ms result=PASS
[005/006] page=200 version=0.9.87/0.9.87 version_ok=1 index_ok=1 main=200 css=200 ttfb=883ms result=PASS
[006/006] page=200 version=0.9.87/0.9.87 version_ok=1 index_ok=1 main=200 css=200 ttfb=1718ms result=PASS
POST-RELEASE WATCH SUMMARY | pass 6/6 (100.0%) | max_ttfb 1764ms | failures 0
POST-RELEASE WATCH | checks 6 | redline 0 | dry-run pass | rollback-cmd npm run release:deploy -- --rollback
```

这是短窗口判定验证，不是 30 分钟正式监控；60 次正式监控要等真发后执行。

## 4. 红线负例

版本不符连续 3 次：

```bash
scripts/post-release-watch.sh --dry-run --base https://pixian5.github.io/game1/ \
  --version 0.0.0 --checks 3 --interval 0
```

结果：3 次 `version_ok=0`，打印回滚建议，退出码 `2`。

页面 404 连续 3 次：

```bash
scripts/post-release-watch.sh --dry-run --base https://pixian5.github.io/game1/definitely-missing/ --checks 3 --interval 0
```

结果：3 次 `page=404`，同样触发红线，退出码 `2`。

正式站兼容抽查（当前仍是 0.9.62）：

```bash
scripts/post-release-watch.sh --base https://8081-agqxoy6u363jxgfufg2onqxbm4.instabox.tech/ \
  --version 0.9.62 --checks 1 --interval 0
```

结果：自动发现 `bundle.js`，首页/VERSION/主包/CSS 全 200，1/1 PASS，证明旧包命名也能工作。

## 5. 注意

- 脚本只读线上，不发布、不写存档、不接管浏览器。
- 正式发版后默认 base 是 Instabox；如果发的是预览，必须显式传 `--base https://pixian5.github.io/game1/`。
- 目标版本必须显式或从本地 `VERSION` 读取；本地未升版时（当前 `VERSION=0.9.87`），不要把它当成 0.9.88 的线上版本。
- `dry-run` 默认 6 次、间隔 1 秒；显式传 `--checks`/`--interval` 时以显式值为准，便于负例测试。
- 单次网络抖动由连续 3 次红线兜底；如果 CDN 对 `HEAD` 返回 405，需要改成 `GET -r 0-0` 或回退 GET，当前 GitHub Pages 与 Instabox 实测均支持 HEAD。
