# DB TEST PRECHECK：数据库测试前置检查

- 时间：2026-12-07 05:40（Asia/Shanghai）
- 代码提交：`d9613d1`（`test: 补数据库测试前置检查`）
- 结论：数据库测试入口和远端脚本都补了前置检查；`--check` 可在不 push、不跑测试的情况下先验环境。
- 边界：真实数据库测试仍受 Instabox 冷却限制，尚未执行；本轮未改线上。

## 1. 为什么补

上一轮尝试 `npm run test:db:instabox -- all` 时连续遇到三个问题：

1. 本机没有 `instabox` CLI，脚本只报“找不到命令”，没有继续说明其它前置条件。
2. 远程测试脚本默认拉 GitCode 镜像，而镜像可能落后于 GitHub 正式源；测试可能跑到旧提交。
3. 沙箱 `machine_cooldown` 时，要等 push 之后才失败，浪费一次远程操作。

因此把检查前移，先确认“测的是对的提交、代码已推送、CLI 在、箱子醒着”。

## 2. 本机入口改动

文件：`tools/instabox_db_tests.sh`

新增 `--check`：

```bash
npm run test:db:instabox -- --check
```

只做前置检查，不 `push`、不跑测试。检查顺序：

| 顺序 | 检查 | 失败退出码 |
|---:|---|---:|
| 1 | `deploy/instabox/run-db-tests.sh`、`package.json`、`VERSION` 存在；`git` 可用 | 2 |
| 2 | `server/`、`VERSION`、`package.json`、`package-lock.json`、`index.html`、`sw.js` 无未提交改动 | 5 |
| 3 | 正式源 `main` 的 commit 等于本地 `HEAD` | 5 |
| 4 | `instabox` CLI 存在 | 2 |
| 5 | 沙箱 `exec` 探测；冷却/认证失败分别识别 | 4 / 3 |

正常输出：

```text
DB TEST PRECHECK | repo https://github.com/pixian5/game1.git | mode api | check-only 1
DB TEST PRECHECK | local d9613d1 | version 0.9.87
DB TEST PRECHECK | remote-main d9613d1 | synced y
DB TEST PRECHECK | cli /path/to/instabox
DB TEST PRECHECK | box m_agqxoy6u363jxgfufg2onqxbm4 | reachable y
DB TEST PRECHECK | result pass | check-only y | push n | test n
```

## 3. 远端脚本改动

文件：`deploy/instabox/run-db-tests.sh`

在 `rm -rf` / `git clone` 之前新增：

- `MODE` 只允许 `api` / `all`，否则 `exit 64`。
- 检查 `git`、`node`；`all` 模式额外检查 `npm`、`npx`。
- 先 `git ls-remote` 确认正式源可达，再删除旧目录。
- `git clone` 失败给明确提示，不再只留一个静默退出。
- clone 后检查 `server/test_api.mjs` 存在。

默认源仍是 GitHub 正式源：

```text
https://github.com/pixian5/game1.git
```

## 4. 前置检查自测

用临时假 `instabox` CLI 验证检查逻辑；假 CLI 只回 `__DB_READY__`，不连真箱、不跑测试。

| 场景 | 结果 |
|---|---|
| 正常路径（本地 `d9613d1` = 正式源 main） | `DB TEST PRECHECK | result pass | check-only y | push n | test n`，exit 0 |
| 非法模式 | `用法：tools/instabox_db_tests.sh [api|all|--check]`，exit 64 |
| 本机无 `instabox` CLI | `FAIL | 找不到 instabox 命令`，exit 2 |
| 旧源 GitCode（`main=c80637d`，本地 `d914b98`） | `FAIL | 正式源 main=c80637d，本地 HEAD=d914b98；先 git push github main`，exit 5 |
| 假沙箱冷却 | `cooldown-until 2026-12-06T22:34:16Z`，`FAIL | 沙箱在冷却`，exit 4 |
| 远端脚本非法模式 | `DB TEST REMOTE | FAIL | 用法：sh run-db-tests.sh [api|all]`，exit 64 |

两个脚本均通过 `sh -n`。

## 5. 真实测试状态

真实 Instabox 沙箱仍处于 `machine_cooldown`，可唤醒时间 `2026-12-06T22:34:16Z`（北京时间 `2026-12-07 06:34:16`）。因此本轮没有执行真实 74 项接口测试和云存档端到端；等冷却结束后先跑：

```bash
npm run test:db:instabox -- --check
npm run test:db:instabox -- all
```

## 6. 验证与边界

- 提交：`d9613d1`，推送 `main`。
- 推送钩子：离线检查 93.8s、ESLint 9.2s，均通过。
- 未改运行时、未 bump 版本，正式站仍 `0.9.87`。
- 本轮测试为假 CLI 的前置逻辑自测，不等于真实数据库测试通过；真实测试受冷却限制未跑。

## 7. 后续口径

当前 `server/test_api.mjs` 已从 74 项扩到 **125 项**（v0.9.48 的 VERSION 可见性两条之后），逐条清单见 [接口测试125项覆盖清单](接口测试125项覆盖清单.md)。本报告保留当时 74 项口径，不追改历史测试结论。
