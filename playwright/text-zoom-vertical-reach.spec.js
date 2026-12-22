const { test, expect } = require('@playwright/test');

/* ===== 320 宽 + 200% 字号：纵向内容必须能滚到底（v0.9.242）=====
 * 横向溢出有 layout-apps-200 / layout-second-level-200 守着，纵向却没人管：
 * 四个屏在 320×568 + 200% 字号下内容高度远超屏幕，而容器既不可滚也没给内部滚动：
 *   · 设置页   内容 1292px / 容器 566px，正文区没有滚动容器 → 下半部分选项永远看不到；
 *   · 照片大图 内容 1240px / 容器 566px，且 justify-content:center → 上下同时被裁，说明文字读不到；
 *   · 梦境屏   内容 1179px / 容器 566px，选项在屏幕外且滚不到（梦境必须选一个才能继续）；
 *   · 音乐页   封面与控制区把歌单压到 clientHeight=16（scrollHeight=392），指甲盖高的滚动区。
 * 修法分别是：设置页正文 `.settings-body{flex:1;min-height:0;overflow-y:auto}`；照片大图改成「内容自己滚」
 * （整屏滚会把右上角关闭按钮滚出屏幕，实测 top=-633）；梦境屏整屏可滚 + 内容 margin:auto；
 * 音乐页整屏可滚 + 歌单 min-height:160 + 顶栏 sticky。
 * 这条用例锁住：① 容器/正文确实是可滚的；② 滚到底后最后一个子元素进视口；
 * ③ 照片大图的关闭按钮在滚动前后都能命中自己；④ 歌单高度不小于 120。
 */
test.use({ viewport: { width: 320, height: 568 }, isMobile: true, hasTouch: true });

async function boot(page){
  await page.goto('/?debug=1');
  await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine, null, { timeout: 20000 });
  await page.evaluate(() => { try { localStorage.clear(); } catch (_) {} });
  await page.click('#lock-screen');
  await page.evaluate(async () => {
    const e = window.__neonTest.engine, S = window.STORY;
    window.confirm = () => false; window.alert = () => {}; window.prompt = () => null;
    e.state.day = 12; e.state.minute = 20 * 60;
    e.state.affection = { shenyan: 16, luci: 16, jiangyu: 16 };
    e.state.photos = Object.keys(S.photos || {}).map(id => ({ id, ...S.photos[id], unlocked: true }));
    await window.I18N.setLang('en-US');
    e.emit('stateChange', e.state);
    await new Promise(r => setTimeout(r, 400));
    e.state.appsUnlocked = Object.fromEntries([...document.querySelectorAll('[data-app]')].map(el => [el.dataset.app, true]));
  });
  // v0.9.242：WebKit 桌面不支持 text-size-adjust（实测 after==before，内容根本没放大 → 用例误判通过场景），
  // 拿不到真放大时必须退回「逐元素 font-size×2」，否则这条用例在 webkit 上等于没测。
  const zoomMode = await page.evaluate(() => {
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
  await page.waitForTimeout(150);
  return zoomMode;
}

test('设置页：200% 字号下正文可滚并能滚到底（v0.9.242）', async ({ page }) => {
  test.setTimeout(60000);
  const zoomMode = await boot(page);
  expect(['text-size-adjust', 'inline-font-doubling']).toContain(zoomMode);
  await page.evaluate(() => window.openApp('settings'));
  await page.waitForTimeout(600);
  const m = await page.evaluate(() => {
    const box = document.querySelector('.settings-body');
    const oy = getComputedStyle(box).overflowY;
    box.scrollTop = box.scrollHeight;
    const last = box.lastElementChild ? box.lastElementChild.getBoundingClientRect() : null;
    return { oy, ch: box.clientHeight, sh: box.scrollHeight, scrolled: box.scrollTop, lastBottom: last ? last.bottom : null, vh: innerHeight };
  });
  expect(['auto', 'scroll']).toContain(m.oy);
  expect(m.sh).toBeGreaterThan(m.ch);
  expect(m.scrolled).toBeGreaterThan(0);
  expect(m.lastBottom).toBeLessThanOrEqual(m.vh + 1);
});

test('照片大图：200% 字号下说明可滚到底，关闭按钮始终可点（v0.9.242）', async ({ page }) => {
  test.setTimeout(60000);
  const zoomMode = await boot(page);
  expect(['text-size-adjust', 'inline-font-doubling']).toContain(zoomMode);
  await page.evaluate(() => window.openApp('album'));
  await page.waitForTimeout(500);
  await page.evaluate(() => { const f = document.querySelector('#album-grid [data-photo]'); if(f) window.viewPhoto(f.dataset.photo); });
  await page.waitForTimeout(500);
  const m = await page.evaluate(() => {
    const close = document.querySelector('.photo-close');
    const c0 = close.getBoundingClientRect();
    const hit0 = document.elementFromPoint(c0.left + c0.width / 2, c0.top + c0.height / 2);
    const box = document.querySelector('.photo-content');
    const oy = getComputedStyle(box).overflowY;
    box.scrollTop = box.scrollHeight;
    const cap = document.querySelector('#photo-caption').getBoundingClientRect();
    const c1 = close.getBoundingClientRect();
    const hit1 = document.elementFromPoint(c1.left + c1.width / 2, c1.top + c1.height / 2);
    return {
      oy, ch: box.clientHeight, sh: box.scrollHeight, scrolled: box.scrollTop,
      capBottom: cap.bottom, vh: innerHeight,
      hit0: !!hit0 && (hit0 === close || close.contains(hit0)),
      hit1: !!hit1 && (hit1 === close || close.contains(hit1)),
    };
  });
  expect(['auto', 'scroll']).toContain(m.oy);
  expect(m.sh).toBeGreaterThan(m.ch);
  expect(m.scrolled).toBeGreaterThan(0);
  expect(m.capBottom).toBeLessThanOrEqual(m.vh + 1);
  expect(m.hit0).toBe(true);
  expect(m.hit1).toBe(true);   // 整屏滚会把关闭按钮滚走，所以必须是内容区滚
});

test('梦境屏：200% 字号下可滚且所有选项都在视口内（v0.9.242）', async ({ page }) => {
  test.setTimeout(60000);
  const zoomMode = await boot(page);
  expect(['text-size-adjust', 'inline-font-doubling']).toContain(zoomMode);
  await page.evaluate(() => {
    const e = window.__neonTest.engine;
    const id = Object.keys(window.STORY.dreams || {})[0];
    if(!id) return;
    e.state.activeDream = id;
    window.openDreamScreen(id, window.STORY.dreams[id]);
  });
  await page.waitForTimeout(700);
  const m = await page.evaluate(() => {
    const v = document.querySelector('#dream-screen');
    const oy = getComputedStyle(v).overflowY;
    v.scrollTop = v.scrollHeight;
    const opts = [...document.querySelectorAll('#dream-options .dream-opt')].map(b => b.getBoundingClientRect());
    return {
      oy, ch: v.clientHeight, sh: v.scrollHeight, scrolled: v.scrollTop, n: opts.length,
      allVisible: opts.length > 0 && opts.every(r => r.top >= -1 && r.bottom <= innerHeight + 1),
      vh: innerHeight,
    };
  });
  expect(m.n).toBeGreaterThan(0);
  expect(['auto', 'scroll']).toContain(m.oy);
  expect(m.sh).toBeGreaterThan(m.ch);
  expect(m.scrolled).toBeGreaterThan(0);
  expect(m.allVisible).toBe(true);
});

test('音乐页：200% 字号下歌单不被压扁、整屏可滚（v0.9.242）', async ({ page }) => {
  test.setTimeout(60000);
  const zoomMode = await boot(page);
  expect(['text-size-adjust', 'inline-font-doubling']).toContain(zoomMode);
  await page.evaluate(() => window.openApp('music'));
  await page.waitForTimeout(600);
  const m = await page.evaluate(() => {
    const pl = document.querySelector('#music-playlist');
    const app = document.querySelector('#music-app');
    return {
      plCh: pl.clientHeight, plSh: pl.scrollHeight,
      appOy: getComputedStyle(app).overflowY, appCh: app.clientHeight, appSh: app.scrollHeight,
    };
  });
  expect(m.plCh).toBeGreaterThanOrEqual(120);
  expect(['auto', 'scroll']).toContain(m.appOy);
  expect(m.appSh).toBeGreaterThan(m.appCh);
});
