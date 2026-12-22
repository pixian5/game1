const { test, expect } = require('@playwright/test');

/* ===== 照片大图在小屏/大字号下必须完整可见（v0.9.240）=====
 * 起因（真实玩家可见缺陷）：`.photo-art` 固定 280×280，而 `.photo-content` 左右各 32px 内边距，
 * 320 宽的小屏（iPhone SE 一代、部分 Android）需要 344px —— 实测 320×568 下图片右边缘跑到 329，
 * 右侧约 9px 被裁掉；360/390 宽则正常，所以一直没人发现。
 * 三类断言：① 图片盒与 <img> 都不许超出视口；② 关闭按钮中心点必须命中它自己（不能被图盖住）；
 * ③ 200% 字号下同样成立（文字放大用户最容易先坏）。
 */

const unlockPhotos = async (page) => {
  await page.goto('/?debug=1');
  await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine, null, { timeout: 20000 });
  await page.evaluate(() => { try { localStorage.clear(); } catch (_) {} });
  await page.click('#lock-screen');
  await page.evaluate(() => {
    const e = window.__neonTest.engine, S = window.STORY;
    e.state.day = 12;
    e.state.photos = Object.keys(S.photos || {}).map(id => ({ id, ...S.photos[id], unlocked: true }));
    e.state.appsUnlocked = Object.fromEntries([...document.querySelectorAll('[data-app]')].map(el => [el.dataset.app, true]));
    e.emit('stateChange', e.state);
  });
  await page.evaluate(() => openApp('album'));
  await page.waitForTimeout(350);
  await page.evaluate(() => { const f = document.querySelector('#album-grid [data-photo]'); if (f) viewPhoto(f.dataset.photo); });
  await page.waitForTimeout(400);
};

const measure = (page) => page.evaluate(() => {
  const art = document.querySelector('#photo-art');
  const img = art && art.querySelector('img');
  const close = document.querySelector('#photo-view .photo-close');
  const a = art.getBoundingClientRect();
  const i = img ? img.getBoundingClientRect() : null;
  const c = close.getBoundingClientRect();
  const hit = document.elementFromPoint(c.left + c.width / 2, c.top + c.height / 2);
  return {
    vw: window.innerWidth,
    artRight: a.right, artLeft: a.left, artW: a.width, artH: a.height,
    imgRight: i ? i.right : null,
    closeHitsSelf: !!hit && (hit === close || close.contains(hit)),
  };
});

test.describe('照片大图完整可见', () => {
  test.use({ viewport: { width: 320, height: 568 }, isMobile: true, hasTouch: true });

  test('320 宽小屏：图片不超出视口、关闭按钮可点（v0.9.240）', async ({ page }) => {
    await unlockPhotos(page);
    const m = await measure(page);
    expect(m.artRight).toBeLessThanOrEqual(m.vw + 1);
    expect(m.artLeft).toBeGreaterThanOrEqual(-1);
    expect(m.imgRight).toBeLessThanOrEqual(m.vw + 1);
    expect(Math.abs(m.artW - m.artH)).toBeLessThan(2);          // 保持正方形
    expect(m.artW).toBeGreaterThan(150);                         // 没有被压成一条
    expect(m.closeHitsSelf).toBe(true);
  });

  test('320 宽 + 200% 字号：图片仍不超出视口（v0.9.240）', async ({ page }) => {
    await unlockPhotos(page);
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
      if (after >= before * 1.9) return 'text-size-adjust';
      const items = [];
      for (const el of document.body.querySelectorAll('*')) {
        const st = getComputedStyle(el);
        if (st.display === 'none' || st.visibility === 'hidden') continue;
        const s = parseFloat(st.fontSize);
        if (Number.isFinite(s) && s > 0) items.push([el, s]);
      }
      for (const [el, s] of items) el.style.fontSize = (s * 2) + 'px';
      return 'inline-font-doubling';
    });
    expect(mode === 'text-size-adjust' || mode === 'inline-font-doubling').toBe(true);
    await page.waitForTimeout(200);
    const m = await measure(page);
    expect(m.artRight).toBeLessThanOrEqual(m.vw + 1);
    expect(m.imgRight).toBeLessThanOrEqual(m.vw + 1);
    expect(m.closeHitsSelf).toBe(true);
  });
});
