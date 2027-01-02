const { test, expect } = require('@playwright/test');

/* ===== 无障碍：其余 App 可点击卡片/选项按钮化（v0.9.173）=====
 * 0.9.172 主列表按钮化后，静态扫描发现音乐歌曲、心情选项、谜题卡片、视角场景/心声选项、
 * 观赏策略、壁纸/图标主题、可约会场景仍是可点击 div，键盘无法聚焦；本轮统一改原生 button，
 * 主题/图标/心情/观赏策略重绘后保持焦点，谜题/视角/约会详情打开后焦点入返回键、返回时还给原卡片。
 */

async function bootAll(page){
  await page.goto('/?debug=1');
  await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine, null, { timeout: 20000 });
  await page.click('#lock-screen');
  await page.evaluate(async () => {
    const sleep = ms => new Promise(r => setTimeout(r, ms));
    const e = window.__neonTest.engine;
    e.state.day = 12;
    e.state.minute = 20 * 60;
    e.state.flags = { ...(e.state.flags || {}), group_created_group_neon: true };
    e.state.endingSeen = { ...(e.state.endingSeen || {}), shenyan_good: true };
    e.state.perspectivesSeen = {};
    e.state.firedEvents = {};
    e.state.dateLastDone = {};
    e.state.dateHistory = [];
    e.state.dateLastDone = {};
    // 解锁默认之外各 1 个主题/图标主题（默认已解锁第一个）
    const themeIds = Object.keys(e.story.themes || {});
    const iconIds = Object.keys(e.story.iconThemes || {});
    e.state.unlockedThemes = { ...(e.state.unlockedThemes || {}) };
    if(themeIds[1]) e.state.unlockedThemes[themeIds[1]] = true;
    e.state.unlockedIconThemes = { ...(e.state.unlockedIconThemes || {}) };
    if(iconIds[1]) e.state.unlockedIconThemes[iconIds[1]] = true;
    e.state.music = e.state.music || { unlocked: [], playing: null };
    if(!Array.isArray(e.state.music.unlocked)) e.state.music.unlocked = [];
    const musicId = Object.keys(e.story.music || {})[0];
    if(musicId && !e.state.music.unlocked.includes(musicId)) e.state.music.unlocked.push(musicId);
    e.state.music.playing = null;
    await window.I18N.setLang('zh-CN');
    e.emit('stateChange', e.state);
    await sleep(150);
    e.state.appsUnlocked = Object.fromEntries([...document.querySelectorAll('[data-app]')].map(el => [el.dataset.app, true]));
  });
}

async function activeInfo(page, selector){
  return page.evaluate((sel) => {
    const el = document.querySelector(sel);
    const ae = document.activeElement;
    return {
      exists: !!el,
      tag: el ? el.tagName : null,
      type: el ? el.type || null : null,
      pressed: el ? el.getAttribute('aria-pressed') : null,
      activeIsTarget: !!(el && ae === el),
      activeTag: ae ? ae.tagName : null,
      activeDataset: ae && ae.dataset ? { ...ae.dataset } : {},
      activeClass: ae ? String(ae.className || '') : '',
    };
  }, selector);
}

test('音乐条目与心情选项为按钮：Enter 可点播/切换，心情重绘保焦点（v0.9.173）', async ({ page }) => {
  await bootAll(page);

  // 音乐
  await page.evaluate(() => window.openApp('music'));
  await expect(page.locator('#music-app')).toHaveClass(/active/);
  const music = page.locator('#music-playlist .music-item').first();
  await expect(music).toHaveCount(1);
  expect((await music.evaluate(el => el.tagName + ':' + el.type)).toLowerCase()).toBe('button:button');
  const musicId = await music.getAttribute('data-music');
  await music.focus();
  await page.keyboard.press('Enter');
  await page.waitForFunction(id => window.__neonTest.engine.state.music.playing === id, musicId);
  expect(await music.evaluate(el => el === document.activeElement)).toBe(true);

  // 心情
  await page.evaluate(() => window.openApp('mood'));
  await expect(page.locator('#mood-app')).toHaveClass(/active/);
  const before = await page.evaluate(() => window.__neonTest.engine.state.mood);
  const targetId = await page.evaluate((cur) => {
    const btns = [...document.querySelectorAll('#mood-content [data-mood-opt]')];
    return btns.map(b => b.dataset.moodOpt).find(id => id !== cur);
  }, before);
  const moodSel = `#mood-content [data-mood-opt="${targetId}"]`;
  expect((await activeInfo(page, moodSel)).tag).toBe('BUTTON');
  await page.locator(moodSel).focus();
  await page.keyboard.press('Enter');
  await page.waitForFunction(id => window.__neonTest.engine.state.mood === id, targetId);
  const after = await activeInfo(page, moodSel);
  expect(after.tag).toBe('BUTTON');
  expect(after.pressed).toBe('true');
  expect(after.activeIsTarget).toBe(true);
});

test('壁纸/图标主题与观赏策略为按钮：Enter 可切换且重绘后焦点留在原项（v0.9.173）', async ({ page }) => {
  await bootAll(page);

  // 壁纸主题
  await page.evaluate(() => window.openApp('themes'));
  await expect(page.locator('#themes-app')).toHaveClass(/active/);
  const themeId = await page.evaluate(() => {
    const cur = window.__neonTest.engine.state.currentTheme || 'default';
    return [...document.querySelectorAll('#themes-content [data-theme]')]
      .map(b => b.dataset.theme).find(id => id !== cur && window.__neonTest.engine.state.unlockedThemes[id]);
  });
  const themeSel = `#themes-content [data-theme="${themeId}"]`;
  expect((await activeInfo(page, themeSel)).tag).toBe('BUTTON');
  await page.locator(themeSel).focus();
  await page.keyboard.press('Enter');
  await page.waitForFunction(id => window.__neonTest.engine.state.currentTheme === id, themeId);
  const themeAfter = await activeInfo(page, themeSel);
  expect(themeAfter.pressed).toBe('true');
  expect(themeAfter.activeIsTarget).toBe(true);

  // 图标主题
  const iconId = await page.evaluate(() => {
    const cur = window.__neonTest.engine.state.currentIconTheme || 'default';
    return [...document.querySelectorAll('#themes-content [data-icon-theme]')]
      .map(b => b.dataset.iconTheme).find(id => id !== cur && window.__neonTest.engine.state.unlockedIconThemes[id]);
  });
  const iconSel = `#themes-content [data-icon-theme="${iconId}"]`;
  expect((await activeInfo(page, iconSel)).tag).toBe('BUTTON');
  await page.locator(iconSel).focus();
  await page.keyboard.press('Enter');
  await page.waitForFunction(id => window.__neonTest.engine.state.currentIconTheme === id, iconId);
  const iconAfter = await activeInfo(page, iconSel);
  expect(iconAfter.pressed).toBe('true');
  expect(iconAfter.activeIsTarget).toBe(true);

  // 观赏策略
  await page.evaluate(() => window.openApp('watch'));
  await expect(page.locator('#watch-app')).toHaveClass(/active/);
  const strategyId = await page.evaluate(() => {
    const cur = window.__neonTest.engine.state.watchStrategy || 'balanced';
    return [...document.querySelectorAll('#watch-content [data-watch-strategy]')]
      .map(b => b.dataset.watchStrategy).find(id => id !== cur);
  });
  const strategySel = `#watch-content [data-watch-strategy="${strategyId}"]`;
  expect((await activeInfo(page, strategySel)).tag).toBe('BUTTON');
  await page.locator(strategySel).focus();
  await page.keyboard.press('Enter');
  await page.waitForFunction(id => window.__neonTest.engine.state.watchStrategy === id, strategyId);
  const strategyAfter = await activeInfo(page, strategySel);
  expect(strategyAfter.pressed).toBe('true');
  expect(strategyAfter.activeIsTarget).toBe(true);
});

test('图标主题切换真正应用到首页图标，且读档后保持（v0.9.345）', async ({ page }) => {
  await bootAll(page);
  const iconStyle = () => page.evaluate(() => {
    const el = document.querySelector('.app-grid .app-icon[data-app="messages"] .app-emoji');
    const cs = getComputedStyle(el);
    return {
      attr: document.body.getAttribute('data-icon-skin'),
      bg: cs.backgroundImage,
      border: cs.borderTopWidth + ' ' + cs.borderTopColor,
      shadow: cs.boxShadow,
      filter: cs.filter,
    };
  });
  const def = await iconStyle();
  expect(def.attr).toBe('default');

  await page.evaluate(() => window.openApp('themes'));
  await expect(page.locator('#themes-app')).toHaveClass(/active/);
  const iconId = await page.evaluate(() => {
    const cur = window.__neonTest.engine.state.currentIconTheme || 'default';
    return [...document.querySelectorAll('#themes-content [data-icon-theme]')]
      .map(b => b.dataset.iconTheme).find(id => id !== cur && window.__neonTest.engine.state.unlockedIconThemes[id]);
  });
  await page.click(`#themes-content [data-icon-theme="${iconId}"]`);
  await page.waitForFunction(id => window.__neonTest.engine.state.currentIconTheme === id, iconId);
  const outline = await iconStyle();
  expect(outline.attr).toBe(iconId);
  expect(outline.filter).not.toBe('none');
  expect(outline.border).not.toBe(def.border);
  expect(outline.shadow).not.toBe(def.shadow);

  // 第三套「复古拟物」：解锁后点击，背景与滤镜切换到渐变质感的拟物图标
  await page.evaluate(() => {
    const e = window.__neonTest.engine;
    e.state.unlockedIconThemes.retro = true;
    window.openApp('themes');
  });
  await page.click('#themes-content [data-icon-theme="retro"]');
  await page.waitForFunction(() => window.__neonTest.engine.state.currentIconTheme === 'retro');
  const retro = await iconStyle();
  expect(retro.attr).toBe('retro');
  expect(retro.bg).toContain('gradient');
  expect(retro.filter).toContain('sepia');
  expect(retro.bg).not.toBe(outline.bg);

  // 刷新读档后图标主题外观仍保留（不能只在切换当刻生效）
  await page.evaluate(() => { window.__neonTest.engine.autoSave(true); });
  await page.reload();
  await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine, null, { timeout: 20000 });
  await page.evaluate(() => {
    window.__neonTest.engine.load('auto');
    window.afterLoadRefresh();
  });
  await page.waitForFunction(() => document.body.getAttribute('data-icon-skin') === 'retro');
  const reloaded = await iconStyle();
  expect(reloaded.bg).toContain('gradient');
  expect(reloaded.filter).toContain('sepia');
});

test('谜题卡、视角场景/心声选项、可约会场景为按钮：Enter 打开详情，返回焦点归原卡片（v0.9.173）', async ({ page }) => {
  await bootAll(page);

  // 谜题卡片
  await page.evaluate(() => window.openApp('puzzles'));
  await expect(page.locator('#puzzles-app')).toHaveClass(/active/);
  const puzzleSel = '#puzzles-content [data-puzzle]';
  expect((await activeInfo(page, puzzleSel)).tag).toBe('BUTTON');
  const puzzleId = await page.locator(puzzleSel).first().getAttribute('data-puzzle');
  await page.locator(puzzleSel).first().focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#puzzle-detail-screen')).toHaveClass(/active/);
  expect((await activeInfo(page, '#puzzle-detail-screen .back-btn')).activeIsTarget).toBe(true);
  await page.keyboard.press('Enter');
  await expect(page.locator('#puzzles-app')).toHaveClass(/active/);
  expect((await activeInfo(page, `#puzzles-content [data-puzzle="${puzzleId}"]`)).activeIsTarget).toBe(true);

  // 视角场景（选一个带心声选项的场景）
  await page.evaluate(() => window.openApp('perspective'));
  await expect(page.locator('#perspective-app')).toHaveClass(/active/);
  const pscene = await page.evaluate(() => {
    const p = window.__neonTest.engine.story.malePerspectives.shenyan;
    const sc = p.scenes.find(s => s.choice) || p.scenes[0];
    return { id: `shenyan:${sc.id}`, hasChoice: !!sc.choice };
  });
  const sceneSel = `#perspective-content [data-pscene="${pscene.id}"]`;
  expect((await activeInfo(page, sceneSel)).tag).toBe('BUTTON');
  await page.locator(sceneSel).focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#perspective-scene-screen')).toHaveClass(/active/);
  expect((await activeInfo(page, '#perspective-scene-screen .back-btn')).activeIsTarget).toBe(true);
  await page.keyboard.press('Enter');
  await expect(page.locator('#perspective-app')).toHaveClass(/active/);
  expect((await activeInfo(page, sceneSel)).activeIsTarget).toBe(true);

  if(pscene.hasChoice){
    await page.locator(sceneSel).focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('#perspective-scene-screen')).toHaveClass(/active/);
    const psOpt = page.locator('#pscene-content .pscene-opt').first();
    expect((await psOpt.evaluate(el => el.tagName + ':' + el.type)).toLowerCase()).toBe('button:button');
    await psOpt.focus();
    await page.keyboard.press('Enter');
    await page.waitForFunction(id => window.__neonTest.engine.state.perspectivesSeen.shenyan[id.split(':')[1]] === true, pscene.id);
    await expect(page.locator('#perspective-app')).toHaveClass(/active/, { timeout: 4000 });
    expect((await activeInfo(page, sceneSel)).activeIsTarget).toBe(true);
  }

  // 约会场景
  await page.evaluate(() => window.openApp('dates'));
  await expect(page.locator('#dates-app')).toHaveClass(/active/);
  const dateBtn = page.locator('#dates-content [data-date]').first();
  expect((await dateBtn.evaluate(el => el.tagName + ':' + el.type)).toLowerCase()).toBe('button:button');
  const dateId = await dateBtn.getAttribute('data-date');
  await dateBtn.focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#date-scene-screen')).toHaveClass(/active/);
  expect((await activeInfo(page, '#date-scene-screen [data-action="close-date"]')).activeIsTarget).toBe(true);
  await page.keyboard.press('Enter');
  await expect(page.locator('#dates-app')).toHaveClass(/active/);
  expect((await activeInfo(page, `#dates-content [data-date="${dateId}"]`)).activeIsTarget).toBe(true);
});
/* ===== v0.9.316：视角场景选完选项的 1.5s 自动返回不能抢屏 =====
 * 修前：点选项后立即点返回并回到首页，旧 setUiTimeout 到点仍会 renderPerspective + showScreen('perspective')，
 * 把玩家从首页/别的 App 强行拉回视角页；返回列表后 1.5s 内重开另一场景也会被旧定时器关掉。
 */
test('视角场景选完选项立刻返回/切屏后，延时返回不抢屏（v0.9.316）', async ({ page }) => {
  await bootAll(page);
  await page.evaluate(() => window.openApp('perspective'));
  await expect(page.locator('#perspective-app')).toHaveClass(/active/);
  const ids = await page.evaluate(() => [...document.querySelectorAll('#perspective-content [data-pscene]')].map(b => b.dataset.pscene));
  expect(ids.length).toBeGreaterThanOrEqual(2);

  // 1) 选完立刻返回并回首页：1.9s 后仍停在首页，且场景已看进度照常落盘
  await page.locator(`#perspective-content [data-pscene="${ids[0]}"]`).click();
  await expect(page.locator('#perspective-scene-screen')).toHaveClass(/active/);
  await page.locator('#pscene-content .pscene-opt').first().click();
  await page.locator('#perspective-scene-screen .back-btn').click();
  await expect(page.locator('#perspective-app')).toHaveClass(/active/);
  await page.locator('#perspective-app .back-btn').click();
  await expect(page.locator('#home-screen')).toHaveClass(/active/);
  await page.waitForTimeout(1900);
  await expect(page.locator('#home-screen')).toHaveClass(/active/);
  await expect(page.locator('#perspective-app')).not.toHaveClass(/active/);
  await page.waitForFunction(id => window.__neonTest.engine.state.perspectivesSeen.shenyan[id.split(':')[1]] === true, ids[0]);

  // 2) 选完立刻返回并打开另一场景：1.9s 后仍停在第二场景，不被旧定时器拉回列表
  await page.evaluate(() => window.openApp('perspective'));
  await expect(page.locator('#perspective-app')).toHaveClass(/active/);
  await page.locator(`#perspective-content [data-pscene="${ids[0]}"]`).click();
  await expect(page.locator('#perspective-scene-screen')).toHaveClass(/active/);
  await page.locator('#pscene-content .pscene-opt').first().click();
  await page.locator('#perspective-scene-screen .back-btn').click();
  await expect(page.locator('#perspective-app')).toHaveClass(/active/);
  await page.locator(`#perspective-content [data-pscene="${ids[1]}"]`).click();
  await expect(page.locator('#perspective-scene-screen')).toHaveClass(/active/);
  const title2 = await page.locator('#pscene-title').innerText();
  await page.waitForTimeout(1900);
  await expect(page.locator('#perspective-scene-screen')).toHaveClass(/active/);
  await expect(page.locator('#pscene-title')).toHaveText(title2);
});
