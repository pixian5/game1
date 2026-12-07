> **后续（2026-12-07 12:24，v0.9.91）**：该轮暴露的 `release:ready` 只验 0.9.62 口径已在 0.9.91 拆成 `legacy-0.9.62` 与 `previous-online` 两条路径；同时修复真实回滚只认根 `bundle.js`、无法恢复 0.9.78+ hashed bundle 的硬伤。详见 [ROLLBACK PREVIOUS](20261207-1225-ROLLBACK-上一版回滚兼容与ready双路径-豆包.md)。

# RELEASE AUTO-ROLLBACK 负例（2026-12-07 12:02，v0.9.90）

## 结论

- 已补“上传切换失败 → 自动回滚到上一版”的离线负例，直接执行 `uploadGo` 的真实 catch 分支，不连接 Instabox、不碰线上。
- 负例 3 个场景全部 PASS：
  1. 切换/重启失败 → 自动回滚 1 次，最终 `ROLLBACK OK | served 0.9.89`，抛出的是原始上传错误（`exitCode` 不是 3）；
  2. 切换失败 + 回滚也失败 → `exitCode=3`，保留人工介入信号；
  3. 正例控制：切换成功不误触发回滚。
- 负例已接入 `deploy-precheck` 与 `verify:offline`（推送前也跑），`release:gate` 现在为 `PRECHECK 11/11`；本次 `RELEASE GATE OK | version 0.9.90 | files 77 | precheck 11/11 | verify 77/77 | diff 9/9`。
- 本次只改发布链可测试性与测试，不改变生产上传/回滚行为；版本升到 `0.9.90`，**未发布**，线上仍是 `0.9.89`。

## 1. 改了什么

### 1.1 `tools/release-chain.mjs`

- `uploadGo(base, deps = {})` 增加可选依赖注入：
  - `deps.distInfo`：默认 `distInfo()`，测试可传临时文件清单；
  - `deps.connectSandbox`：默认 `connectSandbox()`，测试可传假 sandbox。
- 生产调用 `uploadGo(options.base)` 不传 `deps`，行为不变。
- 导出 `uploadGo`，供负例测试直接执行同一份业务逻辑，避免测试复制一份“假上传”。
- 这样测试能真正覆盖 `uploadGo` 的 `catch`：`siteTouched` 为真时调用 `rollbackGo`，回滚失败时 `exitCode=3`。

### 1.2 `tools/release-auto-rollback-negative-test.mjs`（新增）

- 用临时目录构造 `VERSION`、`index.html` 和 `server/index.mjs` 的 SHA-256 清单。
- 假 sandbox 按命令分流：健康探针、远程备份、staging 校验、切换、回滚恢复、回滚后 `/VERSION`。
- 三个场景：
  - `switch-fail`：切换命令返回 1；断言 `restoreCalls=1`、`versionCalls=1`、日志出现 `ROLLBACK OK | served 0.9.89`，且错误不是 `exitCode=3`；
  - `switch-fail + rollback-fail`：切换和回滚都失败；断言 `exitCode=3`、错误包含“上传失败且回滚失败”；
  - `upload-success`：切换成功；断言 `restoreCalls=0`，不误触发回滚。
- 测试不访问网络、不调用 systemctl、不写 `/data/neon-heart`，收尾删除临时目录。

### 1.3 `tools/deploy-precheck.mjs`

- 在 lint 之后新增 precheck 项：`release:auto-rollback:test`；同时加入 `verify:offline` 末尾，推送前钩子/本机总闸也会跑。
- `release:gate` 现在会自动跑该负例；负例失败会直接让门禁失败。

## 2. 验证证据

```text
RELEASE AUTO-ROLLBACK NEG TEST | switch-fail | auto-rollback y | served 0.9.89 | fatal n | prod-touched n
RELEASE AUTO-ROLLBACK NEG TEST | switch-fail + rollback-fail | fatal exit 3 | prod-touched n
RELEASE AUTO-ROLLBACK NEG TEST | upload-success | rollback n | version 0.9.90 | prod-touched n
RELEASE AUTO-ROLLBACK NEG TEST | result pass | prod-touched n

PRECHECK 11/11 OK | lint 10.02s | release-auto-rollback 0.43s | version 0.38s | sw-version 0.38s | csp-hash 0.37s | cache-integrity 0.37s | deploy-files 0.36s | static-preflight 0.84s | headers-selftest 0.72s | snapshot-verify 0.24s | release-diff 0.13s
RELEASE GATE OK | version 0.9.90 | files 77 | precheck 11/11 | verify 77/77 | diff 9/9
```

版本与构建：

```text
VERSION=0.9.90
dist/VERSION=0.9.90
dist/bundle.5ed34b5a.js 466KB
dist 总体积 4.13MB
release/snapshot-0.9.90.zip 77 files / 3,355,616 B
zip sha256=490188d495d7948066bdfbd965fcfc2180b474aa9da7f011e795370464cb7ffe
```

## 3. 未完成 / 风险

1. **`release:ready` 的口径问题仍未修**：`tools/release-final.mjs` 的 `ROLLBACK_VERSION/ROLLBACK_PACKAGE` 仍固定 `0.9.62` / `release/0.9.62/site.tar.gz`。本次负例证明的是 `uploadGo` 的自动回滚分支；它不能替代 `release:ready` 对“发布前线上版本”备份的预演。下一轮仍应把 ready 的 backup/rollback-dry 改为读取上一版远程备份，或显式区分 `legacy-0.9.62` 与 `previous-online` 两条路径。
2. **0.9.90 未发布**：本地源码/构建已到 `0.9.90`，正式站和 GitHub Pages 预览仍 `0.9.89`。真正发布前仍需 `release:gate` / `release:accept` / `release:ready` / `release:deploy -- --go`。
3. **测试是离线注入，不是线上实发**：它证明控制流与退出码，不证明 Instabox 网络、systemctl、tar 解包在真实环境的行为；真实回滚仍依赖 `tools/ghost-fix-negative-test.mjs` 的 shell 级负例和线上演练。

## 4. 复现命令

```bash
cd /home/user/code/game1
npm run release:auto-rollback:test
npm run release:gate
npx eslint tools/release-chain.mjs tools/release-auto-rollback-negative-test.mjs
npm run check:version
npm run check:sw-version
```

日志：`/tmp/release-gate-0.9.90-final2.log`、`/tmp/verify-offline-0.9.90.log`、`/tmp/build-0.9.90.log`。
