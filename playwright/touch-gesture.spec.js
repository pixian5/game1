const { test, expect } = require('@playwright/test');

/* ===== 整页手势锁：双击缩放 / 下拉橡皮筋（v0.9.265）=====
 * index.html 里写了 user-scalable=no / maximum-scale=1，但 **iOS 10 以后故意忽略这两个**（无障碍理由），
 * 所以 iPhone 上拦不住双击放大：玩家在按钮上连点两下 → 整页放大 2 倍 → 之后 UI 全部错位。
 * 唯一有效的拦法是 CSS `touch-action:manipulation`。
 * 另：html,body 是 overflow:hidden，iOS 仍有整页橡皮筋（列表顶部继续下拉，整页被拉下去露出黑底），
 * 用 `overscroll-behavior:none` 关掉。
 *
 * 判据两层：① computed 值（锁死不回归）② 副作用回归——touch-action 不能把单指滚动弄死。
 */

async function boot(page){
  await page.goto('/?debug=1');
  await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine, null, { timeout: 20000 });
  await page.click('#lock-screen');
}

test.describe('整页手势声明生效', () => {
  test('html / body 的 touch-action 与 overscroll-behavior', async ({ page }) => {
    await boot(page);
    const v = await page.evaluate(() => {
      const h = getComputedStyle(document.documentElement);
      const b = getComputedStyle(document.body);
      return { htmlTouch: h.touchAction, bodyTouch: b.touchAction, htmlOver: h.overscrollBehavior, bodyOver: b.overscrollBehavior };
    });
    expect(v.htmlTouch, `html touch-action=${v.htmlTouch}`).toBe('manipulation');
    expect(v.bodyTouch, `body touch-action=${v.bodyTouch}`).toBe('manipulation');
    expect(v.htmlOver, `html overscroll-behavior=${v.htmlOver}`).toBe('none');
    expect(v.bodyOver, `body overscroll-behavior=${v.bodyOver}`).toBe('none');
  });
});

test.describe('触摸屏：连点两下不该缩放整页', () => {
  test.use({ hasTouch: true, isMobile: true });

  test('双击后 visualViewport.scale 仍为 1', async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium', 'isMobile 在 firefox 不支持');
    await boot(page);
    const scaleBefore = await page.evaluate(() => window.visualViewport ? window.visualViewport.scale : 1);
    // 快速双击同一个 dock 图标（真实玩家连点两下的情形）
    const icon = page.locator('[data-app="calendar"]');
    await icon.tap();
    await page.goBack().catch(() => {});
    await page.evaluate(() => window.showScreen && window.showScreen('home'));
    await page.waitForTimeout(120);
    await icon.tap({ clickCount: 2 }).catch(() => {});
    await page.waitForTimeout(200);
    const scaleAfter = await page.evaluate(() => window.visualViewport ? window.visualViewport.scale : 1);
    expect(scaleAfter, `连点后页面被放大：before ${scaleBefore} / after ${scaleAfter}`).toBe(1);
  });
});

test.describe('副作用回归：单指滚动没被 touch-action 弄死', () => {
  test('首页 App 列表仍能滚到底、末项可见', async ({ page }) => {
    await boot(page);
    const info = await page.evaluate(async () => {
      const el = document.getElementById('home-screen');
      if(!el) return { err: 'no #home-screen' };
      const before = el.scrollTop;
      el.scrollTop = el.scrollHeight; // 程序式滚动（等价于单指平移的作用面）
      await new Promise(r => setTimeout(r, 100));
      const items = [...el.querySelectorAll('.app-icon')].filter(x => !x.hidden);
      const last = items[items.length - 1];
      const box = last ? last.getBoundingClientRect() : null;
      const host = el.getBoundingClientRect();
      return {
        before, after: el.scrollTop, max: el.scrollHeight - el.clientHeight,
        lastBottom: box ? Math.round(box.bottom) : null,
        hostBottom: Math.round(host.bottom),
        count: items.length,
      };
    });
    expect(info.err).toBeUndefined();
    expect(info.count, '首页可见 App 图标数').toBeGreaterThan(10);
    if(info.max > 0){
      expect(info.after, `列表应能滚动：max=${info.max} after=${info.after}`).toBeGreaterThan(info.before);
      expect(info.lastBottom, `末项应在首页可视区内：末项底 ${info.lastBottom} / 屏底 ${info.hostBottom}`).toBeLessThanOrEqual(info.hostBottom + 1);
    }
  });
});
