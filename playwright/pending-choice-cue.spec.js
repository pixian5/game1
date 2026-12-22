const { test, expect } = require('@playwright/test');

/* ===== 待答选择的可见提示（v0.9.236）=====
 * 缺陷：会话「有选择没答」时，旧实现只在 unread>0 时才给提示。
 * 玩家打开会话 → 选项条 400ms 后出现 → 直接返回（没答），此时 unread 已清零：
 * 列表没有角标、Dock 消息图标没有红点，界面看起来「没事发生」，
 * 于是玩家继续在地图/其它应用里晃，主线永远停在那个选择上。
 * 实测证据：江屿线 14 分钟跑测停在 day17-18，
 * state 里 `pendingChoiceConvs="luci,jiangyu"`，机器人 55 次选择后再没推进，到不了结局。
 *
 * 本用例验：已读 + 挂着待答选择时，① 会话行出现问号角标；② Dock 消息角标不隐藏。
 */

test('已读但挂着待答选择：会话行有问号角标，Dock 消息角标不隐藏', async ({ page }) => {
  await page.goto('/?debug=1');
  await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine, null, { timeout: 20000 });
  await page.evaluate(() => { try { localStorage.clear(); } catch (_) {} });
  await page.click('#lock-screen');
  await page.waitForSelector('#home-screen.active', { timeout: 10000 });

  // 先等列表渲染出真实会话行（day1 只有苏苏等已登场角色会出现在列表里）
  await page.evaluate(() => { window.openApp('messages'); });
  await page.waitForSelector('#conv-list [data-conv]', { timeout: 10000 });

  const before = await page.evaluate(async () => {
    const e = window.__neonTest.engine;
    const firstRow = document.querySelector('#conv-list [data-conv]');
    const convId = firstRow.dataset.conv;
    const conv = e.state.conversations[convId];
    conv.unread = 0;                 // 全部已读
    conv.pendingChoice = null;
    conv.choiceQueue = [];
    window.openApp('messages');
    renderConvList();
    await new Promise((r) => setTimeout(r, 150));
    const row = document.querySelector(`#conv-list [data-conv="${convId}"]`);
    return {
      convId,
      pendingBadge: !!row.querySelector('.conv-pending'),
      dockHidden: document.getElementById('badge-messages').hidden,
    };
  });

  expect(before.pendingBadge, '还没有待答选择时不该有问号角标').toBe(false);
  expect(before.dockHidden, '没有任何未读/待答时 Dock 角标应隐藏').toBe(true);

  const after = await page.evaluate(async () => {
    const e = window.__neonTest.engine;
    const convId = document.querySelector('#conv-list [data-conv]').dataset.conv;
    const conv = e.state.conversations[convId];
    conv.unread = 0;
    conv.pendingChoice = { id: 'cue-test', prompt: '待答选择用例', options: [{ text: 'A' }, { text: 'B' }] };
    conv.choiceQueue = [];
    renderConvList();
    await new Promise((r) => setTimeout(r, 150));
    const row = document.querySelector(`#conv-list [data-conv="${convId}"]`);
    const badge = row && row.querySelector('.conv-pending');
    return {
      pendingBadge: !!badge,
      badgeText: badge ? badge.textContent.trim() : '',
      badgeTitle: badge ? (badge.getAttribute('title') || '') : '',
      aria: badge ? (badge.getAttribute('aria-label') || '') : '',
      dockHidden: document.getElementById('badge-messages').hidden,
      dockText: document.getElementById('badge-messages').textContent.trim(),
      rowHasClass: !!(row && row.closest('.conv-item') && row.closest('.conv-item').classList.contains('has-pending-choice')),
      previewColor: row ? getComputedStyle(row.querySelector('.conv-preview')).color : '',
    };
  });

  expect(after.pendingBadge, '已读 + 待答选择时必须有问号角标').toBe(true);
  expect(after.badgeText).toBe('?');
  expect(after.badgeTitle, '角标要有 title 说明').toContain('选择');
  expect(after.aria, '角标要有 aria-label').toContain('选择');
  expect(after.dockHidden, '有待答选择时 Dock 消息角标不能隐藏').toBe(false);
  expect(Number(after.dockText), 'Dock 角标至少计 1').toBeGreaterThanOrEqual(1);
  expect(after.rowHasClass, '会话行要带 has-pending-choice 类').toBe(true);

  // 答完（pendingChoice 清空）后提示要跟着消失
  const cleared = await page.evaluate(async () => {
    const e = window.__neonTest.engine;
    const convId = document.querySelector('#conv-list [data-conv]').dataset.conv;
    e.state.conversations[convId].pendingChoice = null;
    e.state.conversations[convId].choiceQueue = [];
    renderConvList();
    await new Promise((r) => setTimeout(r, 150));
    const row = document.querySelector(`#conv-list [data-conv="${convId}"]`);
    return {
      pendingBadge: !!row.querySelector('.conv-pending'),
      dockHidden: document.getElementById('badge-messages').hidden,
    };
  });
  expect(cleared.pendingBadge, '答完后问号角标要消失').toBe(false);
  expect(cleared.dockHidden, '答完后 Dock 角标要恢复隐藏').toBe(true);
});
