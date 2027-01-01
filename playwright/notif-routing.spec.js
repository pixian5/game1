const { test, expect } = require('@playwright/test');

/* 系统类通知的点击去向（v0.9.275）
 *
 * 背景：showNotif(from, text, onClick) 在不传 onClick 时会 `openConversation(from)`——
 * 这对「某人发来消息」是对的，但游戏里还有一批**系统通知**也复用了它，只是借某个角色当头像：
 *   ✦ 新收集 / 今日节日 / 📱 新 App 上线 / 收到礼物 / 发了新动态
 * 于是玩家点「📱 新 App 上线：成就」，被丢进“苏苏”的聊天；苏苏当时没有消息时就是一片空白，
 * 玩家既看不到那个新 App，也不知道自己点到了什么。四条链各自补了 onClick 直达对应 App，
 * 本用例在真实点击路径上钉住这个契约（不传 onClick 就会落进 chat-screen，用例必红）。
 *
 * 只跑 chromium：通知跳转与内核无关，三内核各跑一遍纯属浪费。
 */

const CASES = [
  {
    name: '今日节日 → 节日历',
    emit: ['holidayTriggered', { holiday: { name: '小年' }, date: 'day25' }],
    keyText: '节日',
    expectScreen: 'calendar2-app',
  },
  {
    name: '新动态 → 朋友圈',
    emit: ['momentPosted', { moment: { author: 'luci', text: '今天的光线很适合拍照，可惜好照片都是等出来的。' } }],
    keyText: '新动态',
    expectScreen: 'moments-app',
  },
  {
    name: '新收集 → 图鉴',
    emit: ['itemCollected', { item: { name: '霓城夜景明信片' }, itemId: 'notif-routing-1' }],
    keyText: '新收集',
    expectScreen: 'collection-app',
  },
  {
    name: '收到礼物 → 礼店',
    emit: ['giftGiven', { to: 'shenyan', itemId: 'gift-1', mult: 1, gain: 3, reaction: 'smile' }],
    keyText: '收到礼物',
    expectScreen: 'shop-app',
  },
];

const activeScreen = (page) => page.evaluate(() => (document.querySelector('.screen.active') || {}).id || '');

test('系统类通知点击直达对应 App（不再落进某个人的聊天）', async ({ page }) => {
  await page.goto('/?debug=1', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine, null, { timeout: 30000 });
  await page.click('#lock-screen');   // 解锁进主屏

  // 把状态推到「这些 App 都已解锁」的阶段：否则 openApp 会被 24_app_unlock 的未解锁拦截挡下，
  // 用例就变成在测拦截器而不是在测跳转。
  const unlocked = await page.evaluate(() => {
    const e = window.__neonTest.engine;
    e.state.day = 25;
    e.state.minute = 720;
    e.state.affection = { shenyan: 60, luci: 60, jiangyu: 60, susu: 60 };
    e.state.collected = ['notif-a', 'notif-b'];   // 图鉴解锁条件：已收集 ≥2
    e.emit('stateChange', e.state);
    return [...window.__neonAppUnlock.compute(e.state)];
  });
  for (const app of ['collection', 'calendar2', 'moments', 'shop']) {
    expect(unlocked, `前置条件不成立：${app} 仍未解锁，用例会误判`).toContain(app);
  }

  // 开局 4 秒是通知静默窗口（21_init 的 muteNotifs(4000)），等过去再触发，否则通知根本不会出现。
  await page.waitForTimeout(4500);

  for (const c of CASES) {
    const r = await page.evaluate(async ([evt, payload, keyText]) => {
      const e = window.__neonTest.engine;
      const stack = document.getElementById('notif-stack');
      stack.innerHTML = '';
      // 回到首页，保证「跳转成功」不是继承了上一轮的屏幕
      for (let i = 0; i < 4; i++) {
        const back = document.querySelector('.screen.active .back-btn');
        if (!back) break;
        back.click();
        await new Promise((res) => setTimeout(res, 250));
      }
      if ((document.querySelector('.screen.active') || {}).id !== 'home-screen') {
        // 兜底：某些二级浮层没有 back-btn，直接展示主屏（前置条件，不是被测行为）
        if (window.showScreen) window.showScreen('home');
      }
      await new Promise((res) => setTimeout(res, 350));
      const before = (document.querySelector('.screen.active') || {}).id || '';
      e.emit(evt, payload);
      await new Promise((res) => setTimeout(res, 600));
      const items = [...stack.querySelectorAll('.notif')];
      const target = items.find((n) => n.innerText.includes(keyText));
      const seen = items.map((n) => n.innerText.replace(/\s+/g, ' ').slice(0, 24));
      if (target) target.click();
      await new Promise((res) => setTimeout(res, 700));
      return {
        before,
        seen,
        clicked: !!target,
        after: (document.querySelector('.screen.active') || {}).id || '',
      };
    }, [c.emit[0], c.emit[1], c.keyText]);

    expect(r.clicked, `没找到「${c.name}」的通知横幅，实际横幅：${r.seen.join(' | ') || '（空）'}`).toBe(true);
    expect(r.before, '前置：点击前应已回到首页').toBe('home-screen');
    expect(
      r.after,
      `点「${c.name}」应进 ${c.expectScreen}，实际停在 ${r.after}`
        + (r.after === 'chat-screen' ? '（说明这条通知没传 onClick，退回了默认的“打开某人的聊天”）' : '')
    ).toBe(c.expectScreen);
  }
});

test('第 1 天节日历未解锁时，点「今日节日」通知展示节日正文而不是死出口（v0.9.320）', async ({ page }) => {
  await page.goto('/?debug=1', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine, null, { timeout: 30000 });
  await page.click('#lock-screen');
  await page.waitForSelector('#home-screen.active', { timeout: 10000 });
  // 等过开局 4 秒通知静默窗口，否则下面触发的节日通知会被吞掉
  await page.waitForTimeout(4300);
  const r = await page.evaluate(async () => {
    const e = window.__neonTest.engine;
    const stack = document.getElementById('notif-stack');
    const ms = document.getElementById('milestone-notif-stack');
    stack.innerHTML = '';
    if (ms) ms.innerHTML = '';
    const date = e.getDateLabel();
    const holidayToday = window.STORY.seasons.holidays[`${date.month}-${date.date}`];
    const unlockedBefore = window.__neonAppUnlock.compute(e.state).has('calendar2');
    // 第 1 天（固定 7 月 15 日）首次推进时间必触发 checkHoliday → 抵达霓城纪念日
    e.advanceTime(60);
    await new Promise((res) => setTimeout(res, 600));
    const items = [...stack.querySelectorAll('.notif')];
    const target = items.find((n) => n.innerText.includes('今日节日'));
    const seen = items.map((n) => n.innerText.replace(/\s+/g, ' ').slice(0, 24));
    if (target) target.click();
    await new Promise((res) => setTimeout(res, 350));
    const toastEl = document.getElementById('toast');
    return {
      holidayId: holidayToday && holidayToday.id,
      unlockedBefore,
      seen,
      clicked: !!target,
      active: (document.querySelector('.screen.active') || {}).id || '',
      toast: toastEl && !toastEl.hidden ? toastEl.textContent : '',
      milestoneText: ms ? ms.textContent : '',
      calendar2UnlockedNow: window.__neonAppUnlock.compute(e.state).has('calendar2'),
    };
  });
  expect(r.holidayId, '前置：第 1 天应固定为「抵达霓城纪念日」').toBe('arrive_day');
  expect(r.unlockedBefore, '前置：第 1 天节日历不应已解锁（若已解锁测的就不是未解锁分支）').toBe(false);
  expect(r.clicked, `没找到「今日节日」通知横幅，实际：${r.seen.join(' | ') || '（空）'}`).toBe(true);
  expect(r.toast, '未解锁时点击不应再弹「还没上线」的死出口 toast').not.toContain('还没上线');
  expect(r.active, '未解锁点击后不应误切到其他屏').toBe('home-screen');
  expect(r.milestoneText, '未解锁时应展示节日正文（含节日名）').toContain('抵达霓城纪念日');
  expect(r.milestoneText, '未解锁时应展示节日正文（含正文内容）').toContain('你第一次踏上霓城');
  expect(r.calendar2UnlockedNow, '点通知不应绕过解锁规则提前把节日历解锁').toBe(false);
});

test('新开局首条新收集通知不被换局清空，收集柜未解锁时点击展示物品详情而不是死出口（v0.9.321）', async ({ page }) => {
  await page.goto('/?debug=1', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine, null, { timeout: 30000 });
  // 开局 newGame 会同步发放首件明信片并触发「新收集」通知；此时收集柜要到第 2 件才解锁。
  // 这一步要在 4 秒静默窗口前读：通知若被 newGame 监听清掉，这里直接是空的。
  const init = await page.evaluate(() => {
    const e = window.__neonTest.engine;
    const stack = document.getElementById('notif-stack');
    return {
      day: e.state.day,
      collected: e.state.collected.slice(),
      collectionUnlocked: window.__neonAppUnlock.compute(e.state).has('collection'),
      notif: stack ? stack.innerText.replace(/\s+/g, ' ').trim() : '',
    };
  });
  expect(init.day).toBe(1);
  expect(init.collected).toContain('postcard_neon');
  expect(init.collectionUnlocked, '前置：第 1 天只有 1 件收集品，收集柜应尚未解锁').toBe(false);
  expect(init.notif, '新开局的首条「新收集」通知不应被同拍 newGame 清空').toContain('新收集：霓城夜景明信片');

  await page.click('#lock-screen');
  await page.waitForSelector('#home-screen.active', { timeout: 10000 });
  await page.waitForTimeout(200);
  const notif = page.locator('#notif-stack .notif', { hasText: '新收集' }).first();
  await expect(notif).toBeVisible();
  await notif.click();
  await page.waitForTimeout(350);
  const afterClick = await page.evaluate(() => {
    const e = window.__neonTest.engine;
    const toastEl = document.getElementById('toast');
    const ms = document.getElementById('milestone-notif-stack');
    return {
      active: (document.querySelector('.screen.active') || {}).id || '',
      toast: toastEl && !toastEl.hidden ? toastEl.textContent : '',
      milestoneText: ms ? ms.textContent : '',
      collectionUnlockedNow: window.__neonAppUnlock.compute(e.state).has('collection'),
    };
  });
  expect(afterClick.toast, '未解锁时点「新收集」不应弹「还没上线」的死出口 toast').not.toContain('还没上线');
  expect(afterClick.active, '未解锁点击后应留在当前屏').toBe('home-screen');
  expect(afterClick.milestoneText, '未解锁时应展示物品名').toContain('霓城夜景明信片');
  expect(afterClick.milestoneText, '未解锁时应展示物品描述').toContain('霓城的夜，像谁的心事');
  expect(afterClick.collectionUnlockedNow, '点通知不应绕过解锁规则提前打开收集柜').toBe(false);

  // 重开一局：上一局残留通知必须清掉，但新一局自己的首条「新收集」通知要保留。
  // 先等过 4 秒通知静默窗口，再造一条旧局消息通知。
  await page.waitForTimeout(4300);
  const afterRestart = await page.evaluate(async () => {
    const e = window.__neonTest.engine;
    const stack = document.getElementById('notif-stack');
    const ms = document.getElementById('milestone-notif-stack');
    if (stack) stack.innerHTML = '';
    if (ms) ms.innerHTML = '';
    e.emit('messageReceived', { from: 'luci', text: '旧局遗留通知' });
    await new Promise((res) => setTimeout(res, 150));
    const staleBefore = stack ? stack.innerText.replace(/\s+/g, ' ').trim() : '';
    e.newGame();
    await new Promise((res) => setTimeout(res, 200));
    return {
      staleBefore,
      notif: stack ? stack.innerText.replace(/\s+/g, ' ').trim() : '',
      day: e.state.day,
      collected: e.state.collected.slice(),
      collectionUnlocked: window.__neonAppUnlock.compute(e.state).has('collection'),
    };
  });
  expect(afterRestart.staleBefore, '前置：造出的旧局通知应已显示').toContain('旧局遗留通知');
  expect(afterRestart.notif, '重开一局应清掉上一局残留通知').not.toContain('旧局遗留通知');
  expect(afterRestart.notif, '重开一局后新一局自己的「新收集」通知应保留').toContain('新收集：霓城夜景明信片');
  expect(afterRestart.day).toBe(1);
  expect(afterRestart.collected).toContain('postcard_neon');
  expect(afterRestart.collectionUnlocked).toBe(false);
});
