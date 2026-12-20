const { test, expect } = require('@playwright/test');

/* ===== 小屏 + 200% 文字缩放：锁屏（v0.9.188）=====
 * 起因：解锁按钮化（0.9.187）只改标签类型，没量过锁屏在「320 宽 + 200% 文字缩放」下的几何。
 * 实测 `#lock-time` 用 72px 字号，放大到 144px 后文字宽 378.4px，两侧各被屏边裁掉 29.2px——
 * 放大文字的用户看到的是缺角的时钟。日期与解锁提示本身不溢出，解锁区也能完整落在屏内。
 * 修法：`style.css` 的 `.lock-time` 字号改为 `min(72px,18vw)`（320→57.6px、375→67.5px、390+ 基本不变），
 * 200% 放大后 320 宽屏文字宽约 302.7px，能完整落在屏内。
 * 本用例把它钉住：中英各一条，断言时钟文字不被左右裁切、解锁提示与操作区不出屏、两者不重叠、页面不横向溢出。
 */
// isMobile 不能省：Chromium 的 text-size-adjust 只在移动端仿真下生效。
test.use({ viewport: { width: 320, height: 568 }, isMobile: true, hasTouch: true });

// 打开 200% 文字缩放；返回实际使用的方式（text-size-adjust 优先，桌面内核退回逐元素放大）
async function enableTextZoom200(page){
  const mode = await page.evaluate(() => {
    const probe = document.createElement('div');
    probe.style.cssText = 'position:absolute;left:-9999px;font-size:16px;';
    probe.textContent = 'x';
    document.body.appendChild(probe);
    const before = parseFloat(getComputedStyle(probe).fontSize);
    document.documentElement.style.textSizeAdjust = '200%';
    document.documentElement.style.webkitTextSizeAdjust = '200%';
    const after = parseFloat(getComputedStyle(probe).fontSize);
    probe.remove();
    if(after >= before * 1.9) return 'text-size-adjust';
    document.documentElement.style.textSizeAdjust = '';
    document.documentElement.style.webkitTextSizeAdjust = '';
    return 'inline-font-doubling';
  });
  if(mode === 'inline-font-doubling'){
    // 必须「先全部取完再写」：边读边写会让子元素读到已被父元素放大的值，变成 ×4
    await page.evaluate(() => {
      const items = [];
      for(const el of document.body.querySelectorAll('*')){
        const st = getComputedStyle(el);
        if(st.display === 'none' || st.visibility === 'hidden') continue;
        const size = parseFloat(st.fontSize);
        if(Number.isFinite(size) && size > 0) items.push([el, size]);
      }
      for(const [el, size] of items) el.style.fontSize = (size * 2) + 'px';
    });
  }
  return mode;
}

for(const [lang, label] of [['zh-CN', '中文'], ['en-US', '英文']]){
  test(`锁屏在 320 宽 + 200% 文字缩放下不裁切（${label}，v0.9.188）`, async ({ page }) => {
    await page.goto('/?debug=1');
    await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine, null, { timeout: 20000 });
    await page.evaluate(async l => { try { localStorage.clear(); } catch (_) {} await window.I18N.setLang(l); }, lang);
    await page.waitForTimeout(300);
    await expect(page.locator('#lock-screen')).toHaveClass(/active/);

    const mode = await enableTextZoom200(page);
    await page.waitForTimeout(400);

    const m = await page.evaluate(() => {
      const textRect = sel => {
        const el = document.querySelector(sel);
        const rg = document.createRange();
        rg.selectNodeContents(el);
        const r = rg.getBoundingClientRect();
        return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width };
      };
      const box = sel => {
        const r = document.querySelector(sel).getBoundingClientRect();
        return { left: r.left, right: r.right, top: r.top, bottom: r.bottom };
      };
      const doc = document.documentElement;
      return {
        vw: innerWidth, vh: innerHeight,
        time: textRect('#lock-time'),
        hint: box('#lock-hint'),
        actions: box('#lock-actions'),
        overflowX: doc.scrollWidth - doc.clientWidth,
      };
    });

    // 1. 时钟文字完整落在屏内（不被左右裁切）—— v0.9.188 的回归点
    expect(m.time.left, `clock left=${m.time.left.toFixed(1)} mode=${mode}`).toBeGreaterThanOrEqual(-0.5);
    expect(m.time.right).toBeLessThanOrEqual(m.vw + 0.5);
    // 2. 解锁提示与操作区不出屏，且互不重叠
    for(const b of [m.hint, m.actions]){
      expect(b.left).toBeGreaterThanOrEqual(-0.5);
      expect(b.right).toBeLessThanOrEqual(m.vw + 0.5);
      expect(b.bottom).toBeLessThanOrEqual(m.vh + 0.5);
    }
    expect(m.hint.bottom).toBeLessThanOrEqual(m.actions.top + 0.5);
    // 3. 页面本身不横向溢出
    expect(m.overflowX).toBe(0);
  });
}
