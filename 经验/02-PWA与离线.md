
## iOS「添加到主屏幕」根本不看 manifest.json（0.9.259）
- iOS Safari 只认 `apple-mobile-web-app-capable` / `apple-mobile-web-app-status-bar-style` / `apple-touch-icon`
  这套 meta，`manifest.json` 里的 `display:standalone`、`orientation`、`theme_color` 在 iOS 上等于没写。
- 缺 capable 的症状：加到主屏点开还是**带 Safari 地址栏的普通网页**——做「模拟手机」这类产品时这条直接毁掉沉浸感。
- `status-bar-style` 三档：`default`（白底黑字）/ `black`（黑底白字，布局零改动）/ `black-translucent`（页面顶到状态栏**下面**）。
  深色主题选 `black` 最省事；选 `black-translucent` 必须同时上 `viewport-fit=cover` + `env(safe-area-inset-*)`，
  只改一个词会让内容被刘海盖住，比不改更糟。
- 没有真机时**不要写 Playwright 用例冒充验证**：本机没有 iOS 启动路径，跑出来永远是绿的。判据只能落在
  `check_ui.js` 的静态断言上，并且**先证伪**（改前跑一遍确认真的红），否则正则写错也永远是绿。

## `user-select:none` 挡不住图片长按菜单（0.9.259）
- `html,body{user-select:none}` 只阻止「选文字」；`<img>` 长按弹「存储图像 / 拷贝」是另一套机制，
  要 `-webkit-touch-callout: none`（挂在 `*` 上最稳）。
- 这条在桌面上完全看不出来（桌面右键菜单不受影响），只在 iOS 真机长按时出现。

## 整屏高度别用 `100vh`：iOS 上它是「大视口」（0.9.260）
- iOS Safari 的 `100vh` **包含已折叠的地址栏高度**；整屏布局（`html,body{overflow:hidden}`）用它，
  底部一整条（本例是 dock 图标栏）会落到地址栏/工具栏下面，而玩家**滚不动**，等于入口消失。
- 正确写法是两条并列：`height:100vh;height:100dvh;` —— 旧内核吃 vh，新内核被 dvh 覆盖。
- `-webkit-fill-available` 只在老 Safari 有意义，在 Flex 容器里行为不统一，已被 dvh（Safari 15.4+）取代。
- 桌面 Chromium/Firefox/WebKit 里 `100vh === 100dvh === innerHeight`，所以**这类缺陷桌面永远测不出来**；
  本机能验的只有「dvh 写法没搞坏布局」（四档视口 frame=phone=innerHeight、纵向溢出 0），差异必须真机。

## 写 CSS 断言时别按「关键词出现次数」判（0.9.260）
- 我在 CSS 注释里写了 `100vh`/`100dvh` 两个词，若断言按出现次数统计（要求 dvh 数 ≥ vh 数），
  注释会把计数撑成假绿。
- 改成匹配**具体声明串**（`height:100vh;height:100dvh`、`height:min(900px,100vh);height:min(900px,100dvh)`），
  再用「删掉 dvh 必须报红」证伪一次，才是真断言。

## 启动图必须逐机型写死 media，且不走 Service Worker（0.9.266）
iOS 从主屏幕启动时，页面渲染之前先由系统画一张启动图。没声明 `apple-touch-startup-image` 就是**纯白**——
底色深的 App 会白闪，沉浸感当场破。三条硬规矩：
1. **只认 media 完全命中的那张**（`device-width` / `device-height` / `-webkit-device-pixel-ratio` 三段全对）。
   不命中**不会**拿最接近的一张缩放，直接退回白。所以"少写一个机型"= 那个机型白闪，无法靠一两张兜住。
2. 入口只有 `<link rel="apple-touch-startup-image">`，manifest 里没有对应字段（和图标不同）。
3. **Service Worker 不参与**（SW 在 WebView 启动后才起），所以不能靠 `sw.js` 预缓存兜底；
   反过来也别把启动图塞进 PRECACHE——只让首次安装多下几百 KB，收益为零。
图面别放文字/logo：启动图会被裁切缩放，放字必糊必偏；只铺底色渐变就够达到"不闪白"的目的。
判据只能静态做：图至少 1 条、每条带 width/height media、`href` 文件真实存在（文件名把 `@2x`/`@3` 写错，
桌面完全看不出来，只有真机启动才发现白闪）。

## 按机型精确匹配的资产：media 三段、文件存在、像素尺寸三者必须同时校验（0.9.267）
启动图这类"按设备精确匹配"的资产最容易出三类静默错误，且全都在桌面上看不出来：
1. **媒体查询少一段**（`-webkit-device-pixel-ratio` 常被漏）→ iOS 完全不命中，退回白屏；
   width/height 写对时人很容易以为已经写全了。
2. **同一条 href 被两条 link 引用** → 说明某个机型的图漏了，那个机型仍然白闪。
3. **文件像素尺寸 ≠ media 期望的 (width×ratio, height×ratio)** → 不白屏，只被拉伸。复制粘贴改名最常见。
   校验不必引图像库：PNG 的 `IHDR` 在第 16–24 字节，直接 `buf.readUInt32BE(16/20)` 就是宽高。
结论：一条 `href` 的存在性检查远远不够，必须把"声明(media) — 文件(path) — 内容(像素)"三者交叉对齐。

## 资产入体积预算前，先问它是否在加载路径上（0.9.267）
`assets/startup/` 的 12 张图不进 `<img>`、不进 `sw.js` 的 PRECACHE，只有 iOS 在启动前按 media 取**其中一张**。
把它们算进"每个用户都要下的图片总量"，等于凭空给每用户加 0.6MB，还让预算阈值报警。
正确做法：预算统计跳过该目录，改由"单张上限"管长期失控。反之，如果哪天把它们塞进 PRECACHE，
那份清单自己的断言会管——预算口径与加载路径要一致，否则判据只会逼人调阈值。
