const { test, expect } = require('@playwright/test');

/* iOS 输入框聚焦会放大整页（v0.9.268）
 *
 * 缺陷：Safari 有一条独立于 viewport 的规则——当 input / textarea 的 **computed font-size < 16px** 时，
 * 用户聚焦输入框，Safari 会把**整页**放大（zoom-on-focus），而且收起键盘后**不会自动缩回**。
 * 这和 v0.9.265 修的 double-tap zoom 是两回事：`touch-action: manipulation` 只管双击，拦不住 focus zoom；
 * meta viewport 里的 `maximum-scale=1, user-scalable=no` 从 iOS 10 起也被忽略。
 * 本项目是 `html,body{overflow:hidden}` 的定高布局，一放大 dock 就跑到屏幕外，玩家必须先双指缩回去才能继续。
 *
 * 判据：在**粗指针**（手机/平板）环境里，所有可输入文本控件的 computed font-size 必须 ≥ 16px。
 * 桌面（鼠标）不要求，设计字号保持原样。
 *
 * 为什么注入探针而不是走真实界面：这条规则只看 computed font-size，与元素在哪个屏、是否解锁无关；
 * 走真实导航会让用例依赖解锁条件与 App 结构，UI 一改版就假红。探针用的是**真实的类名**，
 * 命中的就是 style.css 里那片规则。
 */

const PROBES = [
  { name: '聊天输入框（.chat-free-input input）', sel: '#__probe-zoom .chat-free-input input',
    html: '<div class="chat-free-input"><input type="text" placeholder="x"></div>' },
  { name: '写动态（.post-moment-text）', sel: '#__probe-zoom .post-moment-text',
    html: '<textarea class="post-moment-text"></textarea>' },
  { name: '心情日记（.mood-diary-input）', sel: '#__probe-zoom .mood-diary-input',
    html: '<textarea class="mood-diary-input"></textarea>' },
  { name: '档案编辑（.player-edit-input）', sel: '#__probe-zoom .player-edit-input',
    html: '<input class="player-edit-input" type="text">' },
  { name: '账号表单（.acct-form text）', sel: '#__probe-zoom .acct-form input[type="text"]',
    html: '<div class="acct-form"><input type="text"></div>' },
  { name: '账号密码（.acct-form password）', sel: '#__probe-zoom .acct-form input[type="password"]',
    html: '<div class="acct-form"><input type="password"></div>' },
];

async function injectProbes(page) {
  await page.evaluate((probes) => {
    const box = document.createElement('div');
    box.id = '__probe-zoom';
    // 放在屏幕外，避免探针元素影响布局截图/命中巡检；computed style 不受位置影响
    box.style.cssText = 'position:fixed;left:-9999px;top:0;width:320px;';
    box.innerHTML = probes.map(p => p.html).join('');
    document.body.appendChild(box);
  }, PROBES);
}

test.describe('触摸设备的输入框字号（iOS focus zoom）', () => {
  test.use({ hasTouch: true });

  test('粗指针环境下所有文本输入控件 ≥16px（否则 iOS 聚焦会放大整页）', async ({ page }) => {
    await page.goto('/?debug=1', { waitUntil: 'domcontentloaded' });

    // 前置：没有粗指针环境，这条用例等于空跑，必须先确认设备能力对得上
    const coarse = await page.evaluate(() => matchMedia('(pointer: coarse)').matches);
    expect(coarse, '前置：(pointer: coarse) 必须为 true，否则测不到移动端口径').toBe(true);

    await injectProbes(page);

    const results = await page.evaluate((probes) => probes.map(p => {
      const el = document.querySelector(p.sel);
      if (!el) return { name: p.name, missing: true };
      return { name: p.name, size: parseFloat(getComputedStyle(el).fontSize) };
    }), PROBES);

    const missing = results.filter(r => r.missing).map(r => r.name);
    expect(missing, `探针选择器没命中（CSS 类名改了就同步改本用例）：${missing.join(', ')}`).toEqual([]);

    const tooSmall = results.filter(r => !(r.size >= 16));
    expect(tooSmall, `这些输入控件在触摸设备上字号 <16px，iOS 聚焦会放大整页：${
      tooSmall.map(r => `${r.name}=${r.size}px`).join('；')}`).toEqual([]);
  });

  test('桌面（细指针）字号保持原设计，不被移动端规则波及', async ({ browser }) => {
    // 单独起一个没有触摸能力的上下文，确认「只在粗指针设备提升字号」不是一句空话
    const ctx = await browser.newContext({ hasTouch: false, viewport: { width: 390, height: 844 } });
    const page = await ctx.newPage();
    await page.goto('/?debug=1', { waitUntil: 'domcontentloaded' });

    const coarse = await page.evaluate(() => matchMedia('(pointer: coarse)').matches);
    expect(coarse, '前置：桌面上下文不应是粗指针').toBe(false);

    await injectProbes(page);
    const sizes = await page.evaluate((probes) => probes.map(p => {
      const el = document.querySelector(p.sel);
      return { name: p.name, size: el ? parseFloat(getComputedStyle(el).fontSize) : null };
    }), PROBES);

    // 设计字号是 13–14px；这里只断言「没被 16px 规则波及」，不断言具体值（允许设计微调）
    const lifted = sizes.filter(s => s.size !== null && s.size >= 16);
    expect(lifted, `桌面不该被 16px 移动端规则波及：${lifted.map(s => `${s.name}=${s.size}px`).join('；')}`).toEqual([]);

    await ctx.close();
  });
});
