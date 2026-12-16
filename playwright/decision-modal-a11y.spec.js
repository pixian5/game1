const { test, expect } = require('@playwright/test');

/* ===== 无障碍：阻塞式决策弹窗的模态语义与焦点管理（v0.9.169）=====
 * 背景：旁白选择弹窗（#narrator-choice-modal）此前连 role="dialog" / aria-modal 都没有；
 * 路线选择弹窗（#route-choice-modal）虽已有 role="dialog" / aria-modal，但提示语没和弹窗关联，
 * 读屏进入时不知道在问什么。两个弹窗打开后焦点还留在背后页面上，Tab 会跑到被盖住的控件，
 * 关闭后焦点掉回 body。
 * 修法（ui/00_shell.js openDecisionModal/closeDecisionModal + ui/04_engine_events.js + ui/07_notes_logs_endings.js）：
 *   - role="dialog" + aria-modal="true" + aria-labelledby=提示语 id（narrator-choice-prompt / route-choice-prompt）；
 *   - 选项按钮加 type="button"；
 *   - 打开时 #phone 下其它直接子元素 inert，焦点移到第一个选项，Tab/Shift+Tab 在选项间循环；
 *   - 关闭时撤销 inert，焦点还给打开前的元素；连续替换弹窗沿用最早焦点；清屏（resetTransientUi）不恢复焦点。
 * 本文件验：DOM 语义 + 背景 inert + 焦点首项/Tab 循环/关闭归位；Chromium 另用 CDP 读真实可访问性树。
 */

async function boot(page){
  await page.goto('/?debug=1');
  await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine, null, { timeout: 20000 });
  await page.evaluate(() => { try { localStorage.clear(); } catch (_) {} });
  await page.click('#lock-screen');
}

async function openNarrator(page){
  await page.evaluate(() => openConversation('susu'));
  await page.waitForSelector('#chat-screen.active', { timeout: 10000 });
  // 打开弹窗前把焦点放在聊天页「返回」按钮上，才能验证关闭后焦点归位
  await page.locator('#chat-screen .back-btn').first().focus();
  await page.evaluate(() => window.__neonTest.engine.scheduleEvent('week1_review'));
  await page.waitForSelector('#narrator-choice-modal [data-narrator-choice]', { timeout: 5000 });
}

// 背景 inert 快照：除当前弹窗外 #phone 的直接子元素应全部 inert；close 后应全部恢复
async function inertSnapshot(page, modalId){
  return page.evaluate(id => {
    const modal = document.getElementById(id);
    const kids = [...document.getElementById('phone').children];
    return {
      total: kids.length,
      others: kids.filter(k => k !== modal).length,
      allInert: kids.filter(k => k !== modal).every(k => k.inert === true),
      anyModalSiblingNotInert: kids.some(k => k !== modal && k.inert !== true),
    };
  }, modalId);
}

test('旁白决策弹窗：dialog 以提示语命名、焦点入首项并循环、背景 inert、关闭归位（v0.9.169）', async ({ page }) => {
  await boot(page);
  await openNarrator(page);

  const modal = page.locator('#narrator-choice-modal');
  await expect(modal).toHaveAttribute('role', 'dialog');
  await expect(modal).toHaveAttribute('aria-modal', 'true');
  await expect(modal).toHaveAttribute('aria-labelledby', 'narrator-choice-prompt');
  await expect(page.locator('#narrator-choice-prompt')).toHaveText('躺在床上，你想：');

  const btns = modal.locator('[data-narrator-choice]');
  await expect(btns).toHaveCount(3);
  for(let i = 0; i < 3; i++){
    await expect(btns.nth(i)).toHaveAttribute('type', 'button');
  }

  // 焦点落在第一个选项（而不是留在背后的返回按钮上）
  const firstActive = await page.evaluate(() => document.activeElement && document.activeElement.getAttribute('data-narrator-choice'));
  expect(firstActive).toBe('0');

  // 背景 #phone 其它直接子元素全部 inert（不可 Tab、不进读屏）
  const snap = await inertSnapshot(page, 'narrator-choice-modal');
  expect(snap.others).toBeGreaterThan(0);
  expect(snap.allInert, '弹窗打开时背景仍有可聚焦元素').toBe(true);

  // Tab 正向循环：0 → 1 → 2 → 0；Shift+Tab 反向：0 → 2
  const forward = [];
  for(let i = 0; i < 3; i++){
    await page.keyboard.press('Tab');
    forward.push(await page.evaluate(() => document.activeElement && document.activeElement.getAttribute('data-narrator-choice')));
  }
  expect(forward).toEqual(['1', '2', '0']);
  await page.keyboard.press('Shift+Tab');
  expect(await page.evaluate(() => document.activeElement && document.activeElement.getAttribute('data-narrator-choice'))).toBe('2');

  // 作答：弹窗移除、背景 inert 全部恢复、焦点回到打开前的聊天页返回按钮
  await btns.first().click();
  await expect(modal).toHaveCount(0);
  const after = await page.evaluate(() => ({
    inert: [...document.getElementById('phone').children].filter(k => k.inert === true).map(k => k.id || k.className),
    activeCls: document.activeElement ? String(document.activeElement.className || '') : '',
    activeTag: document.activeElement ? document.activeElement.tagName : '',
  }));
  expect(after.inert).toEqual([]);
  expect(after.activeCls).toContain('back-btn');
  const pending = await page.evaluate(() => window.__neonTest.engine.getPendingInteractions().filter(i => i.type === 'narrator_choice').length);
  expect(pending).toBe(0);
});

test('路线选择弹窗：dialog 以提示语命名、焦点入首项并循环、背景 inert、选完归位（v0.9.169）', async ({ page }) => {
  await boot(page);
  await page.waitForSelector('#home-screen.active', { timeout: 15000 });
  const anchor = page.locator('#home-screen [data-app="messages"]').first();
  await anchor.focus();
  await page.evaluate(() => window.__neonTest.engine.emit('routeChoiceReady', window.__neonTest.engine.story.routeChoice));
  await page.waitForSelector('#route-choice-modal [data-route]', { timeout: 5000 });

  const modal = page.locator('#route-choice-modal');
  await expect(modal).toHaveAttribute('role', 'dialog');
  await expect(modal).toHaveAttribute('aria-modal', 'true');
  await expect(modal).toHaveAttribute('aria-labelledby', 'route-choice-prompt');
  const promptText = await page.evaluate(() => (document.getElementById('route-choice-prompt')?.textContent || '').trim());
  const expectedPrompt = await page.evaluate(() => String(window.__neonTest.engine.story.routeChoice.prompt || '').trim());
  expect(promptText).toBe(expectedPrompt);
  expect(promptText.length).toBeGreaterThan(0);

  const btns = modal.locator('[data-route]');
  await expect(btns).toHaveCount(4);
  for(let i = 0; i < 4; i++){
    await expect(btns.nth(i)).toHaveAttribute('type', 'button');
  }

  const routes = await btns.evaluateAll(list => list.map(b => b.getAttribute('data-route')));
  const firstActive = await page.evaluate(() => document.activeElement && document.activeElement.getAttribute('data-route'));
  expect(firstActive).toBe(routes[0]);

  const snap = await inertSnapshot(page, 'route-choice-modal');
  expect(snap.allInert, '路线弹窗打开时背景仍有可聚焦元素').toBe(true);

  // Tab 正向循环：首项 → … → 末项 → 首项；Shift+Tab：首项 → 末项
  for(let i = 1; i < routes.length; i++){
    await page.keyboard.press('Tab');
    expect(await page.evaluate(() => document.activeElement && document.activeElement.getAttribute('data-route'))).toBe(routes[i]);
  }
  await page.keyboard.press('Tab');
  expect(await page.evaluate(() => document.activeElement && document.activeElement.getAttribute('data-route'))).toBe(routes[0]);
  await page.keyboard.press('Shift+Tab');
  expect(await page.evaluate(() => document.activeElement && document.activeElement.getAttribute('data-route'))).toBe(routes[routes.length - 1]);

  // 选第一条路线：弹窗移除、背景 inert 恢复、route 生效、焦点回到主屏入口
  await btns.first().click();
  await expect(modal).toHaveCount(0);
  const after = await page.evaluate(() => ({
    inertCount: [...document.getElementById('phone').children].filter(k => k.inert === true).length,
    activeApp: document.activeElement && document.activeElement.getAttribute ? document.activeElement.getAttribute('data-app') : null,
    isAnchor: document.activeElement === document.querySelector('#home-screen [data-app="messages"]'),
    route: window.__neonTest.engine.state.route,
  }));
  expect(after.inertCount).toBe(0);
  expect(after.route).toBe(routes[0]);
  expect(after.isAnchor || after.activeApp === 'messages', '选完路线后焦点没有回到主屏入口').toBe(true);
});

test('Chromium 可访问性树：旁白 dialog name=提示语，焦点在第一个选项（v0.9.169）', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'CDP Accessibility 仅 Chromium 可用');
  await boot(page);
  await openNarrator(page);
  const client = await page.context().newCDPSession(page);
  await client.send('DOM.enable');
  await client.send('Accessibility.enable');
  const { root } = await client.send('DOM.getDocument', { depth: -1 });

  // 弹窗节点：role=dialog 且 name 由 aria-labelledby 解析为提示语
  const { nodeId } = await client.send('DOM.querySelector', { nodeId: root.nodeId, selector: '#narrator-choice-modal' });
  const { node } = await client.send('DOM.describeNode', { nodeId });
  const dialogAx = (await client.send('Accessibility.getPartialAXTree', { backendNodeId: node.backendNodeId, fetchRelatives: false })).nodes;
  const dialogNode = dialogAx.find(n => n.role && n.role.value === 'dialog');
  expect(dialogNode, 'AX 树里找不到 dialog 节点').toBeTruthy();
  expect(dialogNode.name && dialogNode.name.value).toBe('躺在床上，你想：');
  const modalProp = (dialogNode.properties || []).find(p => p.name === 'modal');
  expect(modalProp && modalProp.value && modalProp.value.value).toBe(true);

  // 第一个选项按钮：AX name 为选项文字，且 focused=true（焦点确实落在弹窗内）
  const { nodeId: btnNodeId } = await client.send('DOM.querySelector', { nodeId: root.nodeId, selector: '#narrator-choice-modal [data-narrator-choice="0"]' });
  const { node: btnNode } = await client.send('DOM.describeNode', { nodeId: btnNodeId });
  const btnAx = (await client.send('Accessibility.getPartialAXTree', { backendNodeId: btnNode.backendNodeId, fetchRelatives: false })).nodes;
  const buttonNode = btnAx.find(n => n.role && n.role.value === 'button');
  expect(buttonNode, 'AX 树里找不到第一个选项按钮').toBeTruthy();
  expect(buttonNode.name && buttonNode.name.value).toContain('这一周认识了三个人，不错');
  const focusedProp = (buttonNode.properties || []).find(p => p.name === 'focused');
  expect(focusedProp && focusedProp.value && focusedProp.value.value, 'AX 里第一个选项不是 focused 状态').toBe(true);
});