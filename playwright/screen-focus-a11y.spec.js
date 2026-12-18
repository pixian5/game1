// v0.9.183：普通切屏统一焦点管理——进入新屏聚焦标题/首控件，返回还原离开前元素，已有屏内焦点钩子优先
const { test, expect } = require('@playwright/test');

async function boot(page) {
  await page.goto('/?debug=1');
  await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine, null, { timeout: 20000 });
  await page.locator('#lock-screen').click();
  await expect(page.locator('#home-screen')).toHaveClass(/active/);
}

test('切屏后焦点进入新屏标题，返回主屏焦点回到原 App 图标（v0.9.183）', async ({ page }) => {
  await boot(page);
  // 解锁后焦点落在主屏首个 App 图标，而不是 body
  const unlocked = await page.evaluate(() => {
    const ae = document.activeElement;
    return { tag: ae && ae.tagName, app: ae && ae.dataset ? ae.dataset.app || null : null, inHome: !!(ae && document.getElementById('home-screen').contains(ae)) };
  });
  expect(unlocked).toEqual({ tag: 'BUTTON', app: 'messages', inHome: true });

  // 键盘进入相册：焦点移到 H1 标题（tabindex=-1），无可见焦点框
  const albumIcon = page.locator('#home-screen .app-grid [data-app="album"]');
  await albumIcon.focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#album-app')).toHaveClass(/active/);
  const headingState = await page.evaluate(() => {
    const ae = document.activeElement;
    return {
      tag: ae && ae.tagName,
      text: ae && ae.textContent ? ae.textContent.trim() : '',
      tabindex: ae ? ae.getAttribute('tabindex') : null,
      cls: ae ? String(ae.className || '') : '',
      inAlbum: !!(ae && document.getElementById('album-app').contains(ae)),
      outline: ae ? getComputedStyle(ae).outlineStyle : null,
    };
  });
  expect(headingState).toEqual({ tag: 'H1', text: '相册', tabindex: '-1', cls: 'screen-focus-target', inAlbum: true, outline: 'none' });

  // Esc 返回主屏：焦点还原到进入前的相册图标
  await page.keyboard.press('Escape');
  await expect(page.locator('#home-screen')).toHaveClass(/active/);
  expect(await page.evaluate(() => document.activeElement === document.querySelector('#home-screen .app-grid [data-app="album"]'))).toBe(true);

  // 鼠标点返回按钮：焦点同样回到对应设置图标
  const settingsIcon = page.locator('#home-screen .app-grid [data-app="settings"]');
  await settingsIcon.focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#settings-app')).toHaveClass(/active/);
  expect(await page.evaluate(() => document.activeElement === document.querySelector('#settings-app h1'))).toBe(true);
  await page.locator('#settings-app .back-btn').click();
  await expect(page.locator('#home-screen')).toHaveClass(/active/);
  expect(await page.evaluate(() => document.activeElement === document.querySelector('#home-screen .app-grid [data-app="settings"]'))).toBe(true);
});

test('普通 App 首屏切屏焦点都落在屏标题，Esc 返回还原入口图标（v0.9.183）', async ({ page }) => {
  await boot(page);
  const apps = [
    ['messages', 'messages-app'], ['phone', 'phone-app'], ['moments', 'moments-app'], ['album', 'album-app'],
    ['music', 'music-app'], ['notes', 'notes-app'], ['settings', 'settings-app'], ['saves', 'saves-app'],
  ];
  for (const [app, screenId] of apps) {
    const icon = page.locator(`#home-screen .app-grid [data-app="${app}"]`);
    await icon.focus();
    await page.evaluate(a => window.openApp(a), app);
    // 部分 App 的路由脚本按需加载，等目标屏真正激活再检查焦点
    await expect(page.locator(`#${screenId}`)).toHaveClass(/active/, { timeout: 10000 });
    const state = await page.evaluate(() => {
      const active = document.querySelector('.screen.active');
      const ae = document.activeElement;
      return {
        screenId: active ? active.id : null,
        tag: ae && ae.tagName,
        text: ae && ae.textContent ? ae.textContent.trim().slice(0, 30) : '',
        inScreen: !!(active && ae && active.contains(ae)),
        isBody: ae === document.body,
      };
    });
    expect(state.screenId, `${app} 激活屏不对`).toBe(screenId);
    expect(state.isBody, `${app} 切屏后焦点还停在 body`).toBe(false);
    expect(state.inScreen, `${app} 切屏后焦点不在当前屏`).toBe(true);
    expect(state.tag, `${app} 首焦点不是标题`).toBe('H1');
    expect(state.text.length, `${app} 标题无文字`).toBeGreaterThan(0);

    await page.keyboard.press('Escape');
    await expect(page.locator('#home-screen')).toHaveClass(/active/);
    expect(await page.evaluate(a => document.activeElement === document.querySelector(`#home-screen .app-grid [data-app="${a}"]`), app), `${app} 返回主屏焦点未还原入口`).toBe(true);
  }
});

test('已有屏内焦点钩子不被默认聚焦覆盖：照片大图关闭回缩略图（v0.9.183）', async ({ page }) => {
  await boot(page);
  const photoId = await page.evaluate(() => {
    const e = window.__neonTest.engine;
    const id = Object.keys(e.story.photos)[0];
    e.state.photos = [{ id, ...e.story.photos[id], unlocked: true }];
    renderAlbum();
    return id;
  });
  await page.locator('#home-screen .app-grid [data-app="album"]').focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#album-app')).toHaveClass(/active/);
  const photo = page.locator(`#album-grid [data-photo="${photoId}"]`);
  await photo.focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#photo-view')).toHaveClass(/active/);
  expect(await page.evaluate(() => {
    const ae = document.activeElement;
    return !!(ae && ae.classList.contains('photo-close'));
  })).toBe(true);
  await page.keyboard.press('Escape');
  await expect(page.locator('#album-app')).toHaveClass(/active/);
  expect(await page.evaluate(id => document.activeElement && document.activeElement.dataset.photo === id, photoId)).toBe(true);
});

test('Chromium 可访问性树：切屏聚焦的标题为 heading level 1 且 focused（v0.9.183）', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'CDP Accessibility 仅 Chromium 可用');
  await boot(page);
  await page.locator('#home-screen .app-grid [data-app="album"]').focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#album-app')).toHaveClass(/active/);

  const client = await page.context().newCDPSession(page);
  await client.send('DOM.enable');
  await client.send('Accessibility.enable');
  const { root } = await client.send('DOM.getDocument', { depth: -1 });
  const { nodeId } = await client.send('DOM.querySelector', { nodeId: root.nodeId, selector: '#album-app h1' });
  const { node } = await client.send('DOM.describeNode', { nodeId });
  const axNodes = (await client.send('Accessibility.getPartialAXTree', { backendNodeId: node.backendNodeId, fetchRelatives: false })).nodes;
  const heading = axNodes.find(n => n.role && n.role.value === 'heading');
  expect(heading, 'AX 树里找不到 heading 节点').toBeTruthy();
  expect(heading.name && heading.name.value).toBe('相册');
  const props = heading.properties || [];
  const level = props.find(p => p.name === 'level');
  expect(level && level.value && String(level.value.value)).toBe('1');
  const focused = props.find(p => p.name === 'focused');
  expect(focused && focused.value && focused.value.value, 'AX 标题不是 focused 状态').toBe(true);
});