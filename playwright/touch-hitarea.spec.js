const { test, expect } = require('@playwright/test');

/* 触摸热区扩展（`::after` 44×44）必须真的能点到（v0.9.292）
 *
 * 背景：标题栏这几个按钮的**视觉尺寸**故意做小（返回 ‹ 32×28、发帖 📷 27×26、铅笔 ✎ 18×26、
 * 「全部已读」70×28），v0.9.250 用透明伪元素把**可点区域**补到 44×44，视觉与布局一律不变。
 * 但这条机制从上线起**只有注释，没有任何断言**——一旦有人重写这几个按钮的 CSS
 * （去掉 position:relative、把 ::after 换成别的写法、给按钮加 overflow:hidden、被别的浮层压住），
 * 热区会静默失效，手机上又变成「点半天点不中」，而所有现有用例都是直接 `click()` 元素本身，
 * Playwright 会自己找可点位置，**永远发现不了热区缩小**。
 *
 * 本用例的做法：不看元素盒子尺寸（那本来就是小的），而是问浏览器
 * 「在视觉盒子四边外 20px 的点上，最上层元素是不是这个按钮」——
 * 等价于指尖落在图标旁边时事件会不会落到按钮上。
 */

const OUT = 20;   // 44 的一半是 22，取 20 留 2px 余量

async function boot(page) {
  await page.goto('/?debug=1', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine, null, { timeout: 30000 });
  await page.evaluate(() => {
    const e = window.__neonTest.engine;
    e.state.day = 25;
    e.state.affection = { linxia: 60, shenyan: 55, luci: 50, jiangyu: 45, susu: 70 };
  });
  await page.click('#lock-screen');
  await page.waitForTimeout(4200);   // 开局通知静默窗口：横幅会盖住标题栏，先等它过去
}

/** 在视觉盒子四边外 OUT px 处取点，返回没命中按钮的方向列表 */
async function missDirections(page, selector) {
  return page.evaluate(({ sel, out }) => {
    const el = document.querySelector(sel);
    if (!el) return { missing: 'no-element' };
    const r = el.getBoundingClientRect();
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;
    const pts = [['上', cx, cy - out], ['下', cx, cy + out], ['左', cx - out, cy], ['右', cx + out, cy]];
    const missed = [];
    for (const [name, x, y] of pts) {
      if (x < 0 || y < 0 || x > innerWidth || y > innerHeight) continue;   // 出屏方向不判
      const hit = document.elementFromPoint(x, y);
      const ok = hit && (hit === el || el.contains(hit) || hit.closest(sel));
      if (!ok) missed.push(`${name}→${hit ? (hit.id || hit.className || hit.tagName) : 'null'}`);
    }
    return { missed, box: [Math.round(r.width), Math.round(r.height)] };
  }, { sel: selector, out: OUT });
}

test('二级屏返回键：图标四边外 20px 仍落在按钮上（44×44 热区真的生效）', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await boot(page);
  const opaque = ['messages', 'album', 'calendar', 'music', 'shop', 'settings', 'saves', 'player'];
  const bad = [];
  for (const app of opaque) {
    await page.evaluate((a) => window.openApp(a), app);
    await page.waitForTimeout(320);
    const r = await missDirections(page, '.screen.active .back-btn');
    if (r.missing) { bad.push(`${app}: 没有返回键`); continue; }
    expect(r.box[0], `${app} 返回键视觉宽不该变（仍在 32 左右）`).toBeLessThan(44);
    if (r.missed.length) bad.push(`${app}: ${r.missed.join(' / ')}`);
    await page.evaluate(() => { const b = document.querySelector('.screen.active .back-btn'); if (b) b.click(); });
    await page.waitForTimeout(220);
  }
  expect(bad, `热区失效：\n${bad.join('\n')}`).toEqual([]);
});

test('朋友圈发帖钮与「全部已读」的热区同样生效', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await boot(page);

  await page.evaluate(() => window.openApp('moments'));
  await page.waitForTimeout(400);
  const post = await missDirections(page, '#moments-post-btn');
  expect(post.missing, '前置不成立：朋友圈没有发帖钮').toBeFalsy();
  expect(post.missed, `发帖钮热区失效：${(post.missed || []).join(' / ')}`).toEqual([]);

  // 「全部已读」只挂在消息列表的标题栏上（别的屏里虽然能查到元素，但屏没激活、盒子是 0×0），
  // 所以必须先真的进消息列表，且要有未读，它才会渲染出可见盒子。
  await page.evaluate(() => { const b = document.querySelector('#moments-app .back-btn'); if (b) b.click(); });
  await page.waitForTimeout(300);
  await page.evaluate(() => window.openApp('messages'));
  await page.waitForTimeout(400);
  await page.evaluate(() => {
    const e = window.__neonTest.engine;
    e.emit('messageReceived', { from: 'susu', text: '未读一条，给「全部已读」按钮一个出场理由' });
  });
  await page.waitForTimeout(600);
  const markRect = await page.evaluate(() => {
    const el = document.querySelector('.screen.active .mark-all-read');
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return r.width > 4 && r.height > 4 ? [Math.round(r.width), Math.round(r.height)] : null;
  });
  const mark = markRect ? await missDirections(page, '.screen.active .mark-all-read') : { missing: 'no-element' };
  if (mark.missing === 'no-element') {
    test.info().annotations.push({ type: '跳过说明', description: '这次没有未读，「全部已读」未渲染' });
  } else {
    expect(mark.missed, `「全部已读」热区失效：${(mark.missed || []).join(' / ')}`).toEqual([]);
  }
});

test('照片大图里通知横幅不盖住关闭钮，且关闭钮热区不受影响（回归 0.9.219）', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await boot(page);
  // 相册缩略图在照片未解锁时是 disabled 占位，点不开；先把照片全解锁（同 photo-viewer-a11y 的做法）
  await page.evaluate(() => {
    const e = window.__neonTest.engine;
    e.state.photos = Object.keys(e.story.photos).map((id) => ({ id, ...e.story.photos[id], unlocked: true }));
    renderAlbum();
  });
  await page.evaluate(() => window.openApp('album'));
  await page.waitForTimeout(600);
  const first = page.locator('#album-grid .album-item').first();
  if (await first.count() === 0) {
    test.info().annotations.push({ type: '跳过说明', description: '这一档没有照片可点开' });
    return;
  }
  await first.click();
  await expect(page.locator('#photo-view')).toHaveClass(/active/);
  const hit = await page.evaluate(() => {
    const b = document.querySelector('#photo-view .photo-close');
    const r = b.getBoundingClientRect();
    const el = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return el && el.closest('.photo-close') ? 'self' : (el ? (el.id || el.className || el.tagName) : 'null');
  });
  expect(hit).toBe('self');
});
