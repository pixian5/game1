// v0.9.190：「继续游戏」这条读档入口此前完全没有用例覆盖（全仓 grep 0 命中）。
// 两个关键行为钉住：
//   1. 带待处理交互（route_choice）的存档，点「继续游戏」后弹窗必须恢复，且焦点落在第一个选项；
//   2. 无待处理交互的存档，点「继续游戏」后进主屏，焦点按 0.9.183 的切屏焦点策略落到主屏标题/首控件。
// 背景：锁屏的解锁有两条路径——点整屏/上滑（unlock）与「继续游戏」（data-action="continue-game"）。
// 两条路径都必须能恢复待处理弹窗，否则读档进来的玩家会「看不到该回答的问题」。
const { test, expect } = require('@playwright/test');

test.describe('锁屏「继续游戏」读档入口', () => {
  test('有待回答的路线选择：继续游戏后弹窗恢复、焦点在首选项（v0.9.190）', async ({ page }) => {
    await page.goto('/');
    await page.evaluate(() => {
      const e = window.__neonTest.engine;
      const routeId = Object.entries(e.story.events).find(([, evt]) => evt.type === 'route_choice')[0];
      e.scheduleEvent(routeId);
      e.save('slot1');
    });
    await page.reload();
    await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine, null, { timeout: 20000 });
    const btn = page.locator('#lock-continue-btn');
    await expect(btn).toBeVisible();
    await btn.click();
    await expect(page.locator('#route-choice-modal')).toBeVisible();
    const focus = await page.evaluate(() => {
      const ae = document.activeElement;
      const modal = document.getElementById('route-choice-modal');
      return { inModal: !!modal && modal.contains(ae), tag: ae && ae.tagName, isFirst: !!(modal && modal.querySelector('[data-route]') === ae) };
    });
    expect(focus.inModal, JSON.stringify(focus)).toBe(true);
    expect(focus.isFirst, JSON.stringify(focus)).toBe(true);
    // 读档后锁屏必须已经让位，不能盖在弹窗底下仍处于 active
    await expect(page.locator('#lock-screen')).not.toHaveClass(/active/);
  });

  test('无待处理交互：继续游戏后进主屏、焦点离开锁屏（v0.9.190）', async ({ page }) => {
    await page.goto('/');
    await page.evaluate(() => {
      const e = window.__neonTest.engine;
      e.advanceTime(40);
      e.save('slot1');
    });
    await page.reload();
    await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine, null, { timeout: 20000 });
    const btn = page.locator('#lock-continue-btn');
    await expect(btn).toBeVisible();
    await btn.click();
    await expect(page.locator('#home-screen')).toHaveClass(/active/);
    await expect(page.locator('#lock-screen')).not.toHaveClass(/active/);
    const focus = await page.evaluate(() => {
      const ae = document.activeElement;
      const lock = document.getElementById('lock-screen');
      return { inLock: !!lock && lock.contains(ae), tag: ae && ae.tagName, id: ae && ae.id };
    });
    // 焦点不能留在已经隐藏的锁屏按钮上（否则读屏会「念一个看不见的控件」）
    expect(focus.inLock, JSON.stringify(focus)).toBe(false);
  });

  test('有待回答的旁白抉择：继续游戏后弹窗恢复、焦点在首选项（v0.9.191）', async ({ page }) => {
    await page.goto('/');
    const seeded = await page.evaluate(() => {
      const e = window.__neonTest.engine;
      e.state.pendingInteractions.push({
        id: 'narrator:probe',
        type: 'narrator_choice',
        choice: { prompt: '继续游戏后该看到什么？', options: [{ text: '旁白弹窗' }, { text: '什么都没有' }] },
      });
      window.InteractionQueue.syncLegacy(e.state);
      e.save('slot1');
      return e.state.pendingInteraction && e.state.pendingInteraction.type;
    });
    expect(seeded).toBe('narrator_choice');

    await page.reload();
    await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine, null, { timeout: 20000 });
    await page.locator('#lock-continue-btn').click();
    await expect(page.locator('#narrator-choice-modal')).toBeVisible();
    const focus = await page.evaluate(() => {
      const ae = document.activeElement;
      const modal = document.getElementById('narrator-choice-modal');
      return { inModal: !!modal && modal.contains(ae), isFirst: !!(modal && modal.querySelector('[data-narrator-choice]') === ae) };
    });
    expect(focus.inModal, JSON.stringify(focus)).toBe(true);
    expect(focus.isFirst, JSON.stringify(focus)).toBe(true);
    await expect(page.locator('#lock-screen')).not.toHaveClass(/active/);
  });

  // v0.9.192：encounter（遭遇）走的是又一条恢复分支（showEncounter → showScreen('encounter')）。
  // 探针实测过：界面能恢复、选项也在，但 focusNewScreen 走不到（读档队列会连调同一屏，
  // showScreen 的 prev===target 不进焦点迁移），最后 activeElement 停在 BODY——读屏用户「什么都没选中」。
  // 这里钉住两件事：遭遇屏恢复 + 焦点落在第一个遭遇选项上。
  test('有待回答的遭遇：继续游戏后遭遇屏恢复、焦点在首个选项（v0.9.192）', async ({ page }) => {
    await page.goto('/');
    const seeded = await page.evaluate(() => {
      const e = window.__neonTest.engine;
      e.scheduleEvent('inv_shenyan_studio_scene');
      e.save('slot1');
      return e.getPendingInteractions().map((x) => x.type);
    });
    expect(seeded).toContain('encounter');

    await page.reload();
    await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine, null, { timeout: 20000 });
    await page.locator('#lock-continue-btn').click();
    await expect(page.locator('#encounter-screen')).toHaveClass(/active/);
    const options = page.locator('#encounter-options button');
    await expect(options).toHaveCount(3);

    const focus = await page.evaluate(() => {
      const ae = document.activeElement;
      const screen = document.getElementById('encounter-screen');
      const first = document.querySelector('#encounter-options button');
      return {
        tag: ae ? ae.tagName : null,
        inScreen: !!screen && screen.contains(ae),
        isFirst: !!first && first === ae,
        onBody: ae === document.body,
      };
    });
    expect(focus.onBody, JSON.stringify(focus)).toBe(false);
    expect(focus.inScreen, JSON.stringify(focus)).toBe(true);
    expect(focus.isFirst, JSON.stringify(focus)).toBe(true);
    await expect(page.locator('#lock-screen')).not.toHaveClass(/active/);
  });
});
