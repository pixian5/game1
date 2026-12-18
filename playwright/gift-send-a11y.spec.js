const { test, expect } = require('@playwright/test');

/* ===== v0.9.180：赠礼弹窗的无障碍 =====
 * 排查 ui/*.js 里动态创建的弹窗时发现 #gift-send-modal（商城→背包→送出）：
 * ① 外层没有任何 dialog/aria-modal/可访问名称，读屏只当成普通 div；
 * ② 打开后背景 #phone 没有 inert，焦点仍留在背后的「送出」按钮，Tab 会穿到被遮住的页面；
 * ③ 头像按钮没有 aria-pressed，读屏听不出当前选中谁；喜好提示变化没有 aria-live 播报；
 * ④ Esc 关不掉、关闭后焦点不归还；英文模式部分文案只靠 DOM 变更后的自动翻译，打开瞬间名称还是中文。
 * 修法：复用 openDecisionModal/closeDecisionModal 的模态控制器 + 显式 aria-label/aria-pressed/aria-live + Esc + window.t。
 */

async function boot(page){
  await page.goto('/?debug=1');
  await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine, null, { timeout: 20000 });
  await page.click('#lock-screen');
  await page.evaluate(() => {
    const e = window.__neonTest.engine;
    e.state.day = 12;
    e.state.minute = 20 * 60;
    e.state.appsUnlocked = Object.fromEntries([...document.querySelectorAll('[data-app]')].map(el => [el.dataset.app, true]));
    const id = Object.keys(STORY.shop.items)[0];
    e.state.inventory.push({ id, ts: Date.now() });
  });
}

async function openGiftModal(page){
  await page.evaluate(() => window.openApp('shop'));
  await expect(page.locator('#shop-app')).toHaveClass(/active/);
  await page.locator('.shop-tab[data-shop-tab="inventory"]').click();
  const sendBtn = page.locator('[data-send-gift]').first();
  await expect(sendBtn).toBeVisible();
  await sendBtn.focus();
  await page.keyboard.press('Enter');
  const modal = page.locator('#gift-send-modal');
  await expect(modal).toBeVisible();
  return modal;
}

async function activeInfo(page){
  return page.evaluate(() => {
    const a = document.activeElement;
    return {
      tag: a ? a.tagName : null,
      id: a ? a.id : null,
      action: a && a.dataset ? (a.dataset.action || null) : null,
      giftChar: a && a.dataset ? (a.dataset.giftChar || null) : null,
      sendGift: a && a.dataset ? (a.dataset.sendGift || null) : null,
    };
  });
}

test('赠礼弹窗：dialog 语义/背景 inert/焦点圈定/Esc 归还且键盘可确认送出（v0.9.180）', async ({ page }) => {
  await boot(page);
  const modal = await openGiftModal(page);

  await expect(modal).toHaveAttribute('role', 'dialog');
  await expect(modal).toHaveAttribute('aria-modal', 'true');
  await expect(modal).toHaveAttribute('aria-labelledby', 'gift-send-title');
  await expect(page.locator('#gift-send-title')).toContainText('送给谁');
  expect(await page.evaluate(() => document.getElementById('phone-frame').inert)).toBe(true);
  expect(await page.evaluate(() => [...document.body.children].filter(el => el.id !== 'gift-send-modal').every(el => el.inert))).toBe(true);

  // 打开后焦点落到第一个头像按钮，三个头像按钮都有角色可读名称与按下态
  let a = await activeInfo(page);
  expect(a.giftChar).toBe('shenyan');
  await expect(page.getByRole('button', { name: '沈砚之' })).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByRole('button', { name: '陆辞' })).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByRole('button', { name: '江屿' })).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByRole('button', { name: '取消' })).toBeVisible();
  await expect(page.getByRole('button', { name: '确认送出' })).toBeDisabled();
  await expect(page.locator('#gift-pref-hint')).toHaveAttribute('aria-live', 'polite');

  // 确认按钮 disabled 时不在 Tab 顺序：沈→陆→江→取消→回沈；Shift+Tab 反向回绕
  await page.keyboard.press('Tab');
  expect((await activeInfo(page)).giftChar).toBe('luci');
  await page.keyboard.press('Tab');
  expect((await activeInfo(page)).giftChar).toBe('jiangyu');
  await page.keyboard.press('Tab');
  expect((await activeInfo(page)).action).toBe('cancel-gift');
  await page.keyboard.press('Tab');
  expect((await activeInfo(page)).giftChar).toBe('shenyan');
  await page.keyboard.press('Shift+Tab');
  expect((await activeInfo(page)).action).toBe('cancel-gift');
  await page.keyboard.press('Tab');
  expect((await activeInfo(page)).giftChar).toBe('shenyan');

  // 键盘选陆辞：aria-pressed 同步、提示更新、确认按钮启用、焦点留在按钮上
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  expect((await activeInfo(page)).giftChar).toBe('luci');
  await expect(page.getByRole('button', { name: '陆辞' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('button', { name: '沈砚之' })).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('#gift-pref-hint')).toContainText('他对此礼物的喜好：');
  await expect(page.getByRole('button', { name: '确认送出' })).toBeEnabled();

  // 确认按钮启用后纳入 Tab 圈：陆→江→取消→确认→回沈
  await page.keyboard.press('Tab');
  expect((await activeInfo(page)).giftChar).toBe('jiangyu');
  await page.keyboard.press('Tab');
  expect((await activeInfo(page)).action).toBe('cancel-gift');
  await page.keyboard.press('Tab');
  expect((await activeInfo(page)).id).toBe('gift-confirm-btn');
  await page.keyboard.press('Tab');
  expect((await activeInfo(page)).giftChar).toBe('shenyan');

  // Esc 关闭：撤销 inert、焦点归还打开前的「送出」按钮
  await page.keyboard.press('Escape');
  await expect(modal).toHaveCount(0);
  expect(await page.evaluate(() => document.getElementById('phone-frame').inert)).toBe(false);
  a = await activeInfo(page);
  expect(a.tag).toBe('BUTTON');
  expect(a.sendGift).toBeTruthy();

  // 再开一次改用键盘确认送出：弹窗关闭、礼物记录 +1、背景恢复可交互
  await openGiftModal(page);
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  expect((await activeInfo(page)).id).toBe('gift-confirm-btn');
  await page.keyboard.press('Enter');
  await expect(page.locator('#gift-send-modal')).toHaveCount(0);
  expect(await page.evaluate(() => document.getElementById('phone-frame').inert)).toBe(false);
  expect(await page.evaluate(() => window.__neonTest.engine.state.gifts.length)).toBe(1);
});

test('赠礼弹窗英文（三内核）：dialog 名称/头像按钮名/取消确认/喜好提示翻译（v0.9.180）', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => window.I18N.setLang('en-US'));
  const modal = await openGiftModal(page);

  await expect(modal).toHaveAttribute('role', 'dialog');
  const title = (await page.locator('#gift-send-title').textContent()).trim();
  expect(title).toMatch(/^Who gets the .+\?$/);
  await expect(page.getByRole('dialog', { name: title })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Shen Yanzhi', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Lu Ci', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Jiang Yu', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Cancel', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Confirm', exact: true })).toBeDisabled();
  await expect(page.locator('#gift-pref-hint')).toHaveText('Tap a portrait to see how he feels about this gift');

  await page.getByRole('button', { name: 'Lu Ci', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Lu Ci', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#gift-pref-hint')).toContainText('How he feels about this gift:');
  await expect(page.getByRole('button', { name: 'Confirm', exact: true })).toBeEnabled();

  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(modal).toHaveCount(0);
  expect(await page.evaluate(() => document.getElementById('phone-frame').inert)).toBe(false);
});

test('Chromium 可访问性树：赠礼弹窗 dialog 有名称、头像按钮 role+name+pressed（v0.9.180）', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'CDP Accessibility 仅 Chromium 可用');
  await boot(page);
  await openGiftModal(page);

  const client = await page.context().newCDPSession(page);
  await client.send('DOM.enable');
  await client.send('Accessibility.enable');
  const { root } = await client.send('DOM.getDocument', { depth: -1 });
  const axNode = async (selector) => {
    const { nodeId } = await client.send('DOM.querySelector', { nodeId: root.nodeId, selector });
    const { node } = await client.send('DOM.describeNode', { nodeId });
    const nodes = (await client.send('Accessibility.getPartialAXTree', { backendNodeId: node.backendNodeId, fetchRelatives: false })).nodes;
    return nodes[0];
  };

  const dlg = await axNode('#gift-send-modal');
  expect(dlg.role && dlg.role.value).toBe('dialog');
  expect(dlg.name && dlg.name.value).toContain('送给谁');
  const modalProp = (dlg.properties || []).find(p => p.name === 'modal');
  expect(modalProp && modalProp.value && modalProp.value.value).toBe(true);

  const shen = await axNode('.gift-send-char-btn[data-gift-char="shenyan"]');
  expect(shen.role && shen.role.value).toBe('button');
  expect(shen.name && shen.name.value).toBe('沈砚之');
  await page.getByRole('button', { name: '陆辞' }).click();
  const luci = await axNode('.gift-send-char-btn[data-gift-char="luci"]');
  expect(luci.role && luci.role.value).toBe('button');
  expect(luci.name && luci.name.value).toBe('陆辞');
  const pressed = (luci.properties || []).find(p => p.name === 'pressed');
  expect(pressed && pressed.value && String(pressed.value.value)).toBe('true');
});