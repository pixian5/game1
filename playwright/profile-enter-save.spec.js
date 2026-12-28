const { test, expect } = require('@playwright/test');

/* ===== v0.9.301：档案编辑弹窗输入框回车等价保存 =====
 * 既有 Esc 已等价取消；本轮补齐对称行为：在姓名/昵称/年龄输入框按 Enter 等价点「保存」，
 * 复用既有 savePlayer() 链路（capturePlayerEditInputs 读全部字段，未改字段保留现值）。
 * 改动落 growth chunk，不占首屏 core。
 */

async function bootZh(page){
  await page.goto('/?debug=1');
  await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine, null, { timeout: 20000 });
  await page.click('#lock-screen');
  await page.evaluate(() => {
    const e = window.__neonTest.engine;
    e.state.day = 12;
    e.state.minute = 20 * 60;
    e.state.appsUnlocked = Object.fromEntries([...document.querySelectorAll('[data-app]')].map(el => [el.dataset.app, true]));
    document.getElementById('notif-stack').innerHTML = '';
    if(typeof muteNotifs === 'function') muteNotifs(0);
  });
  await page.evaluate(() => window.openApp('player'));
  await expect(page.locator('#player-app')).toHaveClass(/active/);
}

async function openEdit(page){
  await page.locator('#player-edit-btn').focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#player-edit-screen')).toHaveClass(/active/);
}

test('档案编辑：姓名框回车保存，弹窗关闭且姓名生效（v0.9.301）', async ({ page }) => {
  await bootZh(page);
  await openEdit(page);

  await page.locator('#pe-name').fill('苏晚');
  await page.locator('#pe-name').focus();
  await page.keyboard.press('Enter');

  await expect(page.locator('#player-edit-screen')).not.toHaveClass(/active/);
  await expect(page.locator('#player-app')).toHaveClass(/active/);
  const saved = await page.evaluate(() => window.__neonTest.engine.state.player);
  expect(saved.name).toBe('苏晚');
});

test('档案编辑：昵称框回车保存，弹窗关闭且昵称生效（v0.9.301）', async ({ page }) => {
  await bootZh(page);
  await openEdit(page);

  await page.locator('#pe-nick').fill('晚晚');
  await page.locator('#pe-nick').focus();
  await page.keyboard.press('Enter');

  await expect(page.locator('#player-edit-screen')).not.toHaveClass(/active/);
  await expect(page.locator('#player-app')).toHaveClass(/active/);
  const saved = await page.evaluate(() => window.__neonTest.engine.state.player);
  expect(saved.nickname).toBe('晚晚');
});
