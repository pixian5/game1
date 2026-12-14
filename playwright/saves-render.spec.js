const { test, expect } = require('@playwright/test');

// v0.9.159：存档页「内容没变就不重建 DOM」的保护回归。
// 背景：自动存档每轮都会发 gameSaved，旧实现无条件重写 #saves-content，
// 玩家指尖下的「读取」按钮被换成新节点，点击会落空（0.9.158 全量回归里偶发过一次）。
// 这里同时验证反向条件：内容真的变了（删除槽位）必须重排，不能因为跳过逻辑停在旧画面。
test('内容未变时重复渲染保留原按钮节点，内容变化才重排', async ({ page }) => {
  await page.goto('/');
  await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine, null, { timeout: 20000 });

  // 先落一份手动档，保证 slot1 有「读取」按钮。
  const saved = await page.evaluate(() => {
    const e = window.__neonTest.engine;
    e.newGame();
    return e.save('slot1', { manual: true });
  });
  expect(saved).toBe(true);

  await page.locator('#lock-screen').click();
  await expect(page.locator('#home-screen')).toHaveClass(/active/);
  await page.evaluate(() => window.openApp('saves'));
  await expect(page.locator('#saves-app')).toHaveClass(/active/);

  const loadSel = '[data-save-action="load"][data-slot="slot1"]';
  const writeSel = '[data-save-action="write"][data-slot="slot1"]';
  await expect(page.locator(loadSel)).toBeVisible();

  // 打标记后连渲染三次：节点必须还是同一个对象，标记还在。
  const kept = await page.evaluate(({ loadSel, writeSel }) => {
    const loadBtn = document.querySelector(loadSel);
    const writeBtn = document.querySelector(writeSel);
    loadBtn.__renderMark = 'keep';
    writeBtn.__renderMark = 'keep';
    renderSaves();
    renderSaves();
    renderSaves();
    return {
      sameLoad: document.querySelector(loadSel) === loadBtn,
      sameWrite: document.querySelector(writeSel) === writeBtn,
      markLoad: document.querySelector(loadSel).__renderMark || null,
      markWrite: document.querySelector(writeSel).__renderMark || null,
    };
  }, { loadSel, writeSel });
  expect(kept.sameLoad).toBe(true);
  expect(kept.sameWrite).toBe(true);
  expect(kept.markLoad).toBe('keep');
  expect(kept.markWrite).toBe('keep');

  // 删掉槽位：内容变了，必须重排——读档按钮消失，写入按钮换成不带标记的新节点。
  const rerendered = await page.evaluate(({ loadSel, writeSel }) => {
    window.__neonTest.engine.deleteSave('slot1');
    renderSaves();
    const writeBtn = document.querySelector(writeSel);
    return {
      hasLoad: !!document.querySelector(loadSel),
      writeMark: writeBtn ? writeBtn.__renderMark || null : 'missing',
      writeText: writeBtn ? writeBtn.textContent.trim() : '',
    };
  }, { loadSel, writeSel });
  expect(rerendered.hasLoad).toBe(false);
  expect(rerendered.writeMark).toBe(null);
  expect(rerendered.writeText).toBe('写入');
  await expect(page.locator(loadSel)).toHaveCount(0);
});