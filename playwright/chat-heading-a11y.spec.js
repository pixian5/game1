// v0.9.184：单聊/群聊标题补读屏标题语义——chat-name / group-chat-name 为 heading level 1
// 背景：两个聊天屏只有 .chat-name / .group-chat-name 裸 div，读屏按标题跳转时找不到「这条会话的标题」，
//       也无法通过标题列表在长消息流里定位当前会话（v0.9.183 的切屏焦点只会聚焦 h1/h2/[role=heading]，
//       聊天屏要靠既有返回键钩子兜底）。
// 修法：index.html 给 #chat-name / #group-chat-name 加 role="heading" aria-level="1"（文本仍由
//       ui/03_messages.js、ui/10_voicemail_groups.js 用 textContent 写入，属性不会被覆盖）。
const { test, expect } = require('@playwright/test');

async function bootZh(page){
  await page.goto('/?debug=1');
  await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine, null, { timeout: 20000 });
  await page.evaluate(() => { try { localStorage.clear(); } catch (_) {} });
  await page.locator('#lock-screen').click();
  await expect(page.locator('#home-screen')).toHaveClass(/active/);
  await page.evaluate(async () => {
    const sleep = ms => new Promise(r => setTimeout(r, ms));
    const e = window.__neonTest.engine;
    await window.I18N.setLang('zh-CN');
    e.state.day = 12; e.state.minute = 20 * 60;
    e.emit('stateChange', e.state);
    await sleep(300);
    e.state.appsUnlocked = Object.fromEntries([...document.querySelectorAll('[data-app]')].map(el => [el.dataset.app, true]));
  });
}

async function openChat(page){
  await page.evaluate(() => {
    const e = window.__neonTest.engine;
    const c = e.state.conversations.shenyan;
    c.messages = [
      { from: 'them', text: '刚下戏，你睡了吗？', time: '23:10', ts: Date.now() - 60000 },
      { from: 'me', text: '还没，在等你消息。', time: '23:11', ts: Date.now() - 30000 },
    ];
    c.unread = 1;
    e.emit('stateChange', e.state);
    window.openApp('messages');
  });
  await page.waitForSelector('[data-conv="shenyan"]', { timeout: 10000 });
  await page.locator('[data-conv="shenyan"]').click();
  await expect(page.locator('#chat-screen')).toHaveClass(/active/);
}

test('单聊标题是 heading level 1，群聊标题同样带标题语义且原返回键焦点不变（v0.9.184）', async ({ page }) => {
  await bootZh(page);
  await openChat(page);

  const name = page.locator('#chat-name');
  await expect(name).toHaveAttribute('role', 'heading');
  await expect(name).toHaveAttribute('aria-level', '1');
  const title = (await name.textContent()).trim();
  expect(title.length).toBeGreaterThan(0);

  // 可访问名称＝标题文本（读屏按 level 1 跳转时能读到会话名）
  await expect(page.getByRole('heading', { level: 1, name: title, exact: true })).toHaveCount(1);

  // 既有行为不回退：打开会话后焦点仍在返回键
  expect(String(await page.evaluate(() => document.activeElement && document.activeElement.className || ''))).toContain('back-btn');

  // 群聊标题：属性静态写在 index.html 上（文本由 ui/10_voicemail_groups.js 写入）
  const group = page.locator('#group-chat-name');
  await expect(group).toHaveAttribute('role', 'heading');
  await expect(group).toHaveAttribute('aria-level', '1');

  // 切到 en-US 重开会话：标题文本变英文，标题语义与可访问名称同步
  await page.evaluate(async () => {
    await window.I18N.setLang('en-US');
    window.__neonTest.engine.emit('stateChange', window.__neonTest.engine.state);
  });
  await expect(page.locator('#chat-screen')).toHaveClass(/active/);
  const enTitle = (await name.textContent()).trim();
  expect(enTitle.length).toBeGreaterThan(0);
  await expect(page.getByRole('heading', { level: 1, name: enTitle, exact: true })).toHaveCount(1);
});

test('Chromium 可访问性树：会话标题是 heading level 1 并带名称（v0.9.184）', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'CDP Accessibility 仅 Chromium 可用');
  await bootZh(page);
  await openChat(page);
  const title = (await page.locator('#chat-name').textContent()).trim();

  const client = await page.context().newCDPSession(page);
  await client.send('DOM.enable');
  await client.send('Accessibility.enable');
  const { root } = await client.send('DOM.getDocument', { depth: -1 });
  const { nodeId } = await client.send('DOM.querySelector', { nodeId: root.nodeId, selector: '#chat-name' });
  const { node } = await client.send('DOM.describeNode', { nodeId });
  const { nodes } = await client.send('Accessibility.getPartialAXTree', { backendNodeId: node.backendNodeId, fetchRelatives: false });
  const self = nodes.find(n => n.role && n.role.value === 'heading');
  expect(self, 'AX 树里 #chat-name 不是 heading').toBeTruthy();
  expect(self.name && self.name.value).toBe(title);
  const level = (self.properties || []).find(p => p.name === 'level');
  expect(level && Number(level.value.value)).toBe(1);
});
