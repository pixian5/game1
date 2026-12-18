// v0.9.182：里程碑解锁提示（成就/彩蛋/谜题/真相结局/关系阶段/任务/连胜/主题/梦魇）统一走持久 aria-live 容器
const { test, expect } = require('@playwright/test');

async function boot(page) {
  await page.goto('/?debug=1');
  await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine, null, { timeout: 20000 });
  await page.locator('#lock-screen').click();
  await expect(page.locator('#home-screen')).toHaveClass(/active/);
}

test('里程碑通知追加到持久 role=status 容器，多条纵向排列不重叠且上限 3 条（v0.9.182）', async ({ page }) => {
  await boot(page);
  const stack = page.locator('#milestone-notif-stack');
  await expect(stack).toHaveCount(1);
  await expect(stack).toHaveAttribute('role', 'status');
  await expect(stack).toHaveAttribute('aria-live', 'polite');
  await expect(stack.locator('*')).toHaveCount(0);

  await page.evaluate(() => {
    const e = window.__neonTest.engine;
    e.emit('achievementsUnlocked', [STORY.achievements.first_reply]);
    e.emit('easterEggUnlocked', [{ name: '深夜来电' }]);
    e.emit('themesUnlocked', [{ type: 'theme', name: STORY.themes.starry.name }]);
  });

  await expect(stack.locator('> *')).toHaveCount(3);
  await expect(stack.locator('.ach-notif')).toHaveCount(1);
  await expect(stack.locator('.ach-notif')).toHaveText('🏆 成就解锁：初次回应');
  expect(await stack.locator('.egg-notif').allTextContents()).toEqual(['✦ 彩蛋：深夜来电', '🎨 解锁壁纸主题：星夜']);
  // 不再把通知直接挂到 body 顶层，统一收进容器
  expect(await page.locator('body > .egg-notif, body > .ach-notif').count()).toBe(0);

  const layout = await stack.evaluate(el => {
    const cs = getComputedStyle(el);
    return { display: cs.display, dir: cs.flexDirection, pointerEvents: cs.pointerEvents };
  });
  expect(layout).toEqual({ display: 'flex', dir: 'column', pointerEvents: 'none' });

  // 等入场动画结束再量位置，确保三条通知上下排列、互不重叠
  await page.evaluate(async () => {
    const els = [...document.querySelectorAll('#milestone-notif-stack > *')];
    await Promise.all(els.flatMap(el => el.getAnimations().map(a => a.finished.catch(() => {}))));
  });
  const rects = await stack.locator('> *').evaluateAll(els => els.map(el => {
    const r = el.getBoundingClientRect();
    return { top: r.top, bottom: r.bottom };
  }));
  expect(rects[1].top).toBeGreaterThanOrEqual(rects[0].bottom - 0.5);
  expect(rects[2].top).toBeGreaterThanOrEqual(rects[1].bottom - 0.5);

  // 超过 3 条时移除最旧一条，避免叠成一堵墙
  await page.evaluate(() => {
    window.__neonTest.engine.emit('easterEggUnlocked', [{ name: '幽灵消息' }]);
  });
  await expect(stack.locator('> *')).toHaveCount(3);
  await expect(stack.locator('.ach-notif')).toHaveCount(0);
  expect(await stack.locator('.egg-notif').allTextContents()).toEqual(['✦ 彩蛋：深夜来电', '🎨 解锁壁纸主题：星夜', '✦ 彩蛋：幽灵消息']);

  // 到点自动移除（最长 4.5 秒）
  await expect(stack.locator('> *')).toHaveCount(0, { timeout: 6500 });
});

test('里程碑通知英文模式显式翻译（三内核，v0.9.182）', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => window.I18N.setLang('en-US'));

  const cases = [
    ['ach', 'ach-notif|🏆 Achievement unlocked: Lone Wanderer'],
    ['egg', 'egg-notif|✦ Easter egg: Lone Wanderer'],
    ['puzzle', 'egg-notif|🔍 Puzzle solved: Lone Wanderer'],
    ['truth', 'egg-notif|✦ True Ending unlocked: Lone Wanderer'],
    ['stage', 'egg-notif|★ Shen Yanzhi stage up: Lone Wanderer · Lone Wanderer'],
    ['task', 'egg-notif|✅ Task complete: Lone Wanderer +5💰'],
    ['streak', 'egg-notif|🎁 3-day streak reached! Claim: Lone Wanderer'],
    ['theme', 'egg-notif|🎨 Wallpaper theme unlocked: Starry Night'],
    ['icon', 'egg-notif|🎨 Icon theme unlocked: Starry Night'],
    ['nightmare', 'egg-notif|🌙 Nightmare: Lone Wanderer'],
  ];
  for (const [key, expected] of cases) {
    const got = await page.evaluate((k) => {
      const e = window.__neonTest.engine;
      const stack = document.getElementById('milestone-notif-stack');
      stack.innerHTML = '';
      switch (k) {
        case 'ach': e.emit('achievementsUnlocked', [STORY.achievements.solo_path]); break;
        case 'egg': e.emit('easterEggUnlocked', [{ name: '独行侠' }]); break;
        case 'puzzle': e.emit('puzzleSolved', { puzzleId: 'x', puzzle: { title: '独行侠' }, reward: {} }); break;
        case 'truth': e.emit('truthEndingUnlocked', { charId: 'shenyan', perspective: { title: '独行侠' } }); break;
        case 'stage': e.emit('relationshipStageUp', { charId: 'shenyan', stage: { name: '独行侠', title: '独行侠' }, prevStage: null }); break;
        case 'task': e.emit('dailyTaskCompleted', [{ name: '独行侠', reward: { coins: 5 } }]); break;
        case 'streak': e.emit('streakRewardAvailable', [{ days: 3, name: '独行侠' }]); break;
        case 'theme': e.emit('themesUnlocked', [{ type: 'theme', name: '星夜' }]); break;
        case 'icon': e.emit('themesUnlocked', [{ type: 'icon', name: '星夜' }]); break;
        case 'nightmare': e.emit('nightmareTriggered', { id: 'nightmare_lonely', name: '独行侠', dialogue: [] }); showScreen('home'); break;
      }
      return [...stack.children].map(el => el.className + '|' + el.textContent);
    }, key);
    expect(got, `事件 ${key} 的英文提示`).toEqual([expected]);
    expect(got.join('')).not.toMatch(/[\u4e00-\u9fff]/);
  }
});

test('Chromium 可访问性树：里程碑通知容器为 status live region（v0.9.182）', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'CDP Accessibility 仅 Chromium 可用');
  await boot(page);
  await page.evaluate(() => window.__neonTest.engine.emit('achievementsUnlocked', [STORY.achievements.first_reply]));

  const client = await page.context().newCDPSession(page);
  await client.send('DOM.enable');
  await client.send('Accessibility.enable');
  const { root } = await client.send('DOM.getDocument', { depth: -1 });
  const { nodeId } = await client.send('DOM.querySelector', { nodeId: root.nodeId, selector: '#milestone-notif-stack' });
  const { node } = await client.send('DOM.describeNode', { nodeId });
  const axNodes = (await client.send('Accessibility.getPartialAXTree', { backendNodeId: node.backendNodeId, fetchRelatives: false })).nodes;
  const statusNode = axNodes.find(n => n.role && n.role.value === 'status');
  expect(statusNode, 'AX 树里找不到 status 节点').toBeTruthy();
  const props = statusNode.properties || [];
  const live = props.find(p => p.name === 'live');
  expect(live && live.value && live.value.value, 'AX 里 live 不是 polite').toBe('polite');
});