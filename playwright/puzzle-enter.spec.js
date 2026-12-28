const { test, expect } = require('@playwright/test');

/* ===== 谜题答案输入框回车提交回归（v0.9.300）=====
 * growth chunk 内改动，不占首屏 core 体积；回车等价点「提交」按钮。
 */

async function seedPuzzle(page, puzzleId){
  await page.goto('/?debug=1');
  await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine, null, { timeout: 30000 });
  await page.evaluate((pid) => {
    const e = window.__neonTest.engine;
    e.state.day = 6; // 线索本 day>=5 解锁
    openApp('puzzles');
    openPuzzleDetail(pid);
  }, puzzleId);
  await expect(page.locator('#puzzle-detail-screen')).toHaveClass(/active/);
  await expect(page.locator('#puzzle-answer-input')).toBeVisible();
}

async function readProgress(page, puzzleId){
  return page.evaluate((pid) => {
    const p = window.__neonTest.engine.state.puzzleProgress[pid] || {};
    return { solved: !!p.solved, attemptCount: p.attemptCount || 0 };
  }, puzzleId);
}

test('谜题：回车提交错误答案，计入尝试次数且未解开（v0.9.300）', async ({ page }) => {
  const pid = 'puzzle_shenyan_office';
  await seedPuzzle(page, pid);

  await page.fill('#puzzle-answer-input', '0000');
  await page.press('#puzzle-answer-input', 'Enter');

  const after = await readProgress(page, pid);
  expect(after.attemptCount).toBe(1);
  expect(after.solved).toBe(false);
  await expect(page.locator('#puzzle-detail-content .pd-result.fail')).toBeVisible();
});

test('谜题：回车提交正确答案，谜题解开并显示成功结果（v0.9.300）', async ({ page }) => {
  const pid = 'puzzle_shenyan_office';
  await seedPuzzle(page, pid);
  const answer = await page.evaluate(
    (p) => window.__neonTest.engine.story.puzzles[p].answer, pid
  );

  await page.fill('#puzzle-answer-input', answer);
  await page.press('#puzzle-answer-input', 'Enter');

  const after = await readProgress(page, pid);
  expect(after.solved).toBe(true);
  await expect(page.locator('#puzzle-detail-content .pd-result.success')).toBeVisible();
});
