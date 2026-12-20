// v0.9.172：消息/群聊/通讯录主列表的键盘可达与焦点进出
const { test, expect } = require('@playwright/test');

async function bootZh(page) {
  await page.goto('/?debug=1');
  await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine, null, { timeout: 20000 });
  await page.click('#lock-screen');
  await page.evaluate(async () => {
    const sleep = ms => new Promise(r => setTimeout(r, ms));
    const e = window.__neonTest.engine;
    e.state.day = 12;
    e.state.flags = e.state.flags || {};
    e.state.flags.group_created_group_neon = true; e.state.minute = 20 * 60;
    e.state.appsUnlocked = Object.fromEntries([...document.querySelectorAll('[data-app]')].map(el => [el.dataset.app, true]));
    e.state.conversations.shenyan.typing = false;
    e.state.conversations.shenyan.unread = 1;
    e.state.conversations.shenyan.messages = [
      { from: 'them', text: '刚下戏，你睡了吗？', time: '23:10', day: 12, ts: Date.now() - 60000 },
    ];
    e.state.groups.bad = {
      name: '夜猫子小分队', members: ['me', 'susu'],
      messages: [{ from: 'susu', text: '周末去哪？', time: '22:42', day: 12, ts: Date.now() }],
      unread: 1, typing: false,
    };
    window.renderConvList();
    window.renderGroupList();
    window.renderContacts();
    await sleep(200);
  });
}

test('会话列表项为按钮：键盘 Enter 打开，Esc 返回焦点归位，列表重绘保焦点（v0.9.172）', async ({ page }) => {
  await bootZh(page);
  await page.evaluate(() => window.openApp('messages'));
  await expect(page.locator('#messages-app')).toHaveClass(/active/);
  const conv = page.locator('#conv-list [data-conv="shenyan"]');
  await expect(conv).toBeVisible();
  // v0.9.186：改成页面内一次原子查询——此前 locator.evaluate 先取句柄再求值，
  // Firefox 下句柄到求值之间若赶上 renderConvList 重绘，旧节点已脱离 #conv-list，inList 会假失败
  const shape = await page.evaluate(() => {
    const el = document.querySelector('#conv-list [data-conv="shenyan"]');
    if(!el) return null;
    return {
      tag: el.tagName, type: el.type,
      inList: !!el.closest('#conv-list'),
      listItemParent: !!(el.parentElement && el.parentElement.getAttribute('role') === 'listitem'),
    };
  });
  expect(shape).toEqual({ tag: 'BUTTON', type: 'button', inList: true, listItemParent: true });

  await conv.focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#chat-screen')).toHaveClass(/active/);
  expect(await page.evaluate(() => document.activeElement && document.activeElement.classList.contains('back-btn'))).toBe(true);

  // Esc 走全局返回消息页，焦点回到原会话按钮
  await page.keyboard.press('Escape');
  await expect(page.locator('#messages-app')).toHaveClass(/active/);
  expect(await page.evaluate(() => document.activeElement && document.activeElement.dataset.conv)).toBe('shenyan');

  // 模拟新消息触发列表重绘：焦点应留在同一会话的新按钮上
  await page.evaluate(() => window.renderConvList());
  expect(await page.evaluate(() => document.activeElement && document.activeElement.dataset.conv)).toBe('shenyan');
  expect(await page.evaluate(() => document.activeElement && document.activeElement.tagName)).toBe('BUTTON');
});

test('群聊列表项为按钮：键盘 Enter 打开，Esc 返回焦点归位，重绘保焦点（v0.9.172）', async ({ page }) => {
  await bootZh(page);
  await page.evaluate(() => window.openApp('groups'));
  await expect(page.locator('#groups-app')).toHaveClass(/active/);
  const group = page.locator('#group-list [data-group="bad"]');
  await expect(group).toBeVisible();
  expect(await page.evaluate(() => {
    const el = document.querySelector('#group-list [data-group="bad"]');
    return el ? el.tagName + ':' + el.type : 'missing';
  })).toBe('BUTTON:button');
  await group.focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#group-chat-screen')).toHaveClass(/active/);
  expect(await page.evaluate(() => document.activeElement && document.activeElement.classList.contains('back-btn'))).toBe(true);

  await page.keyboard.press('Escape');
  await expect(page.locator('#groups-app')).toHaveClass(/active/);
  expect(await page.evaluate(() => document.activeElement && document.activeElement.dataset.group)).toBe('bad');
  await page.evaluate(() => window.renderGroupList());
  expect(await page.evaluate(() => document.activeElement && document.activeElement.dataset.group)).toBe('bad');
});

test('通讯录项为按钮：键盘 Enter 打开主页，Esc 返回焦点归位，重绘保焦点（v0.9.172）', async ({ page }) => {
  await bootZh(page);
  await page.evaluate(() => window.openApp('contacts'));
  await expect(page.locator('#contacts-app')).toHaveClass(/active/);
  const contact = page.locator('#contacts-list [data-contact]').first();
  await expect(contact).toBeVisible();
  // v0.9.186：查形状、取 id、聚焦都放在一次页面内原子操作里，避免重绘把句柄换成脱链节点
  const contactId = await page.evaluate(() => {
    const el = document.querySelector('#contacts-list [data-contact]');
    if(!el) return null;
    const shape = el.tagName + ':' + el.type;
    el.focus();
    return shape === 'BUTTON:button' ? el.getAttribute('data-contact') : 'BAD:' + shape;
  });
  expect(contactId && contactId.startsWith('BAD:')).toBeFalsy();
  expect(contactId).toBeTruthy();
  await page.keyboard.press('Enter');
  await expect(page.locator('#char-profile-screen')).toHaveClass(/active/);
  expect(await page.evaluate(() => document.activeElement && document.activeElement.classList.contains('back-btn'))).toBe(true);

  await page.keyboard.press('Escape');
  await expect(page.locator('#contacts-app')).toHaveClass(/active/);
  expect(await page.evaluate(() => document.activeElement && document.activeElement.dataset.contact)).toBe(contactId);
  await page.evaluate(() => window.renderContacts());
  expect(await page.evaluate(() => document.activeElement && document.activeElement.dataset.contact)).toBe(contactId);
});
