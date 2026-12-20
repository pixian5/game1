// v0.9.185：主屏补读屏标题——#home-title 为 sr-only h1，读屏可按标题回到「主屏幕」，可见焦点策略不变
// 背景：主屏是唯一既无标题也无 role=heading 的屏（聊天屏已在 0.9.184 补齐），读屏按标题跳转时回不到主屏；
//       但主屏首焦点必须是首个 App 图标（screen-focus-a11y 已断言），所以标题只能 sr-only 且不参与聚焦。
// 修法：index.html 在 #home-screen 顶部加 `<h1 class="sr-only" id="home-title" data-i18n="主屏幕">`；
//       ui/00_shell.js focusNewScreen 选标题时跳过 `.sr-only`（它靠 1px 剪裁隐藏，offsetParent 仍非空）。
const { test, expect } = require('@playwright/test');

async function boot(page){
  await page.goto('/?debug=1');
  await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine, null, { timeout: 20000 });
  await page.locator('#lock-screen').click();
  await expect(page.locator('#home-screen')).toHaveClass(/active/);
}

test('主屏标题为仅读屏可见的 heading level 1，解锁后焦点仍是首个 App 图标（v0.9.185）', async ({ page }) => {
  await boot(page);

  const title = page.locator('#home-title');
  await expect(title).toHaveAttribute('class', /sr-only/);
  await expect(page.getByRole('heading', { level: 1, name: '主屏幕', exact: true })).toHaveCount(1);

  // 视觉上不可见：1px 剪裁，不占布局、不抢焦点
  const box = await title.boundingBox();
  expect(box === null || box.width <= 2).toBe(true);

  // 焦点策略不变：解锁后焦点仍在首个 App 图标，不在主屏标题上
  const focus = await page.evaluate(() => {
    const ae = document.activeElement;
    return { tag: ae && ae.tagName, app: ae && ae.dataset ? ae.dataset.app || null : null, id: ae && ae.id };
  });
  expect(focus).toEqual({ tag: 'BUTTON', app: 'messages', id: '' });

  // 英文模式：标题文本随之变 Home（读屏名与本屏语言一致）
  await page.evaluate(async () => { await window.I18N.setLang('en-US'); });
  await expect(title).toHaveText('Home');
  await expect(page.getByRole('heading', { level: 1, name: 'Home', exact: true })).toHaveCount(1);
});
