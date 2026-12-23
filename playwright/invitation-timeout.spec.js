const { test, expect } = require('@playwright/test');

/* ===== 邀约超时必须是「错过」，绝不能是「接受」（0.9.258 测试轮）=====
 * 用户明确要求：choice.timeout 不接邀约。这里把契约锁死。
 * 现状（已核实）：邀约 choice 自己**不带 timeout**（UI 的倒计时/自动选默认项管不到邀约），
 * 超时由引擎 checkInvitations() 按真实时间判 missed：好感 -3 + 触发 missEvent。
 * 本用例验：①邀约上没有任何 timeout 字段；②超时后 resolvedInvitations=missed、好感下降、
 * 残留选项被清掉；③绝不会变成 accepted。
 */

const INV = 'inv_shenyan_studio';

async function enterGame(page) {
  await page.goto('/?debug=1');
  await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine, null, { timeout: 20000 });
  await page.evaluate(() => { try { localStorage.clear(); } catch (_) {} });
  await page.click('#lock-screen');
  await page.waitForSelector('#home-screen.active', { timeout: 10000 });
  await page.evaluate(async () => {
    const e = window.__neonTest.engine;
    e.state.day = 12;
    e.state.minute = 20 * 60;
    e.state.flags = e.state.flags || {};
    delete e.state.flags.route;
    e.state.affection = e.state.affection || {};
    e.state.affection.shenyan = 6;
    e.state.firedInvitations = {};
    e.state.invitations = [];
    e.emit('stateChange', e.state);
    await new Promise((r) => setTimeout(r, 300));
  });
}

test('邀约不带 timeout，超时按「错过」结算而不是「接受」（0.9.258 测试轮）', async ({ page }) => {
  await enterGame(page);

  // 1) 触发邀约，等消息真正送达（queueMessage 会按 delay + 打字时间排到 pendingMessages，实测约 2~4 秒）
  await page.evaluate(() => window.__neonTest.engine.checkInvitations());
  await page.waitForFunction(() => {
    const c = window.__neonTest.engine.state.conversations.shenyan;
    return !!(c && c.pendingChoice && c.pendingChoice.isInvitation);
  }, null, { timeout: 15000 });
  const delivered = await page.evaluate(async (invId) => {
    const e = window.__neonTest.engine;
    const conv = e.state.conversations.shenyan;
    const pc = conv && conv.pendingChoice;
    const pending = e.state.invitations.find((x) => x.id === invId);
    return {
      hasPending: !!pending,
      status: pending ? pending.status : null,
      choiceIsInvitation: !!(pc && pc.isInvitation),
      choiceInvitationId: pc ? pc.invitationId : null,
      hasTimeoutField: !!(pc && ('timeout' in pc)),
      optionTexts: pc ? pc.options.map((o) => o.text) : [],
    };
  }, INV);

  expect(delivered.hasPending).toBe(true);
  expect(delivered.status).toBe('pending');
  expect(delivered.choiceIsInvitation).toBe(true);
  expect(delivered.choiceInvitationId).toBe(INV);
  // 关键：邀约上不能有 timeout，否则 UI 的「超时选默认项」会替玩家作答
  expect(delivered.hasTimeoutField).toBe(false);
  expect(delivered.optionTexts[0]).toBe('好，我去');

  // 2) 把邀约时间推到 120 秒之前，让它超时
  const after = await page.evaluate(async (invId) => {
    const e = window.__neonTest.engine;
    const before = e.state.affection.shenyan;
    const p = e.state.invitations.find((x) => x.id === invId);
    p.ts = Date.now() - 200 * 1000;
    e.checkInvitations();
    await new Promise((r) => setTimeout(r, 300));
    const conv = e.state.conversations.shenyan;
    return {
      resolved: e.state.resolvedInvitations[invId] || null,
      affectionBefore: before,
      affectionAfter: e.state.affection.shenyan,
      pendingChoiceCleared: !(conv && conv.pendingChoice && conv.pendingChoice.invitationId === invId),
      status: p.status,
    };
  }, INV);

  expect(after.resolved).toBe('missed');
  expect(after.status).toBe('missed');
  // 好感必须真的掉了 3（miss 的代价），而不是被当成接受
  expect(after.affectionAfter).toBe(after.affectionBefore - 3);
  expect(after.pendingChoiceCleared).toBe(true);
});
