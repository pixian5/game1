const { test, expect } = require('@playwright/test');

/* 通话计时与通话记录时长必须是真实的（v0.9.277）
 *
 * 修前两处玩家可见的假数据：
 *   1) 接听后来电屏的「通话中」下面那块 `#call-timer` 只被 `hidden=false`，从来没写过文本，
 *      也没有任何计时——玩家不知道自己聊了多久，看到的是一块空白；
 *   2) `ui/05_calls.js` 在接听瞬间就 `addCallLog(from,'incoming','03:24')`，时长写死 3 分 24 秒。
 *      聊 8 秒和聊 5 分钟，通话记录里都是 03:24。
 *
 * 现在：接听即计时（每秒刷新 mm:ss，走 setUiTimeout 续排，读档随 uiTimers 清掉），
 * 结束时把真实时长回填到那条记录。本用例钉住三件事：
 *   - 计时器确实在走（初值 00:00，3 秒后 ≥ 00:02 且不是 03:24）；
 *   - 通话记录最终时长 == 计时器最终值（不是占位 00:00，也不是写死的 03:24）；
 *   - 拒接仍然记 declined / 00:00（别把拒接也改成计时）。
 *
 * 只跑 chromium：通话界面与内核无关。
 */

/** 找一个脚本里带选项的通话事件，并把它叫起来 */
const pickCallEvent = () => {
  const events = window.__neonTest.engine.story.events || {};
  const withChoice = Object.keys(events).find(
    (k) => events[k] && events[k].type === 'call' && (events[k].script || []).some((l) => l.who === 'choice')
  );
  return withChoice || Object.keys(events).find((k) => events[k] && events[k].type === 'call');
};

async function boot(page) {
  await page.goto('/?debug=1', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine, null, { timeout: 30000 });
  await page.click('#lock-screen');
  await page.waitForTimeout(4500);   // 开局通知静默窗口，避免铃声/提示音干扰无关断言
}

test('接听后计时器真的在走，结束时通话记录写的是真实时长', async ({ page }) => {
  await boot(page);

  const callId = await page.evaluate(pickCallEvent);
  expect(callId, '前置不成立：找不到任何 call 类型剧情事件').toBeTruthy();

  // 叫起来电并接听
  const initial = await page.evaluate(async (id) => {
    window.__neonTest.engine.triggerCall(id);
    await new Promise((r) => setTimeout(r, 700));
    const accept = [...document.querySelectorAll('.screen.active button')].find((b) => /接听/.test(b.innerText));
    if (!accept) return { err: '没有接听按钮', screen: (document.querySelector('.screen.active') || {}).id };
    accept.click();
    await new Promise((r) => setTimeout(r, 300));
    const el = document.getElementById('call-timer');
    return { hidden: el ? el.hidden : null, text: el ? el.textContent : null, screen: (document.querySelector('.screen.active') || {}).id };
  }, callId);

  expect(initial.err, `前置不成立：${initial.err}（屏幕 ${initial.screen}）`).toBeUndefined();
  expect(initial.hidden, '接听后计时器应可见').toBe(false);
  expect(initial.text, '接听瞬间计时器应显示 00:00，而不是空白').toMatch(/^\d{2}:\d{2}$/);

  await page.waitForTimeout(3200);
  const after3s = await page.evaluate(() => document.getElementById('call-timer').textContent);
  expect(after3s, '3 秒后计时器应已走动').toMatch(/^\d{2}:\d{2}$/);
  const secs = Number(after3s.split(':')[1]);
  expect(secs, `3 秒后计时器应 ≥ 2 秒，实际 ${after3s}`).toBeGreaterThanOrEqual(2);

  // 把脚本走完（选项要真点，否则会停在等选择）
  const end = await page.evaluate(async () => {
    for (let i = 0; i < 120; i++) {
      const label = (document.getElementById('call-label') || {}).innerText || '';
      if (/通话结束/.test(label)) break;
      const choice = document.querySelector('#call-script .choices button');
      if (choice) { choice.click(); await new Promise((r) => setTimeout(r, 220)); continue; }
      await new Promise((r) => setTimeout(r, 300));
    }
    const timerText = (document.getElementById('call-timer') || {}).textContent || '';
    const log = (window.__neonTest.engine.state.callLog || [])[0] || null;
    return { timerText, label: (document.getElementById('call-label') || {}).innerText || '', log };
  });

  expect(end.label, '通话应能走到「通话结束」').toContain('通话结束');
  expect(end.log, '前置：接听应留下一条通话记录').toBeTruthy();
  expect(end.log.type).toBe('incoming');
  expect(end.log.duration, '通话记录时长不能是写死的 03:24').not.toBe('03:24');
  expect(end.log.duration, `通话记录时长应等于计时器最终值 ${end.timerText}`).toBe(end.timerText);
  expect(Number(end.timerText.split(':')[1]), '真实时长应 ≥ 2 秒（走完脚本远不止）').toBeGreaterThanOrEqual(2);
});

test('拒接仍然记 declined / 00:00，不该被改成计时', async ({ page }) => {
  await boot(page);

  const callId = await page.evaluate(pickCallEvent);
  const r = await page.evaluate(async (id) => {
    const e = window.__neonTest.engine;
    const before = (e.state.callLog || []).length;
    e.triggerCall(id);
    await new Promise((res) => setTimeout(res, 600));
    const btn = [...document.querySelectorAll('.screen.active button')].find((b) => /拒接|挂断/.test(b.innerText));
    if (!btn) return { err: '没有拒接按钮' };
    btn.click();
    await new Promise((res) => setTimeout(res, 700));
    return { before, after: (e.state.callLog || []).length, log: (e.state.callLog || [])[0] || null };
  }, callId);

  expect(r.err, `前置不成立：${r.err}`).toBeUndefined();
  expect(r.after, '拒接应新增一条通话记录').toBe(r.before + 1);
  expect(r.log.type).toBe('declined');
  expect(r.log.duration, '拒接没有通话时长，应保持 00:00').toBe('00:00');
});
