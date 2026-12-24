const { test, expect } = require('@playwright/test');

/* 商店标价必须等于今日实际结算价（v0.9.278）
 *
 * 塔罗「好运」当日每件立减 hint×10%（`engine_content.js` 的 buyGift）。修前 ui/12_shop_mood.js
 * 另算一套：用原价 `item.price` 显示标价、并用原价判 `canAfford`。
 * 于是好运日、玩家金币落在原价与折后价之间时，按钮写着「金币不足」且 disabled——
 * 明明买得起却买不了（功能损失）；能买时又出现「标价 350、实扣 245」的账目错位。
 *
 * 现在两边共用 `engine.giftPrice(itemId)`：标价、canAfford、结算价三者同源。
 * 本用例钉住：
 *   - 好运日标价显示折后价（并保留原价划线），按钮可点；
 *   - 点下去实扣的钱 == 标签上写的折后价；
 *   - 没有好运的日子回到原价、按原价结算（别把折扣写成常驻）。
 */

const ITEM = 'vintage_cam';   // 350 元的复古胶卷相机；luck=3 → 7 折 245
const LUCK = 3;

async function boot(page, { luck = null } = {}) {
  await page.goto('/?debug=1', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine, null, { timeout: 30000 });
  await page.evaluate(() => { try { localStorage.clear(); } catch (_) {} });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine, null, { timeout: 30000 });
  await page.waitForTimeout(400);
  await page.click('#lock-screen');
  await page.waitForTimeout(4500);
  // 商店要第 4 天后才解锁；顺手把「今日塔罗」摆好
  await page.evaluate(async ({ lk }) => {
    const e = window.__neonTest.engine;
    for (let i = 0; i < 5; i++) { e.advanceToNextDay(10); await new Promise((r) => setTimeout(r, 120)); }
    await new Promise((r) => setTimeout(r, 500));
    e.state.todayFortune = lk == null
      ? null
      : { day: e.state.day, card: 'fortune_luck', hint: { type: 'luck', value: lk } };
  }, { lk: luck });
}

/** 设金币（不触发商店重渲染，需在进店前调用），再点图标进商店 */
async function enterShopWithCoins(page, coins) {
  await page.evaluate((c) => {
    const e = window.__neonTest.engine;
    e.state.coins = c;
    e.emit('stateChange', e.state);
  }, coins);
  await page.evaluate(async () => {
    const icon = document.querySelector('[data-app="shop"]');
    if (icon) { icon.scrollIntoView({ block: 'center' }); await new Promise((r) => setTimeout(r, 200)); icon.click(); }
    await new Promise((r) => setTimeout(r, 700));
  });
  await expect(page.locator('#shop-app')).toHaveClass(/active/);
}

test('好运日：标价是折后价、按钮可点、实扣等于标价', async ({ page }) => {
  await boot(page, { luck: LUCK });

  const quote = await page.evaluate((id) => window.__neonTest.engine.giftPrice(id), ITEM);
  expect(quote.discounted, `前置：luck=${LUCK} 应当打折`).toBe(true);
  expect(quote.price).toBeLessThan(quote.basePrice);

  // 金币卡在「折后价之上、原价之下」——修前这里按钮是灰的，玩家买不了
  await enterShopWithCoins(page, quote.price + 10);

  const ui = await page.evaluate((id) => {
    const btn = document.querySelector(`[data-buy="${id}"]`);
    const priceEl = btn ? btn.closest('.shop-item').querySelector('.shop-item-price') : null;
    return {
      priceText: priceEl ? priceEl.textContent.replace(/\s+/g, ' ').trim() : null,
      priceData: priceEl ? priceEl.dataset.price : null,
      btnText: btn ? btn.textContent.trim() : null,
      disabled: btn ? btn.disabled : null,
      coins: window.__neonTest.engine.state.coins,
    };
  }, ITEM);

  expect(ui.disabled, `金币 ${ui.coins} 已够折后价 ${quote.price}，按钮不该是灰的`).toBe(false);
  expect(ui.btnText).toBe('购买');
  expect(Number(ui.priceData), '标价（data-price）应是折后价').toBe(quote.price);
  expect(ui.priceText, '标签上要能读到折后价').toContain(String(quote.price));
  expect(ui.priceText, '原价应划线保留，玩家能看出在打折').toContain(String(quote.basePrice));

  const paid = await page.evaluate(async (id) => {
    const e = window.__neonTest.engine;
    const before = e.state.coins;
    document.querySelector(`[data-buy="${id}"]`).click();
    await new Promise((r) => setTimeout(r, 500));
    return { before, after: e.state.coins, inv: e.state.inventory.filter((g) => g.id === id).length };
  }, ITEM);

  expect(paid.before - paid.after, '实扣金额必须等于标签上的折后价').toBe(quote.price);
  expect(paid.inv, '买到的东西要进背包').toBe(1);
});

test('没有好运的日子：原价标价、按原价结算', async ({ page }) => {
  await boot(page, { luck: null });

  const quote = await page.evaluate((id) => window.__neonTest.engine.giftPrice(id), ITEM);
  expect(quote.discounted, '前置：没抽塔罗不该打折').toBe(false);
  expect(quote.price).toBe(quote.basePrice);

  await enterShopWithCoins(page, quote.price + 50);

  const ui = await page.evaluate((id) => {
    const btn = document.querySelector(`[data-buy="${id}"]`);
    const priceEl = btn.closest('.shop-item').querySelector('.shop-item-price');
    return { priceData: Number(priceEl.dataset.price), text: priceEl.textContent.trim(), disabled: btn.disabled };
  }, ITEM);

  expect(ui.priceData, '原价日标价应是原价').toBe(quote.basePrice);
  expect(ui.text).toBe(`💰 ${quote.basePrice}`);
  expect(ui.disabled).toBe(false);

  const paid = await page.evaluate(async (id) => {
    const e = window.__neonTest.engine;
    const before = e.state.coins;
    document.querySelector(`[data-buy="${id}"]`).click();
    await new Promise((r) => setTimeout(r, 500));
    return { before, after: e.state.coins };
  }, ITEM);
  expect(paid.before - paid.after).toBe(quote.basePrice);
});
