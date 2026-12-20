// v0.9.187：锁屏解锁提示改为原生按钮——键盘/读屏也能解锁
// 背景：解锁只有两种路径——点 #lock-screen 任意位置、或在触屏上向上滑；#lock-screen 里只有「存档管理」
//       这类内嵌按钮可被 Tab 聚焦，键盘用户没有任何「解锁」入口（读屏也听不到可操作项）。
// 修法：index.html 把 .lock-hint 由 div 改成 <button type="button" id="lock-hint">（文本与 i18n key 不变），
//       点击本来就会冒泡到 #lock-screen 的 unlock()；style.css 清掉 UA 外观（透明底、无边框、继承字体），
//       视觉仍是那行会上下浮动的小字。
const { test, expect } = require('@playwright/test');

test('锁屏解锁提示是可聚焦按钮，键盘 Enter 解锁并聚焦首个 App 图标（v0.9.187）', async ({ page }) => {
  await page.goto('/?debug=1');
  await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine, null, { timeout: 20000 });
  await page.evaluate(() => { try { localStorage.clear(); } catch (_) {} });
  await expect(page.locator('#lock-screen')).toHaveClass(/active/);

  const hint = page.locator('#lock-hint');
  await expect(hint).toHaveJSProperty('tagName', 'BUTTON');
  await expect(hint).toHaveAttribute('type', 'button');
  // 可访问名称就是可见文案（中文），视觉上仍是原来那行小字（无边框、透明底）
  await expect(page.getByRole('button', { name: '向上滑动解锁', exact: true })).toHaveCount(1);
  const look = await hint.evaluate(el => {
    const s = getComputedStyle(el);
    return { border: s.borderTopWidth, bg: s.backgroundColor, font: s.fontFamily === getComputedStyle(document.body).fontFamily };
  });
  expect(look).toEqual({ border: '0px', bg: 'rgba(0, 0, 0, 0)', font: true });

  // v0.9.189：锁屏本身是带名字的区域、操作区是带名字的分组——读屏能先说「锁屏」，再按组听两个操作
  await expect(page.getByRole('region', { name: '锁屏', exact: true })).toHaveCount(1);
  await expect(page.getByRole('group', { name: '锁屏操作', exact: true })).toHaveCount(1);

  // 英文模式：按钮/区域/分组名称同样可被角色查询到（要在解锁前查——解锁后锁屏隐藏，元素会离开可访问性树）
  await page.evaluate(async () => { await window.I18N.setLang('en-US'); });
  await expect(page.getByRole('button', { name: 'Swipe up to unlock', exact: true })).toHaveCount(1);
  await expect(page.getByRole('region', { name: 'Lock Screen', exact: true })).toHaveCount(1);
  await expect(page.getByRole('group', { name: 'Lock screen actions', exact: true })).toHaveCount(1);
  await page.evaluate(async () => { await window.I18N.setLang('zh-CN'); });
  await expect(hint).toHaveText('向上滑动解锁');

  // 键盘解锁：聚焦后按 Enter 进入主屏，焦点交给首个 App 图标（0.9.183 的焦点策略）
  await hint.focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#home-screen')).toHaveClass(/active/);
  const focus = await page.evaluate(() => {
    const ae = document.activeElement;
    return { tag: ae && ae.tagName, app: ae && ae.dataset ? ae.dataset.app || null : null };
  });
  expect(focus).toEqual({ tag: 'BUTTON', app: 'messages' });
});
