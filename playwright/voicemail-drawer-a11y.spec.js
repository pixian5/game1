// v0.9.171：语音信箱列表与详情抽屉的无障碍（键盘可达、dialog 语义、焦点循环/归还、进度条键盘）
const { test, expect } = require('@playwright/test');

async function bootWithVoicemail(page, count = 1) {
  await page.goto('/');
  await page.locator('#lock-screen').click();
  await page.evaluate((n) => {
    const e = window.__neonTest.engine;
    e.addVoicemail('shenyan', '（语音信箱 8"）：展签译名……算了。晚安。', '', null);
    if (n > 1) e.addVoicemail('luci', '（语音信箱 15"）：第二条留言', '', null);
    openApp('phone');
  }, count);
  await page.locator('[data-phone-tab="voicemail"]').click();
  await expect(page.locator('.voicemail-item').first()).toBeVisible();
}

test('语音信箱列表为无嵌套按钮，键盘可开抽屉，Esc 关闭回原按钮（v0.9.171）', async ({ page }) => {
  await bootWithVoicemail(page);
  // 列表项：主内容与播放按钮并列，不能出现 button 套 button
  const structure = await page.evaluate(() => {
    const item = document.querySelector('.voicemail-item');
    const open = item && item.querySelector('.vm-open-btn');
    const play = item && item.querySelector('.vm-play-btn');
    return {
      openTag: open && open.tagName,
      openType: open && open.type,
      playTag: play && play.tagName,
      nestedButton: !!(open && open.querySelector('button')),
      itemsWithDataAttr: document.querySelectorAll('.voicemail-item[data-vm-open]').length,
    };
  });
  expect(structure).toEqual({ openTag: 'BUTTON', openType: 'button', playTag: 'BUTTON', nestedButton: false, itemsWithDataAttr: 0 });

  const openBtn = page.locator('#voicemail-list .vm-open-btn').first();
  const vmId = await openBtn.getAttribute('data-vm-open');
  await openBtn.focus();
  expect(await openBtn.evaluate(el => el === document.activeElement)).toBe(true);
  await page.keyboard.press('Enter');
  await expect(page.locator('.vm-sheet')).toBeVisible();

  // 抽屉 dialog 语义 + 标题关联
  const overlay = page.locator('#vm-overlay');
  await expect(overlay).toHaveAttribute('role', 'dialog');
  await expect(overlay).toHaveAttribute('aria-modal', 'true');
  await expect(overlay).toHaveAttribute('aria-labelledby', 'vm-sheet-title');
  const titleText = await page.evaluate(() => STORY.characters.shenyan.name);
  await expect(page.locator('#vm-sheet-title')).toHaveText(titleText);

  // 打开焦点进入关闭按钮；#phone-app 其它子元素全部 inert
  const opened = await page.evaluate(() => {
    const ov = document.getElementById('vm-overlay');
    const sibs = [...ov.parentElement.children].filter(el => el !== ov);
    return {
      activeCls: document.activeElement && document.activeElement.className,
      inOverlay: ov.contains(document.activeElement),
      siblingCount: sibs.length,
      allInert: sibs.length > 0 && sibs.every(el => el.inert),
    };
  });
  expect(opened.inOverlay).toBe(true);
  expect(opened.activeCls).toContain('vm-sheet-close');
  expect(opened.allInert).toBe(true);

  // Tab 完整一圈回到关闭按钮；Shift+Tab 反向回到最后一个按钮（删除）
  for (let i = 0; i < 5; i++) await page.keyboard.press('Tab');
  expect(await page.evaluate(() => document.activeElement.className)).toContain('vm-sheet-close');
  await page.keyboard.press('Shift+Tab');
  expect(await page.evaluate(() => !!document.activeElement.closest('[data-vm-del]'))).toBe(true);

  // Esc 关闭：不切屏（仍留在 phone-app），抽屉隐藏，焦点回原列表按钮且 inert 撤销
  await page.keyboard.press('Escape');
  await expect(page.locator('.vm-sheet')).toHaveCount(0);
  await expect(overlay).toBeHidden();
  const afterClose = await page.evaluate(() => {
    const ov = document.getElementById('vm-overlay');
    const sibs = [...ov.parentElement.children].filter(el => el !== ov);
    const ae = document.activeElement;
    return {
      activeScreen: document.querySelector('.screen.active')?.id || null,
      focusedOpenId: ae && ae.dataset ? ae.dataset.vmOpen || null : null,
      focusedTag: ae ? ae.tagName : null,
      anyInert: sibs.some(el => el.inert),
    };
  });
  expect(afterClose.activeScreen).toBe('phone-app');
  expect(afterClose.focusedOpenId).toBe(vmId);
  expect(afterClose.focusedTag).toBe('BUTTON');
  expect(afterClose.anyInert).toBe(false);
});

test('重绘保持操作焦点、进度条可键盘调整，关闭按钮/遮罩关闭后焦点归还（v0.9.171）', async ({ page }) => {
  await bootWithVoicemail(page);
  const openBtn = page.locator('#voicemail-list .vm-open-btn').first();
  const vmId = await openBtn.getAttribute('data-vm-open');
  await openBtn.click();
  await expect(page.locator('.vm-sheet')).toBeVisible();

  // 播放触发重绘：新节点上的播放/暂停按钮仍保持焦点，且读屏名称随状态切换
  const toggle = page.locator('.vm-play-toggle');
  await toggle.focus();
  await page.keyboard.press('Enter');
  await expect(toggle).toHaveText('❙❙');
  await expect(toggle).toHaveAttribute('aria-label', '暂停留言');
  expect(await page.evaluate(() => document.activeElement && document.activeElement.classList.contains('vm-play-toggle'))).toBe(true);
  await page.keyboard.press('Enter');
  await expect(toggle).toHaveText('▶');
  await expect(toggle).toHaveAttribute('aria-label', '播放留言');

  // 进度条 role=slider 可聚焦，方向键与 Home 调整并同步 aria 数值
  const progress = page.locator('#vm-progress');
  await expect(progress).toHaveAttribute('tabindex', '0');
  await expect(progress).toHaveAttribute('aria-valuemax', '8');
  await progress.focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('#vm-elapsed')).toHaveText('0:01');
  await expect(progress).toHaveAttribute('aria-valuenow', '1');
  await expect(progress).toHaveAttribute('aria-valuetext', '0:01 / 0:08');
  await page.keyboard.press('Home');
  await expect(page.locator('#vm-elapsed')).toHaveText('0:00');
  await expect(progress).toHaveAttribute('aria-valuetext', '0:00 / 0:08');

  // 关闭按钮关闭 → 焦点回原列表按钮
  await page.locator('.vm-sheet-close').click();
  await expect(page.locator('.vm-sheet')).toHaveCount(0);
  expect(await page.evaluate(() => document.activeElement && document.activeElement.dataset.vmOpen)).toBe(vmId);

  // 再打开：标记已听会重绘，焦点不能掉回 body
  await openBtn.click();
  await expect(page.locator('.vm-sheet')).toBeVisible();
  const readBtn = page.locator('#vm-overlay [data-vm-read]');
  if (await readBtn.isEnabled()) {
    await readBtn.click();
    await expect(page.locator('.vm-sheet')).toBeVisible();
    expect(await page.evaluate(() => document.getElementById('vm-overlay').contains(document.activeElement))).toBe(true);
  }

  // 点遮罩关闭 → 焦点仍回原列表按钮
  await page.locator('#vm-overlay').click({ position: { x: 60, y: 40 } });
  await expect(page.locator('.vm-sheet')).toHaveCount(0);
  expect(await page.evaluate(() => document.activeElement && document.activeElement.dataset.vmOpen)).toBe(vmId);
});

test('列表级重绘保持播放按钮焦点，未听筛选下起播消失落回筛选按钮（v0.9.175）', async ({ page }) => {
  await bootWithVoicemail(page, 2);
  // 筛选按钮补 type=button，且按下态随 vmFilter 同步
  const filterState = await page.locator('#vm-filter-bar [data-vm-filter]').evaluateAll(btns =>
    btns.map(b => [b.tagName, b.type, b.getAttribute('aria-pressed')])
  );
  expect(filterState).toEqual([['BUTTON', 'button', 'true'], ['BUTTON', 'button', 'false']]);

  // 列表播放按钮键盘 Enter 起播 → renderVoicemails 整体重绘 → 焦点应落在同 id 的新播放按钮上（暂停态）
  const play = page.locator('#voicemail-list .vm-play-btn').first();
  const vmId = await play.getAttribute('data-vm-toggle');
  await play.focus();
  await page.keyboard.press('Enter');
  let active = await page.evaluate(() => ({
    tag: document.activeElement && document.activeElement.tagName,
    vmToggle: document.activeElement && document.activeElement.dataset ? document.activeElement.dataset.vmToggle : null,
    label: document.activeElement && document.activeElement.getAttribute ? document.activeElement.getAttribute('aria-label') : null,
    cls: document.activeElement && document.activeElement.className,
  }));
  expect(active).toEqual({ tag: 'BUTTON', vmToggle: vmId, label: '暂停留言', cls: 'vm-play-btn' });

  // 播完再次重绘：焦点仍回到这条留言的播放按钮（回播放态）
  await page.evaluate(() => finishVmPlayback());
  active = await page.evaluate(() => ({
    tag: document.activeElement && document.activeElement.tagName,
    vmToggle: document.activeElement && document.activeElement.dataset ? document.activeElement.dataset.vmToggle : null,
    label: document.activeElement && document.activeElement.getAttribute ? document.activeElement.getAttribute('aria-label') : null,
  }));
  expect(active).toEqual({ tag: 'BUTTON', vmToggle: vmId, label: '播放留言' });

  // 切到「未听」：只剩第二条；键盘起播后条目立刻变已听并消失 → 焦点落回「未听」筛选按钮
  const unheardFilter = page.locator('[data-vm-filter="unheard"]');
  await unheardFilter.focus();
  await page.keyboard.press('Enter');
  await expect(unheardFilter).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('[data-vm-filter="all"]')).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('#voicemail-list .vm-play-btn')).toHaveCount(1);
  const secondPlay = page.locator('#voicemail-list .vm-play-btn').first();
  await secondPlay.focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#voicemail-list .vm-empty')).toBeVisible();
  active = await page.evaluate(() => ({
    vmFilter: document.activeElement && document.activeElement.dataset ? document.activeElement.dataset.vmFilter : null,
    pressed: document.activeElement && document.activeElement.getAttribute ? document.activeElement.getAttribute('aria-pressed') : null,
  }));
  expect(active).toEqual({ vmFilter: 'unheard', pressed: 'true' });
  await page.evaluate(() => stopVmPlayback());
});

test('Chromium 可访问性树：语音抽屉 dialog 名称与焦点状态（v0.9.171）', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'CDP Accessibility 仅 Chromium 可用');
  await bootWithVoicemail(page);
  const openBtn = page.locator('#voicemail-list .vm-open-btn').first();
  const title = await page.evaluate(() => STORY.characters.shenyan.name);
  await openBtn.click();
  await expect(page.locator('.vm-sheet')).toBeVisible();

  const client = await page.context().newCDPSession(page);
  await client.send('DOM.enable');
  await client.send('Accessibility.enable');
  const { root } = await client.send('DOM.getDocument', { depth: -1 });
  const { nodeId } = await client.send('DOM.querySelector', { nodeId: root.nodeId, selector: '#vm-overlay' });
  const { node } = await client.send('DOM.describeNode', { nodeId });
  const axNodes = (await client.send('Accessibility.getPartialAXTree', { backendNodeId: node.backendNodeId, fetchRelatives: false })).nodes;
  const dialogNode = axNodes.find(n => n.role && n.role.value === 'dialog');
  expect(dialogNode, 'AX 树里找不到 dialog 节点').toBeTruthy();
  expect(dialogNode.name && dialogNode.name.value).toBe(title);
  const modalProp = (dialogNode.properties || []).find(p => p.name === 'modal');
  expect(modalProp && modalProp.value && modalProp.value.value).toBe(true);

  const { nodeId: closeNodeId } = await client.send('DOM.querySelector', { nodeId: root.nodeId, selector: '#vm-overlay .vm-sheet-close' });
  const { node: closeNode } = await client.send('DOM.describeNode', { nodeId: closeNodeId });
  const closeAx = (await client.send('Accessibility.getPartialAXTree', { backendNodeId: closeNode.backendNodeId, fetchRelatives: false })).nodes;
  const closeBtnNode = closeAx.find(n => n.role && n.role.value === 'button');
  expect(closeBtnNode, 'AX 树里找不到关闭按钮').toBeTruthy();
  const focusedProp = (closeBtnNode.properties || []).find(p => p.name === 'focused');
  expect(focusedProp && focusedProp.value && focusedProp.value.value).toBe(true);

  // 进度条在 AX 树里是 slider，带 valuenow/valuemax 与名称
  const { nodeId: sliderNodeId } = await client.send('DOM.querySelector', { nodeId: root.nodeId, selector: '#vm-progress' });
  const { node: sliderNode } = await client.send('DOM.describeNode', { nodeId: sliderNodeId });
  const sliderAx = (await client.send('Accessibility.getPartialAXTree', { backendNodeId: sliderNode.backendNodeId, fetchRelatives: false })).nodes;
  const sliderNodeAx = sliderAx.find(n => n.role && n.role.value === 'slider');
  expect(sliderNodeAx, 'AX 树里找不到 slider 节点').toBeTruthy();
  expect(sliderNodeAx.name && sliderNodeAx.name.value).toBe('播放进度');
});
