// v0.9.194：来电（call）是唯一「不靠 restorePendingUi 恢复」的待处理交互——
// 引擎把待拨电话存在 state.pendingCalls（engine.js:791 _queueCall + _schedulePendingCall 的 dueAt 定时器），
// 读档时 engine_save.js:524 只把定时器重新挂上，响铃时自己 triggerCall。0.9.191 已确认
// 「往 pendingInteractions 写 call」在 reload 后会被清空，那是错路。这里钉住真实路径：
//   1. 到期时间在未来的来电，刷新后仍会按时响铃并接管界面（锁屏让位、焦点在来电屏内）；
//   2. 到期时间还远的来电，刷新后不会提前响（锁屏保持不动）。
const { test, expect } = require('@playwright/test');

async function seedCall(page, delayMs) {
  await page.goto('/');
  return page.evaluate((delay) => {
    const e = window.__neonTest.engine;
    const entry = Object.entries(e.story.events).find(([, evt]) => evt.type === 'call');
    if (!entry) return null;
    e.state.pendingCalls.push({ id: 'call:probe', eventId: entry[0], dueAt: Date.now() + delay });
    e.save('slot1');
    return entry[0];
  }, delayMs);
}

test('待拨电话跨存档往返存活：到期后仍响铃并接管界面，焦点进来电屏', async ({ page }) => {
  const evtId = await seedCall(page, 3000);
  expect(evtId, '故事表里应有 call 类事件').toBeTruthy();

  await page.reload();
  await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine, null, { timeout: 20000 });
  await expect(page.locator('#incoming-call')).toHaveClass(/active/, { timeout: 15000 });
  await expect(page.locator('#lock-screen')).not.toHaveClass(/active/);
  const focus = await page.evaluate(() => {
    const ae = document.activeElement;
    const screen = document.getElementById('incoming-call');
    return { onBody: ae === document.body, inside: !!screen && screen.contains(ae), tag: ae && ae.tagName };
  });
  expect(focus.onBody, JSON.stringify(focus)).toBe(false);
  expect(focus.inside, JSON.stringify(focus)).toBe(true);
});

test('到期时间还远的来电不会提前响，锁屏保持不动', async ({ page }) => {
  const evtId = await seedCall(page, 600000);
  expect(evtId, '故事表里应有 call 类事件').toBeTruthy();

  await page.reload();
  await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine, null, { timeout: 20000 });
  await page.waitForTimeout(4000);
  await expect(page.locator('#incoming-call')).not.toHaveClass(/active/);
  await expect(page.locator('#lock-screen')).toHaveClass(/active/);
});
