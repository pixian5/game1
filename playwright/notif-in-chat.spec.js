const { test, expect } = require('@playwright/test');

/* 通知横幅不得盖住玩家正在读的对话（v0.9.276）
 *
 * 背景：showNotif 对「某人发来消息」是无条件弹横幅，横幅贴在当前屏标题栏下方、最高可叠 3 条
 * （约 240px）。玩家正停在某个人的聊天里读消息时，那条消息已经由 conversationUpdate 直接
 * 渲染进对话正文，再弹一条同源横幅等于把刚出现的文字盖住——玩家必须等 5 秒横幅自己消失，
 * 或者先点掉横幅才能读完那句话。
 *
 * 修法：消息类通知（不带 onClick 的那些）在「当前就停在这个人的聊天里」时不弹横幅；
 * 系统类通知（礼物/收集/节日/新 App/新动态，都带 onClick）与跨会话消息一律照常提醒。
 * 本用例同时钉住两侧：同源去重不能顺手把「别人发消息」也吞掉。
 *
 * 只跑 chromium：通知横幅与渲染内核无关。
 */

const activeScreen = (page) => page.evaluate(() => (document.querySelector('.screen.active') || {}).id || '');

async function bootIntoChat(page, convId) {
  await page.goto('/?debug=1', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine, null, { timeout: 30000 });
  await page.click('#lock-screen');
  // 开局 4 秒是通知静默窗口，等它过去，否则「该弹的横幅」和「不该弹的横幅」都测不出来
  await page.waitForTimeout(4500);
  const ok = await page.evaluate((id) => {
    const e = window.__neonTest.engine;
    e.state.day = 12;
    e.state.minute = 720;
    e.emit('stateChange', e.state);
    if (typeof window.openConversation !== 'function') return false;
    window.openConversation(id);
    return true;
  }, convId);
  expect(ok, '前置不成立：没有 openConversation，无法进入会话').toBe(true);
  await page.waitForTimeout(500);
  expect(await activeScreen(page), '前置：应已进入 chat-screen').toBe('chat-screen');
}

const notifTexts = (page) => page.evaluate(() => {
  const stack = document.getElementById('notif-stack');
  return stack ? [...stack.querySelectorAll('.notif')].map((n) => n.innerText.replace(/\s+/g, ' ')) : [];
});

test('停在这个人的聊天里，收到他的消息不再弹同源横幅，内容直接进对话', async ({ page }) => {
  await bootIntoChat(page, 'shenyan');

  const before = await page.evaluate(() => {
    const body = document.getElementById('chat-body') || document.querySelector('.screen.active');
    return body ? body.innerText.length : 0;
  });

  await page.evaluate(() => {
    window.__neonTest.engine.queueMessage({ from: 'shenyan', text: '在看你刚才发的那条语音，听了三遍。' }, 0);
  });

  // 等消息真正落进对话（engine 有 typingTime 延迟，最多 3 秒）
  await page.waitForFunction(
    () => document.body.innerText.includes('听了三遍'),
    null,
    { timeout: 15000 }
  );

  const after = await page.evaluate(() => {
    const body = document.getElementById('chat-body') || document.querySelector('.screen.active');
    const msgs = [...document.querySelectorAll('.screen.active .msg')];
    return {
      len: body ? body.innerText.length : 0,
      lastMsg: msgs.length ? msgs[msgs.length - 1].innerText.replace(/\s+/g, ' ').slice(0, 60) : '',
      msgs: msgs.length,
    };
  });
  const texts = await notifTexts(page);

  expect(after.msgs, '前置：这条消息应已渲染成对话气泡').toBeGreaterThan(0);
  expect(after.lastMsg, '消息内容应出现在对话里').toContain('听了三遍');
  expect(after.len, '对话正文内容应因新消息变长').toBeGreaterThan(before);
  expect(
    texts.filter((t) => t.includes('听了三遍')),
    `玩家正停在这个人的聊天里，不该再弹同源横幅盖住对话；实际横幅：${texts.join(' | ') || '（空）'}`
  ).toHaveLength(0);
});

test('停在别人的聊天里，收到另一个人的消息仍然要提醒', async ({ page }) => {
  await bootIntoChat(page, 'shenyan');

  await page.evaluate(() => {
    window.__neonTest.engine.queueMessage({ from: 'luci', text: '路过你说过的那家店，替你买了一杯。' }, 0);
  });

  await page.waitForFunction(
    () => {
      const stack = document.getElementById('notif-stack');
      return stack && [...stack.querySelectorAll('.notif')].some((n) => n.innerText.includes('替你买了一杯'));
    },
    null,
    { timeout: 15000 }
  );

  const texts = await notifTexts(page);
  expect(texts.join(' | '), '跨会话消息必须照常提醒，否则去重就修过头了').toContain('替你买了一杯');
  expect(await activeScreen(page), '提醒不该把玩家从当前聊天里带走').toBe('chat-screen');
});
