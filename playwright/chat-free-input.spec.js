const { test, expect } = require('@playwright/test');

/* ===== 自由输入（choice.freeInput）修复回归（v0.9.298）=====
 * 修前：showChatChoice 只在普通选项分支末尾写 bar.hidden=false，
 * freeInput 分支提前 return → #chat-input-bar 一直 hidden，输入框与发送钮都看不见。
 * 本用例钉三件事：
 *   ① 进入带 freeInput 的选择：输入栏可见、选项区隐藏、焦点落在输入框；
 *   ② 输入文字点发送：消息进入会话（from=me）、pendingChoice 清空、输入栏收起；
 *   ③ 命中 keywords：走关键词的 effects（好感 +1）并弹 reply 提示。
 */
test('自由输入：输入栏解锁、发送成消息、关键词命中生效', async ({ page }) => {
  await page.goto('/?debug=1');
  await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine, null, { timeout: 30000 });

  const before = await page.evaluate(() => {
    const e = window.__neonTest.engine;
    const conv = e.state.conversations.susu;
    conv.messages.length = 0;
    conv.pendingChoice = {
      prompt: '自由输入回归用例',
      options: [{ text: '兜底选项' }],
      freeInput: {
        placeholder: '想说什么都行…',
        keywords: [{ words: ['咖啡'], effects: { affection: { luci: 1 } }, reply: '她笑了' }],
        defaultEffect: { affection: { luci: 0 } },
      },
    };
    e.state.appsUnlocked = Object.assign({}, e.state.appsUnlocked, { messages: true });
    openApp('messages');
    openConversation('susu');
    return {
      affectionBefore: (e.state.affection && e.state.affection.luci) || 0,
    };
  });

  await expect(page.locator('#chat-screen')).toHaveClass(/active/);
  await expect(page.locator('#chat-input-bar')).toBeVisible();
  await expect(page.locator('#chat-free-input')).toBeVisible();
  await expect(page.locator('#chat-options')).toBeHidden();
  await expect(page.locator('#chat-free-send')).toBeVisible();
  await expect(page.locator('#chat-free-input-field')).toHaveAttribute('placeholder', '想说什么都行…');

  const focused = await page.evaluate(() => document.activeElement && document.activeElement.id);
  expect(focused, '焦点应落在自由输入框').toBe('chat-free-input-field');

  // 先点发送（内容命中关键词「咖啡」）
  await page.fill('#chat-free-input-field', '来杯咖啡');
  await page.click('#chat-free-send');

  await expect(page.locator('#chat-input-bar')).toBeHidden();

  const after = await page.evaluate(() => {
    const e = window.__neonTest.engine;
    const conv = e.state.conversations.susu;
    const last = conv.messages[conv.messages.length - 1];
    return {
      lastText: last && last.text,
      lastFrom: last && last.from,
      pending: conv.pendingChoice || null,
      affectionAfter: (e.state.affection && e.state.affection.luci) || 0,
    };
  });

  expect(after.lastText).toBe('来杯咖啡');
  expect(after.lastFrom).toBe('me');
  expect(after.pending).toBeNull();
  expect(after.affectionAfter, '关键词 effects 应生效（好感 +1）').toBe(before.affectionBefore + 1);
});