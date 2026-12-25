// v0.9.170：相册缩略图与照片大图查看器的无障碍（键盘可达、dialog 语义、焦点进出）
const { test, expect } = require('@playwright/test');

async function boot(page) {
  await page.goto('/');
  await page.locator('#lock-screen').click();
  await expect(page.locator('#home-screen')).toHaveClass(/active/);
}

async function openAlbumWithAllPhotos(page) {
  await page.evaluate(() => {
    const e = window.__neonTest.engine;
    e.state.photos = Object.keys(e.story.photos).map(id => ({ id, ...e.story.photos[id], unlocked: true }));
    renderAlbum();
  });
  await page.locator('#home-screen .home-dock [data-app="album"]').click();
  await expect(page.locator('#album-app')).toHaveClass(/active/);
}

test('相册缩略图为按钮，键盘 Enter 可打开照片大图（v0.9.170）', async ({ page }) => {
  await boot(page);
  await openAlbumWithAllPhotos(page);
  const items = page.locator('#album-grid .album-item');
  await expect(items).toHaveCount(5);
  const tags = await items.evaluateAll(els => els.map(el => el.tagName + ':' + el.type));
  expect(tags.every(t => t === 'BUTTON:button'), '已解锁照片应为原生 type=button 按钮').toBe(true);

  const first = items.first();
  const pid = await first.getAttribute('data-photo');
  const title = await page.evaluate(id => STORY.photos[id].title, pid);
  await first.focus();
  expect(await first.evaluate(el => el === document.activeElement)).toBe(true);
  await page.keyboard.press('Enter');
  await expect(page.locator('#photo-view')).toHaveClass(/active/);
  await expect(page.locator('#album-app')).not.toHaveClass(/active/);

  // dialog 语义与可访问名称（由标题元素提供）
  const pv = page.locator('#photo-view');
  await expect(pv).toHaveAttribute('role', 'dialog');
  await expect(pv).toHaveAttribute('aria-modal', 'true');
  await expect(pv).toHaveAttribute('aria-labelledby', 'photo-title');
  await expect(page.locator('#photo-title')).toHaveText(title);

  // 打开即把焦点移入关闭按钮；Tab 不会跑出查看器
  expect(await page.evaluate(() => document.activeElement && document.activeElement.classList.contains('photo-close'))).toBe(true);
  for (let i = 0; i < 3; i++) {
    await page.keyboard.press('Tab');
    expect(await page.evaluate(() => document.getElementById('photo-view').contains(document.activeElement))).toBe(true);
  }

  // Esc 关闭后焦点回到原缩略图按钮
  await page.keyboard.press('Escape');
  await expect(page.locator('#album-app')).toHaveClass(/active/);
  await expect(page.locator('#photo-view')).not.toHaveClass(/active/);
  const focusedPhoto = await page.evaluate(() => {
    const ae = document.activeElement;
    return ae && ae.dataset ? ae.dataset.photo : null;
  });
  expect(focusedPhoto).toBe(pid);
  expect(await page.evaluate(() => document.activeElement.tagName)).toBe('BUTTON');
});

test('鼠标关闭照片大图后焦点同样归还对应缩略图（v0.9.170）', async ({ page }) => {
  await boot(page);
  await openAlbumWithAllPhotos(page);
  const second = page.locator('#album-grid .album-item').nth(1);
  const pid = await second.getAttribute('data-photo');
  await second.click();
  await expect(page.locator('#photo-view')).toHaveClass(/active/);
  await page.locator('#photo-view .photo-close').click();
  await expect(page.locator('#album-app')).toHaveClass(/active/);
  const focusedPhoto = await page.evaluate(() => {
    const ae = document.activeElement;
    return ae && ae.dataset ? ae.dataset.photo : null;
  });
  expect(focusedPhoto).toBe(pid);
});

test('通知横幅不会盖住照片大图、也不吃关闭按钮的点击（v0.9.219）', async ({ page }) => {
  await boot(page);
  await openAlbumWithAllPhotos(page);
  const second = page.locator('#album-grid .album-item').nth(1);
  await second.click();
  await expect(page.locator('#photo-view')).toHaveClass(/active/);
  // 大图还开着时来了条消息通知（横幅固定在顶部，和关闭按钮同一个区域）
  // v0.9.291：这条用例原来直接 showNotif，正好撞上开局 4 秒静默窗口——
  // Firefox 打开相册比 Chromium 快，还在窗口内就被吞掉，横幅数稳定为 0（Chromium 恰好过窗才绿）。
  // 显式清掉静默窗口再弹，三内核都稳定。
  await page.evaluate(() => { muteNotifs(0); showNotif('susu', '新消息：通知不该挡住大图'); muteNotifs(60000); });
  await expect(page.locator('#notif-stack .notif')).toHaveCount(1);

  // 命中测试：关闭按钮中心点最上层元素必须还是关闭按钮本身
  const hit = await page.evaluate(() => {
    const b = document.querySelector('#photo-view .photo-close');
    const r = b.getBoundingClientRect();
    const el = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    if (!el) return 'null';
    return el.closest('.photo-close') ? 'self' : (el.className || el.tagName);
  });
  expect(hit, `关闭按钮位置被 ${hit} 挡住`).toBe('self');

  // 真的点下去能关（Playwright 会等元素可点，被遮挡会超时）
  await page.locator('#photo-view .photo-close').click();
  await expect(page.locator('#album-app')).toHaveClass(/active/);
  await expect(page.locator('#photo-view')).not.toHaveClass(/active/);
  // 通知本身没有被误删/误杀
  await expect(page.locator('#notif-stack .notif')).toHaveCount(1);
});

test('Chromium 可访问性树：照片查看器为 dialog，名称为照片标题，焦点在关闭按钮（v0.9.170）', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'CDP Accessibility 仅 Chromium 可用');
  await boot(page);
  await openAlbumWithAllPhotos(page);
  const first = page.locator('#album-grid .album-item').first();
  const pid = await first.getAttribute('data-photo');
  const title = await page.evaluate(id => STORY.photos[id].title, pid);
  await first.click();
  await expect(page.locator('#photo-view')).toHaveClass(/active/);

  const client = await page.context().newCDPSession(page);
  await client.send('DOM.enable');
  await client.send('Accessibility.enable');
  const { root } = await client.send('DOM.getDocument', { depth: -1 });
  const { nodeId } = await client.send('DOM.querySelector', { nodeId: root.nodeId, selector: '#photo-view' });
  const { node } = await client.send('DOM.describeNode', { nodeId });
  const axNodes = (await client.send('Accessibility.getPartialAXTree', { backendNodeId: node.backendNodeId, fetchRelatives: false })).nodes;
  const dialogNode = axNodes.find(n => n.role && n.role.value === 'dialog');
  expect(dialogNode, 'AX 树里找不到 dialog 节点').toBeTruthy();
  expect(dialogNode.name && dialogNode.name.value).toBe(title);
  const modalProp = (dialogNode.properties || []).find(p => p.name === 'modal');
  expect(modalProp && modalProp.value && modalProp.value.value).toBe(true);

  const { nodeId: closeNodeId } = await client.send('DOM.querySelector', { nodeId: root.nodeId, selector: '#photo-view .photo-close' });
  const { node: closeNode } = await client.send('DOM.describeNode', { nodeId: closeNodeId });
  const closeAx = (await client.send('Accessibility.getPartialAXTree', { backendNodeId: closeNode.backendNodeId, fetchRelatives: false })).nodes;
  const closeBtnNode = closeAx.find(n => n.role && n.role.value === 'button');
  expect(closeBtnNode, 'AX 树里找不到关闭按钮').toBeTruthy();
  const focusedProp = (closeBtnNode.properties || []).find(p => p.name === 'focused');
  expect(focusedProp && focusedProp.value && focusedProp.value.value, 'AX 里关闭按钮不是 focused 状态').toBe(true);
});

test('未解锁相册占位为可聚焦的禁用语义按钮，读屏名称「照片未解锁」（v0.9.181）', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => { window.__neonTest.engine.state.photos = []; renderAlbum(); });
  await page.locator('#home-screen .home-dock [data-app="album"]').click();
  await expect(page.locator('#album-app')).toHaveClass(/active/);

  const items = page.locator('#album-grid .album-item');
  await expect(items).toHaveCount(5);
  const info = await items.evaluateAll(els => els.map(el => ({
    tag: el.tagName,
    type: el.type,
    locked: el.classList.contains('locked'),
    ariaDisabled: el.getAttribute('aria-disabled'),
    label: el.getAttribute('aria-label'),
  })));
  expect(info.every(x => x.tag === 'BUTTON' && x.type === 'button' && x.locked && x.ariaDisabled === 'true' && x.label === '照片未解锁')).toBe(true);
  await expect(page.getByRole('button', { name: '照片未解锁' })).toHaveCount(5);

  // 键盘可聚焦，Enter 仍弹「照片未解锁」提示且不打开大图查看器
  const first = items.first();
  await first.focus();
  expect(await first.evaluate(el => el === document.activeElement)).toBe(true);
  await page.keyboard.press('Enter');
  await expect(page.locator('#toast')).toBeVisible();
  await expect(page.locator('#toast')).toHaveText('照片未解锁');
  await expect(page.locator('#photo-view')).not.toHaveClass(/active/);
  await expect(page.locator('#album-app')).toHaveClass(/active/);

  // 英文模式与重新绘制后名称同步为 Photo not unlocked
  await page.evaluate(() => { window.I18N.setLang('en-US'); renderAlbum(); });
  await expect(page.getByRole('button', { name: 'Photo not unlocked' })).toHaveCount(5);

  // 解锁一张后：已解锁按钮恢复照片标题（img alt），其余 4 个仍是锁定按钮
  await page.evaluate(() => {
    const e = window.__neonTest.engine;
    const id = Object.keys(e.story.photos)[0];
    e.state.photos = [{ id, ...e.story.photos[id], unlocked: true }];
    renderAlbum();
  });
  await expect(page.getByRole('button', { name: 'Photo not unlocked' })).toHaveCount(4);
  expect(await page.evaluate(() => {
    const el = document.querySelector('#album-grid .album-item:not(.locked)');
    return el && el.tagName === 'BUTTON' && !!el.querySelector('img') && !el.hasAttribute('aria-disabled');
  })).toBe(true);
});
