const {test, expect} = require('@playwright/test');

/* ===== v0.9.11 会话内选择排队：界面行为 =====
 * 背景：旧实现里同一会话后到的选择直接顶掉先到的，被顶掉那个的后续事件永远不会触发。
 * 实测分心玩家在江屿线会因此永久卡死（见 tools/choice_override_probe.mjs）。
 * 引擎层的排队逻辑由 test_regressions.js 与覆盖探测覆盖；这里验证的是界面上的两个行为：
 *   1. 回复第一个选择后，排队的第二个会自动出现，两个选择都被真正处理
 *   2. 邀约超时被系统清理时，界面上它的选项条立即收起
 */

test('会话内选择排队：回复第一个后第二个自动出现，两个都不丢（v0.9.11）', async ({page}) => {
  await page.goto('/');
  await page.locator('#lock-screen').click();
  await page.evaluate(() => {
    const e = window.__neonTest.engine;
    const conv = e.state.conversations.shenyan;
    // 保证用例独立：清掉这个会话可能已有的选择状态
    conv.pendingChoice = null;
    conv.choiceQueue = [];
    e._setPendingChoice(conv, {prompt: '排队测试一', options: [{text: '回答一', effects: {flags: {__queue_test_a: '1'}}}]});
    e._setPendingChoice(conv, {prompt: '排队测试二', options: [{text: '回答二', effects: {flags: {__queue_test_b: '1'}}}]});
    openConversation('shenyan');
  });

  // 界面显示的是先到的第一个；第二个在引擎里排队
  await expect(page.locator('#chat-prompt')).toHaveText('排队测试一');
  await expect(page.locator('#chat-options .chat-opt')).toHaveCount(1);
  await expect(page.locator('#chat-options .chat-opt')).toContainText('回答一');
  const queuedBefore = await page.evaluate(() => (window.__neonTest.engine.state.conversations.shenyan.choiceQueue || []).length);
  expect(queuedBefore).toBe(1);

  // 回复第一个
  await page.locator('#chat-options .chat-opt').click();
  // 约 0.7 秒后第二个自动出现（引擎刻意延后，避免被点击处理末尾的「收起选项条」清掉）
  await expect(page.locator('#chat-prompt')).toHaveText('排队测试二', {timeout: 5000});
  await expect(page.locator('#chat-options .chat-opt')).toContainText('回答二');
  const queuedAfter = await page.evaluate(() => (window.__neonTest.engine.state.conversations.shenyan.choiceQueue || []).length);
  expect(queuedAfter).toBe(0);

  // 回复第二个 → 没有更多排队的，选项条收起；两个选择的标记都生效，证明没有丢任何一个
  await page.locator('#chat-options .chat-opt').click();
  await expect(page.locator('#chat-input-bar')).toBeHidden();
  const result = await page.evaluate(() => {
    const e = window.__neonTest.engine;
    return {
      a: !!e.state.flags.__queue_test_a,
      b: !!e.state.flags.__queue_test_b,
      pending: !!e.state.conversations.shenyan.pendingChoice
    };
  });
  expect(result).toEqual({a: true, b: true, pending: false});
});

test('邀约超时被错过时，界面上它的选项条立即收起（v0.9.11）', async ({page}) => {
  await page.goto('/');
  await page.locator('#lock-screen').click();
  await page.evaluate(() => {
    const e = window.__neonTest.engine;
    const conv = e.state.conversations.luci;
    conv.pendingChoice = null;
    conv.choiceQueue = [];
    // 构造「一个待回复的邀约正亮出」的状态
    e.state.firedInvitations.inv_luci_school = true;
    e.state.invitations.push({id: 'inv_luci_school', status: 'pending', ts: Date.now()});
    conv.pendingChoice = {
      prompt: '陆辞在等你回复：', isInvitation: true, invitationId: 'inv_luci_school',
      options: [
        {text: '好，我去', effects: {thenEvent: '__inv_accept_inv_luci_school'}},
        {text: '抱歉，去不了', effects: {thenEvent: '__inv_decline_inv_luci_school'}}
      ]
    };
    openConversation('luci');
  });
  await expect(page.locator('#chat-prompt')).toHaveText('陆辞在等你回复：');
  await expect(page.locator('#chat-input-bar')).toBeVisible();

  // 模拟超时：系统按「错过」结算邀约
  await page.evaluate(() => window.__neonTest.engine.resolveInvitation('inv_luci_school', 'missed'));
  // 选项条应立即收起，玩家不会去点一个已经失效的邀约
  await expect(page.locator('#chat-input-bar')).toBeHidden();
  const stillPending = await page.evaluate(() => !!window.__neonTest.engine.state.conversations.luci.pendingChoice);
  expect(stillPending).toBe(false);
});

test('打开会话/群聊后 400ms 内切走，旧会话的延时选项不会串到新会话（v0.9.317）', async ({page}) => {
  await page.goto('/');
  await page.locator('#lock-screen').click();
  const res = await page.evaluate(async () => {
    const e = window.__neonTest.engine;
    const wait = ms => new Promise(r => setTimeout(r, ms));
    // ===== 单聊：打开有待答选择的 shenyan → 立刻返回 → 打开无选择的 susu =====
    const a = e.state.conversations.shenyan, b = e.state.conversations.susu;
    a.pendingChoice = null; a.choiceQueue = [];
    b.pendingChoice = null; b.choiceQueue = [];
    e._setPendingChoice(a, {prompt: 'A问题：今晚见吗？', options: [{text: 'A选项一'}, {text: 'A选项二'}]});
    openApp('messages');
    openConversation('shenyan');
    document.querySelector('#chat-screen .back-btn').click();
    openConversation('susu');
    await wait(650);
    const single = {
      name: document.querySelector('#chat-name').textContent,
      hidden: document.querySelector('#chat-input-bar').hidden,
      prompt: document.querySelector('#chat-prompt').textContent,
      opts: [...document.querySelectorAll('#chat-options .chat-opt')].map(x => x.textContent.trim())
    };
    // 正常路径仍要能显示：重新打开 shenyan，等延时后选项出现
    openConversation('shenyan');
    await wait(650);
    const singleNormal = {
      hidden: document.querySelector('#chat-input-bar').hidden,
      prompt: document.querySelector('#chat-prompt').textContent,
      opts: [...document.querySelectorAll('#chat-options .chat-opt')].map(x => x.textContent.trim())
    };
    // ===== 群聊：打开有待答选择的 gA → 立刻返回 → 打开无选择的 gB =====
    if(!e.state.groups) e.state.groups = {};
    e.state.groups.gA = { name: '测试群A', members: ['me', 'susu', 'shenyan'], messages: [{from: 'susu', text: 'A消息', time: '10:00', day: 1}], unread: 0, typing: false, pendingChoice: null, choiceQueue: [] };
    e.state.groups.gB = { name: '测试群B', members: ['me', 'luci', 'susu'], messages: [{from: 'luci', text: 'B消息', time: '10:00', day: 1}], unread: 0, typing: false, pendingChoice: null, choiceQueue: [] };
    e._setPendingChoice(e.state.groups.gA, {prompt: '群A投票：周末去哪？', options: [{text: '爬山'}, {text: '看电影'}]});
    openApp('groups');
    openGroupChat('gA');
    document.querySelector('#group-chat-screen .back-btn').click();
    openGroupChat('gB');
    await wait(650);
    const group = {
      name: document.querySelector('#group-chat-name').textContent,
      hidden: document.querySelector('#group-chat-input-bar').hidden,
      prompt: document.querySelector('#group-chat-prompt').textContent,
      opts: [...document.querySelectorAll('#group-chat-options .chat-opt')].map(x => x.textContent.trim())
    };
    // 正常路径仍要能显示：重新打开 gA，等延时后选项出现
    openGroupChat('gA');
    await wait(650);
    const groupNormal = {
      hidden: document.querySelector('#group-chat-input-bar').hidden,
      prompt: document.querySelector('#group-chat-prompt').textContent,
      opts: [...document.querySelectorAll('#group-chat-options .chat-opt')].map(x => x.textContent.trim())
    };
    return {single, singleNormal, group, groupNormal};
  });

  expect(res.single.name).toBe('苏苏');
  expect(res.single.hidden).toBe(true);
  expect(res.single.prompt).not.toContain('A问题');
  expect(res.single.opts).toEqual([]);

  expect(res.singleNormal.hidden).toBe(false);
  expect(res.singleNormal.prompt).toBe('A问题：今晚见吗？');
  expect(res.singleNormal.opts.length).toBe(2);

  expect(res.group.name).toBe('测试群B');
  expect(res.group.hidden).toBe(true);
  expect(res.group.prompt).not.toContain('群A投票');
  expect(res.group.opts).toEqual([]);

  expect(res.groupNormal.hidden).toBe(false);
  expect(res.groupNormal.prompt).toBe('群A投票：周末去哪？');
  expect(res.groupNormal.opts.length).toBe(2);
});
