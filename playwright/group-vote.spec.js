const { test, expect } = require('@playwright/test');

/* 群聊选项必须能真正作答（v0.9.279）
 *
 * 修前两条断链（都是玩家可见）：
 *  ① 玩家正停在群聊屏时，新到达的群选项不亮：选项只在 openGroupChat 里延迟 400ms 亮一次，
 *     停留期间到达的投票完全不显示（实测 day6 聚餐投票：消息已进群、pendingChoice 已挂上，
 *     但 #group-chat-input-bar 仍 hidden、#group-chat-options 里 0 个按钮），必须退出再进。
 *  ② 观赏模式下群选项走 engine.sendMessage('group:<gid>') → conversations 里没有这个 key →
 *     静默 return，效果与 thenEvent 全丢（实测群内 0 条「我」的消息、group_dinner_* flag 一个没写、
 *     「投票有效！」结果消息永不派发），主线聚餐整段断链。
 *
 * 现在：choicePrompt 先按 'group:' 前缀分流，观赏模式改走 sendGroupMessage 真结算；
 * groupUpdate 里对停留中的群补一次「延迟读状态 → 亮选项」。
 */

async function boot(page, { watchMode = false } = {}) {
  await page.goto('/?debug=1', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine, null, { timeout: 30000 });
  await page.evaluate(() => { try { localStorage.clear(); } catch (_) {} });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine, null, { timeout: 30000 });
  await page.waitForTimeout(400);
  await page.click('#lock-screen');
  await page.waitForTimeout(4500);
  // 走到 day5（群已在 day2 建立，投票在 day6 21:00）
  await page.evaluate(async ({ wm }) => {
    const e = window.__neonTest.engine;
    if (wm) e.state.watchMode = true;
    for (let i = 0; i < 4; i++) { e.advanceToNextDay(21); await new Promise((r) => setTimeout(r, 250)); }
    await new Promise((r) => setTimeout(r, 600));
  }, { wm: watchMode });
}

test('停在群聊屏时，新到达的群选项立即亮出（不用退出重进）', async ({ page }) => {
  await boot(page);
  // 进群并停在群里
  await page.evaluate(async () => {
    const icon = document.querySelector('[data-app="groups"]');
    if (icon) { icon.scrollIntoView({ block: 'center' }); await new Promise((r) => setTimeout(r, 150)); icon.click(); }
    await new Promise((r) => setTimeout(r, 600));
    const row = document.querySelector('[data-group]');
    if (row) row.click();
    await new Promise((r) => setTimeout(r, 800));
  });
  expect(await page.evaluate(() => (document.querySelector('.screen.active') || {}).id)).toBe('group-chat-screen');

  // 推进到 day6 21:00（聚餐投票），全程留在群里
  await page.evaluate(() => { window.__neonTest.engine.advanceToNextDay(21); });
  await page.waitForFunction(() => {
    const g = window.__neonTest.engine.state.groups['group_neon'];
    return !!(g && g.pendingChoice);
  }, null, { timeout: 15000 });
  await page.waitForTimeout(1200);   // 等 groupUpdate 分支的 400ms

  const r = await page.evaluate(() => ({
    barHidden: document.getElementById('group-chat-input-bar').hidden,
    optCount: document.querySelectorAll('#group-chat-options .chat-opt').length,
    prompt: (document.getElementById('group-chat-prompt') || {}).textContent || '',
    pending: !!window.__neonTest.engine.state.groups['group_neon'].pendingChoice,
  }));
  expect(r.pending).toBe(true);
  expect(r.barHidden).toBe(false);          // 修前为 true
  expect(r.optCount).toBeGreaterThan(0);    // 修前为 0
  expect(r.prompt.length).toBeGreaterThan(0);

  // 真点一个选项：群内应出现「我」的消息，pendingChoice 清空
  await page.evaluate(() => { document.querySelector('#group-chat-options .chat-opt').click(); });
  await page.waitForTimeout(1200);
  const after = await page.evaluate(() => {
    const g = window.__neonTest.engine.state.groups['group_neon'];
    return { mine: g.messages.filter((m) => m.from === 'me').length, pending: !!g.pendingChoice };
  });
  expect(after.mine).toBeGreaterThan(0);
  expect(after.pending).toBe(false);
});

test('观赏模式下群投票自动作答并落地 flag，结果消息照常派发', async ({ page }) => {
  await boot(page, { watchMode: true });
  await page.evaluate(() => { window.__neonTest.engine.advanceToNextDay(21); });

  // 等「投票有效！」这类结果消息出现（thenEvent 链：投票 → 结果公布）
  await page.waitForFunction(() => {
    const g = window.__neonTest.engine.state.groups['group_neon'];
    return !!(g && g.messages.some((m) => String(m.text).indexOf('投票有效') >= 0));
  }, null, { timeout: 25000 });

  const r = await page.evaluate(() => {
    const e = window.__neonTest.engine;
    const st = e.state;
    const g = st.groups['group_neon'];
    return {
      mine: g.messages.filter((m) => m.from === 'me').map((m) => String(m.text)),
      dinnerFlags: Object.keys(st.flags || {}).filter((k) => k.indexOf('group_dinner_') === 0),
      hasResult: g.messages.some((m) => String(m.text).indexOf('投票有效') >= 0),
      pendingQueue: (g.choiceQueue || []).length,
    };
  });
  expect(r.mine.length).toBeGreaterThan(0);           // 修前为 0：自动选被 sendMessage 吞掉
  expect(r.dinnerFlags.length).toBe(1);               // 修前为 0：group_dinner_hotpot/izakaya/gallery 之一
  expect(r.hasResult).toBe(true);                     // 修前永不出现
  expect(r.pendingQueue).toBe(0);
});

test('玩家不在群里时，群选项走未读角标，进群即亮出', async ({ page }) => {
  await boot(page);
  // 停在桌面（不进群），推进到投票时刻
  await page.evaluate(() => { window.__neonTest.engine.advanceToNextDay(21); });
  await page.waitForFunction(() => {
    const g = window.__neonTest.engine.state.groups['group_neon'];
    return !!(g && g.pendingChoice);
  }, null, { timeout: 15000 });
  await page.waitForTimeout(800);

  // 角标应可见（updateGroupBadge 会把挂起选择按 1 条未读计）
  const badge = await page.evaluate(() => {
    const b = document.getElementById('badge-groups');
    return b ? { hidden: b.hidden, text: b.textContent } : null;
  });
  expect(badge).not.toBeNull();
  expect(badge.hidden).toBe(false);

  // 进群后选项应亮出（openGroupChat 的 400ms 兜底路径不能坏）
  await page.evaluate(async () => {
    const icon = document.querySelector('[data-app="groups"]');
    if (icon) { icon.scrollIntoView({ block: 'center' }); await new Promise((r) => setTimeout(r, 150)); icon.click(); }
    await new Promise((r) => setTimeout(r, 600));
    const row = document.querySelector('[data-group]');
    if (row) row.click();
  });
  await page.waitForTimeout(1200);
  const r = await page.evaluate(() => ({
    barHidden: document.getElementById('group-chat-input-bar').hidden,
    optCount: document.querySelectorAll('#group-chat-options .chat-opt').length,
  }));
  expect(r.barHidden).toBe(false);
  expect(r.optCount).toBeGreaterThan(0);
});
