# 0.9.88 对外更新说明

> **发版后可直接粘贴。**
> 0.9.88 是维护版：对 0.9.87 用户没有玩法变化；若玩家从 0.9.62 等旧版本升级，使用下面的“累计更新”文案。
> 公开正文不含版本号与技术术语。

---

## 一、0.9.88 维护版公告（对 0.9.87 用户）

### 中文

本次为维护更新，玩法内容没有变化。

- 更新后重新打开一次游戏即可进入新版本。
- 如果你从较旧版本更新，会一并获得此前的更新检查与回滚修复。

### English

This is a maintenance update. Gameplay is unchanged.

- Reopen the game once after updating to enter the new version.
- If you are updating from an older version, you will also receive the earlier update-check and rollback fixes.

---

## 二、累计更新说明（从 0.9.62 以前版本升级时用）

> 以下文案覆盖 0.9.62 以来已合并的玩家可见改动；只从 0.9.87 更新的玩家不要用这段。

### 中文

#### 新内容

打开游戏时会更主动地检查新版本，发现更新会提醒你。

#### 优化

- 看到更新提示后，重新打开一次游戏即可进入新版，不用做额外清理。
- 更新或临时切回旧版时，页面会自动回到正确版本，减少反复刷新。

#### 修复

- 修复更新后偶尔仍停在旧页面、要重开好几次才恢复的问题。

### English

#### New

The game now checks for updates more actively when you open it and lets you know when one is ready.

#### Improvements

- After the update prompt, reopen the game once to enter the new version; no extra cleanup needed.
- When the game updates or temporarily rolls back, the page now returns to the correct version automatically, with fewer repeated refreshes.

#### Fixes

- Fixed an issue where an update could leave you on the old page until you reopened the game several times.

---

## 三、内部附注（不要粘贴到公告）

### 版本差异（0.9.87 → 0.9.88）

- 线上 0.9.87 来源提交 `67b1978`；本地与 GitHub Pages 预览 0.9.88 来源提交 `5aa53d3`。
- `js/`、`css/`、`assets/`、`story/`、`server/` 零差异，游戏逻辑与内容没有变化。
- 仅版本标记变化：`VERSION`、`package.json`、`package-lock.json`、`index.html`（标题、`meta version`、90 处静态资源 `?v=`）、`sw.js`（`CACHE_VERSION`）。
- 测试/工具变化：`playwright/account.spec.js` 的 slot3 用例、`deploy/instabox/run-db-tests.sh`、`tools/instabox_db_tests.sh`、`经验/05-测试与验证.md`。
- 本地 bundle `a29f67c0` 与线上 `77c61e10` 的差异来自构建注入 `VERSION`，不是玩法代码差异。
- 校验通过：`check:version`（90 处资源参数均为 0.9.88）、`check:sw-version`、`check:cache-integrity` 29/29。

### 发版口径

- 对 0.9.87 用户：只发“维护更新”，不要宣称有新玩法。
- 对 0.9.62 等旧版用户：使用“累计更新说明”。
- 0.9.88 没有存档 schema、账号 API、玩法变更；不需要存档迁移。
