const { test, expect } = require('@playwright/test');
const { execFileSync } = require('child_process');
const path = require('path');

/* ===== 英文译包懒加载 + 英文模式全流程（v0.9.39）=====
 * 这条用例必须跑 dist 产物：源码 index.html 为了开发方便仍直接加载 14 个英文译包，
 * 只有发布构建才会把英文拆成 i18n/en-US.bundle.js。
 * 验证四件事：
 *   1. 中文首屏不请求英文包；
 *   2. 第一次在设置里切英文时才请求单包，切换后界面是英文；
 *   3. 已选英文的回归玩家刷新后，空闲预取并自动切回英文；
 *   4. 英文模式能走完「选路线 → 最终抉择 → 结局 → 存档 → 读档」，pageerror 为 0。
 */
// 总闸/本地跑用例前重新构建一次，保证测的是当前工作区的 dist，而不是上一版残留。
test.beforeAll(() => {
  execFileSync(process.execPath, ['tools/build_bundle.mjs'], {
    cwd: path.resolve(__dirname, '..'),
    stdio: 'inherit',
  });
});

async function openLanguageSettings(page){
  await page.locator('#lock-screen').click();
  await expect(page.locator('#home-screen')).toHaveClass(/active/);
  await page.evaluate(() => window.openApp('settings'));
  await expect(page.locator('#settings-app')).toHaveClass(/active/);
}

// v0.9.159：读档按钮「先可见、后不可见」在 0.9.158 全量回归里偶发过一次，当时没有留下任何现场。
// 点不到时把按钮自身与父链的盒模型/可见性、当前 active 屏、存档区 DOM 摘要一并塞进报告，
// 用来区分三种可能：①只是慢（节点健康）②整屏被别的屏顶掉（active 屏变化）③存档区被重渲染（节点脱链/槽位数变化）。
async function dumpSaveClickDiag(page, testInfo, label){
  try{
    const info = await page.evaluate(() => {
      const btn = document.querySelector('[data-save-action="load"][data-slot="slot1"]');
      const chain = [];
      let el = btn;
      while(el && chain.length < 8){
        const cs = getComputedStyle(el);
        const rect = el.getBoundingClientRect();
        chain.push({
          tag: el.tagName + (el.id ? '#' + el.id : ''),
          cls: typeof el.className === 'string' ? el.className.slice(0, 80) : '',
          display: cs.display,
          visibility: cs.visibility,
          opacity: cs.opacity,
          transform: String(cs.transform).slice(0, 40),
          w: Math.round(rect.width),
          h: Math.round(rect.height),
          connected: el.isConnected,
          inline: (el.getAttribute('style') || '').slice(0, 100),
        });
        el = el.parentElement;
      }
      const savesContent = document.getElementById('saves-content');
      return {
        lang: window.I18N && window.I18N.getLang ? window.I18N.getLang() : null,
        activeScreens: Array.from(document.querySelectorAll('[id$="-screen"]')).filter(e => e.classList.contains('active')).map(e => e.id),
        activeApps: Array.from(document.querySelectorAll('[id$="-app"]')).filter(e => e.classList.contains('active')).map(e => e.id),
        loadButtons: document.querySelectorAll('[data-save-action="load"]').length,
        saveSlots: document.querySelectorAll('#saves-content .save-slot').length,
        savesContentHead: (savesContent ? savesContent.innerHTML : '').slice(0, 500),
        toast: (document.getElementById('toast').textContent || '').slice(0, 80),
        endingActive: document.getElementById('ending-screen').classList.contains('active'),
        chain,
      };
    });
    console.log(`[en-lazy] ${label} 现场：${JSON.stringify(info)}`);
    await testInfo.attach(label, { body: JSON.stringify(info, null, 2), contentType: 'application/json' });
  }catch(err){
    console.log(`[en-lazy] ${label} 现场采集失败：${err}`);
  }
}

test.describe('英文译包懒加载与英文全流程（dist）', () => {
  test.setTimeout(90000);
  // 懒加载用例只看 dist 的脚本行为，不让上一轮的 Service Worker 缓存干扰 404 / 预取断言。
  test.use({ serviceWorkers: 'block' });

  test('中文首屏零英文请求，首次切英文再加载，英文全流程 pageerror 0', async ({ page }, testInfo) => {
    const t0 = Date.now();
    const pageErrors = [];
    const enRequests = [];
    page.on('pageerror', error => pageErrors.push(String(error).slice(0, 300)));
    page.on('request', request => {
      if(request.url().includes('en-US.bundle.js')) enRequests.push(request.url());
    });

    await page.goto('/dist/index.html');
    await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine, null, { timeout: 20000 });
    await page.waitForTimeout(400);   // 给「空闲预取」留出误触发的时间窗口
    expect(await page.evaluate(() => window.I18N.getLang())).toBe('zh-CN');
    expect(await page.evaluate(() => window.I18N.hasPack('en-US'))).toBe(false);
    expect(enRequests).toEqual([]);

    // 解锁并进入设置，用真实单选按钮切英文。
    await page.locator('#lock-screen').click();
    await expect(page.locator('#home-screen')).toHaveClass(/active/);
    await page.evaluate(() => window.openApp('settings'));
    await expect(page.locator('#settings-app')).toHaveClass(/active/);
    const started = Date.now();
    await page.locator('input[name="set-lang"][value="en-US"]').check();
    await page.waitForFunction(() => window.I18N.getLang() === 'en-US', null, { timeout: 15000 });
    const switchMs = Date.now() - started;
    expect(switchMs).toBeLessThan(15000);
    expect(enRequests.length).toBe(1);
    await expect(page.locator('#settings-body')).toContainText('Language');
    console.log(`[en-lazy] 首次切英文 ${switchMs}ms，请求 ${enRequests.length} 次`);

    // 英文模式下走一条最短完整线：沈砚之 GOOD。
    await page.evaluate(() => window.showScreen('home'));
    await page.evaluate(() => window.__neonTest.engine.scheduleEvent('route_choice_trigger'));
    await expect(page.locator('#route-choice-modal')).toBeVisible({ timeout: 5000 });
    await page.locator('#route-choice-modal [data-route="shenyan"]').click();
    await expect.poll(() => page.evaluate(() => window.__neonTest.engine.state.route)).toBe('shenyan');

    await page.evaluate(() => {
      const s = window.__neonTest.engine.state;
      s.flags.shenyan_resist = 1;
      s.flags.shenyan_awaken = 1;
      delete s.flags.shenyan_obey;
      delete s.flags.shenyan_deny;
      s.affection.shenyan = 0;
      s.collected = (s.collected || []).filter(id => id !== 'memento_pen');
    });
    await page.evaluate(() => {
      const engine = window.__neonTest.engine;
      engine.state.day = Number(engine.story.finaleGate) || 13;
      engine.scheduleEvent('route_shenyan_end_check');
    });
    const narratorModal = page.locator('#narrator-choice-modal');
    await expect(narratorModal).toBeVisible({ timeout: 10000 });
    await expect(narratorModal).toContainText('Your final choice');
    await narratorModal.locator('[data-narrator-choice="0"]').click();
    await expect(page.locator('#ending-screen')).toHaveClass(/active/, { timeout: 10000 });
    expect(await page.evaluate(() => window.__neonTest.engine.state.lastEndingId)).toBe('shenyan_good');
    expect(await page.evaluate(() => window.__neonTest.engine.state.flags.shenyan_choice)).toBe('confront');

    // 存档 → 刷新 → 读档；刷新后应空闲预取英文并自动切回英文。
    await page.evaluate(() => window.showScreen('home'));
    await expect(page.locator('#time-adv')).toBeHidden({ timeout: 6000 }).catch(() => {});
    await page.locator('#app-grid [data-app="saves"]').click();
    await expect(page.locator('#saves-app')).toHaveClass(/active/);
    await page.locator('[data-save-action="write"][data-slot="slot1"]').click();
    await expect(page.locator('#toast')).toContainText('Saved to');
    await expect.poll(() => page.evaluate(() => window.__neonTest.engine.hasSave('slot1'))).toBe(true);

    await page.reload();
    await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine, null, { timeout: 20000 });
    await page.waitForFunction(() => window.I18N.getLang() === 'en-US', null, { timeout: 15000 });
    await page.evaluate(() => window.showScreen('home'));
    // v0.9.146：主屏 active 后再点 App；saves 是懒加载 chunk，等它真正 active 再点读档。
    // 旧写法在 203 条全量套件里偶发「按钮存在但不可见」90 秒超时（单跑 14 秒通过）。
    await expect(page.locator('#home-screen')).toHaveClass(/active/, { timeout: 10000 });
    await page.locator('#app-grid [data-app="saves"]').click();
    await expect(page.locator('#saves-app')).toHaveClass(/active/, { timeout: 15000 });
    const loadBtn = page.locator('[data-save-action="load"][data-slot="slot1"]');
    await expect(loadBtn).toBeVisible({ timeout: 15000 });
    // v0.9.159：用显式的 20 秒动作超时替代「等到整个用例 90 秒上限」，
    // 这样超时信息能直接说明是动作慢还是整屏掉档；失败时先落现场再抛出，不吞异常。
    const loadClickStart = Date.now();
    try{
      await loadBtn.click({ timeout: 20000 });
    }catch(err){
      await dumpSaveClickDiag(page, testInfo, 'save-load-click-failed');
      throw err;
    }
    console.log(`[en-lazy] 读档点击 ${Date.now() - loadClickStart}ms，读档前用例已用 ${loadClickStart - t0}ms`);
    await waitForStableEnding(page);
    await expect(page.locator('#ending-screen')).toHaveClass(/active/, { timeout: 10000 });
    expect(await page.evaluate(() => window.__neonTest.engine.state.lastEndingId)).toBe('shenyan_good');
    expect(await page.evaluate(() => window.__neonTest.engine.state.flags.shenyan_resist)).toBe(1);

    expect(pageErrors, `pageerror: ${pageErrors.join(' | ')}`).toEqual([]);
    console.log(`[en-lazy] 英文全流程通过，pageerror=${pageErrors.length}，英文请求累计 ${enRequests.length} 次`);
  });

  test('英文包 404：回退中文并 toast，不出现半英文界面', async ({ page }) => {
    const pageErrors = [];
    page.on('pageerror', error => pageErrors.push(String(error).slice(0, 300)));
    // 模拟部署漏传 i18n/en-US.bundle.js：请求返回 404，加载器必须 reject。
    await page.route('**/i18n/en-US.bundle.js', route => route.fulfill({
      status: 404,
      contentType: 'text/plain; charset=utf-8',
      body: 'not found',
    }));

    await page.goto('/dist/index.html');
    await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine, null, { timeout: 20000 });
    await page.locator('#lock-screen').click();
    await expect(page.locator('#home-screen')).toHaveClass(/active/);
    await page.evaluate(() => window.openApp('settings'));
    await expect(page.locator('#settings-app')).toHaveClass(/active/);

    await page.locator('input[name="set-lang"][value="en-US"]').check();
    // toast 是全局兜底提示；同时语言必须仍是中文，英文包不能处于「加载了一半」的状态。
    await expect(page.locator('#toast')).toContainText('英文包加载失败，已保留中文', { timeout: 10000 });
    expect(await page.evaluate(() => window.I18N.getLang())).toBe('zh-CN');
    expect(await page.evaluate(() => window.I18N.hasPack('en-US'))).toBe(false);
    await expect(page.locator('#settings-body')).toContainText('语言');
    expect(pageErrors, `pageerror: ${pageErrors.join(' | ')}`).toEqual([]);
    console.log('[en-lazy] 404 回退中文 + toast 通过，pageerror=0');
  });

  test('localStorage=en-US 冷启动：空闲预取后自动切英文', async ({ page }) => {
    const pageErrors = [];
    const enRequests = [];
    page.on('pageerror', error => pageErrors.push(String(error).slice(0, 300)));
    page.on('request', request => {
      if(request.url().includes('en-US.bundle.js')) enRequests.push(request.url());
    });
    // 模拟上次已经选过英文的回归玩家：首屏脚本读取 neon_lang 后走空闲预取。
    await page.addInitScript(() => {
      try { localStorage.setItem('neon_lang', 'en-US'); } catch(_) {}
    });

    await page.goto('/dist/index.html');
    await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine, null, { timeout: 20000 });
    await page.waitForFunction(() => window.I18N.getLang() === 'en-US', null, { timeout: 15000 });
    expect(await page.evaluate(() => window.I18N.hasPack('en-US'))).toBe(true);
    expect(enRequests.length).toBe(1);

    await page.locator('#lock-screen').click();
    await expect(page.locator('#home-screen')).toHaveClass(/active/);
    await page.evaluate(() => window.openApp('settings'));
    await expect(page.locator('#settings-body')).toContainText('Language');
    expect(pageErrors, `pageerror: ${pageErrors.join(' | ')}`).toEqual([]);
    console.log(`[en-lazy] 冷启动自动切英文通过，英文请求 ${enRequests.length} 次，pageerror=0`);
  });
});

// v0.9.41：PWA 离线首次切英文必须允许 Service Worker；
// 不能沿用上面 describe 的 block，否则测不到真实 PWA 的缓存未命中路径。
test.describe('英文包失败边界（PWA 离线）', () => {
  test.setTimeout(90000);

  async function waitForController(page){
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.waitForFunction(() => !!(navigator.serviceWorker && navigator.serviceWorker.controller), null, { timeout: 30000 });
  }

  test('PWA 离线首次切英文：回退中文 + toast，不白屏', async ({ page, context }) => {
    const pageErrors = [];
    page.on('pageerror', error => pageErrors.push(String(error).slice(0, 300)));

    await page.goto('/dist/index.html');
    await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine, null, { timeout: 20000 });
    // 先让 SW 安装并接管本页；英文单包不在 PRECACHE，离线时首次切换一定走网络失败。
    await waitForController(page);
    await context.setOffline(true);
    await openLanguageSettings(page);

    await page.locator('input[name="set-lang"][value="en-US"]').click();
    await expect(page.locator('#toast')).toContainText('英文包加载失败，已保留中文', { timeout: 10000 });
    expect(await page.evaluate(() => window.I18N.getLang())).toBe('zh-CN');
    expect(await page.evaluate(() => window.I18N.hasPack('en-US'))).toBe(false);
    // 设置页仍完整可见，证明没有因为脚本加载失败白屏/停在半渲染。
    await expect(page.locator('#settings-app')).toHaveClass(/active/);
    await expect(page.locator('#settings-body')).toContainText('语言');
    expect(pageErrors, `pageerror: ${pageErrors.join(' | ')}`).toEqual([]);
    await context.setOffline(false);
    console.log('[en-lazy] PWA 离线首次切英文：回退中文 + toast 通过，pageerror=0');
  });
});

// 404 重试必须禁用 SW：Playwright 的 page.route 拦不到 Service Worker 内部的 fetch，
// 否则 SW 会直接回源拿到真实英文包，模拟不出 404。
test.describe('英文包 404 后重试（禁用 SW）', () => {
  test.use({ serviceWorkers: 'block' });

  test('英文包 404 后重试 English：成功切英文，旧 toast 不残留', async ({ page }) => {
    const pageErrors = [];
    let attempts = 0;
    page.on('pageerror', error => pageErrors.push(String(error).slice(0, 300)));
    await page.route('**/i18n/en-US.bundle.js', route => {
      attempts += 1;
      if(attempts === 1) return route.fulfill({ status: 404, contentType: 'text/plain', body: 'not found' });
      return route.continue();
    });

    await page.goto('/dist/index.html');
    await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine, null, { timeout: 20000 });
    await openLanguageSettings(page);

    await page.locator('input[name="set-lang"][value="en-US"]').click();
    await expect(page.locator('#toast')).toContainText('英文包加载失败，已保留中文', { timeout: 10000 });
    expect(await page.evaluate(() => window.I18N.getLang())).toBe('zh-CN');
    await expect(page.locator('input[name="set-lang"][value="zh-CN"]')).toBeChecked();

    // 等失败 toast 自然退场，再点一次 English；第二次请求放行，加载器应重置 pending 并成功。
    await expect(page.locator('#toast')).toBeHidden({ timeout: 5000 });
    await page.locator('input[name="set-lang"][value="en-US"]').click();
    await page.waitForFunction(() => window.I18N.getLang() === 'en-US', null, { timeout: 15000 });
    expect(await page.evaluate(() => window.I18N.hasPack('en-US'))).toBe(true);
    expect(attempts).toBe(2);
    // 成功切换不应残留失败文案；设置页应显示英文 Language。
    await expect(page.locator('#toast')).toBeHidden({ timeout: 3000 });
    await expect(page.locator('#settings-body')).toContainText('Language');
    expect(pageErrors, `pageerror: ${pageErrors.join(' | ')}`).toEqual([]);
    console.log('[en-lazy] 404 后重试 English：语言与 toast 一致，pageerror=0');
  });
});

// 读档后路线遗留来电可能晚于结局屏出现；等结局屏 active 且连续 3 秒无来电再断言。
async function waitForStableEnding(page){
  const deadline = Date.now() + 25000;
  let stableMs = 0;
  while(Date.now() < deadline){
    const call = page.locator('#incoming-call.active');
    if(await call.isVisible().catch(() => false)){
      await page.locator('[data-call="decline"]').click().catch(() => {});
      stableMs = 0;
      await page.waitForTimeout(200);
      continue;
    }
    const active = await page.locator('#ending-screen').evaluate(el => el.classList.contains('active')).catch(() => false);
    if(active){
      stableMs += 200;
      if(stableMs >= 3000) return;
    } else {
      stableMs = 0;
    }
    await page.waitForTimeout(200);
  }
  throw new Error('读档后结局屏未稳定，可能仍有来电覆盖');
}
