const { test, expect } = require('@playwright/test');
const { spawn } = require('child_process');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');

/* v0.9.116：云存档自动同步失败的可见化回归。
 * 0.9.116：失败当次给 toast + 设置图标角标 + 设置页失败块；自动重试到点后能自己恢复；
 * 手动「立即重试」成功后失败块与角标一起消失。
 * 0.9.117：失败态写进 localStorage，刷新后不打开设置也能看到角标，开页即补传一次。
 * 0.9.118：消息列表顶部给一条提示，带「重试」，恢复后自己收起。
 * 账号服务单独起一个临时库，和 account.spec.js 同款骨架。
 */
const PORT = Number(process.env.NH_SYNC_E2E_PORT || 4191);
const BASE = `http://127.0.0.1:${PORT}`;
const ROOT = path.resolve(__dirname, '..');
let child = null;
let childLog = '';
let tmpDir = null;

function probeHealth(){
  return new Promise(resolve => {
    const req = http.get(`${BASE}/api/health`, { timeout: 1500 }, res => {
      res.resume();
      resolve(res.statusCode === 200);
    });
    req.on('error', () => resolve(false));
    req.on('timeout', () => { req.destroy(); resolve(false); });
  });
}
async function waitHealth(){
  for(let i = 0; i < 80; i++){
    if(await probeHealth()) return;
    await new Promise(r => setTimeout(r, 150));
  }
  throw new Error('account server did not start');
}

test.describe('云存档自动同步失败可见化', () => {
  // v0.9.168：真 WebKit 下 page.route 拦不到 SW 接管后页面发出的 /api/saves（失败注入失效，失败态不出现）。
  // 同步失败可见化与 SW 无关，阻断 SW 让路由拦截三内核一致。
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, serviceWorkers: 'block' });

  test.beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nh-sync-'));
    child = spawn(process.execPath, ['--no-warnings', 'server/index.mjs'], {
      cwd: ROOT,
      env: { ...process.env, NH_PORT: String(PORT), NH_DB: path.join(tmpDir, 'sync.db'), NH_HOST: '127.0.0.1' },
      stdio: ['ignore', 'pipe', 'pipe']
    });
    child.stdout.on('data', d => { childLog += d; });
    child.stderr.on('data', d => { childLog += d; });
    try {
      await waitHealth();
    } catch(e){
      throw new Error(e.message + '\n--- child log ---\n' + childLog);
    }
  });

  test.afterAll(async () => {
    if(child){ child.kill('SIGTERM'); await new Promise(r => setTimeout(r, 200)); }
    if(tmpDir){ try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch(_) {} }
  });

  test('自动同步失败要能看见，重试后自己恢复', async ({ page }) => {
    test.setTimeout(90000);
    const username = `sync_${Date.now().toString(36)}`;

    // 把重试梯度压到 700ms，测试才跑得动；生产仍是 1 分钟起
    await page.addInitScript(() => { window.NEON_SYNC_RETRY_STEPS_MS = [700, 700, 700]; });

    // 先注册：page.request 与浏览器上下文共用 cookie，后续 /api/auth/me 直接是登录态
    const reg = await page.request.post(`${BASE}/api/auth/register`, {
      headers: { 'X-Requested-With': 'neon-account', 'Content-Type': 'application/json' },
      data: { username, password: 'abc12345', nickname: '同步测试' }
    });
    expect(reg.ok()).toBeTruthy();

    await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine, null, { timeout: 20000 });
    // 确保本机至少有一份存档，否则自动上传会静默跳过
    await page.evaluate(() => window.__neonTest.engine.autoSave(true));

    await page.locator('#lock-screen').click();
    await page.evaluate(() => openApp('settings'));
    await expect(page.locator('#account-root .acct-head')).toContainText('@' + username, { timeout: 15000 });

    // v0.9.146：先装好 503 失败桩，再打开自动同步。
    // 旧顺序会先触发一次真实上传成功，toast 显示“已上传到云端”，随后失败断言读到的是这条成功提示；
    // 全量套件在 firefox 上偶发复现，单跑又正常（时序不同）。先装桩可消除这条竞态。
    let failUploads = true;
    await page.route('**/api/saves', route => {
      if(route.request().method() !== 'PUT') return route.continue();
      if(!failUploads) return route.continue();
      return route.fulfill({
        status: 503,
        contentType: 'application/json',
        body: JSON.stringify({ error: { code: 'internal_error' } })
      });
    });

    // 打开自动同步（同时验证这次改动没把开关弄坏）；首个上传就会撞上 503
    await page.locator('[data-acct-auto]').check();
    await expect(page.locator('[data-acct-auto]')).toBeChecked();

    // 再显式重试一次，确保「立即重试」路径也走失败态
    await page.evaluate(() => window.AccountUI.retryNow());

    // 1) 当次就能看见：toast + 设置图标角标 + 设置页失败块
    await expect(page.locator('#toast')).toBeVisible({ timeout: 8000 });
    await expect(page.locator('#toast')).toContainText('云存档同步失败');
    // 设置页正开着，首页图标不可见，只能查 hidden 属性本身
    expect(await page.evaluate(() => {
      const el = document.getElementById('badge-settings');
      return { hidden: el.hidden, text: el.textContent };
    })).toEqual({ hidden: false, text: '!' });
    await expect(page.locator('#acct-sync-fail')).toBeVisible();
    await expect(page.locator('#acct-sync-fail')).toContainText('服务器开小差了');

    // 2) 不点任何按钮，等自动重试；这次放行 -> 失败块与角标自己消失
    failUploads = false;
    await expect.poll(() => page.evaluate(() => document.getElementById('badge-settings') ? document.getElementById('badge-settings').hidden : true), { timeout: 8000 }).toBe(true);
    await expect(page.locator('#acct-sync-fail')).toBeHidden();
    await expect(page.locator('.acct-message.ok')).toContainText('云存档已恢复同步');

    // 3) 再失败一次，用「立即重试」手动恢复，确认按钮路径也通
    failUploads = true;
    await page.evaluate(() => window.AccountUI.retryNow());
    await expect(page.locator('#acct-sync-fail')).toBeVisible({ timeout: 8000 });
    failUploads = false;
    await page.locator('[data-acct-action="sync-retry"]').click();
    await expect(page.locator('#acct-sync-fail')).toBeHidden({ timeout: 8000 });
    expect(await page.evaluate(() => document.getElementById('badge-settings').hidden)).toBe(true);
  });

  test('失败态跨刷新保留，重开游戏就补传一次', async ({ page }) => {
    test.setTimeout(120000);
    const username = `sync_keep_${Date.now().toString(36)}`;
    // 重试梯度拉长到 1 分钟，本轮只验证“刷新恢复 + 开页补传”，不让定时器插手
    await page.addInitScript(() => { window.NEON_SYNC_RETRY_STEPS_MS = [60000, 60000, 60000]; });

    const reg = await page.request.post(`${BASE}/api/auth/register`, {
      headers: { 'X-Requested-With': 'neon-account', 'Content-Type': 'application/json' },
      data: { username, password: 'abc12345', nickname: '续传测试' }
    });
    expect(reg.ok()).toBeTruthy();

    await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine, null, { timeout: 20000 });
    await page.evaluate(() => window.__neonTest.engine.autoSave(true));

    await page.locator('#lock-screen').click();
    await page.evaluate(() => openApp('settings'));
    await expect(page.locator('#account-root .acct-head')).toContainText('@' + username, { timeout: 15000 });
    // v0.9.146：先装 503 桩，勾选自动同步时首个上传即失败（tries=1），避免先成功一次。
    let failUploads = true;
    await page.route('**/api/saves', route => {
      if(route.request().method() !== 'PUT') return route.continue();
      if(!failUploads) return route.continue();
      return route.fulfill({
        status: 503,
        contentType: 'application/json',
        body: JSON.stringify({ error: { code: 'internal_error' } })
      });
    });
    await page.locator('[data-acct-auto]').check();
    await expect(page.locator('[data-acct-auto]')).toBeChecked();
    await expect(page.locator('#acct-sync-fail')).toBeVisible({ timeout: 8000 });

    // 1) 失败记录落盘（按用户名分键）
    expect(await page.evaluate(u => {
      const raw = localStorage.getItem('neon_sync_fail:' + u);
      if(!raw) return null;
      const r = JSON.parse(raw);
      return { code: r.code, tries: r.tries };
    }, username)).toEqual({ code: 'internal_error', tries: 1 });

    // 2) 刷新：不打开设置也应该看到角标（启动时自己探一次账号态）
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine, null, { timeout: 20000 });
    await expect.poll(() => page.evaluate(() => {
      const el = document.getElementById('badge-settings');
      return el ? !el.hidden : false;
    }), { timeout: 20000 }).toBe(true);

    // 3) 打开设置：失败块在，且启动补传又失败一次（tries 递增），原因还在
    await page.locator('#lock-screen').click();
    await page.evaluate(() => openApp('settings'));
    await expect(page.locator('#acct-sync-fail')).toBeVisible({ timeout: 15000 });
    await expect(page.locator('#acct-sync-fail')).toContainText('服务器开小差了');
    await expect.poll(() => page.evaluate(u => {
      const raw = localStorage.getItem('neon_sync_fail:' + u);
      return raw ? JSON.parse(raw).tries : 0;
    }, username), { timeout: 10000 }).toBeGreaterThanOrEqual(2);

    // 4) 放行后手动重试：块消失、本地记录清空
    failUploads = false;
    await page.locator('[data-acct-action="sync-retry"]').click();
    await expect(page.locator('#acct-sync-fail')).toBeHidden({ timeout: 10000 });
    expect(await page.evaluate(u => localStorage.getItem('neon_sync_fail:' + u), username)).toBe(null);
  });

  test('消息列表顶部能看到云存档提示并能直接重试', async ({ page }) => {
    test.setTimeout(90000);
    const username = `sync_msg_${Date.now().toString(36)}`;
    await page.addInitScript(() => { window.NEON_SYNC_RETRY_STEPS_MS = [60000, 60000, 60000]; });

    const reg = await page.request.post(`${BASE}/api/auth/register`, {
      headers: { 'X-Requested-With': 'neon-account', 'Content-Type': 'application/json' },
      data: { username, password: 'abc12345', nickname: '消息提示' }
    });
    expect(reg.ok()).toBeTruthy();

    await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine, null, { timeout: 20000 });
    await page.evaluate(() => window.__neonTest.engine.autoSave(true));

    await page.locator('#lock-screen').click();
    await page.evaluate(() => openApp('settings'));
    await expect(page.locator('#account-root .acct-head')).toContainText('@' + username, { timeout: 15000 });
    // v0.9.146：先装 503 桩再勾选自动同步，首个上传就失败，不依赖后续 retryNow 的时序。
    let failUploads = true;
    await page.route('**/api/saves', route => {
      if(route.request().method() !== 'PUT') return route.continue();
      if(!failUploads) return route.continue();
      return route.fulfill({
        status: 503,
        contentType: 'application/json',
        body: JSON.stringify({ error: { code: 'internal_error' } })
      });
    });
    await page.locator('[data-acct-auto]').check();
    await page.evaluate(() => window.AccountUI.retryNow());
    await expect(page.locator('#acct-sync-fail')).toBeVisible({ timeout: 8000 });

    // 1) 消息列表顶部出现提示，文案与按钮都在（不打开设置也能看到）
    await page.evaluate(() => openApp('messages'));
    await expect(page.locator('#sync-hint')).toBeVisible({ timeout: 8000 });
    await expect(page.locator('#sync-hint')).toContainText('云存档暂时没同步上');
    await expect(page.locator('#sync-hint-retry')).toBeEnabled();

    // 2) 仍然失败时点重试：按钮先禁用，失败后回到可点（不误锁死）
    await page.locator('#sync-hint-retry').click();
    await expect(page.locator('#sync-hint-retry')).toBeEnabled({ timeout: 10000 });

    // 3) 放行后点重试：提示条自己收起，角标与本地失败记录一起清掉
    failUploads = false;
    await page.locator('#sync-hint-retry').click();
    await expect(page.locator('#sync-hint')).toBeHidden({ timeout: 10000 });
    expect(await page.evaluate(() => document.getElementById('badge-settings').hidden)).toBe(true);
    expect(await page.evaluate(u => localStorage.getItem('neon_sync_fail:' + u), username)).toBe(null);

    // 4) 回到设置：失败块也没了
    await page.evaluate(() => openApp('settings'));
    await expect(page.locator('#acct-sync-fail')).toBeHidden({ timeout: 8000 });
  });
});
