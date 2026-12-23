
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
