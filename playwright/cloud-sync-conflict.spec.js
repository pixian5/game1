const { test, expect } = require('@playwright/test');
const { spawn } = require('child_process');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');

/* v0.9.119：云存档冲突（revision 不一致）的可见化与暂停语义回归。
 * 冲突和“网络失败”不是一回事：重试没用，必须玩家选「云端覆盖本机 / 本机覆盖云端」。
 * 本轮要锁住的行为：
 * 1) 冲突当次：toast + 设置图标角标 + 设置页冲突块；
 * 2) 冲突记录写 localStorage，刷新后不打开设置也能看到角标，且**不会**再自动上传撞一次；
 * 3) 消息列表顶部显示“要你选一份”，按钮是「去设置处理」而不是「重试」；
 * 4) 设置里「先暂停自动同步」不丢待办：冲突块还在，记录标记 dismissed；
 * 5) 选「用本机覆盖云端」成功后：冲突块、角标、消息提示、本地记录一起清掉。
 */
const PORT = Number(process.env.NH_CONFLICT_E2E_PORT || 4192);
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

test.describe('云存档冲突可见化', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test.beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nh-conflict-'));
    child = spawn(process.execPath, ['--no-warnings', 'server/index.mjs'], {
      cwd: ROOT,
      env: { ...process.env, NH_PORT: String(PORT), NH_DB: path.join(tmpDir, 'conflict.db'), NH_HOST: '127.0.0.1' },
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

  test('冲突要跨刷新保留，且不能反复自动撞', async ({ page }) => {
    test.setTimeout(120000);
    const username = `conf_${Date.now().toString(36)}`;

    const reg = await page.request.post(`${BASE}/api/auth/register`, {
      headers: { 'X-Requested-With': 'neon-account', 'Content-Type': 'application/json' },
      data: { username, password: 'abc12345', nickname: '冲突测试' }
    });
    expect(reg.ok()).toBeTruthy();

    await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine, null, { timeout: 20000 });
    await page.evaluate(() => window.__neonTest.engine.autoSave(true));

    await page.locator('#lock-screen').click();
    await page.evaluate(() => openApp('settings'));
    await expect(page.locator('#account-root .acct-head')).toContainText('@' + username, { timeout: 15000 });
    await page.locator('[data-acct-auto]').check();
    await expect(page.locator('[data-acct-auto]')).toBeChecked();

    // 模拟“别的设备先上传过”：PUT 一律 409 save_conflict，带上云端 revision
    let putCount = 0;
    let conflictOn = true;
    await page.route('**/api/saves', route => {
      if(route.request().method() !== 'PUT') return route.continue();
      putCount += 1;
      if(!conflictOn) return route.continue();
      return route.fulfill({
        status: 409,
        contentType: 'application/json',
        body: JSON.stringify({
          error: {
            code: 'save_conflict',
            data: { serverRevision: 7, serverUpdatedAt: '2026-12-10T04:00:00.000Z' }
          }
        })
      });
    });

    await page.evaluate(() => window.AccountUI.retryNow());

    // 1) 当次可见：toast + 角标 + 冲突块（含云端 rev）
    await expect(page.locator('#toast')).toBeVisible({ timeout: 8000 });
    await expect(page.locator('#toast')).toContainText('已被其它设备更新');
    expect(await page.evaluate(() => {
      const el = document.getElementById('badge-settings');
      return { hidden: el.hidden, text: el.textContent };
    })).toEqual({ hidden: false, text: '!' });
    await expect(page.locator('.acct-conflict')).toBeVisible();
    await expect(page.locator('.acct-conflict')).toContainText('rev 7');

    // 2) 冲突记录落盘（只存 revision/时间，不存存档内容）
    expect(await page.evaluate(u => {
      const raw = localStorage.getItem('neon_sync_conflict:' + u);
      if(!raw) return null;
      const r = JSON.parse(raw);
      return { serverRevision: r.serverRevision, dismissed: r.dismissed };
    }, username)).toEqual({ serverRevision: 7, dismissed: false });

    // 3) 消息列表：换成冲突文案与「去设置处理」
    await page.evaluate(() => openApp('messages'));
    await expect(page.locator('#sync-hint')).toBeVisible({ timeout: 8000 });
    expect(await page.locator('#sync-hint').getAttribute('data-mode')).toBe('conflict');
    await expect(page.locator('#sync-hint')).toContainText('云端存档有更新要你选一份');
    await expect(page.locator('#sync-hint-retry')).toHaveText('去设置处理');

    // 4) 按钮把玩家送到设置页，冲突块就在眼前
    await page.locator('#sync-hint-retry').click();
    await expect(page.locator('#account-root .acct-head')).toContainText('@' + username, { timeout: 8000 });
    await expect(page.locator('.acct-conflict')).toBeVisible();

    // 5) 刷新：不打开设置也能看到角标；关键是没有再自动 PUT（不会每 30 秒撞一次）
    const before = putCount;
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine, null, { timeout: 20000 });
    await expect.poll(() => page.evaluate(() => {
      const el = document.getElementById('badge-settings');
      return el ? !el.hidden : false;
    }), { timeout: 20000 }).toBe(true);
    await page.waitForTimeout(1500);
    expect(putCount).toBe(before);
    expect(await page.evaluate(() => ({
      conflict: !!window.AccountUI.state.conflict,
      paused: !!window.AccountUI.state.autoPaused
    }))).toEqual({ conflict: true, paused: true });

    // 6) 「先暂停自动同步」不丢待办：块还在、记录标记 dismissed
    await page.locator('#lock-screen').click();
    await page.evaluate(() => openApp('settings'));
    await expect(page.locator('.acct-conflict')).toBeVisible({ timeout: 15000 });
    await page.locator('[data-acct-action="dismiss-conflict"]').click();
    await expect(page.locator('.acct-message')).toContainText('已暂停自动同步');
    await expect(page.locator('.acct-conflict')).toBeVisible();
    expect(await page.evaluate(u => {
      const raw = localStorage.getItem('neon_sync_conflict:' + u);
      return raw ? JSON.parse(raw).dismissed : null;
    }, username)).toBe(true);

    // 7) 选「用本机覆盖云端」：冲突、角标、消息提示、记录一起清掉
    conflictOn = false;
    await page.locator('[data-acct-action="upload-force"]').click();
    await expect(page.locator('.acct-conflict')).toBeHidden({ timeout: 10000 });
    expect(await page.evaluate(() => document.getElementById('badge-settings').hidden)).toBe(true);
    expect(await page.evaluate(u => localStorage.getItem('neon_sync_conflict:' + u), username)).toBe(null);
    await page.evaluate(() => openApp('messages'));
    await expect(page.locator('#sync-hint')).toBeHidden({ timeout: 8000 });
  });
});
