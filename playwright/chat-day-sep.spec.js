// v0.9.209：跨天会话的日期分隔。
// 背景：气泡只渲染 HH:MM，没有日期；一局跨 15 天，同一会话里昨天 13:30 后面接今天 08:00，
// 玩家看到的是「时间倒流」。修法＝消息带 day 字段 + 渲染时按天插 .msg-day-sep。
// 本用例钉三件事：跨天要插分隔、同一天不插、旧档缺 day 不画「第 0 天」。
const { test, expect } = require('@playwright/test');

test('聊天页跨天插日期分隔，同一天不插，旧档缺 day 不画第 0 天', async ({ page }) => {
  await page.goto('/');
  await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine, null, { timeout: 20000 });

  const seeded = await page.evaluate(() => {
    const e = window.__neonTest.engine;
    const conv = e.state.conversations.susu;
    conv.messages.length = 0;
    // 第 2 天两条（同天，不插），第 3 天一条（插一条），再一条旧档消息（缺 day，沿用前一天 → 不插）
    conv.messages.push({ from: 'susu', text: '第二天早', time: '08:00', day: 2 });
    conv.messages.push({ from: 'me', text: '第二天午', time: '13:30', day: 2 });
    conv.messages.push({ from: 'susu', text: '第三天早', time: '08:00', day: 3 });
    conv.messages.push({ from: 'susu', text: '旧档消息', time: '09:00' });
    // 补发/回填：日期比前一条更早，不许画「第 2 天」这种倒退分隔
    conv.messages.push({ from: 'susu', text: '回填消息', time: '21:00', day: 2 });
    conv.unread = 0;
    return conv.messages.length;
  });
  expect(seeded).toBe(5);

  await page.evaluate(() => { openApp('messages'); openConversation('susu'); });
  await expect(page.locator('#chat-screen')).toHaveClass(/active/);

  const seps = page.locator('#chat-body .msg-day-sep');
  await expect(seps).toHaveCount(1);
  await expect(seps).toHaveText(['第 3 天']);

  // 分隔必须落在「第二天午」与「第三天早」之间，而不是插在气泡列表首尾
  const order = await page.evaluate(() => {
    return [...document.querySelectorAll('#chat-body > *')].map((el) => (
      el.classList.contains('msg-day-sep') ? 'SEP:' + el.textContent : (el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 8)
    ));
  });
  // 气泡里还带时间文本，所以按「分隔夹在第二天午与第三天早之间」判位置
  const flat = order.join('|');
  const iPrev = flat.indexOf('第二天午');
  const iSep = flat.indexOf('SEP:第 3 天');
  const iNext = flat.indexOf('第三天早');
  expect(iPrev).toBeGreaterThanOrEqual(0);
  expect(iSep).toBeGreaterThan(iPrev);
  expect(iNext).toBeGreaterThan(iSep);
  expect(flat).not.toContain('第 0 天');
});

test('群聊跨天同样插日期分隔', async ({ page }) => {
  await page.goto('/');
  await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine, null, { timeout: 20000 });

  const seeded = await page.evaluate(() => {
    const e = window.__neonTest.engine;
    // 新档没有群：直接造一个只用于渲染的最小群（渲染只读 name/members/messages/typing）
    const gid = Object.keys(e.state.groups || {})[0] || 'g_day_sep_probe';
    e.state.groups[gid] = { name: '测试群', members: ['me', 'susu'], messages: [], unread: 0, typing: false };
    const g = e.state.groups[gid];
    const member = (g.members || []).find((m) => m !== 'me') || 'susu';
    g.messages.length = 0;
    g.messages.push({ from: member, text: '昨晚那句', time: '22:10', day: 4 });
    g.messages.push({ from: member, text: '今天这句', time: '08:05', day: 5 });
    g.unread = 0;
    return gid;
  });
  expect(seeded).toBeTruthy();

  await page.evaluate((gid) => { openGroupChat(gid); }, seeded);
  const seps = page.locator('#group-chat-body .msg-day-sep');
  await expect(seps).toHaveCount(1);
  await expect(seps).toHaveText(['第 5 天']);
});
