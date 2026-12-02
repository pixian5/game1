const { test, expect } = require('@playwright/test');

// v0.9.36：390×844 移动端全流程回归。
// 每条路线固定 6 步：新游戏 → 选路线 → 最终关键选择 → 结局 → 手动存档 → 刷新后读档。
// 用真实 UI 按钮（锁屏、路线弹窗、旁白选项、存档 App、继续/读取）推进；
// 只在选路线后把 day 拨到最终抉择的保底日，避免跑满 21 天，其余状态仍由剧情事件真实生成。
const ROUTES = [
  { id: 'shenyan', name: '沈砚之', finalEvent: 'route_shenyan_end_check' },
  { id: 'luci', name: '陆辞', finalEvent: 'route_luci_end_check' },
  { id: 'jiangyu', name: '江屿', finalEvent: 'route_jiangyu_end_check' },
];

test.describe('移动端全流程（390×844）', () => {
  test.setTimeout(60000);
  // 只在 Chromium 项目运行；Firefox/WebKit 由 playwright.config.js 的 testIgnore 排除。
  test.use({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
  });

  for (const route of ROUTES) {
    test(`${route.name}线：新游戏→选路线→关键选择→结局→存档→读档`, async ({ page }) => {
      const pageErrors = [];
      page.on('pageerror', error => pageErrors.push(String(error).slice(0, 300)));
      let passed = 0;

      await page.goto('/');
      await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine, null, { timeout: 20000 });
      await expect(page.locator('#lock-screen')).toHaveClass(/active/);
      await page.locator('#lock-screen').click();
      await expect(page.locator('#home-screen')).toHaveClass(/active/);
      passed++;

      // 选路线：调度真实 route_choice_trigger，点击路线弹窗按钮。
      await page.evaluate(() => window.__neonTest.engine.scheduleEvent('route_choice_trigger'));
      await expect(page.locator('#route-choice-modal')).toBeVisible({ timeout: 5000 });
      await page.locator(`#route-choice-modal [data-route="${route.id}"]`).click();
      await expect.poll(() => page.evaluate(() => window.__neonTest.engine.state.route)).toBe(route.id);
      passed++;

      // 关键选择：把日期拨到 finaleGate，再调度真实最终抉择事件；选择 GOOD 分支。
      await page.evaluate(({ eventId }) => {
        const engine = window.__neonTest.engine;
        engine.state.day = Number(engine.story.finaleGate) || 13;
        engine.scheduleEvent(eventId);
      }, { eventId: route.finalEvent });
      const narratorModal = page.locator('#narrator-choice-modal');
      await expect(narratorModal).toBeVisible({ timeout: 10000 });
      await expect(narratorModal).toContainText('你的最后抉择');
      await narratorModal.locator('[data-narrator-choice="0"]').click();
      passed++;

      // 结局：真实 __*_end_judge 事件应落到 GOOD END。
      await expect(page.locator('#ending-screen')).toHaveClass(/active/, { timeout: 10000 });
      const endingId = await page.evaluate(() => window.__neonTest.engine.state.lastEndingId);
      expect(endingId).toMatch(new RegExp(`^${route.id}_`));
      passed++;

      // 存档：从结局屏回主屏，用存档 App 的「写入」按钮写 slot1。
      await page.evaluate(() => window.showScreen('home'));
      // 结局落地时可能正播「时间推进」遮罩，等它退场再点图标；真实玩家同样要等。
      await expect(page.locator('#time-adv')).toBeHidden({ timeout: 6000 }).catch(() => {});
      await page.locator('#app-grid [data-app="saves"]').click();
      await expect(page.locator('#saves-app')).toHaveClass(/active/);
      await page.locator('[data-save-action="write"][data-slot="slot1"]').click();
      await expect(page.locator('#toast')).toContainText('已保存到');
      await expect.poll(() => page.evaluate(() => window.__neonTest.engine.hasSave('slot1'))).toBe(true);
      passed++;

      // 读档：刷新后从存档 App 读取 slot1，应恢复同一路线与同一结局。
      await page.reload();
      await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine, null, { timeout: 20000 });
      // 存档发生在结局后，读回时可能还有路线遗留的来电。这里只做「有就挂断」，
      // 不把出现来电当成读档前置条件：三项目并发时恢复较慢，硬等会让用例假失败。
      await page.waitForFunction(() => document.querySelector('#incoming-call.active') || document.querySelector('#ending-screen.active'), null, { timeout: 2000 }).catch(() => {});
      if(await page.locator('#incoming-call.active').isVisible().catch(() => false)){
        await page.locator('[data-call="decline"]').click();
      }
      // 来电挂断后不保证回到锁屏；读档入口在存档 App，直接回主屏打开。
      await page.evaluate(() => window.showScreen('home'));
      await expect(page.locator('#home-screen')).toHaveClass(/active/);
      await page.locator('#app-grid [data-app="saves"]').click();
      await page.locator('[data-save-action="load"][data-slot="slot1"]').click();
      // 读档恢复的 pending interactions 里可能还有来电；等来电/结局屏出现后再挂断。
      await page.waitForFunction(() => document.querySelector('#incoming-call.active') || document.querySelector('#ending-screen.active'), null, { timeout: 15000 }).catch(() => {});
      if(await page.locator('#incoming-call.active').isVisible().catch(() => false)){
        await page.locator('[data-call="decline"]').click();
      }
      await expect(page.locator('#ending-screen')).toHaveClass(/active/, { timeout: 10000 });
      const loaded = await page.evaluate(() => ({
        route: window.__neonTest.engine.state.route,
        ending: window.__neonTest.engine.state.lastEndingId,
        ended: window.__neonTest.engine.state.ended,
      }));
      expect(loaded).toEqual({ route: route.id, ending: endingId, ended: true });
      passed++;

      expect(pageErrors, `pageerror: ${pageErrors.join(' | ')}`).toEqual([]);
      console.log(`[mobile-flow] ${route.name} 通过 ${passed}/6，ending=${endingId}，pageerror=${pageErrors.length}`);
    });
  }
});
