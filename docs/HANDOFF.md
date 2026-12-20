# 交接文档（HANDOFF）

- 更新时间：2026-12-20 15:27（北京时间）
- 0.9.158 代码提交：本轮提交（HEAD 以 `git log -1` 为准）；上一版 0.9.157 代码 `fe09a2d`，0.9.156 代码 `2c5185e`，0.9.155 代码 `12b1699`
- 当前版本：**本地源码 v0.9.196（未发布；线上仍 0.9.195，`/health.json` = 0.9.195 / `413f3c3`），线上 /VERSION 0.9.194、health commit c5faa55）**；线上正式站与 Pages 仍 **v0.9.151**（2026-12-13 23:02 六处一致，run 286）；备份 `site-backup-before-v0.9.151-20261213225914.tgz` 12,137,868 B，Pages `d15a048` / `built_at 2026-12-13T17:04:29.210Z`；备份 `site-backup-before-v0.9.150-20261213210518.tgz` 11,998,153 B，Pages `30a3d8d` / `built_at 2026-12-13T13:04:15.385Z`；备份 `site-backup-before-v0.9.149-20261213200721.tgz` 11,859,075 B，Pages `36f1c2a` / `built_at 2026-12-13T12:06:39.460Z`；备份 `site-backup-before-v0.9.148-20261213151019.tgz` 11,719,238 B，Pages `25ccd7e` / `built_at 2026-12-13T07:09:28.113Z`。0.9.144 的 Worker 仍为线上版本（`24505 B`、`sha256:857131d5b5ee`、`statusCacheMs=2000`、`probeCacheScope=edge`）。**全量回归基线 0.9.166**（233 用例 / 232 passed / 0 failed / 1 skipped / 24.9 分钟，2026-12-16 05:55 完成，chromium 107 / firefox 63 / webkit 63；新增的对比度用例三内核都过）——⚠️ **0.9.167 轮发现这三个 project 实际都是 Chromium 149，以上「三浏览器」数字只有 Chromium 证据，真 Firefox/WebKit 基线待重建（见下方重大发现）**；上一基线 0.9.165 为 230 / 229 passed / 24.2 分钟。账号/云存档最近一次 **0.9.164 补跑 125 通过 / 0 失败 + 端到端 1 passed / 6.1s**（2026-12-15 18:48，Instabox 正式箱、临时 SQLite，本地与 GitHub main 均 `2e6d776`）；上一次为 0.9.153 的 125/0 + 6.2s。
- **⚠️ 重大发现（0.9.167 轮发现；**0.9.168 已补 `browserName` 并真跑修复，见下条**）：所谓「三浏览器全量回归」的 firefox / webkit 两个 project 当时实际都跑 Chromium 149**——`playwright.config.js` 的 firefox/webkit project `use` 里没设 `browserName`（`name` 只是标签），临时用例打印内核身份坐实三 project 均为 `chromium 149.0.7827.55`（UA HeadlessChrome/149）。因此 0.9.160–0.9.166 的「三内核都过」、0.9.161「三内核 text-size-adjust」等结论**只有 Chromium 证据**（历史文档不回改，见 `docs/20261216-0631-三浏览器回归实为Chromium-豆包.md`）。真实内核：`playwright-core.firefox.launch()` 成功（Firefox 151.0，冒烟 17 passed / 1.1 分钟、a11y+contrast 3 passed 1 skipped）；WebKit 缺系统库 `libgtk-4.so.1 / libgstcodecparsers-1.0.so.0 / libavif.so.13 / libmanette-0.2.so.0 / libsecret-1.so.0`（有免密 sudo 可 `install-deps`）。下一步 P0：给 firefox/webkit project 设 `browserName`、真跑并重定基线。
- **2026-12-21 01:47 发布后自检固化成脚本（v0.9.196，未发布）**：`tools/release-postcheck.mjs` + `npm run release:postcheck`，检查 VERSION/health/index 引用 bundle 可取/`?v=` 一致，可选 `--smoke`；请求带 2 次重试。线上 0.9.195 实跑全 ✓，`--expect 0.9.100` 负例 fail 2。`dist` 未变，下轮发布 0.9.196 时用它收尾。docs `docs/20261221-0147-*`。
- **2026-12-21 01:39 上线 v0.9.195 + 修回滚入口校验**：首次发布 smoke 两次 `ERR_TIMED_OUT` 判 fail → 自动回滚又报 `bundle entry invalid (count=55)`；查实回滚要求「根目录恰好 1 个 bundle」，真实站点 55 个历史 bundle，**真回滚必被拒**。改按 `index.html` 引用判定（含旧包兼容分支），`release:rollback:test` 5 用例全过；发布链重跑 **6/6**，health 0.9.195 / `413f3c3`，smoke 5/5。docs `docs/20261221-0139-*`。
- **2026-12-21 01:04 online-smoke 首页加载加一次重试（v0.9.195）**：只对 `page.goto` 超时重试 1 次（等 3s），并在重试前清空上一轮 `page/console/http/request` 噪音（否则重试成功仍记 fail，第一版实测如此）。线上实跑 5/5 / ver 0.9.194 / fail 0；坏地址负例仍 fail 1。未发布：发布链 drift 要求 preview==target，需先 gh-pages 到 0.9.195。docs `docs/20261221-0104-*`。
- **2026-12-21 00:45 正式发布 v0.9.194（清 43 版积压）**：主会话授权直发。前置：`playwright.config.js` 确认 firefox/webkit 显式 browserName；`release:rollback --env prod --target 0.9.151` 干跑选中合法包（290 entries）；空提交 `c5faa55` 触发 Actions 把 gh-pages 发到 0.9.194。`release:deploy -- --go`：drift/gate/accept(6/6)/upload 全过，**online-smoke 因 page.goto 30s 超时误判 fail → 自动回滚又因选中残缺备份（12,422,652 B、55 bundle 入口）被拒**。复核线上完好：`/VERSION` 0.9.194、health `c5faa55`、index→`bundle.36105924.js` 200/497,216 B、smoke 重跑 5/5。待办：smoke 加重试、废弃 003843 残缺备份。docs `docs/20261221-0045-*`。
- **2026-12-20 23:28 来电跨存档往返存活补用例（v0.9.194，只加用例）**：`playwright/call-pending-restore.spec.js` 2 条——`state.pendingCalls.push({id:'call:probe',eventId:'jiangyu_call_night',dueAt:now+3000})`+save→reload→15s 内 `#incoming-call` active/锁屏让位/焦点在来电屏；`dueAt=now+600000`→4s 内不提前响、锁屏保持。读码确认 call 走 `_queueCall`+`_schedulePendingCall`，`engine_save.js:466/524` 只重挂定时器、不走 `restorePendingUi`（call 分支只服务旧档迁移）。Chromium 11.4s / Firefox 13.8s / WebKit 13.4s 各 2 passed，无反证。WebKit 依赖重装（第 7 次）。未跑三内核全量、未部署；43 版积压。docs `docs/20261220-2328-*`。
- **2026-12-20 22:31 存档页「读取」入口补用例（v0.9.193，只加用例）**：读档三入口此前缺第三条覆盖（`data-save-action="load"` 在 playwright 里 0 命中）。新增 `playwright/saves-load-entry.spec.js` 1 条：`advanceTime(40)`+`save('slot1',{manual:true})` → reload → 锁屏存档按钮进 `#saves-app` → 点读取 → 离开存档页 + `#home-screen` active + 焦点不在存档页/BODY。Chromium 4.0s / Firefox 5.9s / WebKit 6.9s 各 1 passed，无反证（未改业务代码）。**探针三坑**：屏 id 是 `#saves-app` 非 `#saves-screen`；`scheduleEvent('route_choice')` 非法需从 `story.events` 挑；reload 后待处理弹窗不自动出现。未跑三内核全量、未部署；42 版积压。docs `docs/20261220-2231-*`。
- **2026-12-20 21:30 继续游戏恢复遭遇屏焦点兜底（v0.9.192，修 a11y 缺口）**：读档剩 `encounter` 时遭遇屏能恢复、焦点却停在 `BODY`；探针记录 `showScreen` 的 `call/prev/ae` 发现恢复链**对同一屏重复 showScreen**（`prev === target` 跳过焦点迁移）+ 浏览器把原焦点随旧屏隐藏清理回 body。修法：`ui/00_shell.js` `showScreen` 末尾 `setTimeout(0)` 兜底（新屏仍 active 且 `activeElement === body` 才 `focusNewScreen`）。`lock-continue-a11y` 增至 4 条（新增 encounter）；Chromium 7.8s / Firefox 12.7s / WebKit 14.6s 各 4 passed；反证回退源码后 Chromium 1 failed（`onBody:true`）；关联回归 8 passed。WebKit 依赖重装一次。未跑三内核全量、未部署；41 版积压。docs `docs/20261220-2130-*`。
- **2026-12-20 20:29 继续游戏补旁白抉择用例（v0.9.191，只加用例）**：`lock-continue-a11y` 增至 3 条，新增 `narrator_choice` 存档点「继续游戏」后弹窗恢复 + 焦点落首个 `[data-narrator-choice]` + 锁屏让位；Chromium 12.0s / Firefox 15.8s / WebKit 15.0s 各 3 passed。**附带发现**：`call` 类不能用 `pendingInteractions.push` 造数（reload 后队列清空，正常走 `state.pendingCalls`；`restorePendingUi` 的 call 分支实为旧档迁移用），来电用例已删、造数方法记入待办。本轮无反证（无业务改动）。WebKit 依赖又重装。未跑三内核全量、未部署；40 版积压。docs `docs/20261220-2029-*`。
- **2026-12-20 19:30 继续游戏读档入口补用例（v0.9.190，只加用例）**：`continue-game` 入口此前 0 条用例。探针实测两种情形都正确（route_choice 存档→弹窗恢复+焦点首项；无待处理→主屏+焦点不留锁屏），**未发现源码 bug**（待处理交互由 `routeChoiceReady` 监听恢复，不依赖 `restorePendingUi()` 二调）。新增 `playwright/lock-continue-a11y.spec.js` 2 条：Chromium 8.6s / Firefox 12.6s / WebKit 11.4s 各 2 passed；关联 `lock-unlock-a11y`+`lock-screen-200`+`smoke` Chromium **20 passed / 1.2m**。本轮无反证（无业务改动）。WebKit 依赖又重装一次。未跑三内核全量、未部署；39 版积压。docs `docs/20261220-1930-*`。
- **2026-12-20 18:29 锁屏语义收口（v0.9.189，源码）**：`#lock-screen` 补 `aria-label="锁屏" data-i18n-aria`（section→隐式 region 地标），`#lock-actions` 补 `role="group" aria-label="锁屏操作" data-i18n-aria`；两包各加 `锁屏` / `锁屏操作`（zh 162 条、en 2958 条，key 集合一致）。`lock-unlock-a11y` 在原用例内加中英 `region`/`group` 断言（条数不变）：Chromium 1 passed/7.1s、Firefox 3 passed/13.7s、WebKit 3 passed/11.9s（含 `lock-screen-200`），**反证去掉语义 1 failed（toHaveCount 期望 1 实得 0）**，`smoke` Chromium 17 passed/1.1m。视觉零变化；WebKit 依赖本轮又丢、重装约 3 分钟。未跑三内核全量、未部署；38 版积压。docs `docs/20261220-1829-*`。
- **2026-12-20 17:32 锁屏时钟 200% 字号裁切（v0.9.188，源码）**：`style.css` `.lock-time` 由 `72px` 改 `min(72px,16.5vw)`——320 宽 + 200% 缩放时文字宽 378.4、两侧各裁 29.2（日期/提示/操作区正常）；WebKit 字形更宽，18vw 仍裁 9.8/侧，故取 16.5vw。新增 `playwright/lock-screen-200.spec.js` 2 条（中/英）Chromium 7.8s / Firefox 10.5s / WebKit 7.8s 各 2 passed，**反证回 72px 2 failed（clock left=-29.2）**，关联 `smoke`+`lock-unlock-a11y`+`screen-focus-a11y` Chromium **22 passed / 1.3m**。坑：退化「逐元素 ×2」必须先读全再写，否则变 ×4。窄屏时钟变小（320→52.8/375→61.9/390→64.4，≥436 仍 72）为设计取舍，备选 JS 量宽 + scale() 未采用。未跑三内核全量、未部署；37 版积压。docs `docs/20261220-1732-*`。
- **2026-12-20 16:30 锁屏解锁提示按钮化（v0.9.187，源码）**：`index.html` 把 `.lock-hint` 的 `div` 换成 `<button type="button" id="lock-hint">`，`style.css` 清 UA 外观（透明底/0 边框/继承字体/`cursor:pointer`），视觉不变；点击仍冒泡到 `#lock-screen` 的 `unlock()`，Tab+Enter/Space 可解锁、读屏名「向上滑动解锁 / Swipe up to unlock」。新增 `playwright/lock-unlock-a11y.spec.js` 1 条：Chromium 3.5s / Firefox 6.5s / WebKit 5.9s 各 1 passed，**反证回旧 div 1 failed**，关联 `smoke`+`screen-focus-a11y`+`home-title-a11y`+`a11y-choices`+本用例 Chromium **26 passed / 1.4m**。坑：英文断言须在解锁前做（解锁后锁屏 `display:none` 离开可访问性树，`getByRole` 命中 0）。未跑三内核全量、未部署；36 版积压。docs `docs/20261220-1630-*`。
- **2026-12-20 15:27 发版前 dist 构建与 PWA 验收（0.9.186，未改源码）**：`npm run build` EXIT=0（`dist` 总体积 4.19MB、`dist/sw.js` core+5 chunk 预缓存、robots/sitemap 按 `SITE_ORIGIN` 注入）；产物核对：`dist/index.html` 含 1 处 `home-title`、2 处 `aria-level="1"`，`dist/sw.js` 缓存名 `neon-heart-v0.9.186`，bundle `dist/bundle.1d4409e0.js`；`npm run test:public-sw` **1 passed / 7.0s**（`v0.9.186 /bundle.1d4409e0.js controller=true bundle=497021B transfer=0 enRequests=0`）。结论：0.9.186 可发布产物通；发版剩余风险在线上链路（Instabox 传输/Pages 断言/备份上传）不在构建。未跑三内核全量、未部署；`dist/` 被 gitignore，构建后 worktree 仍干净。docs `docs/20261220-1527-*`。
- **2026-12-20 14:28 英文残留与聊天链路复核（0.9.186，未改源码）**：针对 0.9.184 改聊天标题 DOM、0.9.185 加 `data-i18n="主屏幕"`（英文字典 2955 条），① `node tools/i18n-leak-scan.mjs --selftest` 退出码 0：**32 个应用 0 残留、0 汉字**（有译文未用上 0 种、缺译文 0 种，对照自检抓到了故意放入的两条中文）；② Chromium `messages-header`+`choice-queue`+`smoke` **21 passed / 58.3s**。结论：两轮改动未引入中文残留、未破坏聊天头部与选项链路。未跑三内核全量、未部署；全量基线仍 0.9.183。本地 4187 已起（`node test_server.js`，ts=200）可复用。docs `docs/20261220-1428-*`。
- **2026-12-20 13:32 无障碍全量复核（0.9.186，未改源码）**：13 个 `*a11y*.spec.js` 在 Chromium 全覆盖——上轮已绿 5 个（`a11y-choices`/`screen-focus`/`chat-heading`/`home-title`/`nav-lists`），本轮补跑 8 个（`card-controls`/`decision-modal`/`form-inputs`/`gift-send`/`profile-notif`/`voicemail-drawer`/`milestone-notif`/`photo-viewer`）**29 passed / 2.5m，0 失败**；焦点最相关的 3 个（`decision-modal`+`profile-notif`+`gift-send`）Firefox/WebKit **各 10 passed + 3 skipped / 1.1m**。结论：0.9.184（`role=heading`）、0.9.185（主屏 sr-only h1 + `focusNewScreen` 跳过 sr-only）、0.9.186（用例原子查询）未破坏任何既有无障碍语义用例。未跑三内核全量、未部署；全量基线仍 0.9.183。环境：容器再重建，WebKit 依赖重装后恢复。docs `docs/20261220-1332-*`。
- **2026-12-20 12:31 列表用例消除 Firefox 句柄竞态（0.9.186，未发布，只改用例）**：`playwright/nav-lists-a11y.spec.js` 三处 `locator.evaluate` / `getAttribute`+`focus()` 改成一次 `page.evaluate()` 内原子完成——先取句柄再求值时若赶上 `renderConvList()` 重绘，句柄会指向脱离 `#conv-list` 的旧节点，`inList` 假失败（0.9.182 全量 Firefox s4 一次）。通讯录那处一次完成「校验 BUTTON:button → 取 data-contact → focus()」，形状不符返回 `BAD:` 让断言失败。验证：Firefox `--repeat-each=3` 9 passed/40.0s、Chromium 3 passed/14.0s、WebKit 3 passed/17.2s；`test_regressions.js` 全过、eslint EXIT=0、`bump_version.py 0.9.186` EXIT=0、`git diff --check` EXIT=0。用例条数不变（3 条），全量基线数量不受影响；未跑三内核全量、未部署。环境：容器再重建，WebKit 依赖重装后恢复。docs `docs/20261220-1231-*`。
- **2026-12-20 11:28 主屏补读屏标题（0.9.185，未发布）**：`index.html` 在 `#home-screen` 顶部加 `<h1 class="sr-only" id="home-title" data-i18n="主屏幕">主屏幕</h1>`；`i18n/zh-CN.js`/`en-US.js` 补 `主屏幕`→`主屏幕`/`Home`（英文字典 2954→2955 条）；`ui/00_shell.js` `focusNewScreen` 选标题加 `!el.closest('.sr-only')`——`.sr-only` 用 1px 剪裁隐藏、`offsetParent` 仍非空，不过滤会让 sr-only 标题抢走主屏首个 App 图标焦点。新增 `playwright/home-title-a11y.spec.js` 1 条（sr-only heading + 中英读屏名 + 焦点仍是 `[data-app=messages]` + boundingBox 不可见）：Chromium 1 passed/4.4s、Firefox 1 passed/5.4s、WebKit 1 passed/6.4s；反证去掉过滤后 1 failed；`home-title`+`screen-focus-a11y`+`chat-heading-a11y` Chromium 7 passed/12.7s；`test_i18n.js`（2955 条）/`test_regressions.js`/eslint 全过；`bump_version.py 0.9.185` EXIT=0。本轮按定时任务要求未跑三内核全量、未部署。容器再次重置：WebKit 依赖 `libgstcodecparsers-1.0.so.0` 重装后恢复。docs `docs/20261220-1128-*`。
- **2026-12-20 02:45 会话标题补标题语义（0.9.184，未发布）**：`index.html` 给 `#chat-name`、`#group-chat-name` 加 `role="heading" aria-level="1"`（文本仍由 `ui/03_messages.js:160`、`ui/10_voicemail_groups.js:609` 用 `textContent` 写入，属性不会被覆盖；视觉零变化）。新增 `playwright/chat-heading-a11y.spec.js` 2 条（DOM 语义 + 打开会话后焦点仍在 `.back-btn` + en-US 重绘同步 + Chromium CDP AX heading level=1）：Chromium 2 passed/14.4s、Firefox 1 passed+1 skipped/11.1s、WebKit 1 passed+1 skipped/11.3s；反证 `git checkout -- index.html` 后 2 failed；关联 `a11y-choices`+`screen-focus-a11y` Chromium 7 passed/38.9s；`test_i18n.js`（2954 条）/`test_regressions.js`/eslint 全过；`bump_version.py 0.9.184` EXIT=0。本轮按定时任务要求未跑三内核全量、未部署；全量基线仍为 0.9.183（Chromium 146p/1s、Firefox 94p/9s、WebKit 94p/9s）。容器已重置：4187 未在跑（用例自起临时服）；WebKit 依赖 `libgstcodecparsers-1.0.so.0` 缺失已用 `sudo npx playwright install-deps webkit` 补齐。docs `docs/20261220-0245-*`。
- **2026-12-18 15:42 切屏焦点管理（0.9.183，未发布）**：`ui/00_shell.js` `showScreen` 新增 `lastScreenFocus` Map（切屏前记录原屏当前焦点）与 `focusNewScreen`（已有屏内钩子焦点时不抢；优先还原 saved；否则聚焦新屏可见 `h1/h2/[role=heading]` 并补 `tabindex=-1` + `.screen-focus-target`；无标题聚焦首控件；无控件聚焦屏容器；`lock-screen` 跳过）；同屏重复 showScreen 不覆盖记录；原有 7 个返回恢复钩子保留优先；`style.css` 新增 `.screen-focus-target:focus/:focus-visible{outline:none}`。新增 `playwright/screen-focus-a11y.spec.js` 4 条（标题聚焦与返回还原图标、核心 8 App 遍历、既有照片钩子不被覆盖、Chromium CDP AX heading level 1 + focused）。定向 Chromium 4 passed/15.9s、Firefox 3 passed+1 skipped/19.3s、WebKit 3 passed+1 skipped/19.4s；反证回退 `ui/00_shell.js` 3 failed+1 passed；既有 a11y 8 spec Chromium 29 passed/2.7m；`node test_i18n.js`（2954 条）与 `node test_regressions.js` 全过；eslint EXIT=0；`bump_version.py 0.9.183` EXIT=0；`npm run gate` 12 步全过 EXIT=0（`/home/user/run183-gate.log`）；0.9.183 三内核全量 Chromium 146 passed / 1 skipped、Firefox 94 passed / 9 skipped、WebKit 94 passed / 9 skipped，0 失败（15:42:19–16:23:16，约 41 分钟，`/home/user/run183/full/`）。线上仍 0.9.151，本地 0.9.152–0.9.183 三十二版积压只等授权。docs `docs/20261218-1542-*`。
- **2026-12-18 14:31 里程碑解锁提示播报（0.9.182，未发布）**：成就/彩蛋/谜题/真相结局/关系阶段/每日任务/连胜/主题/梦魇共 9 处 `document.body.appendChild(div.egg-notif/ach-notif)` 无 role=status/aria-live 且多条叠在 top:80px 同一位置。`index.html` 新增常驻 `#milestone-notif-stack`（role=status、aria-live=polite、aria-atomic=false）；`ui/00_shell.js` 新增 `showMilestoneNotif(text, kind, duration)`（最多 3 条，超出移除最旧，默认 3000ms）；9 处调用改走 helper 并显式 `window.t` 模板+嵌套译名；`style.css` 改纵向 flex（gap 8px、pointer-events:none、`milestoneNotifSlide` 入场）。新增 `playwright/milestone-notif-a11y.spec.js` 3 条（容器语义/多条不重叠/上限 3 与自动清空；10 种事件英文显式翻译；Chromium CDP AX status+live=polite）。定向 Chromium 3 passed/17.0s、Firefox 2 passed+1 skipped/16.6s、WebKit 2 passed+1 skipped/17.4s；反证回退源码 3 failed；`node test_i18n.js`（2954 条）与 `node test_regressions.js` 全过；eslint EXIT=0；`bump_version.py 0.9.182` EXIT=0；`npm run gate` 12 步全过 EXIT=0（`/home/user/run182-gate.log`）；0.9.182 三内核全量 0 失败：Chromium **142 passed / 1 skipped（143，18.8m）**、Firefox **91 passed / 8 skipped（99，约 10.5m；s4 既有 `nav-lists-a11y` 偶发竞态 1 failed，单文件 repeat 3 次 9 passed、整分片重跑 16 passed+3 skipped/1.4m）**、WebKit **91 passed / 8 skipped（99，11.5m）**（`/home/user/run182/full/`）。线上仍 0.9.151，本地 0.9.152–0.9.182 三十一版积压只等授权。docs `docs/20261218-1431-*`。
- **2026-12-18 13:31 相册锁定占位按钮化（0.9.181，未发布）**：0.9.180 后复查全 DOM，`cursor:pointer` 非语义控件只剩 5 个未解锁相册占位 `div.album-item.locked[data-photo]`。`ui/06_album_calendar_music.js` `renderAlbum()` 改原生 `<button type="button" class="album-item locked">`，设 `aria-disabled="true"`（保留可聚焦与 Enter/点击弹「照片未解锁」toast，不用原生 disabled）与 `aria-label="${window.t('照片未解锁')}"`（英文 `Photo not unlocked`）；已解锁缩略图不变。`playwright/photo-viewer-a11y.spec.js` 增第 4 条（3→4）：三内核断言 5 个锁定按钮角色/名称/aria-disabled、Enter 聚焦弹提示不打开大图、英文 5 个、解锁一张后余 4 个且解锁项含 img 无 aria-disabled。定向 Chromium 4 passed/31.4s、Firefox 3 passed+1 skipped/29.8s、WebKit 3 passed+1 skipped/20.8s；反证回退源码 1 failed；`node test_i18n.js`（2954 条）与 `node test_regressions.js` 全过；eslint EXIT=0；`bump_version.py 0.9.181` EXIT=0；`npm run gate` 12 步全过 EXIT=0（`/home/user/run181-gate.log`）；0.9.181 三内核全量 0 失败：Chromium **139 passed / 1 skipped（140，18.7m）**、Firefox **89 passed / 7 skipped（96，9.5m）**、WebKit **89 passed / 7 skipped（96，10.9m）**（`/home/user/run181/full/`）。线上仍 0.9.151，本地 0.9.152–0.9.181 三十版积压只等授权。docs `docs/20261218-1331-*`。
- **2026-12-18 13:09 赠礼弹窗无障碍（0.9.180，未发布）**：商城→背包→「送出」动态创建的 `#gift-send-modal`（`ui/12_shop_mood.js`）补 modal 无障碍——复用 `openDecisionModal/closeDecisionModal` 设置 role=dialog/aria-modal/aria-labelledby=`gift-send-title`，body 其它直接子元素（含 `#phone-frame`）inert、焦点移入首个头像按钮、Tab/Shift+Tab 圈定与 focusin 兜底，Esc 关闭并把焦点还给打开前「送出」按钮；头像按钮 `aria-label`（`window.t` 角色名）+ `aria-pressed` 同步，`#gift-pref-hint` 加 `aria-live=polite`，取消/确认 `type=button` 与全部文案显式 `window.t`（英文打开瞬间名称即正确），`closeGiftSendModal` 改走 `closeDecisionModal`。新增 `playwright/gift-send-a11y.spec.js` 3 条（行为全流程 + 英文三内核 + Chromium CDP AX 树）。定向 Chromium 3 passed/22.9s、Firefox 2 passed+1 skipped/24.8s、WebKit 2 passed+1 skipped/26.0s；反证回退 `ui/12_shop_mood.js` 后 1 failed（role 期望 dialog 实得空）；`node test_i18n.js`（2954 条）与 `node test_regressions.js` 全过；eslint EXIT=0；`bump_version.py 0.9.180` EXIT=0；`npm run gate` 12 步全过 EXIT=0（`/home/user/run180/gate.log`、`gate.exit`=0）；0.9.180 三内核全量 0 失败：Chromium **138 passed / 1 skipped（139，18.6m）**、Firefox **88 passed / 7 skipped（95，10.0m）**、WebKit **88 passed / 7 skipped（95，10.8m）**（`/home/user/run180/full/`）。线上仍 0.9.151，本地 0.9.152–0.9.180 二十九版积压只等授权。docs `docs/20261218-1309-*`。
- **2026-12-18 12:08 WebKit 全量补跑与三内核基线收尾（0.9.179，未发布，不改源码）**：补齐上一轮中止的 WebKit 6 分片全量重跑（`--grep-invert "账号与云存档"`），**86 passed / 6 skipped（92 用例，约 10.7 分钟，0 失败）**（`/home/user/run180/webkit/webkit-s{1..6}.log`）。0.9.179 三内核基线均干净：Chromium 135 passed / 1 skipped（136）、Firefox 86 passed / 6 skipped（92）、WebKit 86 passed / 6 skipped（92），0 失败；上一轮 gate 12 步全过 EXIT=0。版本仍 0.9.179，未动生产；线上 0.9.151，0.9.152–0.9.179 二十八版积压只等授权。docs `docs/20261218-1208-*`。
- **2026-12-18 11:48 对照度用例等切屏动画结束再取样（0.9.179，未发布）**：0.9.178 全量 Chromium 分片 1 的 `contrast.spec.js` 出现「商城没取到样本」（counts.shop=0）假失败——固定 `waitForTimeout(560)` 仅比 `screenIn` 0.35s 多 210ms，当时容器重建后 watchdog/selfheal+live-monitor 拉起导致主线程卡顿，动画未走到 opacity=1，`collectTexts` 把整屏当 opacity<1 过滤。只改测试：`playwright/contrast.spec.js` 新增 `settleScreen(page)`（等 running 有限动画 finished，2s 封顶 + 两帧 rAF），应用循环、消息列表（另等 `.conv-time` 可见）、聊天页（另等 `.chat-prompt` 可见）三处固定等待全部替换。定向三内核 Chromium 3 passed/1.1m、Firefox 2 passed/42.7s、WebKit 2 passed/41.6s（取样 98/95/98，shop 15/14/15）；`bump_version.py 0.9.179` 一致；eslint 0 errors；`npm run gate` 12 步全过 EXIT=0（`/home/user/run179/gate.log`、`gate.exit`=0）；0.9.179 全量（`--grep-invert "账号与云存档"`，6 分片）：Chromium **135 passed / 1 skipped（136，0 失败，约 18.1m）**、Firefox **86 passed / 6 skipped（92，0 失败，约 9.5m）**；WebKit 首跑 85 passed/1 failed/6 skipped，失败为 `layout-apps-200.spec.js` 的 `Target page, context or browser has been closed`（dmesg 同期 `SkiaGPUWorker`/`eadedCompositor` segfault 环境崩溃），重跑 `layout-apps-200.spec.js` **8 passed / 1.8m**，WebKit 6 分片重跑 s1 15 passed/s2 16 passed 后收尾中止。线上仍 0.9.151，本地 0.9.152–0.9.179 二十八版积压只等授权。docs `docs/20261218-1148-*`。
- **2026-12-18 08:12 无障碍：表单控件可访问名称（0.9.178，未发布）**：运行时无障碍树探针扫 28 个 App 首层 + 11 个二级屏/弹窗，发现设置页 3 个音量 range 滑块（`ui/22_settings.js` 相邻 span 未关联）与档案编辑弹窗 3 个输入框（`ui/16_player_profile.js` 用 div 当标签）在 AX 树中无 name。修法：三个音量 span 改 `<label for>` + input 加 id `set-vol-master/music/sfx`；姓名/昵称/年龄三处 `player-edit-label` 改 `<label for="pe-name|pe-nick|pe-age">`。新增 `playwright/form-inputs-a11y.spec.js` 2 条：三内核中英文 `getByRole(slider/textbox/spinbutton, {name})`（Master/Music/Sound FX；Name/Nickname.../Age），Chromium CDP `getPartialAXTree` 核对 `#set-vol-master` slider/总音量、`#pe-name` textbox/姓名、`#pe-age` spinbutton/年龄。定向 Chromium 2 passed / 4.8s、Firefox 1 passed+1 skip / 7.1s、WebKit 1 passed+1 skip / 9.1s；反证回退源码 1 failed；eslint 0 错；`profile-notif-a11y` 7 passed / 31.7s；`gate` 默认档 12 步全过（日志 `/home/user/run178/gate.log`）；三内核全量未重跑，基线仍 v0.9.176。线上仍 0.9.151，0.9.152–0.9.178 二十七版积压只等授权。docs `docs/20261218-0812-*`。
- **2026-12-18 06:19 无障碍：读屏可访问性树补证（0.9.177，未发布）**：只改 `playwright/profile-notif-a11y.spec.js`（5→7 条），不动运行时代码。三内核 `getByRole('dialog', { name: '编辑主角档案' })` 确认档案编辑弹窗按角色+名称可定位、内部保存按钮可找到、Esc 后隐藏，`getByRole('button', { name: /读屏通知测试/ })` 确认通知横幅是带名称按钮；Chromium CDP `Accessibility.getPartialAXTree` 核对 `#player-edit-screen` dialog/name/modal=true、`#pe-name` textbox+focused、`.notif` button。定向 Chromium 7 passed / Firefox 6 passed + 1 skipped / WebKit 6 passed + 1 skipped；eslint 0 错；gate 12 步全过；全量基线仍为 v0.9.176。线上仍 0.9.151，0.9.152–0.9.177 二十六版积压只等授权。
- **2026-12-18 05:15 无障碍：通知横幅悬停/聚焦暂停自动消失与栈满焦点转交（0.9.176，未发布）**：`showNotif()` 旧逻辑 5 秒无条件 `n.remove()`——聚焦/悬停都被无视，栈满裁剪也直接删最旧项吞焦点。改为可暂停剩余时间倒计时（`mouseenter`/`focus` 暂停，`mouseleave`/`blur` 续跑，到点仍悬停/聚焦至少顺延 1s 绝不删焦点项）；栈满裁剪前若最旧项带焦点先交给下一条；`style.css` `.notif:hover,.notif:focus-visible{animation-play-state:running, paused}` 只暂停淡出、不冻入场（整条暂停在 Firefox 透明度停在 0.116）。用例 `profile-notif-a11y.spec.js` 3→5 条，三内核 5 passed，反证回旧源码 2 failed；gate 12 步全过；三内核全量 **Chromium 131 passed / 1 skipped（132）、Firefox 84 passed / 4 skipped（88）、WebKit 84 passed / 4 skipped（88）**，新基线 v0.9.176。顺带运行时点击探针 36 App 首层+页签+14 二级屏 0 功能控件漏网（仅锁定相册占位 `div.locked` 指针手势）。
- **2026-12-18 02:20 无障碍：语音信箱列表重绘保焦点与筛选按钮语义（0.9.175，未发布）**：`renderVoicemails()` 整段重建时列表 `.vm-play-btn` 起播（`startVmPlayback` 标已听后重绘）和播完（`finishVmPlayback`）都会把键盘焦点甩回 `BODY`；未听筛选起播条目消失也无处可还；筛选按钮缺 `type`/`aria-pressed`，点「全部标为已听」自身变 disabled 也会丢焦点。修：`vmListFocusKey`/`restoreVmListFocus` 重绘前按 `data-vm-open|vm-toggle` 记 vmId、重绘后聚焦同 id 新按钮，找不到落当前 `[data-vm-filter].active` 再兜底语音 tab；`renderVoicemails` 同步筛选 `aria-pressed`；`#vm-read-all` 禁用且焦点空时转交当前筛选按钮；`index.html` 三按钮补 `type="button"`、两筛选补 `aria-pressed`。`voicemail-drawer-a11y.spec.js` 扩为 4 条（Chromium 4 passed 51.3s / Firefox 3 passed+1 skipped 33.2s / WebKit 3 passed+1 skipped 39.1s，skip=CDP AX）；反证仅回退 `ui/10_voicemail_groups.js` → 新用例 1 failed；`smoke -g "语音信箱"` 2 passed；eslint EXIT=0；gate 12 步 EXIT=0；三内核全量：Chromium 129 passed / 1 skipped（130 用例，约 13.2m）；Firefox 82 passed / 4 skipped（86 用例，约 6.8m）；WebKit 82 passed / 4 skipped（86 用例，约 7.2m）；0 失败 docs `docs/20261218-0220-*`。
- **2026-12-18 01:15 无障碍：主角档案编辑弹窗模态与选项按钮化 + 通知横幅按钮化（0.9.174，未发布）**：补扫 `ui/*.js` 全部 `closest()` 与直接 click/onclick，发现 `ui/16_player_profile.js` 的 `data-pe-color` / `data-pe-pronoun` / `data-pe-quiz` 仍是可点击 div、`#player-edit-screen` 无 dialog 语义/焦点圈定且 Esc 误跳主屏；`showNotif()` 的 `.notif` 是可点击 div。修：`#player-edit-screen` 静态加 role=dialog/aria-modal/aria-labelledby；新增 `openPlayerEditModal/closePlayerEditModal`（背景手机同层子元素 inert、Tab 首尾循环、focusin 兜底、弹窗内含 INPUT 的 Esc 等价取消、关闭焦点还 `#player-edit-btn`）；三类选项改 `<button type="button">` + aria-pressed（颜色 aria-label=头像底色序号），`renderPlayerEdit()` 重绘保焦点；取消/保存分支与 `resetTransientUi()` 接入 close；`.notif` 改 `<button type="button">` 内部 span，CSS 重置。新增 `playwright/profile-notif-a11y.spec.js` 3 条（三内核各 3 passed：Chromium 10.6s / Firefox 14.8s / WebKit 17.0s）；`notif-layout` Chromium 1 passed；eslint EXIT=0；`gate` 12 步全过 EXIT=0（`/tmp/gate174.log`）；三内核全量：Chromium 128 passed / 1 skipped（129 用例，约 13.0m）；Firefox 81 passed / 4 skipped（85 用例，约 6.9m）；WebKit 81 passed / 4 skipped（85 用例，约 7.4m）；0 失败 docs `docs/20261218-0115-*`。
- **2026-12-16 15:25 无障碍：其余 App 可点击卡片/选项按钮化与焦点管理（0.9.173，未发布）**：扫描 `ui/01_input_delegate.js` 点击委托选择器后，剩余 9 类 `div` 交互控件全改原生 `<button type="button">`——音乐条目（`createElement('button')`）、心情选项、谜题卡、视角场景、心声选项、观赏策略、壁纸主题卡、图标主题项、可约会场景（已完成/锁定仍 div）；内部行内改 `span` 并补 `display:block`，`style.css` 补按钮样式重置与 `aria-pressed` 选中态；`renderMood/renderWatch/renderThemes` 重绘保焦点；`openPuzzleDetail/openPerspectiveScene/openDateScene` 聚焦返回键（约会为 `close-date`），`showScreen()` 新增 puzzle-detail→puzzles、perspective-scene→perspective、date-scene→dates 归还焦点钩子。新增 `playwright/card-controls-a11y.spec.js` 3 条（三内核各 3 passed）；eslint EXIT=0；`gate` 12 步全过 EXIT=0（`/tmp/gate173.log`）；三内核全量：Chromium **126 用例 / 125 passed / 0 failed / 1 skipped / 12.8 分钟（EXIT=0）**；Firefox **82 用例 / 78 passed / 0 failed / 4 skipped / 6.5 分钟（EXIT=0）**；WebKit **82 用例 / 78 passed / 0 failed / 4 skipped / 7.1 分钟（EXIT=0）**（日志 `/tmp/reg173-{chromium,firefox,webkit}.log`） docs `docs/20261216-1525-*`。
- **2026-12-16 11:08 无障碍：消息/群聊/通讯录主列表键盘可达与焦点进出（0.9.172，未发布）**：`#conv-list` / `#group-list` / `#contacts-list` 的 `div` 列表项改为原生 `<button type="button">`（内部 span 化，会话/群聊外层包 `.conv-list-item[role="listitem"]` 保留 `#conv-list role=list`）；`openConversation()` / `openGroupChat()` / `openCharProfile()` 记录返回 id 并把焦点移入对应屏 `.back-btn`；`showScreen()` chat→messages、group-chat→groups、char-profile→contacts 调用 `restoreConvFocus()` / `restoreGroupFocus()` / `restoreContactFocus()` 归还焦点；`renderConvList()` / `renderGroupList()` / `renderContacts()` 重绘前后记录并恢复当前列表项焦点。新增 `playwright/nav-lists-a11y.spec.js` 3 条（Chromium 3 passed 6.7s、Firefox 3 passed 8.4s、WebKit 3 passed 9.5s），并适配 `a11y-choices.spec.js`（先断言焦点在 `.back-btn` 再 Tab 到选项，Chromium 3 passed 22.4s）；`gate` 12 步全过 EXIT=0（`/tmp/gate172.log`）；三内核全量：Chromium **123 用例 / 122 passed / 0 failed / 1 skipped / 13.1 分钟（EXIT=0）**；Firefox **79 用例 / 75 passed / 0 failed / 4 skipped / 6.5 分钟（EXIT=0）**；WebKit **79 用例 / 75 passed / 0 failed / 4 skipped / 7.4 分钟（EXIT=0）**（日志 `/tmp/reg172-{chromium,firefox,webkit}.log`） docs `docs/20261216-1108-*`。
- **2026-12-16 10:06 无障碍：语音信箱抽屉列表按钮化、模态焦点与 Esc 修复（0.9.171，未发布）**：探针确认旧列表项 `div[data-vm-open]` 键盘不可开；`#vm-overlay` 无 dialog 语义、焦点在 BODY、首次 Tab 到背景 `.vm-play-btn`；Esc 走全局切屏回 `home-screen` 但抽屉仍 `hidden=false`/`.vm-sheet` 残留。修法：`ui/10_voicemail_groups.js` 列表拆为并列 `.vm-open-btn`（原生 button）与 `.vm-play-btn`；`openVmModal/closeVmModal/vmFocusables/vmActiveControlKey` 实现 dialog 语义、背景 inert、焦点入关闭键、Tab 循环/focusin 兜底、重绘保焦点、关闭按 `vmReturnFocusId` 归位；进度条 `tabindex=0`+`aria-value*`+方向键/Home/End；播放按钮 aria-label 随状态切换（译包补 `暂停留言`）；`ui/01_input_delegate.js` Esc 分支优先 `closeVmDetail()`；`ui/00_shell.js` `resetTransientUi()` 改 `closeVmDetail(false)`；`style.css` `.vm-open-btn`/`.vm-play-btn`/`.vm-meta` 配套。新增 `playwright/voicemail-drawer-a11y.spec.js` 3 条：初跑 Chromium 3 passed 38.9s、Firefox 2 passed 1 skipped 21.4s、WebKit 2 passed 1 skipped 28.2s；反证旧源码 3 failed；关联 smoke 2 passed 29.1s；eslint 0 errors；bump_version 一致；gate 12 步全过 EXIT=0（`/tmp/gate171.log`）；最终三内核全量 Chromium 120 用例 / 119 passed / 1 skipped / 13.0 分钟；Firefox 76 / 72 passed / 4 skipped / 6.6 分钟；WebKit 76 / 72 passed / 4 skipped / 7.1 分钟（均 EXIT=0）。提交见 `git log -1`，双远端已同步。
- **2026-12-16 09:22 无障碍：照片查看器缩略图按钮化与焦点进出（0.9.170，未发布）**：修复前已解锁相册项是 `div.album-item` 只能鼠标点，`#photo-view` 无 dialog 语义，打开焦点在 `BODY`、Tab 跑出查看器、Esc/关闭后焦点丢在 `BODY`。修法：`ui/06_album_calendar_music.js` 已解锁缩略图改原生 `<button type="button" class="album-item" data-photo>`（未解锁仍 div.locked）、标题加 `id="photo-title"`、`viewPhoto()` 打开后聚焦 `.photo-close` 并记录返回照片 id、新增 `installPhotoViewFocusLoop()` 与 `restorePhotoViewFocus()`；`ui/00_shell.js` `showScreen()` 从 `photo-view` 切回 `album` 时调用恢复焦点；`index.html` `#photo-view` 加 `role=dialog`/`aria-modal=true`/`aria-labelledby=photo-title`；`style.css` `.album-item` 重置按钮边框/内边距/颜色。新增 `playwright/photo-viewer-a11y.spec.js` 3 条：Chromium 3 passed 17.6s、Firefox 2 passed 1 skipped 19.8s、WebKit 2 passed 1 skipped 22.3s（容器重建后补装 WebKit 系统依赖）；反证 stash 旧源码 3 failed；关联 smoke 3 passed 31.9s；eslint 0 errors；bump_version 一致；gate 12 步全过 EXIT=0（`/tmp/gate170.log`）；最终三内核全量 Chromium 117 用例 / 116 passed / 1 skipped / 12.3 分钟；Firefox 73 / 70 passed / 3 skipped / 6.1 分钟；WebKit 73 / 70 passed / 3 skipped / 6.8 分钟（均 EXIT=0）。探针同时确认语音信箱详情抽屉无 dialog 语义/Esc 后抽屉残留（未改，记入下一步）。提交见 `git log -1`，双远端已同步。
- **2026-12-16 08:20 无障碍：阻塞式决策弹窗的模态语义与焦点管理（0.9.169，未发布）**：修复前旁白弹窗 `#narrator-choice-modal` 无 role/aria-modal/aria-labelledby、提示语无 id、按钮无 type，打开后焦点仍在 `.back-btn`；路线弹窗 `#route-choice-modal` 有 role/aria-modal 但提示语未关联、焦点仍在主屏入口；两弹窗 Tab 会跑到背后被盖住的控件，关闭直接 `.remove()` 焦点丢回 body。修法：`ui/00_shell.js` 新增 `openDecisionModal` / `closeDecisionModal`（WeakMap 状态）：`role=dialog` + `aria-modal=true` + `aria-labelledby=提示语 id`；`#phone` 其它直接子元素设 `inert`、焦点入首项、`Tab`/`Shift+Tab` 循环、`focusin` 兜底拉回、关闭撤 inert 并还焦点给打开前元素、连续替换沿用最早焦点；`resetTransientUi()` 走控制器（不恢复焦点）。接入 `ui/04_engine_events.js`（`id="narrator-choice-prompt"`、`type="button"`）与 `ui/07_notes_logs_endings.js`（`id="route-choice-prompt"`、`type="button"`、手写 role 交给控制器）。新增 `playwright/decision-modal-a11y.spec.js` 3 条（旁白/路线 DOM+焦点+inert+Tab 循环+关闭归位；Chromium CDP AX：dialog name=提示语、modal=true、首项 focused=true）。验证：Chromium 3 passed / 10.4s；Firefox 151 与 WebKit 26.5 各 2 passed / 1 skipped；**反证**回旧源码 3 failed（EXIT=1）；关联回归 `a11y-choices`+`narrator-modal`+`route-modal` 5 passed / 28.8s；eslint 0 errors；版本 `0.9.168 → 0.9.169`；`npm run gate`：12 步全过 `EXIT=0`（`/tmp/gate169.log`）；最终三内核全量：**Chromium 114 用例 / 113 passed / 0 failed / 1 skipped / 13.7 分钟（EXIT=0）；Firefox 70 用例 / 68 passed / 0 failed / 2 skipped / 6.5 分钟（EXIT=0）；WebKit 70 用例 / 68 passed / 0 failed / 2 skipped / 7.0 分钟（EXIT=0）**。详见 `docs/20261216-0820-决策弹窗无障碍-豆包.md`。
- **2026-12-16 07:40 真三内核回归：修 browserName + 2 条 Firefox 真失败 + WebKit 16 条测试环境适配（0.9.168，未发布）**：`playwright.config.js` 的 firefox/webkit project 补 `browserName`（此前三 project 实为同一 Chromium 149）；新增 `playwright/kernel-identity.spec.js` 三 project 验 `browserType().name()`+UA，**3 passed / 12.6s**（真内核 Chromium 149.0.7827.55 / Firefox 151.0 / WebKit 26.5）。真 Firefox 151 全量首跑 **66 用例 / 63 passed / 2 failed / 1 skipped / 7.6 分钟**：①`layout-apps-200.spec.js` 320×480 短屏（Firefox 走 `inline-font-doubling` 回退，消息区 354px）`installChatBarInset()` 旧 cap=258<栏高 262 盖 3.8px → 改 `cap=Math.max(bar.offsetHeight+4, body.clientHeight-96)`，修后盖 **−4.2px**；②`save-robustness.spec.js` 坏档三例 60s 超时：`.toast` 无 `pointer-events:none` 在 Firefox 盖住 `.lock-time` 拦截点击 → 加 `pointer-events:none`，3 条全过；定向复跑 **11 passed / 1.8 分钟**。真 WebKit 26.5 全量首跑 **67 用例 / 50 passed / 16 failed / 1 skipped / 8.7 分钟**：A（15 条）Playwright WebKit `page.route` 拦不到 SW 接管后页面出网的同源 fetch（`sw.js` 对 `/api/*` 直接 return）——`maintenance-notice` 11 / `cloud-sync-conflict` 1 / `cloud-sync-failure` 3，三份 spec 与 SW 无关，各加 `test.use({ serviceWorkers: 'block' })`；B（1 条）`smoke.spec.js` PWA 离线重载：WebKit `context.setOffline(true)` 断网仿真与 SW 不兼容（最小 SW 探针 `fetch('/a.js')` 也 `Load failed`，reload internal error；非本项目 sw.js 之过），`smoke.spec.js` 新增 `startStaticServer()`，WebKit 分支随机端口起独立静态源→真关源站（Connection refused）→reload 验证，Chromium/Firefox 原 setOffline 流程不动；定向复跑 **33 passed / 2.9 分钟**。版本 `0.9.167 → 0.9.168`；`npm run gate` 12 步全过 `EXIT=0`。最终三内核全量：**Chromium 111 用例 / 110 passed / 0 failed / 1 skipped / 13.8 分钟（EXIT=0）；Firefox 67 用例 / 66 passed / 0 failed / 1 skipped / 6.5 分钟（EXIT=0）；WebKit 67 用例 / 66 passed / 0 failed / 1 skipped / 6.8 分钟（EXIT=0）**。详见 `docs/20261216-0740-真三内核回归与修复-豆包.md`。
- **2026-12-16 06:31 无障碍：回复选项的读屏语义（0.9.167，未发布）**：探针确认 `.chat-opt` 无 `aria-describedby`/无 `type`、`#chat-options` 无 role、新选项出现无播报、`#group-chat-body` 无 `role=log`。修法：`index.html` 选项组 `role="group" aria-labelledby="chat-prompt|group-chat-prompt"`、新增常驻 sr-only 状态区 `#chat-choice-sr` / `#group-chat-choice-sr`（`role="status" aria-live="polite"`，在吸底栏外层）、自由输入框 `aria-describedby="chat-prompt"`、`#chat-free-send type="button"`、群聊消息区 `role=log aria-live=polite aria-label="消息记录"`；`ui/04_engine_events.js` / `ui/10_voicemail_groups.js` 生成选项按钮加 `type="button"` + `aria-describedby`，显示选项时把提示语写进状态区，无效 choice / `choicePurged` / 作答 / 超时默认项 / 自由输入发送 / 切会话（`ui/03_messages.js`）/ 切群时清空；群选项按钮同步。新增 `playwright/a11y-choices.spec.js`（3 条：单聊 DOM+Tab 顺序+作答清空；Chromium CDP `Accessibility.getPartialAXTree` 验 `button.description=提示语`、`group.name=提示语`、状态区子节点=提示语；群聊同套+`log`）。反证回旧源码 **3 failed**，恢复后 chromium 3 passed / 23.6s；真 Firefox 151 / 真 WebKit 26.5 各 3 passed / 1 skipped（CDP 用例按设计跳过）。`gate` 12 步全过（`EXIT=0`）；**Chromium 单内核全量 110 用例 / 109 passed / 0 failed / 1 skipped / 14.4 分钟**（`EXIT=0`，`/tmp/reg167-chromium.log`）；旧「三浏览器全量」因实为 3×Chromium 未再沿用，真 Firefox/WebKit 摸底结果见重大发现条目。详见 `docs/20261216-0631-回复选项读屏无障碍-豆包.md`。
- **2026-12-16 05:22 无障碍：文字对比度达 WCAG AA（0.9.166，未发布）**：`--ink-mute #7d6d9b` 在深底上只有 3.1–4.3:1（recv 3.13 / 发送气泡 1.88 / panel 3.90），`--accent2 #7a5cff` 当文字色 3.3–4.0:1，10–13px 时间戳/描述/提示语全不达标。修法：`style.css` `:root` `--ink-mute → #a092c8`、新增 `--accent2-ink:#a08cff` 专供文字（渐变/描边仍 `--accent2`），31 处 `color:var(--accent2)` 换 `--accent2-ink`（3 处 `border-color` 误伤改回），新增 `.msg.send .time{color:#d8cbf0}`（1.88→5.70），`ui/16_player_profile.js:18` 内联文字色同步。新值实测 `--ink-mute` 对 panel 6.21 / recv 5.13 / glass 5.55 / screen 7.07；`--accent2-ink` 对 panel 6.42 / recv 5.30 / glass 5.73 / screen 7.31。新增 `playwright/contrast.spec.js`（三内核都跑，`playwright-core/lib/utilsBundle` 的 `PNG` 解码，无新依赖）：390×844 真实截图众数取色，13 屏 **98 处样本**，断言 ≥4.5:1（大字号 3:1），跳过 `opacity<1` / `.locked/.unseen/.past/.inv-locked/[disabled]`；反证回旧色 **failed**（shop ·艺术 10px 3.99<4.5），恢复后 1 passed / 14.7s。截图全量扫描：修复前 **322 项不达标** → 修复后 **107 项** = 87 项 `opacity<1` 锁定/未见态（WCAG 豁免）+ **20 项白字 on 品牌粉/渐变按钮**（`shop-buy-btn` 8 处 2.82、`mood-diary-submit` 2.82、`conv-unread` 2.82、底栏角标 2.83、`watch-toggle-btn` 3.13、`save-btn.primary` 6 处 3.76–3.77；另有 `ui/12_shop_mood.js:45` 内联 `background:var(--accent2)` 的「送出」），改深字或加深底色都动品牌观感，**未擅自动，等拍板**。`.gitignore` 增 `.fuse*`。`gate` 12 步全过（`EXIT=0`）；三浏览器全量 **233 用例 / 232 passed / 0 failed / 1 skipped / 24.9 分钟**（chromium 107 / firefox 63 / webkit 63，`EXIT=0`），新用例三内核全过，新基线 0.9.166。详见 `docs/20261216-0522-无障碍对比度WCAG-AA-豆包.md`。
- **2026-12-16 04:29 限时回复倒计时秒数可见（0.9.165，未发布）**：`.chat-timeout-bar` 只有 3px 高且 `overflow:hidden`，`.chat-timeout-text` 绝对定位在 `top:-16px` → 文字框 432–443 落在进度条盒 448–451 之外，**屏幕上从未显示过秒数**（旧用例只读 `textContent` 所以一直绿）。改为 flex 一行：`index.html` 加 `.chat-timeout-track` 轨道自己裁切，文字回文档流（`--ink-dim`、`tabular-nums`、`min-width:3.5ch`，`.urgent` 文字变红），两个 id 不变、JS 零改动。实测 200% 字号 320×568 文字盒 `261.1,416.4–303.0,444.4` 与条一致、裁切=无、重叠=0。用例：`timeout-reset.spec.js` 补 5 条几何断言、`layout-apps-200.spec.js` 新增第 8 条（`openChatWithThreeLongOptions` 加 `timeout` 参数）；反证回旧样式 **2 failed**。`gate` 12 步全过、全量 230/229 passed/24.2 分钟。另查明 `choice.timeout` 在 `story/` 0 处使用，未擅自给邀约挂 `timeout`（归零算拒绝 -2 还是错过 -3 未定）。详见 `docs/20261216-0429-限时回复倒计时秒数不可见-豆包.md`。
- **2026-12-15 18:48 账号与云存档测试（0.9.164，未改源码）**：`test:browser` 用 `--grep-invert` 排除了账号链路，上次证据停在 0.9.153。Instabox 正式箱 `npm run test:db:instabox -- all`：前置检查全绿（local/remote 均 `2e6d776`、箱体可达），**账号接口 125/0**、**E2E 1 passed / 6.1s**，`EXIT=0`；箱内克隆最新 main + 临时 SQLite，不碰生产库与正式站。发布前两项证据（全量 226 passed + 账号 125/125）已齐，十三版积压只剩授权。详见 `docs/20261215-1848-账号与云存档测试0.9.164-豆包.md`。
- **2026-12-15 17:18 三浏览器全量回归（0.9.164，未改源码）**：0.9.160–0.9.164 五次改动都动了 `style.css` / `ui/04_engine_events.js`（两个新 observer），基线停在 0.9.159，发布前重跑。**227 用例 / 226 passed / 0 failed / 1 skipped / 21.3 分钟**，退出码 0；chromium 104 / firefox 61 / webkit 61，新增 21 条全过；webkit 无 observer 报错；`en-lazy` 读档点击 412ms、pageerror=0。新基线 0.9.164，十三版积压具备发布条件（待授权）。详见 `docs/20261215-1718-三浏览器全量回归0.9.164-豆包.md`。
- **2026-12-15 15:02 短屏栏高上限与贴底策略（0.9.164，未发布）**：①0.9.163 用「60% 视口」当上限，320×480 短屏 200% 下最新消息仍被盖 **11.9px**；上限加 `calc(100% - 216px)` 后栏 262/内边距 274、留 11.9px。②字号/语言变化只改排版不改 DOM，栏高被上限卡住时没有任何 resize 事件→消息区不跟底，实测被盖 **240px**；补「观察最后一条消息」+ 贴底判定改由 `wheel`/`touchmove`/方向键触发（用 `scroll` 直接置 false 会被浏览器滚动锚定污染，早一版就因此偶发失败）。用例 `layout-apps-200.spec.js` 现 7 条（新增短屏两档 + 翻旧消息不被拽回底部），**连跑两轮 7 passed / 1.4 分钟**；关联回归五文件 **27 passed**。详见 `docs/20261215-1502-短屏栏高上限与贴底策略-豆包.md`。
- **2026-12-15 13:05 聊天选项栏不再盖住最新消息（0.9.163，未发布）**：0.9.162 只解决「栏出屏」，反向的坑没看。`.chat-body` 下内边距写死 `100px`，而栏是 absolute 浮层不占流：320×568 + 三条选项实测栏高 239–315px，最新一条被盖 **138.8–214.8px**，200% 下栏 478 > 消息区 459，**聊天区整块消失**。修法：①`installChatBarInset()` 用 `ResizeObserver`+`MutationObserver` 把栏高实时写成消息区下内边距（上限「消息区高 −96px」，隐藏时还原；`showChatChoice` 与 `showGroupChoice` 各自接线）；②`.chat-input-bar` 上限收到 `min(60%, calc(100% - 88px))`。实测：常规 315/327、200% 339.6/352、群聊 239/251，最新消息底距栏顶 12px。用例 `layout-apps-200.spec.js` 现 5 条（新增聊天两档 + 群聊），**5 passed / 1.1 分钟**；反证注释接线即失败 `下内边距=100 盖住=214.8px`；`choice-queue`+`messages-header`+`smoke` 21 passed。详见 `docs/20261215-1305-聊天选项栏遮挡最新消息-豆包.md`。
- **2026-12-15 11:05 聊天页吸底选项栏不再被顶出屏幕（0.9.162，未发布）**：0.9.161 的 200% 体检只查横向。`.chat-input-bar` 是 `position:absolute;bottom:0` 的吸底浮层，**无 `max-height`、无内部滚动**；320×568 + 200% 字号 + 三条长英文选项（每条 152–184px）时实测浮层 `top=-154~-210`——提示语整段在屏幕外、第一个选项顶部被切，且绝对定位不可滚，**用户没法答题**。修法：`style.css` 给 `.chat-input-bar` 加 `max-height:calc(100% - 88px);overflow-y:auto`（88px 留给标题栏；群聊输入条共用同类一并生效；常规字号内容不到上限，界面零变化）。探针固化为 `layout-apps-200.spec.js` 第 3 条：造数**必须先给会话塞消息**（`renderConvList` 过滤空会话）再挂 `pendingChoice`，点 `[data-conv="shenyan"]` 等 400ms，`settleScreen()` 后量。验证：修复后 `top=89 / 高=478 / auto(776/477)`、`1 passed 8.1s`；反证去掉两行即失败 `top=-210 高=777 visible`。详见 `docs/20261215-1105-聊天页吸底选项栏被顶出屏幕-豆包.md`。
- **2026-12-15 09:00 布局体检改用真正的文字缩放（0.9.161，未发布）**：0.9.160 的 200% 体检是「逐元素 `font-size` ×2」，对打开后才渲染的列表无效（CSS 写死 px 即回到 1x），消息/地图/图鉴这些动态界面等于没测。改用 CSS `text-size-adjust: 200%`：先用 16px 隐藏探针确认真的翻倍，翻倍才用（日志标明 `text-size-adjust`），否则清样式退回 `inline-font-doubling`。**坑**：桌面模式下 Chromium 静默忽略该属性（探针 16→16），必须 `test.use({isMobile:true, hasTouch:true})`；加上后三内核实测全走 `text-size-adjust`。**反证**：把 `.app-header{flex-wrap:wrap}` 用 `!important` 回滚成 `nowrap`，新机制报 `#mark-all-read right=405.8`（比 0.9.160 的 337.9 更严），证明不是放宽断言。验证：三内核 × 中英 **6 passed / 2.5 分钟**，gate 12 步全过。**关掉陈年待办**：「约 29 条差异译文待复核」——把去重前（`c70b0d2`）14 个译包按加载顺序在 `vm` 里跑一遍逐 key 比对，实际只有 **6 个 key** 有两种取值，逐条看过后当前生效值都是更好的那条，无需改动。运维：入场守护全掉，已恢复 watchdog 1380 / monitor 1480-1481 / crontab 13:00 拉取；`backup:pull` 复核最新快照 `game-20261214-033406.db.age` 61,640 B（完整性 ok、users=0、saves=0，注意快照名是 UTC，下一份 12-15 03:30 UTC 未到）；线上只读实测 TTFB 1.25–1.43s、LCP 3.08s、2 请求 174KB，TLS 占 0.7–0.8s 属隧道成本。详见 `docs/20261215-0900-布局体检改用文字缩放-豆包.md`。
- **2026-12-15 07:26 小屏 200% 字号全应用布局体检（0.9.160，未发布）**：英文只被「中文残留」把关，没人量过「英文更长会不会撑破布局」。本轮在 320×568 + 200% 字号下逐个打开 **28 个应用**（中英各一遍），查页面横向溢出 / 元素跑出视口 / 按钮内文字越界。第一版探针的 56 条里 28 条是通知横幅省略号（设计如此）、另 1–3.8px 的「溢出」是入场动画 `screenIn` 中间帧（`#album-app` 实测 318.98/320）——先量真宽再下结论，否则会去修不存在的问题。唯一硬伤：消息页「Mark all read」英文 + 200% 下右边缘 337.9，被 `overflow:hidden` 裁掉 17.9px、**右侧点不到**，根因 `.app-header` 不换行 + `.mark-all-read{flex:0 0 auto;white-space:nowrap}`；改 `.app-header{flex-wrap:wrap}`（放不下时按钮掉第二行右对齐，常规字号零变化）。新增 `playwright/layout-apps-200.spec.js`：等有限动画 `finished`（1.5 秒封顶）再量，写死 450ms 时 firefox 仍偶发量到 323.8；排除可横向滚动容器 / fixed / toast / notif；每应用断言「至少看到一个可见文字节点」防解锁被拦后空屏误过。总闸 **11→12 步**（新增第 9 步「小屏 200% 字号布局（全部应用首层，chromium）」56.3 秒）。验证：chromium 2 passed / 53.6s、webkit 2 passed / 53.9s、firefox `--repeat-each 3` 6 passed / 2.7 分钟、`gate` **12 步全过**（离线 144.4s）。另：0.9.159 的三浏览器全量 **205 passed / 1 skipped / 20.3 分钟**（206 用例），en-lazy 偶发未复现。**局限**：200% 是在开跑前统一放大现有元素，渲染函数后来新建的节点若 CSS 写死 px 会回到 1x；320 真机与系统字号缩放仍未测。详见 `docs/20261215-0726-小屏200字号全应用布局体检-豆包.md`。
- **2026-12-15 05:06 存档列表跳过无变化重渲染（0.9.159，未发布）**：0.9.158 全量回归的 `en-lazy` 读档按钮「先可见后不可见」偶发，本轮三种负载都没复现（单跑 15 passed / chromium 全量 96 passed / 2 核满载 15 passed），改为「下次必然留证据」：点击从「等到用例 90 秒上限」改成显式 **20 秒**动作超时，失败时把按钮与 7 层父链的 `display/visibility/opacity/尺寸/是否脱链`、active 屏与 active App 名单、槽位数、`#saves-content` 前 500 字 HTML、toast、结局屏状态写进报告附件 `save-load-click-failed`，成功时记录点击耗时与用例已用时间。读代码找到最可疑机制并修掉：`renderSaves()` 原来**无条件** `content.innerHTML = html`，而自动存档每轮 `gameSaved` 都会在存档页触发它，玩家指尖下的「读取」按钮被换成脱链节点 → 点击必然落空（日志形状「先 not stable 后 not visible」正吻合）。现在用上次生成的 HTML 做签名，**内容一字未变就跳过重写**；不拿 `innerHTML` 回读比较（浏览器会重排 `style` 属性序列化，比较必然不等），签名变量用 `var` 防脚本重复注入时 `let` 重复声明整页报错。新增 `playwright/saves-render.spec.js` 正反两面：连调三次渲染按钮必须是同一节点、删档后必须重排（防「永远不刷新的死页面」）。验证：新用例 **3 passed / 11.4s**（chromium/firefox/webkit）、en-lazy 6 passed / 25.5s、chromium 全量 **96 passed / 1 skipped / 10.2 分钟**、`gate` **11 步全过**（离线 127.6s）。**偶发仍未复现，不宣称根因已确认**。详见 `docs/20261215-0506-存档列表跳过无变化重渲染-豆包.md`。
- **2026-12-15 03:06 全量回归 0.9.158（未改源码）**：203 用例 / **201 passed / 1 failed / 1 skipped / 19.0 分钟**（chromium 96、firefox 53、webkit 53）；唯一 skip 为 `public-sw.spec.js`。唯一失败 `en-lazy.spec.js:112` 读档按钮点击 90s 超时（先 `not stable`、后持续 `not visible`），定向复跑 `--grep "英文全流程" --repeat-each 2` **6/6 通过**（完整流程 14.8s、pageerror=0），用例不断言 0.9.157 改的四条文案，判定负载偶发；未加 retries（避免吞掉真实 UI 问题）。同时 `drill:preflight` **PASS 12.5s**（md5 `a017fe06…`、快照 61,640 B / 15.2h 前 / users=0 saves=0）。详见 `docs/20261215-0306-全量回归0.9.158与en-lazy偶发-豆包.md`。
- **2026-12-15 00:53 影子演练 + SDK 异常语义修复（0.9.158，未发布）**：新增 `npm run drill:shadow`——在生产机的 `$HOME/nh-shadow/site`、临时 unit `nh-shadow.service`、端口 18777 上跑同一份 `cutover_lib`，快照用真生产最新 `.db.age` 只读复制、基线合成库带 24,752 B WAL。实跑 **PASS 42.0s**：真 checkpoint（WAL→0，基线 md5 `9807cff5…`→`4c58295a…`）、真 age 解密（61,440 B）、真 Instabox 上传、换库后起服前 md5 一致（`12be516f…`）、health/计数 0/0、回滚 4.5s 回基线；生产 md5 `a017fe06…` 前后逐字相同，影子 unit/目录已清。**顺带修掉会让正式演练必然失败的隐患**：SDK `sb.commands.run()` 非零退出会抛 `CommandExitError`，而 `run()` 原来直接 `await`，导致 `healthOk()` 的 30 秒轮询从未生效（起服后第一次 curl 失败即抛错→刚换库就回滚→回滚探测再抛错→退出码 3）；现统一转 `{code,out}`。**正式演练必须用 ≥0.9.158**。详见 `docs/20261215-0053-影子演练与SDK异常语义修复-豆包.md`。
- **2026-12-14 22:48 四条英文译文语义修正（0.9.157，未发布）**：0.9.154 去重只保证「删完值不变」，没审语义。本轮改 4 条：沈砚之主页「不喜欢**他拍你**」原译成「不喜欢被拍」（主语/对象丢失）→ `He doesn't like Lu Ci photographing you. His gaze is appraising.`；陆辞主页三个 `he/his` 指代不明 → `he borrows Lu Ci's camera`，`drinks too much` → `has had too much`；`cannot sing it out` 硬译 → `so he can't sing it`；人格标签 `感性型` `Sentimental` → `Emotional`（与 `感性` 对齐）。驳回 `tomorrow 20:00` 小写这条伪缺陷（星期名大写是语法要求）。中文与剧情数据未动，英文字典仍 2953 条。详见 `docs/20261214-2248-四条英文译文语义修正-豆包.md`。
- **2026-12-14 18:50 预检只读与传输失败的沙箱断言（0.9.156，未发布）**：0.9.155 的 5 个场景没覆盖两条只有读代码才知道的承诺。夹具加 `ctx.cmds`（记录全部命令）与 `dataSnapshot()`（站点 `data/` 逐文件 `大小:md5`、子目录记条目数），场景 5→**7 全 PASS**：F `--preflight` 零 `systemctl stop/start` 调用、`data/` 快照完全不变、退出 0、日志 `PREFLIGHT PASS`；G `upload()` 抛错时退出 2、服务始终 active、基线 md5 不变、无 stop 调用。流程本体 `cutover_lib.mjs` 一字未动。开局守护三条已跑（watchdog 706、monitor 835/837）；今日 13:00 拉取 rc=0，`last_pull.txt` `2026-12-14T05:00:11.472Z`，本地 14 份。详见 `docs/20261214-1850-预检只读与传输失败的沙箱断言-豆包.md`。
- **2026-12-14 17:06 层二切换的离线沙箱演练（0.9.155，未发布）**：层二 `drill:cutover` 自 2026-11-30 起没跑过，0.9.151 的两个 P0 没有真实执行证据。把流程抽成 `tools/cutover_lib.mjs`（`runCutover(env)` 注入 run/runLocal/upload/site/unit/age/healthWaitMs），`tools/drill_cutover.mjs` 退化为薄 CLI（用法与退出码 0/2/3 不变）；新增 `tools/cutover_selftest.mjs`（`npm run test:cutover-sim`，已挂 `verify:offline`）用临时站点 + 假 `systemctl`/`curl`/`age`/`cp`/`mv` 跑五场景全 PASS：正常切换回滚（md5 逐字回基线）、WAL 24,752 B→0 且基线 md5 更新、停服后 cp 失败自动回拉、换库后 health 失败强制回滚（退出 2）、回滚失败退出 3。顺带修出回滚路径真 bug：`rollback()` 的 `rm && mv` 原来不校验返回值，mv 失败会留下「库没了但服务能起」的假象。重构后生产只读预检 PASS 12.7s（md5 `a017fe06…`、快照 61,640 B / 5.5h 前 / users=0 saves=0，未停服）。真实 `drill:cutover` 仍需授权与窗口。详见 `docs/20261214-1706-层二切换离线沙箱演练-豆包.md`。
- **2026-12-14 15:04 跨译包重复键清理与双重守卫（0.9.154，未发布）**：0.9.153 守卫只查单引号、只查 `zh-CN.js`/`en-US.js`，漏掉 `en-US.js` 跨 `Object.assign` 段的 `已解锁`（单/双引号各一处）与 13 个英文剧情包之间的 **39 个跨文件重复 key**（33 个译文不同）。按真实加载顺序保留最后一次赋值、删除前面 40 处多余定义，合并包 **2953 key / 逐 key 值完全一致**，`dist/i18n/en-US.bundle.js` 313KB→309KB；`闪回`/`后日谈` 静态 key 归位基础包。`test_i18n.js` 扩到单/双引号 + 文件内跨段 + 跨文件三层检查，`build_bundle.mjs` 新增 `assertEnPacksUnique()` 构建前硬失败；`gate` 11 步全过（离线 137.2s），三浏览器全量 **202 passed / 1 skipped / 0 failed / 21.0 分钟**。详见 `docs/20261214-1504-跨译包重复键清理与静态键守卫-豆包.md`。
- **2026-12-14 12:40 今日快照补拉与恢复验证（0.9.153，未改源码）**：容器再次重建（host `dcfncvo4…`，uptime 26 分钟），守护全掉，恢复 watchdog 749 / cron 788 / monitor 847/848 并回写 13:00 拉取。`npm run backup:pull` 拉到今日生产快照 `game-20261214-033406.db.age` 61,640 B（integrity ok、users=0、saves=0），本地保留 14 份；层一 `drill:restore` 用该快照隔离写入 `drill_7vq046zy` revision=1 → 备份 → 换库 → 读回 marker 逐字一致，**PASS 22.6s**；层二 `drill:preflight` 生产 md5 `a017fe0669598cf46d5edf58b42e2ab4`、CanStop=yes、快照 1.4h 前，**PASS 13.2s**，未停服未换库。13:00 定时拉取已确认成功：`last_pull.txt` 为 `2026-12-14T05:00:11.472Z`（北京 13:00:11），同一快照 `game-20261214-033406.db.age`，`pull.log` 结束 rc=0。详见 `docs/20261214-1240-今日快照补拉与恢复验证-豆包.md`。
- **2026-12-14 11:05 层一恢复演练 + 层二只读预检（0.9.153，未改源码）**：容器刚重建（host `dcflq5g3…`，uptime 2 分钟），守护再次全掉，按三条恢复 watchdog 937 / cron 976 / monitor 1035/1036，crontab 回写 13:00 拉取。层一 `drill:restore`：最新快照 `game-20261213-033206.db.age` 61,640 B，解密 integrity=ok/users=0/saves=0，隔离 8099 写入 `drill_w7ixc85i` revision=1 → 备份 → 换库 → 读回 marker `drill_w7ixc85i-第3天` 逐字一致，**PASS 22.6s**。层二 `drill:preflight`：生产 md5 `a017fe0669598cf46d5edf58b42e2ab4` 与 11-30 基线一致、health=ok、service=active、CanStop=yes、data 可写、`/data` 9,049 MiB、快照 23.6h 前，**PASS 13.0s**，未停服、未写沙箱。详见 `docs/20261214-1105-层一恢复演练与层二预检-豆包.md`。
- **2026-12-14 09:26 账号与云存档测试补跑（0.9.153，未改源码）**：账号路径不在 `test:browser` 内，最近记录停在 0.9.148。本轮在 Instabox 正式箱跑 `npm run test:db:instabox -- all`：本地与 GitHub 正式源均 `feeeb04` / 0.9.153，远端重新克隆、临时 SQLite；结果账号接口 **125 通过 / 0 失败**、端到端 **1 passed / 6.2s**（注册→云存档→恢复→找回→注销），不碰生产库与正式站。09:26 开局守护缺失，已恢复 watchdog 831 / cron 870 / monitor 929/930。详见 `docs/20261214-0926-账号云存档测试0.9.153-豆包.md`。
- **2026-12-14 06:58 译包去重与构建硬失败（0.9.153，未发布）**：`npm run build` 自 0.9.152 起有 6 条 `Duplicate key` 警告。根因是 `i18n` 两个扁平译包重复写了同一中文 key：中文 6 处、英文 21 个 key / 22 行；重复键语义是后写覆盖先写，星期缩写正是 `localizeDateLabel()` 依赖的 `Mon`…`Sun`。处理：先出现的值改成当前生效值再删重复行，去重前后有效译文逐字一致（en 921 key、zh 353 key，差异 0）；`test_i18n.js` 新增重复键扫描；`tools/build_bundle.mjs` 将 `duplicate-object-key` 升为 error。附带修 `cloud-sync-conflict.spec.js` 上传竞态：先放行勾选自动同步触发的真实上传、等「已上传到云端」落地后再切 409 桩。验证：build 警告清零、gate 11 步全过、定向三内核 3 passed/1.1m、全量 **203 用例 / 202 passed / 1 skipped / 0 failed / 19.0m**。详见 `docs/20261214-0658-清理译包重复键与构建硬失败-豆包.md`。
- **2026-12-14 05:04 0.9.152 全量回归补基线（未改源码）**：0.9.152 改了 SW 用例、测试服务器与 gate，产品逻辑未变，但全量基线仍停在 0.9.151。本轮补跑三浏览器：**203 用例 / 202 passed / 1 skipped / 0 failed / 16.9 分钟**（chromium 96、firefox 53、webkit 53），退出码 0；唯一 skip 为 `public-sw.spec.js`（4187 开发版无哈希 bundle，按设计跳过），覆盖由 gate 第 7 步 dist 验收补上。比 0.9.151 的 20.4 分钟快 3.5 分钟，属容器负载差异。开局 04:47 守护再次消失，已按三条恢复 watchdog 819 / cron 858 / monitor 919/920，整轮 5/10/15 分钟抽查存活。详见 `docs/20261214-0504-全量回归0.9.152-豆包.md`。
- **2026-12-14 01:12 PWA SW 用例失效修复（0.9.152，未发布）**：唯一长期 skip 的 `public-sw.spec.js` 自 0.9.81 起已失效——仍断言 `./bundle.js`，而构建产物是内容哈希 `bundle.<sha8>.js`；本地 4187 又是开发版分文件脚本，所以从未真正执行。先用修好的断言对线上 0.9.151 只读验收：`/bundle.814c3e04.js`、controller=true、bundle 486,524 B、transfer=0、英文包 0 请求，11.4s 通过，证明产品正常、问题只在测试。修复：用例从页面实际 script src 取哈希 bundle 并按 `ignoreSearch` 匹配；`test_server.js` 支持 `TEST_ROOT=dist`；新增 `tools/public_sw_local.mjs` 与 `npm run test:public-sw`（自动 build、临时端口起 dist 静态服、跑完清理）；gate 新增第 7 步「PWA SW 缓存（dist 产物）」，默认档 **10 步→11 步**。实测 dist 0.9.152 `/bundle.b51e882d.js` 通过，`gate` 11 步全过（离线 137.6s、SW 8.0s）。按「别动生产」未部署 0.9.152，推送带 `[skip ci]`。详见 `docs/20261214-0112-PWA-SW用例失效修复与dist验收-豆包.md`。
- **2026-12-13 22:49 层二停服与 WAL 安全修复（0.9.151）**：`stop()`/`start()` 增加退出码校验与 `serviceStopped` 状态；停服后 `cp/mv` 失败会自动 `start` 并等 health 30 秒，不再把生产留在停机。停服后若 `game.db-wal` 非 0，先 `PRAGMA wal_checkpoint(TRUNCATE)` 再复制基线，并重算 `baseMd5`；WAL=0 时不变。临时库验证 WAL 12,392 B→0、2 行保留；预检 18.7s PASS。真实 stop 路径仍待 02–03 正式演练。**23:02 已发布**：run 286 success，备份 12,137,868 B，UPLOAD 78/78，六处一致 0.9.151；上传 3m05s 未撞 suspend。详见 `docs/20261213-2249-层二停服与WAL安全修复-豆包.md`。
- **2026-12-13 20:56 层二预检补齐环境盲区（0.9.150）**：预检新增 AGE_KEY 存在、unit `FragmentPath`+`CanStop=yes`、站点与 data 可写、`/data` ≥64 MiB、无 `.cutover*`、历史 pre-drill 计数；仍不停服、不写沙箱。实测 16.3s PASS（md5 与 11-30 基线一致、快照 61,640 B / 9.4h 前、可用 8,947 MiB）。正式演练仍需窗口与授权；未决风险是停服后 WAL 非空时，现有换库逻辑可能丢未 checkpoint 数据。**21:09 已发布**：run 284 success，备份 11,998,153 B，UPLOAD 78/78，六处一致 0.9.150；上传 3m33s 未撞 suspend。详见 `docs/20261213-2056-层二预检补齐环境盲区-豆包.md`。
- **2026-12-13 19:57 层二演练只读预检（0.9.149）**：新增 `npm run drill:preflight`（`tools/drill_cutover.mjs --preflight`），只读校验生产 md5、`/api/health`、`systemctl --user is-active`，再取最新 `.db.age` 下载解密、`integrity_check` 与 users/saves 计数；不写沙箱、不停服、不换库，明文临时文件 `finally` 删除。实测 13.6s PASS：md5 `a017fe06…` 与 11-30 层二基线一致，快照 61,640 B / 8.4h 前 / users=0 saves=0；无 `.cutover*` 残留、无新增 `pre-drill`。正式演练仍需 UTC 18–19（北京 02–03）窗口和授权，命令 `npm run drill:cutover -- --yes`。**20:11 已发布**：run 282 success，UPLOAD 78/78，六处一致 0.9.149；上传 3m32s 未撞 suspend。详见 `docs/20261213-1957-层二演练只读预检模式-豆包.md`。
- **2026-12-13 15:10 发布重试识别 Instabox suspend + selfheal 主机日志（0.9.148）**：0.9.147 run 278 在自动发布正式站被 `machine has an active suspend operation` 打断，备份 11,590,963 B 已生成但上传终止，正式站留在 0.9.146；0.9.147 只上了 Pages。0.9.148 把 `active suspend operation`/`machine is suspended`/`suspend operation` 加入 `RETRYABLE_RELEASE_ERROR`，沿用 5 次指数退避（约 65 秒）；`release-retry-test` 7 组全过。`selfheal.sh` 日志加短主机标识，解决跨容器 `DONE ok` 无法判断本机；14:41 重建实测 `.profile` 钩子约 18 秒自动恢复 cron/watchdog/monitor（pid 741）。gate 10 步 139.8s；run 279 success，UPLOAD 78/78，六处一致 0.9.148。17:48 补跑 0.9.148：账号 125/0 + e2e 6.2s，全量 203/202 passed/1 skipped/16.8m，新基线 0.9.148。详见 `docs/20261213-1510-发布重试识别suspend与主机日志-豆包.md`、`docs/20261213-1748-全量回归与账号测试0.9.148-豆包.md`。
- **2026-12-13 09:15 全量回归偶发竞态修复（0.9.146）**：0.9.145 全量 200 passed / 2 failed，单跑均通过。`en-lazy` 刷新后未等 `saves` 懒加载 chunk active 就读档，按钮 90 秒不可见；`cloud-sync-failure` 三条用例先勾选自动同步、后装 503 桩，首个真实上传成功 toast 覆盖失败断言。改为等主屏/目标屏 active + 按钮 visible，以及**先装桩再勾选**；第二条删多余 `retryNow()` 保证 `tries=1`。仅测试代码；定向 3 轮 9/9 + 3/3，全量 202 passed / 1 skipped / 0 failed / 17.3m，gate 125.8s。**10:43 账号/云存档补跑**：接口 125 通过 / 0 失败，端到端 1 passed / 6.8s（注册→云存档→恢复→找回→注销），不碰正式库。**13:00 每日拉取复核**：12:45 本地 crontab/watchdog 又被重建清掉，按 AGENTS 三条恢复 pid 771；13:00:12 拉取 rc=0，新快照 `game-20261213-033206.db.age` 61,640 B，随后层一 `drill:restore` PASS 25.0s（`drill_zog82amo` 逐字一致）。详见 `docs/20261213-0915-全量回归偶发竞态修复-豆包.md`、`docs/20261213-1043-账号云存档测试0.9.146-豆包.md`、`docs/20261213-1245-每日拉取复核与层一演练-豆包.md`。
- **2026-12-12 20:35 入口探针跨实例共享缓存（0.9.144）**：先补部署 0.9.136 漂移——token 其实在 `/home/user/接力包-20261210/02-凭据/cf/cred.env` 的 `CF_KEY`（`cfut_` 前缀），`CLOUDFLARE_API_TOKEN="$CF_KEY" node deploy/cloudflare/neon-entry/deploy.mjs --verify` 一条命令就上了线（21333 B、`statusCacheMs=1000`）。实测进程内单飞不跨实例（6 并发 5 真探、8×3 全真探、顺序对 1/8），改用 **Cache API 固定键 `/__probe-cache/latest` + 2 秒窗口**（按 `startAt` 判新鲜度，写缓存走 `ctx.waitUntil`）；`/__gateway` 新增 `probeCacheScope:"edge"`，`deploy.mjs` 体检把「只有进程内单飞」判为未部署。线上实测顺序对 B 命中 7/8、150ms 错峰 10 条只剩 3 条真探、500ms 错峰剩 5 条；完全同时的 8 条突发仍 8 次真探（写入晚于读取，属固有）。单测 **100→109**、部署器 **17→18**、gate 10 步（离线 115.1s）、build 4.17MB / `bundle.feff225a.js` 486,524 B / SW 29/29。
- **2026-12-12 10:50 恢复演练 + 容器重建**：0.9.141 层一 `drill:restore` PASS（快照 `game-20261211-042525`，写入→备份→恢复→读回 marker `drill_qskdqtsq-第3天` 一致，24.7s）；容器 10:27 重建后 cron/crontab/watchdog 全掉，手动 `bash deploy/backup/selfheal.sh` 恢复；`last_drill.txt` 未更新（层二生产切换待 UTC 18–19 窗口）。
- 线上正式站：`https://8081-agqxoy6u363jxgfufg2onqxbm4.instabox.tech`（唯一来源 `site.config.json`）
- 预览站：`https://pixian5.github.io/game1/`

本文给接手的人/Agent 用。先看本文，再按“先读这些”的顺序读细节，不要从旧文档直接推断现状。`docs/` 是历史记录，可能含已被推翻的方案；准确做法以本文和 `经验/` 为准。

## 0. 先读这些

1. `README.md` 顶部“当前开发进度”和“下一步待实现”。
2. `文档索引.md` 的总览与测试记录。
3. `docs/20261215-0053-影子演练与SDK异常语义修复-豆包.md`（0.9.158：影子 unit 实跑 42s、SDK 非零退出抛错导致 health 轮询失效、正式演练必须 ≥0.9.158）；`docs/20261214-2248-四条英文译文语义修正-豆包.md`（0.9.157：四条译文的主语/指代/术语问题、伪缺陷驳回）；`docs/20261214-1850-预检只读与传输失败的沙箱断言-豆包.md`（0.9.156：七场景、预检零 stop/start 与 data 快照不变、upload 失败不停服）；`docs/20261214-1706-层二切换离线沙箱演练-豆包.md`（0.9.155：流程可注入、五场景自测、回滚 `mv` 不校验的 bug、预检 12.7s 回归）；`docs/20261214-1504-跨译包重复键清理与静态键守卫-豆包.md`（0.9.154：39 个跨译包重复 key、2953 条值不变、`test_i18n.js` 三层守卫、`build_bundle.mjs` 构建前硬失败）；`docs/20261212-2035-入口探针跨实例缓存-豆包.md`（0.9.144：修复「0.9.136 一直没上线」的漂移、token 在 `cred.env` 的 `CF_KEY`、进程内单飞不跨实例实测、Cache API 固定键 + 2 秒窗口、`probeCacheScope=edge`）；`docs/20261212-1806-保活重置窗口加宽与监控接管-豆包.md`（run 458m 差点进冷却、margin 45、selfheal 第 3b 步）；`docs/20261212-1506-每日补拉兜底与容器重建复发-豆包.md`（今天 13:00 漏拉、补拉器与自测）；`docs/20261212-1050-恢复演练0.9.141与容器重建自愈-豆包.md`（层一 PASS、容器重建后 cron/watchdog 恢复、层二待做）；`docs/20261212-0915-上传重试窗口扩展-豆包.md`（0.9.141：upload 5 次/65 秒窗口、7 组重试用例）；`docs/20261212-0649-Pages断言脚本化与自测-豆包.md`（0.9.140：等待/重触发脚本化、假端点四场景自检 15 条、workflow 统一 `.release-tools`、23 条顺序契约）；`docs/20261212-0517-发布顺序回退与Pages自愈-豆包.md`（0.9.139：0.9.138 为何失败、顺序恢复、Pages 断言重触发、14 条契约）；`docs/20261212-0446-正式站发布不再被预览卡住-豆包.md`（0.9.138 的错误方案，文首已标更正）；`docs/20261212-0222-入口Worker部署器与线上契约体检-豆包.md`（0.9.137：`deploy.mjs` 一条命令部署、`--verify-only` 契约体检、17 条断言、`deploy-neon-entry.yml`）；`docs/20261212-0025-入口探针单飞与1秒缓存-豆包.md`（0.9.136：`/__status` 单飞 + 1 秒缓存、`cached`/`statusCacheMs` 字段、100 条单测、Worker 未线上部署）；`docs/20261211-2209-等待页遵守RetryAfter-豆包.md`（0.9.135：等待页按 `/__status.retryAfterSeconds` 2–60 秒退避，87 条单测）；上一份 `docs/20261211-2112-入口唤醒保活请求-豆包.md`（0.9.134：25 秒保活、84 条单测、正式箱多项目共用），再上一份 `docs/20261211-2017-入口503空闲唤醒分类-豆包.md`（0.9.133：503 唤醒/手动暂停分类、75 条单测）。
4. `docs/20261211-1826-入口唤醒页刷新与探针修正-豆包.md`（0.9.132：等待页不整页刷新、`/__status` Retry-After 5/60、63 条单测）。
5. `docs/20261211-1912-Instabox数据库测试补跑-豆包.md`（0.9.132 正式箱补跑：账号接口 125/0、账号与云存档端到端 1 passed）。
6. `docs/20261211-1719-入口冷启动快探与状态探针-豆包.md`（0.9.131：5 秒快探、唤醒页 2 秒轮询 `/__status`、状态探针）。
7. `docs/20261211-1616-箱子外入口go-豆包.md`（0.9.130：go.sbbz.tech 入口、Worker 部署与验证）。
8. `docs/20261211-1424-instabox-run重置-豆包.md`（0.9.129：max-run 冷却根因、pause/resume 实测与重置策略）。
9. `docs/20261211-1019-云端保活工作流-豆包.md`（0.9.128 云端保活，含 409 现场；根因结论已被 0.9.129 更正）。
10. `docs/20261214-0112-PWA-SW用例失效修复与dist验收-豆包.md`（0.9.152：唯一 skip 用例为何失效、dist 验收命令、gate 11 步）；上一份 `docs/20261214-0059-全量回归0.9.151-豆包.md`（最新回归基线 202 passed / 20.4m）。
11. `docs/20261211-0414-矮屏主屏紧凑布局-豆包.md`（0.9.127 的实现与几何数据）。
12. `docs/20261211-2209-当前开发进度-豆包.md`、`docs/20261211-2209-下一步待实现-豆包.md`（22:09 快照）；上一份 21:12 快照。
13. `经验/05-测试与验证.md`、`经验/06-部署与运维.md`、`经验/09-监控运维速查.md`。
14. `docs/部署清单.md`（发布链、监控、回滚）。

## 1. 当前版本与线上状态

2026-12-14 01:12 现场状态（本地 0.9.152 未发布，线上仍 0.9.151）：

| 位置 | 版本/状态 | 说明 |
|---|---|---|
| 本地源码 | **0.9.153** | `VERSION`、`package.json`、`package-lock.json`、`index.html`、`sw.js` 已同步；gate 11 步全过；译包重复键清零、构建警告升为错误；全量 202 passed / 1 skipped / 19.0m；**未发布** |
| 正式站 Instabox | **0.9.151** | 2026-12-13 23:02 六处核对；run 286 success；health `0.9.151 / database ok` |
| GitHub Pages 预览 | **0.9.151** | `health.json` 0.9.151 / commit `d15a048` / built_at `2026-12-13T17:04:29.210Z` |
| Service Worker | 本地 `neon-heart-v0.9.152`，线上 `neon-heart-v0.9.151` | 0.9.152 未发布，线上仍是 0.9.151 |
| 功能提交 | `0d8c3da` | 层二 stop/start 退出码校验、停服未换库自动回拉、WAL checkpoint 与停服后重算 `baseMd5` |
| 入口 Worker | **0.9.144 行为** | 24,505 B、`sha256:857131d5b5ee`；`statusCacheMs=2000`、`probeCacheScope=edge`；自 2026-12-12 20:35 起线上 |
| Instabox DB 测试 | **125/0 + 1 passed** | 最近一次为 0.9.148 补跑（接口 125 通过、端到端 6.2s）；0.9.149~0.9.152 未改服务端 |
| 最新文档提交 | 以 `git log -1` 为准 | 新增 0.9.152 SW 用例修复报告并同步 README/HANDOFF/索引 |
| 双远端 | 推送后 `git ls-remote` 复核 | GitHub 推送带 `[skip ci]` 防止自动发布；gitcode 正常 |

发布链路状态：

- 0.9.127 由 GitHub Actions `deploy-precheck` **run 220（5m14s）success** 自动发布；发布后六处核对一致。
- 文档提交 `e743801`：run 221 **1m33s success**；`baa6c89`：run 222 **1m25s success**；`a34b074`：run 223 **1m33s success**。
- 0.9.128 推送后，release job 按 409 的 `retryAfterSeconds` 等到 12:24 冷却结束；`deploy-precheck` **run 227 success**，12:31 六处核对 0.9.128 一致。新 `instabox-keepalive` workflow 的 push/manual 共 4 次 success，但 GitHub `schedule` **仍为 0 次触发**。
- 0.9.129 推送后 `deploy-precheck` **run 229 success（5m37s）**，14:35 六处核对 0.9.129 一致；部署时箱子仍在运行，未触发冷却等待。
- 0.9.130 推送后 `deploy-precheck` **run 231 success（5m33s）**，16:33 六处核对 0.9.130 一致。
- 0.9.131 推送后 `deploy-precheck` **run 234 success（5m29s，09:23:05Z→09:28:34Z）**，17:32 六处核对 0.9.131 一致；Pages commit `81c2c7a`。
- 0.9.132 推送后 `deploy-precheck` **run 237 success（5m30s，10:18:36Z→10:24:06Z）**，18:25 六处核对 0.9.132 一致；Pages commit `7c80353`、built_at `2026-12-11T10:19:04.565Z`。
- 0.9.133 推送后 `deploy-precheck` **run 48786337109 success（5m35s，12:51:38Z→12:57:13Z）**，20:57 六处核对 0.9.133 一致；Pages commit `f800370`、built_at `2026-12-11T12:52:07.904Z`。
- 0.9.134 推送后 `deploy-precheck` **run 48790870632 success（5m48s，13:19:25Z→13:25:13Z）**，release job 5m22s；21:26 六处核对 0.9.134 一致；Pages commit `fb1358d`、built_at `2026-12-11T13:20:03.231Z`。
- 0.9.135 推送后 `deploy-precheck` **run 48801069478 success（约 6m，14:19:16Z→14:25:16Z）**，release job 5m34s；22:26 六处核对 0.9.135 一致；Pages 功能阶段 commit `6e7e2e3`、built_at `2026-12-11T14:19:52.158Z`。
- 0.9.136～0.9.144 的发布记录、入口 Worker 与 Pages 自愈见 README 对应段落与 `docs/20261212-*`；线上固定在 0.9.144 行为，Worker 自 12-12 20:35 起未再改。
- 0.9.145～0.9.151 的发布记录见 README 对应段落；**0.9.151 run 286 success**，备份 12,137,868 B，UPLOAD 78/78，六处一致 0.9.151；上传 3m05s 未撞 suspend。

当前已落地、容易误以为还没做的功能：

| 版本 | 功能 |
|---|---|
| 0.9.116 | 云存档同步失败可见化：设置角标、首次 toast、设置页失败块与手动重试 |
| 0.9.117 | 失败态按用户名跨刷新保留，重开游戏补传一次 |
| 0.9.118 | 消息列表顶部同步提示条，失败可直接重试 |
| 0.9.119 | 云存档冲突跨刷新保留，自动同步暂停不反复撞 |
| 0.9.120 | 冲突页本机/云端四槽对比，上传串行化 |
| 0.9.121 | 冲突页单槽恢复，只动目标槽 |
| 0.9.122 | 发布失败摘要与日志 artifact；预览冒烟放行 `/api/health` |
| 0.9.123 | 消息页“全部已读”胶囊样式与空态显隐 |
| 0.9.124 | 自动发布解析 409 `retryAfterSeconds`，等待上限 170 分钟 |
| 0.9.125 | Pages `health.json` 对齐断言放宽到 10×20s |
| 0.9.126 | 通知横幅按当前标题栏高度定位，不再盖住返回键 |
| 0.9.127 | 320×568 矮屏主屏紧凑布局，dock 不再压住“设置” |
| 0.9.128 | 新增 GitHub Actions 云端保活 workflow 模板；`schedule` 实测 0 次触发，仍依赖本地每 5 分钟保活，未根治冷却 |
| 0.9.129 | 校正根因：409 是 max-run 冷却，不是空闲暂停；helper 在 run 剩余 ≤20 分钟时自动 `pause+resume` 重置（实测 2.5–4 秒），新增 `--reset-now` 与 `state.lock`；mock 15 条、helper 自检 23 条 |
| 0.9.130 | 箱子外入口 `go.sbbz.tech`：Cloudflare Worker 探 `/VERSION`，200 时 302 回原站，409/503/唤醒超时显示 503 维护页；`/api/*` 404 不接管；29 条单测、gate 10 步、SW 29/29 |
| 0.9.131 | 入口冷启动 5 秒快探：唤醒页每 2 秒轮询 `/__status` 自动进入；新增 `/__status` 机器探针（200/503、reason、retry、probeMs）；维护页重试保留原路径；55 条单测、本地 Playwright 实测、Worker 已部署 |
| 0.9.132 | 等待页有 JS 时不再 15 秒整页刷新（15 秒兜底移入 `<noscript>`）；`/__status` 冷启动 5 秒、不可达 60 秒，不再统一 600；63 条单测、Playwright 实测、Worker 已部署 |
| 0.9.133 | 503 `Sandbox is waking up` 分类为 `machine_waking`（5 秒唤醒页）；手动 pause 的 `machine_paused` 提示“等待管理员恢复”，不虚构恢复时间；等待页只在 ok/冷却/上游维护/管理员暂停时跳转，唤醒中计时不归零；75 条单测、本地 Playwright、Worker 已部署；真实空闲唤醒待安静窗口 |
| 0.9.134 | 首访 5 秒超时后用 `ctx.waitUntil` 追加 25 秒保活（15 秒节流），避免 Abort 被平台当成放弃唤醒；`/__status` 同样保活；84 条单测；同时查明正式箱是多项目共用箱，结构上不会空闲 |
| 0.9.135 | 等待页按 `/__status.retryAfterSeconds` 退避（2–60 秒；唤醒/超时 5 秒、不可达 60 秒），修掉“服务端给 60 秒、客户端仍每 2 秒探”；`/__gateway` 暴露 `wakePollMs/wakePollMaxMs`；87 条单测、本地 Chromium 7 秒验收 |

维护横幅仍按 `/api/health` 的 `409/503` 显示；恢复时间按 HTTP `Retry-After` → JSON 数值 → JSON `message` ISO 三级解析；`200`、离线、重试成功后收起。

## 2. 未完成项（按优先级）

### P0：箱子外全站维护页（0.9.135 已上线，真实空闲唤醒因共用箱无法演练）

**问题**：首次访问、没有 SW 缓存的玩家，在 Instabox 免费箱冷却时直接看到平台边缘返回的 409 JSON，游戏页面根本起不来。游戏内横幅只能覆盖“曾经打开过、缓存还在”的玩家。

**已落地（0.9.130 + 0.9.131 + 0.9.132）**：`go.sbbz.tech` 由 Cloudflare Worker `neon-entry` 接管：
- `/VERSION` 200 → **302** 到 Instabox 原站同路径（保留 query），存档/Cookie/SW 仍在原 origin；
- 409/503 → **503 HTML** 维护页，带 `Retry-After`、预计恢复时间、15 秒自动重试，重试按钮保留原路径；
- 5 秒唤醒超时 → “正在唤醒”页，页面按 `/__status.retryAfterSeconds` 每 2–60 秒探一次，恢复后自动进入；有 JS 时不做顶层 15 秒整页刷新，计时不归零；网络不可达给 60 秒 `Retry-After`；
- 新增 `/__status` 机器探针：可用 200、冷却/故障 503，带 `reason`、`retryAfterSeconds`、`probeMs`；冷启动超时 5 秒、网络不可达 60 秒；`/__gateway` 暴露；
- `/api/*` → **404 `entry_only`**，明确不制造第二个存档 origin；
- 线上验证：`/` 302、`/privacy.html` 302、`/__status` 200（probeMs 299）、`/__maintenance-preview` 200、`/api/health` 404；63 条单测全过。
- 0.9.133 补充：503 `Sandbox is waking up` 走唤醒页（`machine_waking`/5 秒）；手动 pause 走“云端箱体已暂停/等待管理员恢复”（`machine_paused`/600）；等待页唤醒中不重载，75 条单测。
- 0.9.134 补充：首访 5 秒超时后用 `ctx.waitUntil` 追加 25 秒保活，15 秒节流；`/__status` 唤醒超时同样保活；`/__gateway` 暴露 `wakeNudgeTimeoutMs:25000`；84 条单测、gate 120.6s、Worker 已部署。
- 0.9.135 补充：等待页读取 `/__status.retryAfterSeconds`，按 2–60 秒退避（唤醒/超时 5 秒、不可达 60 秒），不再固定 2 秒；`/__gateway` 暴露 `wakePollMs:2000`、`wakePollMaxMs:60000`；87 条单测、本地 Chromium 7 秒验收（不可达仅 1 次、唤醒 2 次）、Worker 已部署。

**真实空闲唤醒为什么没做**：`instabox ps` 显示正式箱同时跑 forkLove Web、xxsy `scheduler.sh`（`sleep 300` 循环）、一刀九九九静态服、yuncloud 守护和本游戏账号服务，定时器/健康检查持续产生活动，平台不会把整箱判为空闲；免费档 `maxMachines=1`，不能另开专用测试箱。三选一：临时停其他服务 35 分钟演练、升级/开专用箱、接受不演练。

**仍需拍板**：是否把对外分发的主入口正式改成 `https://go.sbbz.tech`（README 已标推荐，但旧链接/二维码/分享文案仍在 8081）。旧 8081 链接在冷却期仍会直接返回 409 JSON，平台边缘不可定制。

**验收标准**：无缓存浏览器访问 `https://go.sbbz.tech`，冷却期能看到维护页与预计恢复时间，而不是 JSON；空闲唤醒时 5 秒左右出现等待页、“已等待”连续增长、轮询按 2–60 秒退避，并在恢复后自动进入。0.9.135 已部署并验证正常态 302、`/__status` 200、`/__gateway` 轮询节奏；真实冷却/空闲唤醒窗口的 5 秒 Abort 分支仍建议补一次线上演练。

### P1：`/__status` 仍无全局边缘限流

`/__status` 是公开探针，每次都会请求一次上游 `/VERSION`。0.9.135 只修了等待页的客户端退避，没有限制外部高频调用；下一步可选 Cloudflare Rate Limiting 规则，或 Worker 侧“单飞（single-flight）+ 1 秒缓存”，避免公开探针被用来放大请求。不要给它加任意 `?url=` 参数，避免变成公开 SSRF/代理。

### P1：Instabox 账号 DB 测试已补跑通过（2026-12-11 19:12）

此前卡在「本机没有 `instabox` CLI」；本轮在 `/home/user/instabox-cli` 临时安装 `instabox@0.8.629`，用 `INSTABOX_API_KEY` 在正式箱补跑：

```bash
npm run test:db:instabox        # 125 通过 / 0 失败
npm run test:db:instabox -- all # 追加账号与云存档端到端 1 passed / 6.9s
```

远端在 `/data/home/game1-dbtests` 重新 clone；接口测试用自带临时 SQLite，端到端用 `NH_DB` 临时库，不碰 `/data/neon-heart` 正式库。前置检查已确认本地/远端均为 `ae9b8e5`、版本 0.9.132。仍不要在冷却期或发布窗口跑；它占用正式箱计算，但不是离线测试。

细节：`docs/20261211-1912-Instabox数据库测试补跑-豆包.md`。

### P1：旧 monitor 实例可能覆盖 `current/status`

`.runtime/monitor/current/status` 可能被旧容器里的 monitor 写入（历史上见过 30 秒盯版状态与 300 秒实例并存）。跨容器租约已有方案，但旧实例清零、`SIGSTOP` 恢复演练、真实两容器接管尚未完成。

细节：`docs/20261208-0157-监控租约收尾与多容器迁移方案-豆包.md`。

### P2：冷却超过 170 分钟仍会报红（待拍板）

CI 已能把 409 的 `retryAfterSeconds` 延长到“提示 +15s”，总上限 170 分钟；超过上限仍按上限等待并 `exit 1`。是否增加 `workflow_dispatch` 自动补发，需要 `actions: write` 权限，等用户决定。

### P2：冲突/失败记录不含槽位

当前只落 `revision`、时间、次数，不带具体槽位；要在刷新后直接显示“哪一槽冲突”，需扩存储结构并迁移旧记录。同步失败提示条目前也只在“消息”App，剧情页/锁屏是否再补一处待定。

### P2：docs/README 仍含旧 8081 示例链接

运行代码已无 8081 字面量，站址唯一来源是 `site.config.json` + `tools/site-origin.mjs`；`docs/` 约 54 篇历史报告和 README 示例仍含旧域名。属于说明性文字，不影响运行，可选统一。

### P2：备份 trash 尚未最终删除

`backup-trash-20261206/` 里有 46 份软删除备份，合计约 40,992,696 B；执行 `rm` 前必须先读 `docs/备份与保留策略.md`，并确认 0.9.62 全量、archive、manifest 三件必留文件未动。

### P2：用户 Mac 本地仓库落后

`/Users/x/code/game1` 停在 `0.9.103`，落后当前 28 个版本；切到 macOS 环境时先拉齐，不要把这台 Linux VM 的路径混过去。

## 3. 已否决 / 暂不采用

| 方案 | 结论 | 原因 | 替代 |
|---|---|---|---|
| 维护页入口域名切换（8081 → `neon.sbbz.tech`） | **暂不切换** | ①登录 403 `csrf_blocked`（Worker 转发删 Host）；②`/api/health`、`/VERSION`、`/sw.js` 缓存策略不一致；③存档/Cookie/SW scope 按 origin 隔离，换域名丢档；④`dist/index.html`、robots、sitemap 仍有 8081 绝对地址 | 四条解决前不要动 |
| 维护横幅只读 HTTP `Retry-After` | **已否决（0.9.98）** | 真实 409 往往只在 JSON 的 `retryAfterSeconds` 或 `message` 给时间，头不保证存在 | 三级解析 + 分钟倒计时 |
| 用 `status.instabox.sh` 替代全站维护页 | **已否决** | 平台级页面，单机 `machine_cooldown` 可能仍显示 operational | 箱子外 Worker/反代/独立静态页 |
| 现有 Cloudflare token 直接发 Worker | **已推翻，0.9.130 已发** | 新 token 已有 Workers 权限；但 `sbbz.tech` 属于 account `e16771787e0f6f85e8976ba3befb0c1b`，不是 token 默认列出的 `4d05d470...`，首次投错账号会报 `10019 Worker does not exist` | 部署时显式使用 zone 所属账号 |
| GitHub Pages 作为正式主入口 | **已否决** | 纯静态，没有账号、云存档、数据库、`/api/health` 服务 | Instabox 正式站 |
| 抱脸 Space 作为当前部署目标 | **已废弃** | 仍是 v0.9.0 静态旧版，令牌失效 | GitHub Pages 预览 + Instabox 正式站 |
| 秒级倒计时不做 | **已推翻，0.9.112/0.9.113 已做** | 可见秒级徽标与读屏分钟文案分离；归零立即重探 health | 保留现有实现，勿回退 |

## 4. 关键路径

| 路径 | 作用 |
|---|---|
| `site.config.json` | 站址唯一来源；不要在工具里写死域名 |
| `tools/site-origin.mjs` | 统一取站址：`SITE_ORIGIN` > 配置文件 |
| `index.html` | 游戏入口；维护横幅 `#maintenance-notice`；90 处 `?v=` 由 bump 脚本同步 |
| `ui/00_shell.js` | 维护探测、恢复时间解析、通知定位（`showScreen`/`showNotif`/`positionNotifStack`） |
| `ui/25_account.js` | 账号/云存档、失败态与冲突持久化、`neonsyncstate` 广播 |
| `ui/03_messages.js` | 消息页列表、全部已读、`#sync-hint` 同步提示 |
| `style.css` | 主屏/矮屏媒体查询、通知、维护横幅、消息页样式 |
| `i18n/zh-CN.js` / `i18n/en-US.js` | 中英文案；发版前跑缺口检查 |
| `sw.js` | PWA 缓存；`CACHE_VERSION` 必须与 `VERSION` 同步 |
| `tools/bump_version.py` | 同步 9 项：VERSION、package 两处、index 标题/meta/90 处 `?v=`、README 当前版本、SW 缓存版本 |
| `tools/build_bundle.mjs` | 构建 `dist/`，生成内容哈希 bundle、`dist/VERSION`、`dist/health.json` |
| `tools/release-chain.mjs` | 发布链：drift → gate → accept → upload → smoke → rollback armed |
| `tools/release-ready.mjs` | 发布前 gate/precheck、快照与差异检查 |
| `deploy/cloudflare/neon-entry/worker.mjs` | 箱子外入口 Worker（go.sbbz.tech）；只探 `/VERSION`、302/503，不代理 `/api/*` |
| `tools/ci-auto-deploy.sh` | CI 自动发布正式站；解析冷却、等 170 分钟上限 |
| `deploy/supervisor/` | monitor + selfheal 的 supervisor 模板 |
| `scripts/ensure-live-monitor.sh` | 配置丢失/服务停止时幂等恢复；`--once` 手工，`--daemon` 常驻 |
| `scripts/check-live-monitor-config.sh` | 只读监控配置自检（当前 57 项） |
| `scripts/instabox-keepalive.mjs` | 每 5 分钟 SDK `cat /data/neon-heart/VERSION` 保活；冷却期退避 |
| `scripts/post-release-watch.sh` | 发后盯版（30s × 60，默认 30 分钟） |
| `.runtime/monitor/` | 监控状态、日志、租约、keepalive 状态；不要手工伪造 `status`/`owner` |
| `server/index.mjs` | Node 22 正式服务入口（静态站 + `/api/health` + 账号 API + HSTS/安全头） |
| `server/api.mjs`、`server/db.mjs`、`server/auth.mjs` | 账号、云存档、SQLite 数据层 |
| `test_server.js` | 本地开发服务器，默认 `127.0.0.1:4187` |
| `playwright/home-small.spec.js` | 320×568 初始 9 App / 28 App 全解锁两组布局验收 |
| `playwright/notif-layout.spec.js` | 通知横幅避让标题栏几何与命中测试 |
| `docs/` | 轮次报告、进度、待实现、发布清单 |
| `文档索引.md` | `docs/` 文档目录；新增 docs 必须补条目 |
| `经验/` | 分类经验，接手前先读，避免重复踩坑 |

**运行数据/远端路径**：

- Instabox 数据：`/data/neon-heart/data/`，发布备份 `site-backup-before-v<版本>-<时间戳>.tgz`。
- 生产服务：`neon-heart.service`（systemd），发布后重启。
- supervisor 主配置：`/opt/gem/supervisord.conf`，服务配置目录 `/opt/gem/supervisord/`。
- 本机监控运行目录：`/home/user/code/game1/.runtime/monitor/`。

## 5. 环境依赖

### 本机（当前 VM）

- Linux x86_64；`bash`、`curl`、`tar`、`sha256sum`、`flock`、`python3 3.12.11`。
- Node **22.23.4**、npm **10.9.9**；`@playwright/test 1.61.1`。
- Playwright 内核：`/home/user/.cache/ms-playwright/`；测试命令显式带 `PLAYWRIGHT_BROWSERS_PATH=/home/user/.cache/ms-playwright`，避免版本不匹配秒失败。
- 项目依赖已安装；干净环境先 `npm ci --no-audit --no-fund`。

### 平台/凭据

- Instabox SDK：`/home/user/instabox-cli/node_modules/@insforge/instabox-sdk`。
- 箱子 ID：`m_agqxoy6u363jxgfufg2onqxbm4`；发布链 `REMOTE=/data/neon-heart`。
- `INSTABOX_API_KEY` 必须能在发布环境读取（或走本机辅助脚本）；不要写进仓库。
- 正式站地址以 `node tools/site-origin.mjs` 输出为准，当前 `https://8081-agqxoy6u363jxgfufg2onqxbm4.instabox.tech`。
- 预览地址：`https://pixian5.github.io/game1/`；GitHub Actions 推 `gh-pages`。
- 远端：`github` = `git@github.com:pixian5/game1.git`（SSH；https PAT 缺 `workflow` scope）；`gitcode` = `https://gitcode.com/laotongtian/game1.git`。两个都要推。
- `.env.local` 只在本机存在，包含 `NH_ERRORS_TOKEN`、`BASE` 等；已被 gitignore，不要提交。
- 可选运行变量：`BARK_URL`（告警）、`PROD_BASE`、`PREVIEW_BASE`、`INSTABOX_BOX`、`INSTABOX_SDK`、`RELEASE_RETRY_ATTEMPTS`、`RELEASE_RETRY_DELAY_MS`。

### 权限边界

- Cloudflare token 目前只有 zone/DNS；Workers/Pages 部署不可用。
- AIO supervisor 配置在 `/opt/gem`，平台重置可能丢失；丢失后先跑 `bash scripts/ensure-live-monitor.sh --once`，不要手写 supervisor 配置。
- 不要把 macOS 路径（`/Users/...`、`/Applications`）带到这台 Linux VM；这是两套环境。

## 6. 验证命令

### 6.1 快速回归（日常改动）

```bash
cd /home/user/code/game1

npm run check:version      # 9 项一致
npm run check:ui
npm run check:i18n
npm run lint
npm run gate               # 10 步，约 2–3 分钟；含离线集、17 结局、翻译缺口、安全、PWA、320 性能门
```

维护横幅改动：

```bash
npx playwright test playwright/maintenance-notice.spec.js --project=chromium --reporter=line
# 当前 12 条（头/仅 JSON/仅 message/503/重试/200/英文/倒计时/320 与 200% 字号/归零重探）
```

矮屏主屏改动：

```bash
PLAYWRIGHT_BROWSERS_PATH=/home/user/.cache/ms-playwright \
  npx playwright test playwright/home-small.spec.js
# 三内核 6 passed（初始 9 App + 28 App 全解锁）
```

通知布局改动：

```bash
PLAYWRIGHT_BROWSERS_PATH=/home/user/.cache/ms-playwright \
  npx playwright test playwright/notif-layout.spec.js
# 三内核 3 passed
```

### 6.2 全量浏览器回归

```bash
cd /home/user/code/game1
PLAYWRIGHT_BROWSERS_PATH=/home/user/.cache/ms-playwright npm run test:browser
```

当前基线（0.9.137）：**203 用例，202 passed / 0 failed / 1 skipped，19.0 分钟**；chromium 96、firefox 53、webkit 53。唯一跳过是 `public-sw.spec.js` 未设 `PUBLIC_BASE`，属设计行为。连续改 CSS 后至少跑一次。

### 6.3 全量离线校验

```bash
npm run verify:offline
```

覆盖译包语法、版本、剧情、UI、回归、路线、覆盖、i18n、存档、结局、监控租约、keepalive、发布回滚/重试/备份清理等；退出码 0 才算过。`npm run gate` 已包含离线集，另有 lint 与性能门。

### 6.4 发布闸门与发布

```bash
cd /home/user/code/game1

# 只读干跑，不碰线上
npm run release:gate

# 发布链 dry-run；确认计划后再 --go
npm run release:deploy
npm run release:deploy -- --go
```

发布前必须确认：

1. `VERSION`/`package.json`/`dist/VERSION` 都是目标版本。
2. `git status` 干净，代码已推 GitHub 和 GitCode。
3. GitHub Pages 预览已经是目标版本；`release:deploy` 的 drift 闸门会检查 preview。
4. 监控配置自检 57/57；`/opt/gem` 丢失先恢复。

发布成功后：

```bash
O=$(node tools/site-origin.mjs)
curl -fsS "$O/VERSION?ts=$(date +%s)"
curl -fsS "$O/api/health"
curl -fsS "$O/" | grep -o '<title>[^<]*</title>'
curl -fsS "$O/sw.js" | grep -o 'neon-heart-v[0-9.]*'
curl -fsS https://pixian5.github.io/game1/health.json
```

当前（2026-12-11 14:35 已核对）：`0.9.129`、health `version 0.9.129 / database ok`、标题含 `v0.9.129`、SW `neon-heart-v0.9.129`、Pages `health.json` 版本 0.9.129 / commit `f5c24d0`。冷却期间以上命令会返回 409，先查冷却结束时间，不要把 409 当成版本不一致。

### 6.5 监控

```bash
cd /home/user/code/game1

# 运行态自检：必须带 --periodic；裸跑在版本盯版窗口会因 30s 间隔报 FAIL
bash scripts/check-live-monitor-config.sh --periodic
# 期望：CONFIG CHECK | PASS | checks 57 | fail 0 | warn 0 | skip 0

sudo supervisorctl -c /opt/gem/supervisord.conf status neon-heart-live-monitor neon-heart-monitor-selfheal
cat .runtime/monitor/live-monitor.lease/owner
tail -20 .runtime/monitor/current/live-monitor.log
```

环境重置后恢复：

```bash
bash scripts/ensure-live-monitor.sh --once
# 或完整重建（会备份差异配置）
bash scripts/rebuild-monitor.sh
```

### 6.6 回滚

```bash
npm run release:rollback            # 默认 dry，只读
npm run release:rollback -- --go    # 真回滚，选择远程备份并重启
```

回滚入口会处理旧 bundle 残留；失败时不要手工删线上文件，先看 `release:rollback` 输出和备份路径。

## 7. 推荐发布顺序（下一版）

```bash
# 1) 升版本（按改动大小，小改 +0.0.1）
python3 tools/bump_version.py 0.9.129

# 2) 构建 + 全量校验
npm run build
npm run gate

# 3) 提交并双推
git status --porcelain
git checkout -- docs/ending-paths.md 2>/dev/null || true   # 只还原 gate 自动改的时间戳
git add -A
git commit -m "feat: ...（0.9.129）"
git push github main
git push gitcode main

# 4) 等 GitHub Pages 预览变成 0.9.129
for i in $(seq 1 30); do
  v=$(curl -fsS --max-time 15 https://pixian5.github.io/game1/VERSION 2>/dev/null || true)
  echo "$(date +%H:%M:%S) ${v:-ERR}"
  [ "$v" = "0.9.129" ] && break
  sleep 15
done

# 5) gate + 发布
npm run release:gate
npm run release:deploy -- --go

# 6) 线上验收；最后提交文档
```

## 8. 已知坑（交接重点）

1. **GitHub 首次推送可能静默失败**（exit 141，远端不变）。推完必须 `git ls-remote github main` 复核；不一致再推一次。GitCode 一般正常。
2. **`docs/ending-paths.md` 会被 gate/pre-push 自动改时间戳**。提交前若只想提交自己的文件，先 `git checkout -- docs/ending-paths.md`；不要把它带进无关提交。
3. **pre-push 总闸约 100 秒**。输出“离线检查集”是正常的，不要误判卡死；失败要修，不要 `--no-verify`。
4. **发布前必须让预览先升版**。`release:deploy` 的 drift 闸门要求 preview 与 local 一致；只推代码不等待 GitHub Actions 会报 drift。
5. **部署刚完成 `/VERSION?ts=` 可能几十秒返旧版本**。用时间戳查询并多等一轮，不要立刻判定发布失败。
6. **监控自检裸跑会失败**。版本切换后 monitor 会进入 30s 盯版；`check-live-monitor-config.sh` 不带 `--periodic` 会认为 30s 非法，这是设计行为。
7. **`/opt/gem` 会随平台重置丢失**。不要手写 supervisor 配置；先 `ensure-live-monitor.sh --once`，必要时 `rebuild-monitor.sh`。
8. **状态页不是全站维护页**。`status.instabox.sh` 平台级，单箱冷却可能仍显示 operational；不要把“已加状态链接”当成“无缓存首次访问已解决”。
9. **Cloudflare token 权限不足**。没有 Workers/Pages 权限时，`workers/scripts`、`pages/projects` 会 `Authentication error`；不要伪造部署成功。
10. **`dist/` 是构建产物且被 gitignore**。不要直接改 `dist` 当源码；改 `ui/`、`style.css`、`i18n/`、`index.html` 后重新 `npm run build`。
11. **版本号 90 处 `?v=` 必须用 bump 脚本同步**。手改 `VERSION` 会导致 `check:version` / SW / 缓存检查失败。
12. **`display:flex` 加 `hidden` 不会隐藏**。需要全局 `[hidden]{display:none}` 兜底；新组件别假设 `hidden` 属性有效。
13. **动画中的 `getBoundingClientRect()` 不能用来定固定位置**。切屏 `scale(1.03)→1` 0.35s、通知入场 `translateY(-20px)→0` 0.4s；用 `offsetTop + offsetHeight` 布局值，测试等动画结束再断言。
14. **`elementFromPoint` 中心命中不代表没被遮挡**。320×568 的“设置”中心刚好露出、自动化能点，但下半截仍可能被 dock 盖住；布局验收要比较 `icon.bottom <= dock.top`。
15. **`typeof fn === 'function'` 会吞掉拼错的函数名**。改函数名要全仓 `grep`；历史上 `renderConversations()` 让错误静默了 100 多个版本。
16. **本地测试端口 4187，构建预览 4199**。不要占用 8081（正式服务）。
17. **`npm run test:db:instabox` 占用正式箱计算，但测试库是临时 SQLite**。远端在 `/data/home/game1-dbtests` 重新 clone，接口测试用自带临时库，端到端用 `NH_DB` 临时库；不会读写 `/data/neon-heart` 正式库。仍不要在冷却期或发布窗口跑，也不要把它当纯本地测试。
18. **GitHub Pages 没有账号 API**。预览站只能验证静态 UI/游戏，不能验证云存档、登录、`/api/health` 的真实服务行为。
19. **HANDOFF 本身也要提交推送**。本文是仓库文档，不是临时笔记；更新后按用户规则中文 commit 并双远端推送。
20. **本地 keepalive 不能覆盖容器休眠**。`ensure-live-monitor.sh` 随 AIO 容器挂起而停；但这本身不是 409 的原因——空闲暂停**没有冷却**，公网请求会唤醒。真正要防的是单次 run 跑到 `maxRunMinutes`。0.9.129 起 helper 会在剩余 ≤20 分钟时 `pause+resume` 重置；请确认日志出现 `run Xm/120m | reset ...`。
21. **GitHub Actions 的 `schedule` 可能完全不触发**。0.9.128 新 workflow 在 100+ 分钟内 `event=schedule` 为 0，push/manual 正常；不要只看 workflow 文件 state=active 就认为定时生效，必须查 `runs?event=schedule` 的 `total_count`。
22. **冷却期 409 不是发布失败**。`/VERSION`、`/api/health` 返回 409 `machine_cooldown` 时先读 `retryAfterSeconds`；CI release job 会等待，不要手工重复部署。
23. **免费箱不能 `setAutoSuspend(0)`**。SDK 会报 `Free users are not able to change idle time: a free sandbox pauses after 30 idle minutes (autoSuspendAfterSeconds 1800)`；免费箱只能保持每 <30 分钟一次真实远端活动，不能靠关自动挂起续命。
24. **连续保活会制造 max-run 冷却**。免费档单次 run 初始 120 分钟、最高 480 分钟；跑满后冷却第 1 次 5–20 分钟、第 2 次 60–75 分钟、第 3 次及以后 120–135 分钟。10:19 的 2 小时 5 分就是这个区间，不是空闲暂停。0.9.129 的 `pause+resume` 实测约 2.5–4 秒、`runStartedAt` 会重置；不要为了“保活”把 5 分钟间隔改得更短。
25. **Cloudflare Worker 要部署到 zone 所属账号**。`sbbz.tech` 的 account 是 `e16771787e0f6f85e8976ba3befb0c1b`，但 token 的 `/accounts` 默认可能先列出 `4d05d470...`；投错账号后 route API 会报 `10019 Worker does not exist`。先查 `/zones/{zone}` 的 `account.id`，再 `PUT /accounts/{account.id}/workers/scripts/neon-entry`。
26. **go.sbbz.tech 只做入口，不代理 API**。`/api/*` 在 go 域返回 404 `entry_only`；不要为了“统一域名”把它接进 Worker，否则 localStorage/Cookie/SW 会按新 origin 分裂，等于丢档。
27. **入口探测超时不是越长越好**。0.9.130 的 12 秒会让冷启动首访白屏太久；0.9.131 改为 5 秒快探 + 唤醒页轮询 `/__status`；0.9.135 起按 `retryAfterSeconds` 2–60 秒退避。`/__status` 只能探固定 `/VERSION`，不要加 `?url=` 参数，否则会变成公开 SSRF/代理；等待页预览不要注入轮询脚本，否则会自己跳自己。
28. **等待页不要同时保留顶层 meta refresh 和轮询**。顶层 15 秒刷新会让「已等待」计时归零、多打探测；有 JS 时把兜底放进 `<noscript>`。`/__status` 的 `Retry-After` 必须和等待页一致：冷启动 5 秒、网络不可达 60 秒；异常分支统一 600 会被监控误读成 10 分钟故障。0.9.135 起页面必须真的按 `retryAfterSeconds` 退避，否则服务端 60 秒只是文案。

## 9. 交接检查清单

- [ ] `git status` 干净；发布完成后 `VERSION` 与线上一致（冷却期允许暂时落后，先看 `retryAfterSeconds`）。
- [ ] `npm run gate` 通过（10 步）。
- [ ] 连续改 CSS 后跑过 `npm run test:browser`，基线无新增失败（当前 202 passed / 1 skipped）。
- [ ] `bash scripts/check-live-monitor-config.sh --periodic` 为 57/57。
- [ ] `/VERSION`、`/api/health`、首页标题/meta、SW 缓存版本、Pages `health.json` 六处一致。
- [ ] `docs/` 新增文档已补 `文档索引.md`。
- [ ] README 的【当前开发进度】【下一步待实现】已更新。
- [ ] `经验/` 已补本轮可复用经验。
- [ ] 代码与文档均已推 `github` + `gitcode`。
- [ ] 未完成项、阻塞项、已否决方案已写回本文或对应 `下一步待实现` 文档。

- **2026-12-13 01:40 容器重建后守护恢复**：01:38 重建清掉 cron/crontab/watchdog/neon supervisor 配置，`selfheal.log` 停在 01:38:05；AGENTS 三条后 watchdog pid 1119、live-monitor standby 960/961、cron running + `pull-daily` 条目恢复，01:42 起每 2 分钟 `DONE ok`，13:00 备份拉取不再漏。详见 `docs/20261213-0140-容器重建后守护恢复-豆包.md`。

- **2026-12-13 03:15 账号/云存档测试 PASS**：正式箱 `test:db:instabox -- all`，远端克隆 `dce0764` / 0.9.144；账号接口 125/0，端到端 1 passed / 6.7s。本机 CLI 不在 PATH 时用 `/home/user/instabox-cli/node_modules/.bin` + `INSTABOX_API_KEY`。详见 `docs/20261213-0315-账号云存档测试0.9.144-豆包.md`。

- **2026-12-13 04:45 层一恢复演练 PASS（最新快照）**：`game-20261212-033306.db.age` 61640 B，隔离 8099 写入 `drill_9zlqdon9` → 备份 → 删库换快照 → 原 cookie 读回 `revision=1`/marker 一致，23.1s；已清理临时实例与明文。 `last_drill.txt` 仍保留 11-30 层二记录，层二待 UTC 18–19 窗口。详见 `docs/20261213-0445-层一恢复演练最新快照-豆包.md`。

- **2026-12-13 06:45 守护单例误判修复（v0.9.145，待发布）**：`cron-watchdog.sh` 找到同脚本 argv 后增加 `/proc/<pid>/cmdline` 校验，空 cmdline 的瞬态/僵尸进程只记日志不退出；修复 01:39、05:23 两次 `ensure-watchdog` 首拉失败。验证：新守护 pid 812、第二实例正确退出、`ensure` rc0、`selfheal` 连续 `DONE ok`；gate 10 步全过（离线 137.6s）。详见 `docs/20261213-0645-守护单例误判修复-豆包.md`。
