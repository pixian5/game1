const {test, expect} = require('@playwright/test');

// v0.9.165：倒计时秒数是否「真的看得见」。旧实现里 .chat-timeout-text 绝对定位在 top:-16px，
// 而父级 .chat-timeout-bar 只有 3px 高且 overflow:hidden——文字框整体落在裁切区外，
// textContent 读得到数字、屏幕上却只有一根 3px 进度条。这里量盒子：非零、在视口内、不被任何祖先裁切。
function timeoutTextVisibility(page){
  return page.evaluate(() => {
    const txt = document.getElementById('chat-timeout-text');
    const bar = document.getElementById('chat-timeout-bar');
    const t = txt.getBoundingClientRect();
    const b = bar.getBoundingClientRect();
    let clippedBy = '';
    for(let el = txt.parentElement; el && el !== document.documentElement; el = el.parentElement){
      const st = getComputedStyle(el);
      if(st.overflowX === 'visible' && st.overflowY === 'visible') continue;
      const a = el.getBoundingClientRect();
      if(t.left < a.left - 0.5 || t.right > a.right + 0.5 || t.top < a.top - 0.5 || t.bottom > a.bottom + 0.5){
        clippedBy = el.id || String(el.className) || el.tagName;
        break;
      }
    }
    return {
      text: txt.textContent, w: t.width, h: t.height,
      insideBar: t.top >= b.top - 0.5 && t.bottom <= b.bottom + 0.5 && t.left >= b.left - 0.5 && t.right <= b.right + 0.5,
      inViewport: t.top >= 0 && t.left >= 0 && t.bottom <= window.innerHeight + 0.5 && t.right <= window.innerWidth + 0.5,
      clippedBy, barHeight: b.height,
    };
  });
}

test('限时回复切换会话不重置（v0.8.1）', async ({page}) => {
  await page.goto('/');
  await page.locator('#lock-screen').click();
  await page.evaluate(() => {
    const e = window.__neonTest.engine;
    e.state.conversations.shenyan.pendingChoice = {
      prompt: '限时测试',
      timeout: 8,
      options: [{text: '选项 A'}, {text: '选项 B'}],
      dueAt: Date.now() + 8000,
    };
    openConversation('shenyan');
  });
  await page.waitForTimeout(900);
  const first = await page.evaluate(() => parseInt(document.getElementById('chat-timeout-text').textContent, 10));

  await page.evaluate(() => openConversation('susu'));
  await page.waitForTimeout(1600);
  await page.evaluate(() => openConversation('shenyan'));
  await page.waitForTimeout(800);
  const second = await page.evaluate(() => parseInt(document.getElementById('chat-timeout-text').textContent, 10));

  expect(Number.isFinite(first)).toBe(true);
  expect(second).toBeLessThan(first);

  // v0.9.165：数字不光要写进 DOM，还得真的画在屏幕上
  const vis = await timeoutTextVisibility(page);
  expect(vis.text).toMatch(/^\d+s$/);
  expect(vis.w, '倒计时文字宽度为 0').toBeGreaterThan(0);
  expect(vis.h, '倒计时文字高度为 0').toBeGreaterThan(0);
  expect(vis.clippedBy, `倒计时文字被祖先 overflow 裁掉（${vis.clippedBy}）`).toBe('');
  expect(vis.insideBar, '倒计时文字没落在倒计时条这一行内').toBe(true);
  expect(vis.inViewport, '倒计时文字跑出视口').toBe(true);

  await page.waitForTimeout(7000);
  const pending = await page.evaluate(() => !!window.__neonTest.engine.state.conversations.shenyan.pendingChoice);
  expect(pending).toBe(false);
});