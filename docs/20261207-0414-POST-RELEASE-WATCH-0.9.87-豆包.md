# POST-RELEASE WATCH：正式站 0.9.87 发后 30 分钟监控

- 时间：2026-12-07 04:14（Asia/Shanghai）
- 监控对象：`https://8081-agqxoy6u363jxgfufg2onqxbm4.instabox.tech/`
- 目标版本：`0.9.87`
- 结论：**60/60 全 PASS，failures 0，redline 0**；正式站稳定在 0.9.87。
- 边界：本次只做只读验收与监控；本轮没有执行 `release:deploy -- --go`。

## 1. 正式站状态复核

本轮 `release:ready` 的 online snapshot 先报 `VERSION 0.9.87`，随后直接复核：

```text
PROD_VER=0.9.87
PROD_TITLE=<title>霓虹心事 · 林夏的手机 · v0.9.87</title>
```

远程新增发布前备份：

```text
/data/neon-heart/data/site-backup-before-v0.9.87-20261207014839.tgz
3,340,475 B
```

远程站点文件 mtime 为 `2026-12-06 17:52 UTC`，即北京时间 `2026-12-07 01:52` 左右；说明正式站在本轮之前已经由其它流程发到 0.9.87。**不是本轮执行的 `--go`**，本轮没有写 `/data/neon-heart`。

## 2. 发布就绪终检

命令：

```bash
npm run release:ready
```

结果：

```text
RELEASE READY | gate ok | verdict low | dryrun ok | backup ok | rollback-dry ok | READY
```

- gate：`precheck 10/10`、`verify 77/77`、`diff 9/9`
- verdict：`risk low | add 5 | del 1 | bytes +0.33% | big 0 | go`
- backup：`release/0.9.62/site.tar.gz | 3323777 B | 73 files | v0.9.62`
- rollback-dry：`ROLLBACK PLAN | version 0.9.62 ...`
- online：`VERSION 0.9.87`

## 3. 正式站发布后验收

命令：

```bash
npm run release:accept -- --base https://8081-agqxoy6u363jxgfufg2onqxbm4.instabox.tech/
```

结果：

```text
SMOKE OK 6/6 | base https://8081-agqxoy6u363jxgfufg2onqxbm4.instabox.tech/ | version 0.9.87
RELEASE ACCEPT OK | version 0.9.87 | smoke 6/6 | base https://8081-agqxoy6u363jxgfufg2onqxbm4.instabox.tech/
```

## 4. 30 分钟发后监控

命令：

```bash
scripts/post-release-watch.sh \
  --base https://8081-agqxoy6u363jxgfufg2onqxbm4.instabox.tech/ \
  --version 0.9.87
```

配置：每 30 秒一次，共 60 次；自动发现主包 `bundle.77c61e10.js`，CSS 为 `style.css`。

首行：

```text
POST-RELEASE WATCH | base https://8081-agqxoy6u363jxgfufg2onqxbm4.instabox.tech/ | expected 0.9.87 | interval 30s | checks 60
main=bundle.77c61e10.js css=style.css
```

每次均为：

```text
page=200 version=0.9.87/0.9.87 version_ok=1 index_ok=1 main=200 css=200 ttfb=<n>ms result=PASS
```

结束行：

```text
POST-RELEASE WATCH SUMMARY | pass 60/60 (100.0%) | max_ttfb 1833ms | failures 0
POST-RELEASE WATCH | checks 60 | redline 0 | dry-run n/a | rollback-cmd npm run release:rollback -- --go
```

关键数字：

- 检查次数：60
- 通过：60/60（100.0%）
- 失败：0
- 连续失败红线：0
- 最大 TTFB：1833ms
- 首页、`/VERSION`、主包、CSS：60 次全部 200；版本与首页引用 60 次全部匹配

## 5. 结论与边界

- 正式站当前 `0.9.87`，发后 30 分钟无失败、无红线。
- 回滚命令仍为 `npm run release:rollback -- --go`，但本轮未触发回滚。
- 本轮没有执行 `--go`，没有新部署；`release:gate` / `release:accept` / `release:ready` / `post-release-watch.sh` 均为只读或本地构建/验收。
- 当前代码提交：`67b1978`；工作区干净。
