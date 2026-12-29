const { test, expect } = require('@playwright/test');

/* ===== 自由输入（choice.freeInput）回归（v0.9.298 / v0.9.299）=====
 * v0.9.298：修 showChatChoice 只在普通选项分支末尾解锁输入栏，freeInput 分支提前 return 导致
 *           #chat-input-bar 一直 hidden 的潜伏缺陷。
 * v0.9.299：补未命中关键词走 defaultEffect、空内容兜底、发送后不重复派发三条回归；
 *           输入框补移动端 enterkeyhint=send（HTML 属性，不进 core JS 体积）。
 */

async function seedFree(page, freeInput) {
  await page.goto('/?debug=1');
  await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine, null, { timeout: 30000 });
  const before = await page.evaluate((fi) => {
    const e = window.__neonTest.engine;
    const conv = e.state.conversations.susu;
    conv.messages.length = 0;
    conv.pendingChoice = {
      prompt: '自由输入回归用例',
      options: [{ text: '兜底选项' }],
      freeInput: fi,
    };
    e.state.appsUnlocked = Object.assign({}, e.state.appsUnlocked, { messages: true });
    openApp('messages');
    openConversation('susu');
    return { affectionBefore: (e.state.affection && e.state.affection.luci) || 0 };
  }, freeInput);

  await expect(page.locator('#chat-screen')).toHaveClass(/active/);
  await expect(page.locator('#chat-input-bar')).toBeVisible();
  await expect(page.locator('#chat-free-input')).toBeVisible();
  await expect(page.locator('#chat-options')).toBeHidden();
  await expect(page.locator('#chat-free-send')).toBeVisible();
  return before;
}

async function readLast(page) {
  return page.evaluate(() => {
    const e = window.__neonTest.engine;
    const conv = e.state.conversations.susu;
    const last = conv.messages[conv.messages.length - 1];
    return {
      lastText: last && last.text,
      lastFrom: last && last.from,
      pending: conv.pendingChoice || null,
      messageCount: conv.messages.length,
      affection: (e.state.affection && e.state.affection.luci) || 0,
      flag: e.state.flags.free_input_dry || 0,
    };
  });
}

test('自由输入：输入栏解锁、发送成消息、关键词命中生效（v0.9.298）', async ({ page }) => {
  const before = await seedFree(page, {
    placeholder: '想说什么都行…',
    keywords: [{ words: ['咖啡'], effects: { affection: { luci: 1 } }, reply: '她笑了' }],
    defaultEffect: { affection: { luci: 0 } },
  });

  await expect(page.locator('#chat-free-input-field')).toHaveAttribute('placeholder', '想说什么都行…');
  const focused = await page.evaluate(() => document.activeElement && document.activeElement.id);
  expect(focused, '焦点应落在自由输入框').toBe('chat-free-input-field');

  // 移动端键盘回车提示为「发送」
  await expect(page.locator('#chat-free-input-field')).toHaveAttribute('enterkeyhint', 'send');

  await page.fill('#chat-free-input-field', '来杯咖啡');
  await page.click('#chat-free-send');

  await expect(page.locator('#chat-input-bar')).toBeHidden();
  const after = await readLast(page);
  expect(after.lastText).toBe('来杯咖啡');
  expect(after.lastFrom).toBe('me');
  expect(after.pending).toBeNull();
  expect(after.affection, '关键词 effects 应生效（好感 +1）').toBe(before.affectionBefore + 1);
});

test('自由输入：回车等价点「发送」并提交（v0.9.304）', async ({ page }) => {
  const before = await seedFree(page, {
    placeholder: '想说什么都行…',
    keywords: [{ words: ['咖啡'], effects: { affection: { luci: 1 } }, reply: '她笑了' }],
    defaultEffect: { affection: { luci: 0 } },
  });

  await page.fill('#chat-free-input-field', '再来杯咖啡');
  await page.press('#chat-free-input-field', 'Enter');

  await expect(page.locator('#chat-input-bar')).toBeHidden();
  const after = await readLast(page);
  expect(after.lastText).toBe('再来杯咖啡');
  expect(after.lastFrom).toBe('me');
  expect(after.pending).toBeNull();
  expect(after.affection, '回车提交后关键词 effects 应生效（好感 +1）').toBe(before.affectionBefore + 1);
});

test('自由输入：未命中关键词走 defaultEffect，好感不被关键词误加（v0.9.299）', async ({ page }) => {
  const before = await seedFree(page, {
    placeholder: '想说什么都行…',
    keywords: [{ words: ['咖啡'], effects: { affection: { luci: 1 } }, reply: '她笑了' }],
    defaultEffect: { flags: { free_input_dry: 1 } },
  });

  await page.fill('#chat-free-input-field', '今天天气不错');
  await page.click('#chat-free-send');

  const after = await readLast(page);
  expect(after.lastText).toBe('今天天气不错');
  expect(after.flag).toBe(1, '未命中时应套用 defaultEffect');
  expect(after.affection, '关键词未命中，好感不应增加').toBe(before.affectionBefore);
});

test('自由输入：空内容发送兜底为「……」（v0.9.299）', async ({ page }) => {
  await seedFree(page, { placeholder: '想说什么都行…', keywords: [], defaultEffect: {} });
  await page.click('#chat-free-send');

  const after = await readLast(page);
  expect(after.lastText).toBe('……');
  expect(after.lastFrom).toBe('me');
  expect(after.pending).toBeNull();
});

test('自由输入：发送后选择已清，第二次触发不产生第二条消息（v0.9.299）', async ({ page }) => {
  await seedFree(page, { placeholder: '想说什么都行…', keywords: [], defaultEffect: {} });
  await page.fill('#chat-free-input-field', '在吗');
  await page.click('#chat-free-send');

  // 发送后 pendingChoice 已清；守卫会拦住重复派发，会话里只留下一条「我」的消息
  const after = await readLast(page);
  expect(after.messageCount).toBe(1);
  expect(after.lastText).toBe('在吗');
});

test('自由输入：发送后重复回车/重复点按钮不二次派发、effects 不重复叠加（v0.9.305）', async ({ page }) => {
  const before = await seedFree(page, {
    placeholder: 'x',
    keywords: [{ words: ['咖啡'], effects: { affection: { luci: 1 } } }],
    defaultEffect: {},
  });
  await page.fill('#chat-free-input-field', '来杯咖啡');
  await page.press('#chat-free-input-field', 'Enter');
  await page.waitForTimeout(200);

  // 发送后再回车一次；再用程序触发一次发送按钮（绕过失焦/隐藏，逼近极端重复触发）
  await page.keyboard.press('Enter');
  await page.evaluate(() => { const b = document.querySelector('#chat-free-send'); b && b.click(); });
  await page.waitForTimeout(200);

  const after = await readLast(page);
  expect(after.messageCount, '只应留下一条「我」的消息').toBe(1);
  expect(after.lastText).toBe('来杯咖啡');
  expect(after.affection, '好感只应叠加一次').toBe(before.affectionBefore + 1);
});
