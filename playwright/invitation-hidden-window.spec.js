// v0.9.270 判据：切后台的这段时间不能算进邀约的"响应窗口"
//
// 缺陷（真机高频）：邀约超时按真实时间（`Date.now() - ts`）判 missed。玩家把游戏切到后台
// （回微信、锁屏过夜）时看不到屏幕、无法回应；回来第一次推进时间，所有 pending 邀约被一起判
// missed——一次掉 N×3 好感，还连弹多条"错过"通知（通知栈上限 3，多的直接丢）。
//
// 修法：`visibilitychange` 记前后台差值，回前台 `engine.compensateHiddenTime(delta)` 把 pending
// 邀约的 `ts` 往后推，等价于"后台不计时"。
//
// 本文件用可控时钟（覆盖 `Date.now`）把 5 分钟的"后台时长"精确复现，不需要真的等 5 分钟。

const { test, expect } = require('@playwright/test');

// 可控时钟：`window.__clockOffset` 加多少，`Date.now()` 就前进多少
function installClock(){
  const realNow = Date.now.bind(Date);
  window.__clockOffset = 0;
  Date.now = () => realNow() + window.__clockOffset;
  window.__visState = 'visible';
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    get(){ return window.__visState || 'visible'; },
  });
  Object.defineProperty(document, 'hidden', {
    configurable: true,
    get(){ return (window.__visState || 'visible') !== 'visible'; },
  });
}

// 造一条"只剩 10 秒"的 pending 邀约，返回它的 id 与超时秒数
async function seedPendingInvitation(page){
  return page.evaluate(() => {
    const engine = window.__neonEngine;
    const ids = Object.keys(engine.story.invitations || {});
    const id = ids[0];
    const inv = engine.story.invitations[id];
    const timeout = inv.timeoutSec || 120;
    engine.state.invitations = [{ id, status: 'pending', ts: Date.now() - (timeout - 10) * 1000 }];
    return { id, timeout };
  });
}

async function status(page, id){
  return page.evaluate((invId) => {
    const engine = window.__neonEngine;
    const p = (engine.state.invitations || []).find(x => x.id === invId);
    return {
      status: p ? p.status : null,
      resolved: !!(engine.state.resolvedInvitations && engine.state.resolvedInvitations[invId]),
    };
  }, id);
}

test.describe('邀约响应窗口不含后台时间', () => {
  test('切后台 5 分钟再回来：邀约不能被判错过', async ({ page }) => {
    await page.addInitScript(installClock);
    await page.goto('/index.html');
    await page.waitForFunction(() => !!window.__neonEngine);

    const { id } = await seedPendingInvitation(page);

    // 进后台 → 时钟前进 5 分钟 → 回前台
    await page.evaluate(() => {
      window.__visState = 'hidden';
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await page.evaluate(() => { window.__clockOffset += 300 * 1000; });
    await page.evaluate(() => {
      window.__visState = 'visible';
      document.dispatchEvent(new Event('visibilitychange'));
    });

    // 回前台后推进/检查一次（真实触发点在推进时间后）
    await page.evaluate(() => window.__neonEngine.checkInvitations());
    await page.waitForTimeout(120);

    const now = await status(page, id);
    expect(now.status, '后台 5 分钟不该把邀约判成错过').toBe('pending');
    expect(now.resolved, '不应被写入已结算').toBe(false);
  });

  test('前台同样时长必须照常判错过（补偿不能把超时废掉）', async ({ page }) => {
    await page.addInitScript(installClock);
    await page.goto('/index.html');
    await page.waitForFunction(() => !!window.__neonEngine);

    const { id } = await seedPendingInvitation(page);

    // 全程前台，只是时间过去了 5 分钟 —— 这是真的超时，必须判 missed
    await page.evaluate(() => { window.__clockOffset += 300 * 1000; });
    await page.evaluate(() => window.__neonEngine.checkInvitations());
    await page.waitForTimeout(120);

    const after = await status(page, id);
    expect(after.resolved, '前台超时必须照常结算为错过').toBe(true);
  });
});
