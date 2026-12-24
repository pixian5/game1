const { test, expect } = require('@playwright/test');

/* 聊天重绘不得拽走正在翻旧消息的玩家（v0.9.280）
 *
 * 修前：`renderChatBody` / `renderGroupChatBody` 末尾无条件 `scrollTop = scrollHeight`，
 * 而「新消息到达」走的正是这条全量重绘路径（`conversationUpdate` / `groupUpdate`）。
 * 于是玩家用手指翻到中间读旧消息，一来新消息就被弹回底部。
 *
 * 为什么一直没被发现：v0.9.164 的「贴底才跟随」只接在 `appendMessage` 增量追加路径上，
 * 既有用例也只断言了增量路径 —— 判据没覆盖真实到达路径。
 *
 * 本用例全部走**真实到达路径**（引擎 push + emit conversationUpdate/groupUpdate），
 * 且先用 wheel/touchmove 模拟真实手指上翻（否则 stick 仍为 true，测的是另一回事）。
 *
 * 三支：单聊翻旧消息不拽 / 单聊贴底仍跟到最新 / 群聊翻旧消息不拽。
 */

async function boot(page) {
  await page.goto('/?debug=1', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine, null, { timeout: 30000 });
  await page.evaluate(() => { try { localStorage.clear(); } catch (_) {} });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine, null, { timeout: 30000 });
  await page.waitForTimeout(400);
  await page.click('#lock-screen');
  await page.waitForTimeout(4500);
}

/** 把会话/群填到足够高，并进入聊天屏 */
async function openFilledSolo(page, n = 45) {
  return page.evaluate(async (count) => {
    const e = window.__neonTest.engine;
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const cid = 'susu';
    const conv = e.state.conversations[cid];
    for (let i = 0; i < count; i++) {
      conv.messages.push({ from: i % 2 ? cid : 'me', text: '填充消息 ' + i + '：把单聊撑出可滚动区域。', time: e.getTime().time, day: e.state.day, ts: Date.now() + i });
    }
    e.state.appsUnlocked = Object.assign({}, e.state.appsUnlocked, { messages: true });
    e.emit('stateChange', e.state);
    const icon = document.querySelector('[data-app="messages"]');
    if (icon) { icon.scrollIntoView({ block: 'center' }); icon.click(); }
    await sleep(600);
    const row = document.querySelector('[data-conv="' + cid + '"]');
    if (row) row.click();
    await sleep(900);
    const body = document.getElementById('chat-body');
    return { scrollable: body.scrollHeight > body.clientHeight + 20 };
  }, n);
}

test('单聊：新消息真实到达时，正在翻旧消息的玩家不被拽回底部', async ({ page }) => {
  await boot(page);
  const info = await openFilledSolo(page);
  expect(info.scrollable, '单聊没有被撑出可滚动高度，测不了滚动位置').toBe(true);

  const r = await page.evaluate(async () => {
    const e = window.__neonTest.engine;
    const body = document.getElementById('chat-body');
    // 真实手指上翻（解除 stick）
    body.dispatchEvent(new WheelEvent('wheel', { deltaY: -240 }));
    // Firefox project 里 TouchEvent 根本不存在（Playwright 桌面 Firefox 未开触屏），
    // 直接 new 会抛 ReferenceError 把用例红掉——那不是产品问题。有就发，没有就只靠 wheel。
    if (typeof TouchEvent !== 'undefined') body.dispatchEvent(new TouchEvent('touchmove', { bubbles: true }));
    body.scrollTop = 1000;
    await new Promise((r) => setTimeout(r, 200));
    const before = body.scrollTop;
    // 真实到达路径：引擎 push + emit conversationUpdate（内部 → renderChatBody 全量重绘）
    const conv = e.state.conversations['susu'];
    conv.messages.push({ from: 'susu', text: '（测试）你翻上面的时候我发了一条。', time: e.getTime().time, day: e.state.day, ts: Date.now() });
    conv.unread++;
    e.emit('conversationUpdate', { id: 'susu', conv });
    await new Promise((r) => setTimeout(r, 500));
    return { before, after: body.scrollTop, max: body.scrollHeight - body.clientHeight };
  });
  expect(r.before).toBeGreaterThan(200);
  expect(Math.abs(r.after - r.before), `翻旧消息时被拽走了（${r.before} → ${r.after}）`).toBeLessThan(40);
  expect(r.after).toBeLessThan(r.max - 100);   // 不在底部
});

test('单聊：玩家贴着底部时，新消息仍跟到最新（别把跟随也修坏）', async ({ page }) => {
  await boot(page);
  await openFilledSolo(page);
  const r = await page.evaluate(async () => {
    const e = window.__neonTest.engine;
    const body = document.getElementById('chat-body');
    body.dispatchEvent(new WheelEvent('wheel', { deltaY: 240 }));   // 往下滚 = 贴底意图
    body.scrollTop = body.scrollHeight;
    await new Promise((r) => setTimeout(r, 200));
    const before = body.scrollTop;
    const conv = e.state.conversations['susu'];
    conv.messages.push({ from: 'susu', text: '（测试）贴底时来的新消息应该看得到。', time: e.getTime().time, day: e.state.day, ts: Date.now() });
    e.emit('conversationUpdate', { id: 'susu', conv });
    await new Promise((r) => setTimeout(r, 500));
    const max = body.scrollHeight - body.clientHeight;
    return { before, after: body.scrollTop, max };
  });
  expect(r.after).toBeGreaterThanOrEqual(r.max - 8);   // 仍在底部
});

test('群聊：新群消息真实到达时，正在翻旧消息的玩家不被拽回底部', async ({ page }) => {
  await boot(page);
  // 群在 day2 才建立，先推进几天（否则 group_neon 还不存在）
  await page.evaluate(async () => {
    const e = window.__neonTest.engine;
    for (let i = 0; i < 4; i++) { e.advanceToNextDay(12); await new Promise((r) => setTimeout(r, 250)); }
    await new Promise((r) => setTimeout(r, 600));
  });
  const ok = await page.evaluate(async () => {
    const e = window.__neonTest.engine;
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const g = e.state.groups['group_neon'];
    if (!g) return false;
    for (let i = 0; i < 30; i++) {
      g.messages.push({ from: 'susu', text: '测试群消息 ' + i + '：把群聊撑出可滚动区域，确保能滚起来。', time: e.getTime().time, day: e.state.day, ts: Date.now() + i });
    }
    e.state.appsUnlocked = Object.assign({}, e.state.appsUnlocked, { groups: true });
    e.emit('stateChange', e.state);
    const icon = document.querySelector('[data-app="groups"]');
    if (icon) { icon.scrollIntoView({ block: 'center' }); icon.click(); }
    await sleep(600);
    const row = document.querySelector('[data-group]');
    if (row) row.click();
    await sleep(900);
    return document.getElementById('group-chat-body').scrollHeight > document.getElementById('group-chat-body').clientHeight + 20;
  });
  expect(ok, '群聊没被撑出可滚动高度或群不存在').toBe(true);

  const r = await page.evaluate(async () => {
    const e = window.__neonTest.engine;
    const body = document.getElementById('group-chat-body');
    body.dispatchEvent(new WheelEvent('wheel', { deltaY: -240 }));
    // Firefox project 里 TouchEvent 根本不存在（Playwright 桌面 Firefox 未开触屏），
    // 直接 new 会抛 ReferenceError 把用例红掉——那不是产品问题。有就发，没有就只靠 wheel。
    if (typeof TouchEvent !== 'undefined') body.dispatchEvent(new TouchEvent('touchmove', { bubbles: true }));
    body.scrollTop = 0;
    await new Promise((r) => setTimeout(r, 250));
    const before = body.scrollTop;
    const g = e.state.groups['group_neon'];
    g.messages.push({ from: 'luci', text: '（测试）群里的新消息。', time: e.getTime().time, day: e.state.day, ts: Date.now() });
    g.unread++;
    e.emit('groupUpdate', { id: 'group_neon', group: g });
    await new Promise((r) => setTimeout(r, 500));
    return { before, after: body.scrollTop, max: body.scrollHeight - body.clientHeight };
  });
  expect(r.before).toBe(0);
  expect(r.after, `群聊翻旧消息时被拽到底（0 → ${r.after}，底部 ${r.max}）`).toBeLessThan(40);
});
