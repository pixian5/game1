# flex 滚动子项全库补 min-height:0，并把这条规则做成静态巡检（v0.9.245）

- 日期：2026-12-23 08:57
- 版本：0.9.244 → **0.9.245**
- 触发：0.9.244 待办 P1 第一条「`.content{flex:1;overflow-y:auto}` 同类隐患全库排查，并入总闸」

## 一、为什么做

0.9.244 抓到谜题面板 `.puzzle-detail-content{flex:1;overflow-y:auto}` 在小屏 200% 字号下**滚不动**：
flex 子项的 `min-height` 默认是 `auto`，内容一多容器就被撑到内容高度，`overflow-y:auto` 形同虚设，
超出部分被外层裁掉，提交按钮 `top=1300 / vh=568` 点不到。

这类写法在项目里是批量存在的（页面主体一律「标题栏 + 可滚内容区」），只修一处等于没修；
靠视觉用例一个个撞出来成本太高，所以改成**静态规则 + 全库批量修**。

## 二、做了什么

### 1. 全库扫描：33 条命中，32 条要补

扫描口径：同一条 CSS 规则里 `flex` 简写含 `1`（或 `flex-grow:1`）+ `overflow(-y):auto|scroll`，
却没有**任何** `min-height` 声明。

- 命中 33 条；
- `.music-playlist` 已有 `min-height:160px`（0.9.242 修音乐页时加的，故意保留播放列表高度）→ 放过；
- 其余 **32 条**批量补 `min-height:0`。

补的范围（按功能分组）：
- 聊天/通话/语音信箱/通讯录：`.conv-list`、`.chat-body`、`.call-list`、`.voicemail-list`、`.contacts-list`
- 相册/日历/备忘录/动态/地图：`.album-grid`、`.cal-events`、`.notes-list`、`.moments-list`、`.map-list`
- 个人/角色/关系/好感/任务/日期：`.profile-content`、`.char-profile-body`、`.relations-content`、`.affection-content`、`.tasks-content`、`.dates-content`
- 商城/心情/塔罗/成就/图鉴/谜题/日历2/透视/播放器/手表/主题/结局/梦境/提示/存档：`.shop-content`、`.mood-content`、`.tarot-content`、`.achievements-content`、`.collection-content`、`.puzzles-content`、`.calendar2-content`、`.perspective-content`、`.pscene-content`、`.player-content`、`.watch-content`、`.themes-content`、`.endings-content`、`.dreams-content`、`.hints-content`、`.saves-content`

### 2. 新静态巡检 `tools/check-flex-scroll-minheight.mjs`

- 去注释后按 `选择器 { 声明 }` 粗拆规则，不引入任何依赖；
- 命中即报出「文件 | 选择器 | 原因」，退出码 1；全过退出码 0 并打印扫了多少条规则；
- 已有 `min-height`（任意值）视为有意为之，放过；
- 接入 `npm run check:ui`（总闸第一步「界面静态」里），一次跑 1038 条规则、耗时忽略不计。

### 3. 负例验证（防止巡检自己空转）

临时把 `.conv-list` 的 `min-height:0` 删掉再跑：

```
FLEX SCROLL MIN-HEIGHT | FAIL | 规则 1038 条 | 问题 1 条
  - style.css | .conv-list | flex:1 + overflow 可滚但没有 min-height（flex 子项默认 min-height:auto，会被内容撑满、滚不动）
EXIT=1
```

还原后立刻回到 `PASS`，说明规则真的会报，不是摆设。

## 三、验收（已回填）

| 项目 | 结果 |
| --- | --- |
| 新巡检 | `FLEX SCROLL MIN-HEIGHT \\| PASS \\| 规则 1038 条`；负例退出码 1 |
| 布局用例（补丁后） | `check:layout:apps` **9 passed**（1.6 分钟）、`check:layout:screens` **15 passed**（2.4 分钟），chromium |
| 总闸 `npm run gate` | **15/15**（离线检查集 148.9 秒；`check:ui` 已含新巡检） |
| 三内核全量 | **479 passed / 0 failed / 21 skipped / 49.0 分钟**（chromium / firefox / webkit） |
| 账号/云存档 | Instabox 预检 `remote-main 71bcb5d \| synced y`、**125 通过 / 0 失败**、云存档 1 passed |
| 发布链 | **7/7**；`RELEASE GATE OK \| version 0.9.245 \| files 77 \| precheck 16/16 \| verify 77/77 \| diff 9/9`；预览冒烟 6/6 |
| 线上 | `/VERSION` = `/health.json` = **0.9.245**（commit `71bcb5d`）；线上 `style.css` 含 43 处 `min-height`（含 `.conv-list{min-height:0;flex:1;overflow-y:auto;...}`） |
| 回滚干跑（发布后） | `--target 0.9.244` 命中 `site-backup-before-v0.9.245-20261223095242.tgz`（0.9.244），`touches-online n` |

## 四、经验

1. 「flex 子项 + `overflow:auto`」必须显式声明 `min-height`（通常 `0`）。
   默认 `min-height:auto` 会让容器被内容撑满，滚动条永远不出现，这是**静默**失效——不报错、不误布局，只是滚不动。
2. 这类问题用视觉用例抓成本极高（要刚好在小屏 + 大字号 + 长内容才触发），
   写成静态规则成本几乎为零，且能挡住后续新增页面。
3. 补 `min-height:0` 对已有布局是安全的：内容没超出时它不改变任何尺寸，超出时才让滚动生效。
4. 静态巡检必须做负例验证，否则很容易写成「永远 PASS」的空规则。
