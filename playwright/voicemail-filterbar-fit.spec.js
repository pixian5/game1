const { test, expect } = require('@playwright/test');

/* ===== 语音信箱筛选栏：「全部标为已听」在小屏 + 大字号下不能被挤出屏幕（v0.9.241）=====
 * 真缺陷：`.vm-filter-bar` 是单行 flex 且不换行，`.vm-filter-hint`（共 N 条 · 未听 M）不许收缩。
 * 320×568 + 200% 字号、英文时实测 `#vm-read-all` 右边缘到 **385**（视口 320），被父面板裁掉 65px：
 * 玩家看不到这个按钮，也点不到——和 0.9.160「消息页 Mark all read 被挤出 17.9px」是同一类问题。
 * 修法：允许 `flex-wrap:wrap`，提示行 `flex:1 1 40px;min-width:0;` + 省略号（不再把按钮顶出去），
 * 动作按钮 `margin-left:auto;white-space:nowrap`；正常字号下仍是单行，200% 时按钮换到第二行靠右。
 * 这里锁三件事：① 按钮整体在视口内；② 按钮中心点命中的是它自己（没被别的东西盖住）；
 * ③ 按钮内文字不越出按钮边框。
 */

async function boot(page, lang){
  await page.goto('/?debug=1');
  await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine, null, { timeout: 20000 });
  await page.evaluate(() => { try { localStorage.clear(); } catch (_) {} });
  await page.click('#lock-screen');
  await page.evaluate(async (lang) => {
    const e = window.__neonTest.engine;
    window.confirm = () => false; window.alert = () => {}; window.prompt = () => null;
    e.state.day = 12; e.state.minute = 20 * 60;
    e.state.voicemails = [
      { id: 'vm_fit_a', from: 'shenyan', text: '很长的留言正文，用来把列表撑满。', heard: false, day: 12, time: '20:10' },
      { id: 'vm_fit_b', from: 'luci', text: '明天见。', heard: true, day: 11, time: '19:00' },
    ];
    await window.I18N.setLang(lang);
    e.emit('stateChange', e.state);
    await new Promise(r => setTimeout(r, 400));
    window.openApp('phone');
  }, lang);
  await page.waitForTimeout(400);
  await page.evaluate(() => { const t = document.querySelector('[data-phone-tab="voicemail"]'); if(t) t.click(); });
  await page.waitForTimeout(300);
}

const measure = (page) => page.evaluate(() => {
  const btn = document.querySelector('#vm-read-all');
  const b = btn.getBoundingClientRect();
  const hit = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
  const span = btn.querySelector('span') || btn;
  const s = span.getBoundingClientRect();
  return {
    vw: window.innerWidth,
    right: b.right, left: b.left, top: b.top, width: b.width,
    hitsSelf: !!hit && (hit === btn || btn.contains(hit)),
    textInside: s.left >= b.left - 1 && s.right <= b.right + 1,
    barHeight: document.querySelector('.vm-filter-bar').getBoundingClientRect().height,
  };
});

test.use({ viewport: { width: 320, height: 568 }, isMobile: true, hasTouch: true });

for(const lang of ['en-US', 'zh-CN']){
  test(`${lang} 320 宽 + 正常字号：标为已听按钮完整可点（v0.9.241）`, async ({ page }) => {
    await boot(page, lang);
    const m = await measure(page);
    expect(m.right).toBeLessThanOrEqual(m.vw + 1);
    expect(m.left).toBeGreaterThanOrEqual(-1);
    expect(m.hitsSelf).toBe(true);
    expect(m.textInside).toBe(true);
  });

  test(`${lang} 320 宽 + 200% 字号：标为已听按钮换行后仍在视口内（v0.9.241）`, async ({ page }) => {
    test.setTimeout(60000);
    await boot(page, lang);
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
      const items = [];
      for(const el of document.body.querySelectorAll('*')){
        const st = getComputedStyle(el);
        if(st.display === 'none' || st.visibility === 'hidden') continue;
        const size = parseFloat(st.fontSize);
        if(Number.isFinite(size) && size > 0) items.push([el, size]);
      }
      for(const [el, size] of items) el.style.fontSize = (size * 2) + 'px';
      return 'inline-font-doubling';
    });
    expect(mode === 'text-size-adjust' || mode === 'inline-font-doubling').toBe(true);
    await page.waitForTimeout(200);
    const m = await measure(page);
    expect(m.right).toBeLessThanOrEqual(m.vw + 1);
    expect(m.hitsSelf).toBe(true);
    expect(m.textInside).toBe(true);
  });
}
