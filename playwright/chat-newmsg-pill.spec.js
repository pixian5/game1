const { test, expect } = require('@playwright/test');

/* 会话内「有新消息 ↓」胶囊（v0.9.281）
 *
 * 背景：v0.9.280 修好「上翻读旧消息不被拽回底部」之后，另一半缺口暴露出来——
 * 玩家停在会话里上翻期间到达的新消息完全没有提示（只有列表页未读角标），等于看不见。
 *
 * 判据要求（本轮教训：判据必须打在**真实到达路径**上）：
 *   - 新消息一律走引擎 push + emit conversationUpdate/groupUpdate（→ 全量重绘），
 *     不用任何内部辅助函数直接改 DOM；
 *   - 先 dispatch wheel/touchmove 模拟真实手指上翻（否则 stick 仍为 true，测的是另一回事）；
 *   - 胶囊计数语义是「离开底部之后到达的条数」，不是会话未读总数。
 *
 * 四支：单聊胶囊出现且计数随新消息累加 / 点胶囊回底并收起（之后贴底新消息再出现时不再弹）/
 *       群聊同款 / 320×568 + 200% 字号下胶囊 44 高、在屏内、不被选项栏盖住。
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

/** 撑高单聊并进入聊天屏 */
async function openFilledSolo(page, n = 45) {
  const r = await page.evaluate(async (count) => {
    const e = window.__neonTest.engine;
    const sleep = (ms) => new Promise((res) => setTimeout(res, ms));
    const conv = e.state.conversations['susu'];
    for (let i = 0; i < count; i++) {
      conv.messages.push({ from: i % 2 ? 'susu' : 'me', text: '填充消息 ' + i + '：把单聊撑出可滚动区域，确保能滚起来。', time: e.getTime().time, day: e.state.day, ts: Date.now() + i });
    }
    e.state.appsUnlocked = Object.assign({}, e.state.appsUnlocked, { messages: true });
    e.emit('stateChange', e.state);
    const icon = document.querySelector('[data-app="messages"]');
    if (icon) { icon.scrollIntoView({ block: 'center' }); icon.click(); }
    await sleep(600);
    const row = document.querySelector('[data-conv="susu"]');
    if (row) row.click();
    await sleep(900);
    const body = document.getElementById('chat-body');
    return { scrollable: body.scrollHeight > body.clientHeight + 20, pillHidden: document.getElementById('chat-newmsg-pill').hidden };
  }, n);
  expect(r.scrollable, '单聊没被撑出可滚动高度，测不了').toBe(true);
  expect(r.pillHidden, '刚打开会话（已定位到底）不该有胶囊').toBe(true);
  return r;
}

/** 真实到达：追加 n 条并 emit conversationUpdate */
async function arriveSolo(page, n = 1, text = '（测试）新消息') {
  return page.evaluate(async ({ n, text }) => {
    const e = window.__neonTest.engine;
    const conv = e.state.conversations['susu'];
    for (let i = 0; i < n; i++) {
      conv.messages.push({ from: 'susu', text: text + ' #' + i, time: e.getTime().time, day: e.state.day, ts: Date.now() + i });
    }
    conv.unread = (conv.unread || 0) + n;
    e.emit('conversationUpdate', { id: 'susu', conv });
    await new Promise((r) => setTimeout(r, 450));
    const pill = document.getElementById('chat-newmsg-pill');
    const body = document.getElementById('chat-body');
    return { hidden: pill.hidden, count: pill.dataset.count || '', text: pill.textContent.trim(), top: body.scrollTop };
  }, { n, text });
}

test('单聊：上翻读旧消息时到达的新消息弹出胶囊，计数随条数累加', async ({ page }) => {
  await boot(page);
  await openFilledSolo(page);

  // 真实手指上翻到中间
  const before = await page.evaluate(async () => {
    const body = document.getElementById('chat-body');
    body.dispatchEvent(new WheelEvent('wheel', { deltaY: -240 }));
    // Firefox project 里 TouchEvent 根本不存在（Playwright 桌面 Firefox 未开触屏），
    // 直接 new 会抛 ReferenceError 把用例红掉——那不是产品问题。有就发，没有就只靠 wheel。
    if (typeof TouchEvent !== 'undefined') body.dispatchEvent(new TouchEvent('touchmove', { bubbles: true }));
    body.scrollTop = 1000;
    await new Promise((r) => setTimeout(r, 250));
    return body.scrollTop;
  });
  expect(before).toBeGreaterThan(200);

  const one = await arriveSolo(page, 1);
  expect(one.hidden, '上翻期间到达的新消息必须有提示，否则玩家根本看不见').toBe(false);
  expect(one.count).toBe('1');
  expect(one.text).toContain('1');
  expect(Math.abs(one.top - before), `出现胶囊的同时不该把玩家拽走（${before} → ${one.top}）`).toBeLessThan(40);

  const three = await arriveSolo(page, 2);
  expect(three.count, '计数应是「离开底部后到达的条数」而不是 1 条封顶').toBe('3');
  expect(three.text).toContain('3');
  expect(Math.abs(three.top - before), '后续消息到达也不该拽走玩家').toBeLessThan(40);
});

test('单聊：点胶囊回到底部并收起，之后贴底看最新时不再弹', async ({ page }) => {
  await boot(page);
  await openFilledSolo(page);
  await page.evaluate(async () => {
    const body = document.getElementById('chat-body');
    body.dispatchEvent(new WheelEvent('wheel', { deltaY: -240 }));
    // Firefox project 里 TouchEvent 根本不存在（Playwright 桌面 Firefox 未开触屏），
    // 直接 new 会抛 ReferenceError 把用例红掉——那不是产品问题。有就发，没有就只靠 wheel。
    if (typeof TouchEvent !== 'undefined') body.dispatchEvent(new TouchEvent('touchmove', { bubbles: true }));
    body.scrollTop = 800;
    await new Promise((r) => setTimeout(r, 250));
  });
  await arriveSolo(page, 1);

  const clicked = await page.evaluate(async () => {
    const pill = document.getElementById('chat-newmsg-pill');
    const rect = pill.getBoundingClientRect();
    pill.click();
    await new Promise((r) => setTimeout(r, 400));
    const body = document.getElementById('chat-body');
    const max = body.scrollHeight - body.clientHeight;
    return { hidden: pill.hidden, top: body.scrollTop, max, h: Math.round(rect.height), w: Math.round(rect.width), focus: (document.activeElement && document.activeElement.id) || '' };
  });
  expect(clicked.hidden, '点完必须收起').toBe(true);
  expect(Math.abs(clicked.top - clicked.max), `点胶囊应回到底部（${clicked.top} / ${clicked.max}）`).toBeLessThan(8);
  expect(clicked.h).toBeGreaterThanOrEqual(44);
  expect(clicked.w).toBeGreaterThanOrEqual(44);
  expect(clicked.focus, '胶囊收起后焦点不能掉回 body').toBe('chat-body');

  const after = await arriveSolo(page, 1, '（测试）贴底时来的');
  expect(after.hidden, '已经在底部看最新时，新消息不该再弹胶囊').toBe(true);
  const atBottom = await page.evaluate(() => {
    const body = document.getElementById('chat-body');
    return Math.abs(body.scrollTop - (body.scrollHeight - body.clientHeight)) < 8;
  });
  expect(atBottom, '贴底状态仍未跟到最新（跟随被修坏）').toBe(true);
});

test('群聊：上翻读旧消息时到达的新群消息同样弹出胶囊', async ({ page }) => {
  await boot(page);
  // 群在 day2 才建立，先推进几天
  await page.evaluate(async () => {
    const e = window.__neonTest.engine;
    for (let i = 0; i < 4; i++) { e.advanceToNextDay(12); await new Promise((r) => setTimeout(r, 250)); }
    await new Promise((r) => setTimeout(r, 600));
  });
  const opened = await page.evaluate(async () => {
    const e = window.__neonTest.engine;
    const sleep = (ms) => new Promise((res) => setTimeout(res, ms));
    const g = e.state.groups['group_neon'];
    if (!g) return { ok: false };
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
    const body = document.getElementById('group-chat-body');
    return { ok: body.scrollHeight > body.clientHeight + 20, pillHidden: document.getElementById('group-chat-newmsg-pill').hidden };
  });
  expect(opened.ok, '群不存在或群聊没被撑出可滚动高度').toBe(true);
  expect(opened.pillHidden, '刚打开群聊不该有胶囊').toBe(true);

  const r = await page.evaluate(async () => {
    const e = window.__neonTest.engine;
    const body = document.getElementById('group-chat-body');
    const pill = document.getElementById('group-chat-newmsg-pill');
    body.dispatchEvent(new WheelEvent('wheel', { deltaY: -240 }));
    // Firefox project 里 TouchEvent 根本不存在（Playwright 桌面 Firefox 未开触屏），
    // 直接 new 会抛 ReferenceError 把用例红掉——那不是产品问题。有就发，没有就只靠 wheel。
    if (typeof TouchEvent !== 'undefined') body.dispatchEvent(new TouchEvent('touchmove', { bubbles: true }));
    body.scrollTop = 0;
    await new Promise((res) => setTimeout(res, 250));
    const g = e.state.groups['group_neon'];
    for (let i = 0; i < 2; i++) {
      g.messages.push({ from: 'luci', text: '（测试）群里新到的一条 #' + i, time: e.getTime().time, day: e.state.day, ts: Date.now() + i });
    }
    g.unread = (g.unread || 0) + 2;
    e.emit('groupUpdate', { id: 'group_neon', group: g });
    await new Promise((res) => setTimeout(res, 500));
    // 群里可能还有剧情 batch 在连发，所以计数按「总数 − 锚点」精确核对（这正是在玩家离底部期间到达的条数）
    const st = window.__neonTest.newMsgState('group', 'group_neon');
    return { hidden: pill.hidden, count: pill.dataset.count || '', top: body.scrollTop, text: pill.textContent.trim(), expect: st.total - st.anchor };
  });
  expect(r.hidden, '群聊上翻期间到达的新群消息必须给提示').toBe(false);
  expect(r.expect, '本轮至少推进了 2 条新群消息').toBeGreaterThanOrEqual(2);
  expect(parseInt(r.count, 10), `胶囊计数应等于「离开底部后到达的条数」（${r.count} vs ${r.expect}）`).toBe(r.expect);
  expect(r.top, '出现胶囊的同时不该把玩家拽到底').toBeLessThan(40);
});

test('320×568 + 200% 字号：胶囊在屏内、44 高、不被选项栏盖住', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await boot(page);
  await openFilledSolo(page, 40);
  // 等价浏览器 200% 文字缩放：桌面 Chromium 不认 text-size-adjust，按原生字号整体翻倍
  await page.evaluate(() => {
    const items = [];
    for (const el of document.body.querySelectorAll('*')) {
      const size = parseFloat(getComputedStyle(el).fontSize);
      if (Number.isFinite(size) && size > 0) items.push([el, size]);
    }
    for (const [el, size] of items) { el.style.fontSize = (size * 2) + 'px'; el.dataset.font200 = '1'; }
  });
  await page.waitForTimeout(400);

  const r = await page.evaluate(async () => {
    const e = window.__neonTest.engine;
    const body = document.getElementById('chat-body');
    const pill = document.getElementById('chat-newmsg-pill');
    body.dispatchEvent(new WheelEvent('wheel', { deltaY: -240 }));
    // Firefox project 里 TouchEvent 根本不存在（Playwright 桌面 Firefox 未开触屏），
    // 直接 new 会抛 ReferenceError 把用例红掉——那不是产品问题。有就发，没有就只靠 wheel。
    if (typeof TouchEvent !== 'undefined') body.dispatchEvent(new TouchEvent('touchmove', { bubbles: true }));
    body.scrollTop = 300;
    await new Promise((res) => setTimeout(res, 250));
    const conv = e.state.conversations['susu'];
    conv.messages.push({ from: 'susu', text: '（测试）200% 字号下来一条。', time: e.getTime().time, day: e.state.day, ts: Date.now() });
    // 同时挂上三个选项：胶囊必须抬到选项栏之上，不能被盖住
    const choice = { prompt: '测试提示语：选一个', options: [{ text: '选项一' }, { text: '选项二' }, { text: '选项三' }] };
    conv.pendingChoice = choice;
    e.emit('conversationUpdate', { id: 'susu', conv });
    e.emit('choicePrompt', { convId: 'susu', choice, conv });
    await new Promise((res) => setTimeout(res, 800));
    const bar = document.getElementById('chat-input-bar');
    const screen = document.getElementById('chat-screen').getBoundingClientRect();
    const pr = pill.getBoundingClientRect();
    const br = bar.getBoundingClientRect();
    return {
      hidden: pill.hidden,
      h: Math.round(pr.height),
      w: Math.round(pr.width),
      inScreen: pr.left >= screen.left - 1 && pr.right <= screen.right + 1 && pr.top >= screen.top - 1 && pr.bottom <= screen.bottom + 1,
      overlapBar: !(pr.bottom <= br.top + 1 || pr.top >= br.bottom - 1),
      barVisible: !bar.hidden,
      pillBottom: Math.round(pr.bottom),
      barTop: Math.round(br.top),
    };
  });
  expect(r.hidden, '200% 字号下也要有提示').toBe(false);
  expect(r.h, '44×44 触控下限（200% 字号下不能缩）').toBeGreaterThanOrEqual(44);
  expect(r.w).toBeGreaterThanOrEqual(44);
  expect(r.inScreen, `胶囊被挤出屏幕（${JSON.stringify(r)}）`).toBe(true);
  expect(r.barVisible).toBe(true);
  expect(r.overlapBar, `胶囊被选项栏盖住（pillBottom=${r.pillBottom} barTop=${r.barTop}）`).toBe(false);
});
