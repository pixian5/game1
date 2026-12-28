const { test, expect } = require('@playwright/test');

/* ===== v0.9.302：心情日记输入框与引擎上限对齐 =====
 * 引擎 addDiary 把正文截到 500 字（engine_content.js）；本轮 textarea 补 maxlength=500 与
 * enterkeyhint="enter"（多行：回车插入换行，不提交）。守卫：长度上限与多行回车约定不被回退。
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
  await page.evaluate(() => window.openApp('mood'));
  await expect(page.locator('#mood-app')).toHaveClass(/active/);
}

test('日记输入框：maxlength=500、enterkeyhint=enter，回车插入换行不提交（v0.9.302）', async ({ page }) => {
  await bootZh(page);
  const field = page.locator('#mood-diary-text');
  await expect(field).toHaveAttribute('maxlength', '500');
  await expect(field).toHaveAttribute('enterkeyhint', 'enter');

  // 输入 501 个字符，textarea 上限截断到 500
  await field.fill('字'.repeat(501));
  const len = await field.evaluate(el => el.value.length);
  expect(len).toBe(500);

  // 回车应插入换行，而不是触发保存提交（用短文本，避免顶满 500 后换行无处插入）
  await field.fill('你好');
  const diaryBefore = await page.evaluate(() => window.__neonTest.engine.state.diary.length);
  await field.focus();
  await page.keyboard.press('Enter');
  const afterEnter = await field.evaluate(el => el.value);
  expect(afterEnter.includes('\n')).toBe(true);
  const diaryAfter = await page.evaluate(() => window.__neonTest.engine.state.diary.length);
  expect(diaryAfter).toBe(diaryBefore);
});
