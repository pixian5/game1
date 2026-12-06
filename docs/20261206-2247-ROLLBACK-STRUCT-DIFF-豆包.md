# ROLLBACK STRUCT DIFF：0.9.62 备份 vs 本地当前构建

- 时间：2026-12-06 22:47（Asia/Shanghai）
- 结论：两版前端入口结构不同。0.9.62 用根部无 hash 的 `bundle.js`，当前构建用根部带 hash 的 `bundle.77c61e10.js`；`style.css`、`index.html` 都在根，`assets/` 两版都只有图片，没有 js/css。
- 口径说明：用户称“本地 0.9.88”，但本地 `dist/VERSION` 和 `package.json` 实测均为 **0.9.87**，0.9.88 尚未落到构建产物。本报告按实际 `dist/` 对比，不伪造 0.9.88。

## 1. 对比对象

| 项 | 0.9.62 | 当前本地 |
|---|---|---|
| 来源 | `/data/neon-heart/data/site-backup-before-v0.9.87-20261206153909.tgz` | `/home/user/code/game1/dist` |
| 解包/读取 | 远端 `/tmp/struct-062-20261206224700` | 本地直接读 |
| VERSION | `0.9.62` | `0.9.87` |
| 文件总数 | **82** | **77** |
| 目录条目总数 | 95 | 81（含根） |

说明：0.9.62 备份含 `server/` 9 个服务端文件；本地 `dist/` 是纯前端构建，不含 `server/`，服务端代码在仓库 `server/` 单独维护。

## 2. 一层结构（根文件 + 一级子目录 + 文件计数）

### 0.9.62

根文件 **14 个**：

```text
audio.js            13,059 B
bundle.js          476,603 B
debug.js             7,622 B
index.html          44,072 B
manifest-en.json     1,245 B
manifest.json        1,198 B
.nojekyll                0 B
privacy-en.html      4,188 B
privacy.html         4,233 B
robots.txt              96 B
sitemap.xml            371 B
style.css           92,056 B
sw.js                4,166 B
VERSION                  6 B
```

一级子目录 **4 个**，文件计数：

```text
assets   36
chunks    5
i18n     18
server    9
```

合计：14 + 36 + 5 + 18 + 9 = **82 个文件**。

### 当前本地 dist（VERSION=0.9.87）

根文件 **18 个**：

```text
404.html             1,349 B
audio.js            13,059 B
bundle.77c61e10.js 477,514 B
debug.js             7,622 B
_headers             1,951 B
health.json            177 B
index.html          46,226 B
manifest-en.json     1,245 B
manifest.json        1,198 B
.nojekyll                0 B
privacy-en.html      4,188 B
privacy.html         4,233 B
_redirects             796 B
robots.txt             128 B
sitemap.xml            427 B
style.css           92,056 B
sw.js                9,580 B
VERSION                  6 B
```

一级子目录 **3 个**，文件计数：

```text
assets   36
chunks    5
i18n     18
```

合计：18 + 36 + 5 + 18 = **77 个文件**。

### 差异

- 当前构建比 0.9.62 多 4 个根文件：`404.html`、`_headers`、`health.json`、`_redirects`；`bundle.js` 变成带 hash 的 `bundle.77c61e10.js`（不是两个同时存在于构建产物）。
- 当前 `dist/` 少 `server/` 目录（9 个文件）；服务端不在静态构建里。
- `assets/`、`chunks/`、`i18n/` 的文件数量两版完全相同。

## 3. 关键文件位置与资源类型

| 项 | 0.9.62 | 当前 0.9.87 |
|---|---|---|
| `index.html` | 根目录，有 | 根目录，有 |
| `style.css` | 根目录，有 | 根目录，有 |
| 主 JS | 根目录 `bundle.js`（无 hash） | 根目录 `bundle.77c61e10.js`（有 hash） |
| `assets/` 内 js/css | **0 个** | **0 个** |
| `assets/` 类型 | 32 jpg + 4 png | 32 jpg + 4 png |
| `sw.js` | 4,166 B | 9,580 B |
| `server/` | 9 个文件 | `dist/` 无，仓库 `server/` 有 |

补充：两版 `style.css` 均为 **92,056 B**，SHA-256 同为 `e3e8d39db8de2b76c3f0f6025d402ba6899d216ad531e4a7db9b666b0c31ed49`；`assets/` 的 36 个文件名逐项一致（32 jpg + 4 png）。所以 CSS 与图片不是回滚差异源，差异集中在主 JS 与 SW。

`index.html` 实证：

```text
0.9.62:  <meta name="version" content="v0.9.62">
         <script src="bundle.js?v=0.9.62">
0.9.87:  <meta name="version" content="v0.9.87">
         <script src="bundle.77c61e10.js?v=0.9.87">
```

## 4. 回滚后的“幽灵引用”判断

**结论：风险高（短窗口，不是永久）。**

理由：

1. 0.9.87 的 `index.html` 引用 `bundle.77c61e10.js?v=0.9.87`；0.9.62 的 `index.html` 引用 `bundle.js?v=0.9.62`。两版主 JS 文件名不同。
2. 当前回滚 `rollbackGo` 使用 `tar xzf <backup>` 覆盖到站点根（`tools/release-chain.mjs:421-425`），**只覆盖、不删除** 0.9.62 备份里没有的文件。0.9.87 独有的 `bundle.77c61e10.js`、`404.html`、`_headers`、`health.json`、`_redirects` 会留在站点目录。
3. 0.9.87 的 `sw.js` 对导航用 stale-while-revalidate：回滚后的第一次导航，旧 SW 会先返回缓存的 0.9.87 `index.html`。这个旧 HTML 仍引用 `bundle.77c61e10.js`；由于第 2 条，旧 hash 文件仍在，请求会 200，于是浏览器会短暂执行 0.9.87 的 JS，而不是 0.9.62 的 `bundle.js`。
4. 0.9.87 的 SW 有回滚自愈：后台拿到 0.9.62 的 `index.html` 后，检测到版本更低，会清 cache、unregister、带 `_sw_rollback` 重新导航；0.9.62 的 SW 激活时也会删除非 `neon-heart-v0.9.62` 的 cache。所以通常最终会回到 0.9.62，但第一屏存在旧 HTML + 新 hash 的窗口。
5. 若回滚时额外清理了 hash 文件，旧 HTML 请求 `bundle.77c61e10.js` 会 404，表现为白屏/脚本加载失败；若保留 hash 文件，则表现为“回滚了但还在跑 0.9.87 的 JS”。两种都不是可接受的“干净回滚”。

**风险分级：高**（首屏/已打开页面窗口；硬刷新或清 SW 后降为低）。回滚不能只看 `/VERSION`，必须同时清旧 hash 与旧 SW cache。

## 5. 回滚后必须做的 2 条验证

### 验证 1：服务端返回的入口必须是 0.9.62 的无 hash bundle

```bash
curl -s https://<正式站域名>/VERSION
# 期望：0.9.62

curl -s https://<正式站域名>/index.html | grep -E 'name="version"|bundle'
# 期望：meta v0.9.62；script 只有 bundle.js?v=0.9.62

curl -s -o /dev/null -w '%{http_code}\n' https://<正式站域名>/bundle.77c61e10.js
# 期望：404（证明 0.9.87 hash 没残留；若 200，幽灵文件仍在）
```

### 验证 2：浏览器实际执行的是 0.9.62，不是缓存的 0.9.87

无痕窗口或 DevTools 勾选 Disable cache 后硬刷新，执行：

```js
document.querySelector('meta[name="version"]').content
// 期望：v0.9.62

performance.getEntriesByType('resource')
  .filter(r => /bundle/.test(r.name))
  .map(r => r.name)
// 期望：只出现 /bundle.js?v=0.9.62；不能出现 bundle.77c61e10.js

await caches.keys()
// 期望：只剩 neon-heart-v0.9.62；不能有 neon-heart-v0.9.87
```

两条都过，才能判定“真在跑 0.9.62”。只过 `/VERSION` 不够，因为旧 HTML/旧 SW 仍可能把 0.9.87 的 hash bundle 喂给浏览器。

## 6. 本轮边界

- 只读 0.9.62 备份并解到远端 `/tmp/struct-062-20261206224700` 取结构清单；读完已删除该临时目录，未修改、未删除任何备份。
- 未改生产站点、未执行回滚、未清理任何 hash 文件。
- 未做浏览器实测；幽灵引用结论来自结构、SW 源码与 `rollbackGo` 覆盖式恢复逻辑的静态核对。

## 7. 建议（本轮未执行）

1. **回滚不要 overlay**：先把 0.9.62 解到空 staging 目录，再整体切换站点根；这样 `bundle.77c61e10.js`、`404.html`、`_headers`、`health.json`、`_redirects` 不会残留。
2. **若必须 overlay**：发布前生成“0.9.87 文件清单”，回滚后删除清单中不属于 0.9.62 的文件；至少删掉 `bundle.77c61e10.js`，并确认旧 hash 请求 404。
3. **回滚后强制清 SW**：0.9.87 SW 虽有自愈，但不能把首屏交给它；发布后立刻用无痕/硬刷新跑上面的两条验证，确认 `caches.keys()` 只剩 `neon-heart-v0.9.62`。
