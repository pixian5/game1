const { test, expect } = require('@playwright/test');

/* ===== 无障碍：回复选项的读屏语义（v0.9.167）=====
 * 背景：聊天/群聊的回复选项此前只有提示语文字 + 裸 <button>：
 *   - 读屏聚焦选项按钮只读「好，我马上来，按钮」，听不到问题（提示语）；
 *   - 选项容器没有组语义，读屏不知道这是一组互斥选择；
 *   - 新选项出现时没有任何播报（#chat-body 的 role=log 只覆盖消息记录，吸底栏在它外面）；
 *   - 群聊消息区连 role=log 都没有。
 * 修法：
 *   - index.html：#chat-options / #group-chat-options 加 role="group" aria-labelledby="…-prompt"；
 *     新增常驻 sr-only 状态区 #chat-choice-sr / #group-chat-choice-sr（role="status" aria-live="polite"，在吸底栏外层）；
 *     自由输入框 aria-describedby="chat-prompt"、发送键 type="button"、群聊消息区补 role=log；
 *   - ui/04_engine_events.js、ui/10_voicemail_groups.js：生成的选项按钮加 type="button" 与 aria-describedby；
 *     显示选项时把提示语写进状态区，作答/超时/被系统清掉/切会话时清空，避免残留。
 * 本文件验：DOM 语义 + 描述文本可解析 + Tab 顺序 + 作答后清空；Chromium 另用 CDP 读真实可访问性树
 * （确认浏览器算出的 button.description / group.name / status.name 都是提示语，而不是只看属性写了没有）。
 */

const PROMPT = '沈砚在等你回复：今晚要不要来片场？';
const GROUP_PROMPT = '群里在等你表态：周末去哪？';

async function bootZh(page){
  await page.goto('/?debug=1');
  await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine, null, { timeout: 20000 });
  await page.evaluate(() => { try { localStorage.clear(); } catch (_) {} });
  await page.click('#lock-screen');
  await page.evaluate(async () => {
    const sleep = ms => new Promise(r => setTimeout(r, ms));
    const e = window.__neonTest.engine;
    window.confirm = () => false; window.alert = () => {}; window.prompt = () => null;
    e.state.day = 12; e.state.minute = 20 * 60;
    e.state.affection = { shenyan: 16, luci: 16, jiangyu: 16 };
    e.state.flags = { ...(e.state.flags || {}), group_created_group_neon: true };   // 群聊 App 的解锁条件
    await window.I18N.setLang('zh-CN');
    e.emit('stateChange', e.state);
    await sleep(400);
    e.state.appsUnlocked = Object.fromEntries([...document.querySelectorAll('[data-app]')].map(el => [el.dataset.app, true]));
  });
}

async function openChatChoice(page){
  await page.evaluate(() => {
    const e = window.__neonTest.engine;
    const c = e.state.conversations.shenyan;
    c.messages = [
      { from: 'them', text: '刚下戏，你睡了吗？', time: '23:10', ts: Date.now() - 60000 },
      { from: 'me', text: '还没，在等你消息。', time: '23:11', ts: Date.now() - 30000 },
    ];
    c.unread = 1;
    c.pendingChoice = {
      id: 'a11y_probe', prompt: '沈砚在等你回复：今晚要不要来片场？',
      options: [{ text: '好，我马上来', hint: '好感 +2' }, { text: '抱歉，去不了' }, { text: '改天再说' }],
    };
    e.emit('stateChange', e.state);
    window.openApp('messages');
  });
  await page.waitForSelector('[data-conv="shenyan"]', { timeout: 10000 });
  await page.click('[data-conv="shenyan"]');
  await page.waitForFunction(() =>
    document.querySelectorAll('#chat-options .chat-opt').length === 3 && !document.getElementById('chat-input-bar').hidden,
  null, { timeout: 10000 });
}

test('单聊回复选项：选项组以提示语命名，按钮带描述，状态区播报提示语（v0.9.167）', async ({ page }) => {
  await bootZh(page);
  await openChatChoice(page);
  await expect(page.locator('#chat-prompt')).toHaveText(PROMPT);

  const group = page.locator('#chat-options');
  await expect(group).toHaveAttribute('role', 'group');
  await expect(group).toHaveAttribute('aria-labelledby', 'chat-prompt');

  const btns = group.locator('.chat-opt');
  await expect(btns).toHaveCount(3);
  for(let i = 0; i < 3; i++){
    await expect(btns.nth(i)).toHaveAttribute('type', 'button');
    await expect(btns.nth(i)).toHaveAttribute('aria-describedby', 'chat-prompt');
  }

  // aria-describedby 指向的元素文本确实是提示语（读屏能解析到描述）
  const descText = await page.evaluate(() => {
    const btn = document.querySelector('#chat-options .chat-opt');
    return btn.getAttribute('aria-describedby').split(/\s+/).map(id => (document.getElementById(id)?.textContent || '').trim()).join(' ');
  });
  expect(descText).toBe(PROMPT);

  // 读屏播报区：role=status aria-live=polite；在吸底栏外层（栏 hidden 时依然在可访问性树里）；内容=提示语
  const sr = page.locator('#chat-choice-sr');
  await expect(sr).toHaveAttribute('role', 'status');
  await expect(sr).toHaveAttribute('aria-live', 'polite');
  await expect(sr).toHaveText(PROMPT);
  expect(await page.evaluate(() => document.getElementById('chat-input-bar').contains(document.getElementById('chat-choice-sr')))).toBe(false);

  // 键盘 Tab：返回键之后依次到 3 个选项按钮
  await page.evaluate(() => { if(document.activeElement && document.activeElement.blur) document.activeElement.blur(); });
  const order = [];
  for(let i = 0; i < 4; i++){
    await page.keyboard.press('Tab');
    order.push(await page.evaluate(() => document.activeElement ? String(document.activeElement.className || document.activeElement.tagName) : ''));
  }
  expect(order[0]).toContain('back-btn');
  expect(order.slice(1)).toEqual(['chat-opt', 'chat-opt', 'chat-opt']);

  // 作答后播报区清空（不残留旧提示语）
  await btns.first().click();
  await expect(page.locator('#chat-input-bar')).toBeHidden();
  await expect(sr).toHaveText('');
});

test('Chromium 可访问性树：按钮 description=提示语、组名=提示语、状态区=提示语（v0.9.167）', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'CDP Accessibility 仅 Chromium 可用');
  await bootZh(page);
  await openChatChoice(page);
  const client = await page.context().newCDPSession(page);
  await client.send('DOM.enable');
  await client.send('Accessibility.enable');
  const { root } = await client.send('DOM.getDocument', { depth: -1 });
  const { nodeId } = await client.send('DOM.querySelector', { nodeId: root.nodeId, selector: '#chat-options .chat-opt' });
  const { node } = await client.send('DOM.describeNode', { nodeId });
  // 只取该按钮自身与祖先（组、状态区与组不在一条链上，所以再单独查 #chat-options 和状态区）
  const pick = nodes => nodes.map(n => ({
    role: (n.role && n.role.value) || '',
    name: (n.name && n.name.value) || '',
    description: (n.description && n.description.value) || '',
  }));
  const btnAx = pick((await client.send('Accessibility.getPartialAXTree', { backendNodeId: node.backendNodeId, fetchRelatives: true })).nodes);
  const btnNode = btnAx.find(n => n.role === 'button' && n.name.includes('好，我马上来'));
  expect(btnNode, '找不到选项按钮的 AX 节点').toBeTruthy();
  expect(btnNode.description).toBe(PROMPT);
  const groupNode = btnAx.find(n => n.role === 'group');
  expect(groupNode, '找不到选项组的 AX 节点').toBeTruthy();
  expect(groupNode.name).toBe(PROMPT);

  const srId = (await client.send('DOM.querySelector', { nodeId: root.nodeId, selector: '#chat-choice-sr' })).nodeId;
  const srNode = (await client.send('DOM.describeNode', { nodeId: srId })).node;
  // 状态区本身是容器（role=status），提示语落在它的子节点（StaticText）里，读屏靠 live region 变更播报
  const srAx = pick((await client.send('Accessibility.getPartialAXTree', { backendNodeId: srNode.backendNodeId, fetchRelatives: true })).nodes);
  expect(srAx.some(n => n.role === 'status')).toBe(true);
  expect(srAx.some(n => n.name === PROMPT), '状态区的可访问性树里没有提示语文本').toBe(true);
});

test('群聊回复选项：同单聊语义齐全，群消息区为可播报的 log（v0.9.167）', async ({ page }) => {
  await bootZh(page);
  await page.evaluate(() => {
    const e = window.__neonTest.engine;
    e.state.groups = e.state.groups || {};
    e.state.groups.g_probe = {
      id: 'g_probe', name: '三人小群', members: ['shenyan', 'luci'],
      messages: [{ from: 'shenyan', text: '周末去哪？', time: '20:00', ts: Date.now() - 30000 }],
      unread: 1,
      pendingChoice: {
        id: 'g_probe_choice', prompt: '群里在等你表态：周末去哪？',
        options: [{ text: '去看展' }, { text: '去吃火锅' }, { text: '我都可以' }],
      },
    };
    window.openApp('groups');
  });
  await page.waitForSelector('[data-group="g_probe"]', { timeout: 10000 });
  await page.click('[data-group="g_probe"]');
  await page.waitForFunction(() =>
    document.querySelectorAll('#group-chat-options .chat-opt').length === 3 && !document.getElementById('group-chat-input-bar').hidden,
  null, { timeout: 10000 });

  // 群聊消息区：role=log + aria-live=polite + 可访问名（走已有译键「消息记录」）
  const body = page.locator('#group-chat-body');
  await expect(body).toHaveAttribute('role', 'log');
  await expect(body).toHaveAttribute('aria-live', 'polite');
  await expect(body).toHaveAttribute('aria-label', '消息记录');
  await expect(page.locator('#group-chat-prompt')).toHaveText(GROUP_PROMPT);

  const group = page.locator('#group-chat-options');
  await expect(group).toHaveAttribute('role', 'group');
  await expect(group).toHaveAttribute('aria-labelledby', 'group-chat-prompt');
  const btns = group.locator('.chat-opt');
  await expect(btns).toHaveCount(3);
  for(let i = 0; i < 3; i++){
    await expect(btns.nth(i)).toHaveAttribute('type', 'button');
    await expect(btns.nth(i)).toHaveAttribute('aria-describedby', 'group-chat-prompt');
  }
  const descText = await page.evaluate(() => {
    const btn = document.querySelector('#group-chat-options .chat-opt');
    return btn.getAttribute('aria-describedby').split(/\s+/).map(id => (document.getElementById(id)?.textContent || '').trim()).join(' ');
  });
  expect(descText).toBe(GROUP_PROMPT);

  const sr = page.locator('#group-chat-choice-sr');
  await expect(sr).toHaveAttribute('role', 'status');
  await expect(sr).toHaveAttribute('aria-live', 'polite');
  await expect(sr).toHaveText(GROUP_PROMPT);
  expect(await page.evaluate(() => document.getElementById('group-chat-input-bar').contains(document.getElementById('group-chat-choice-sr')))).toBe(false);

  // Tab：返回键之后到 3 个群选项
  await page.evaluate(() => { if(document.activeElement && document.activeElement.blur) document.activeElement.blur(); });
  const order = [];
  for(let i = 0; i < 4; i++){
    await page.keyboard.press('Tab');
    order.push(await page.evaluate(() => document.activeElement ? String(document.activeElement.className || document.activeElement.tagName) : ''));
  }
  expect(order[0]).toContain('back-btn');
  expect(order.slice(1)).toEqual(['chat-opt', 'chat-opt', 'chat-opt']);

  // 作答后群播报区清空
  await btns.first().click();
  await expect(page.locator('#group-chat-input-bar')).toBeHidden();
  await expect(sr).toHaveText('');
});