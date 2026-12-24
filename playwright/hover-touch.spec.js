const { test, expect } = require('@playwright/test');

/* ===== 触摸设备不该吃到鼠标 hover 样式（v0.9.264）=====
 * 0.9.263 之前 style.css 里 12 处 :hover 全裸写在全局，没有任何 @media (hover:hover) 门。
 * 触摸屏点一下就进 :hover，而且**点了不退**（iOS Safari 尤其明显，直到点别处才清）。
 * 真实后果：主题页点选壁纸后那张卡一直保持 scale(1.02)（像"选中放大"）；
 * 心情 / 观赏策略 / 图标主题 / 主角视角 / 梦魇选项点完后整块保持高亮底色，
 * 玩家会误以为它还处于悬停或选中态。
 *
 * 判据怎么定：不依赖"浏览器在 tap 后会不会自己清 hover"（Chromium 会清、iOS Safari 不会，
 * 所以 tap 测不出真机行为）。改成直接按设备能力测：hover:none 的上下文里显式发 mousemove，
 * 悬停样式也必须不生效——这正是 @media (hover:hover) 门要保证的事。
 * 静态口径另有一条更严的：check_ui.js 3.56 段（剥掉 media 块后 CSS 里不准再剩 :hover）。
 */

/* 主题 App 的解锁条件是「解锁主题 ≥ 2 套」（ui/24_app_unlock.js），不是直接写 appsUnlocked；
 * window.openApp 外面还套了一层解锁拦截（未解锁只 toast 不切屏），所以必须走真实条件 + 点 dock 图标。 */
async function bootThemes(page){
  await page.goto('/?debug=1');
  await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine, null, { timeout: 20000 });
  await page.click('#lock-screen');
  await page.evaluate(async () => {
    const sleep = ms => new Promise(r => setTimeout(r, ms));
    const e = window.__neonTest.engine;
    e.state.day = 12;
    e.state.minute = 20 * 60;
    const themeIds = Object.keys(e.story.themes || {});
    e.state.unlockedThemes = { ...(e.state.unlockedThemes || {}) };
    if(themeIds[1]) e.state.unlockedThemes[themeIds[1]] = true;
    e.emit('stateChange', e.state);
    await sleep(200);
  });
  const icon = page.locator('[data-app="themes"]');
  await expect(icon).toBeVisible({ timeout: 10000 });
  await icon.click();
  await expect(page.locator('#themes-app')).toHaveClass(/active/, { timeout: 10000 });
  await expect(page.locator('#themes-content .theme-card').first()).toBeVisible({ timeout: 10000 });
}

const scaleOf = t => {
  if(!t || t === 'none') return 1;
  const m = t.match(/matrix\(([^)]+)\)/);
  return m ? parseFloat(m[1].split(',')[0]) : 1;
};

test.describe('桌面（鼠标）：hover 仍生效', () => {
  test('主题卡悬停放大到 1.02', async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium', '触摸判定只在 chromium 上下文有意义');
    await bootThemes(page);
    const card = page.locator('#themes-content .theme-card').first();
    await card.hover();
    await page.waitForTimeout(350); // transition:all 0.2s 要跑完
    const transform = await card.evaluate(el => getComputedStyle(el).transform);
    expect(scaleOf(transform), '鼠标悬停必须仍放大（别把桌面效果一起关掉）').toBeCloseTo(1.02, 2);
  });
});

/* hasTouch + isMobile：让 (hover:hover) 不匹配，模拟真机触摸屏 */
test.describe('触摸屏（hover:none）：悬停样式不生效', () => {
  test.use({ hasTouch: true, isMobile: true });

  test('前置：触摸上下文里 (hover:hover) 必须是 false', async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium', 'isMobile 在 firefox 不支持');
    await bootThemes(page);
    const hoverable = await page.evaluate(() => matchMedia('(hover: hover)').matches);
    expect(hoverable, '触摸上下文没关掉 (hover:hover)，后面两条会测不到东西').toBe(false);
  });

  test('主题卡即便收到 mousemove 也不放大', async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium', 'isMobile 在 firefox 不支持');
    await bootThemes(page);
    const card = page.locator('#themes-content .theme-card').first();
    await card.hover();
    await page.waitForTimeout(350);
    const transform = await card.evaluate(el => getComputedStyle(el).transform);
    expect(scaleOf(transform), `触摸设备收到 mousemove 也不该放大：实际 transform=${transform}`).toBe(1);
  });

  test('心情选项即便收到 mousemove 也保持基础底色', async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium', 'isMobile 在 firefox 不支持');
    await page.goto('/?debug=1');
    await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine, null, { timeout: 20000 });
    await page.click('#lock-screen');
    await page.evaluate(async () => {
      const sleep = ms => new Promise(r => setTimeout(r, ms));
      const e = window.__neonTest.engine;
      e.state.day = 12;
      e.emit('stateChange', e.state);
      await sleep(200);
    });
    await page.locator('[data-app="mood"]').click();
    await expect(page.locator('.mood-opt').first()).toBeVisible({ timeout: 10000 });
    const opt = page.locator('.mood-opt').first();
    const before = await opt.evaluate(el => getComputedStyle(el).backgroundColor);
    await opt.hover();
    await page.waitForTimeout(320);
    const after = await opt.evaluate(el => getComputedStyle(el).backgroundColor);
    // .mood-opt 的 hover 是 rgba(255,255,255,0.08)，基础是 rgba(255,255,255,0.04)
    expect(after, `触摸设备不该吃到 hover 底色：before ${before} / after ${after}`).toBe(before);
  });
});
