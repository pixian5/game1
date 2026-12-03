const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');

// v0.9.45：存档健壮性回归。
// 1) 坏档三例：截断 JSON / 类型错误 / 超出容量上限。启动时必须回退默认档、锁屏可见提示、还能正常解锁。
// 2) localStorage 写满 5MB：新存档失败要有可见提示，旧档原样保留、仍可读取。
// 3) 0.9.40 旧档三条路径（共通 / 男主 / 女主）走 importSave → migrate → load 全通过。

const SAVE_KEY = 'neon_phone_saves';
const MAX_SAVE_BYTES = 1500000;
const fixture = name => JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'test', 'fixtures', 'saves', name), 'utf8'));

async function bootWithRaw(page, raw){
  await page.goto('/');
  await page.evaluate(({ key, raw }) => {
    localStorage.clear();
    localStorage.setItem(key, raw);
  }, { key: SAVE_KEY, raw });
  await page.reload();
  await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine, null, { timeout: 20000 });
  await expect(page.locator('#lock-screen')).toHaveClass(/active/);
}

async function expectDefaultAndRecovered(page, reasonText){
  // 回退默认档：第 1 天、未选线；页面仍可交互。
  await expect.poll(() => page.evaluate(() => window.__neonTest.engine.state.day)).toBe(1);
  await expect.poll(() => page.evaluate(() => window.__neonTest.engine.state.route)).toBe(null);
  await expect(page.locator('#save-health-notice')).toBeVisible();
  await expect(page.locator('#save-health-text')).toContainText('存档损坏');
  await expect(page.locator('#save-health-text')).toContainText(reasonText);
  await page.locator('.lock-time').click();
  await expect(page.locator('#home-screen')).toHaveClass(/active/);
  // 自动存档已经把默认档写回去，坏档不会在每次刷新时重复卡住。
  await expect.poll(() => page.evaluate(key => {
    const raw = localStorage.getItem(key) || '';
    return raw.length > 0 && raw.length <= 1500000;
  }, SAVE_KEY)).toBe(true);
}

test.describe('存档健壮性（390×844）', () => {
  test.setTimeout(60000);
  test.use({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
  });

  test('坏档三例：截断 JSON / 类型错误 / 超容量，均回退默认档并提示', async ({ page }) => {
    const pageErrors = [];
    page.on('pageerror', error => pageErrors.push(String(error).slice(0, 300)));

    await bootWithRaw(page, '{"auto":{"v":3,"slot":"auto","state":{"day":5,"minute":540');
    await expectDefaultAndRecovered(page, '存档 JSON 已损坏');

    await bootWithRaw(page, JSON.stringify({ auto: { v: 3, slot: 'auto', state: 'not-an-object' } }));
    await expectDefaultAndRecovered(page, '存档结构异常');

    const oversized = JSON.stringify({
      auto: { v: 3, slot: 'auto', state: { day: 5, minute: 540, junk: 'x'.repeat(MAX_SAVE_BYTES + 1000) } }
    });
    expect(oversized.length).toBeGreaterThan(MAX_SAVE_BYTES);
    await bootWithRaw(page, oversized);
    await expectDefaultAndRecovered(page, '存档超出容量上限');

    expect(pageErrors).toEqual([]);
  });

  test('配额写满：新存档失败有提示，旧档不被破坏且仍可读取', async ({ page }) => {
    const pageErrors = [];
    page.on('pageerror', error => pageErrors.push(String(error).slice(0, 300)));
    await page.goto('/');
    await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine, null, { timeout: 20000 });

    const oldRaw = await page.evaluate(({ key }) => {
      const e = window.__neonTest.engine;
      e.newGame();
      e.state.day = 3;
      e.state.minute = 600;
      e.state.flags.old_save_marker = 1;
      const ok = e.save('slot1', { note: 'quota-old' });
      return ok ? localStorage.getItem(key) : null;
    }, { key: SAVE_KEY });
    expect(oldRaw).toBeTruthy();

    // 分块写到配额报错；先写 5MB 级，再用 64KB/1KB 小步逼近上限，确保连几 KB 的新档也写不进去。
    const fill = await page.evaluate(() => {
      let written = 0;
      let lastError = null;
      let seq = 0;
      for(const size of [512 * 1024, 64 * 1024, 1024]){
        const chunk = 'x'.repeat(size);
        for(let i = 0; i < 200; i++){
          try {
            localStorage.setItem('__quota_fill_' + (seq++), chunk);
            written += chunk.length;
          } catch(e){
            lastError = e && e.name ? e.name : String(e);
            break;
          }
        }
      }
      return { written, error: lastError };
    });
    expect(fill.error).toBeTruthy();
    expect(fill.written).toBeGreaterThanOrEqual(4 * 1024 * 1024);

    const result = await page.evaluate(({ key }) => {
      const e = window.__neonTest.engine;
      e.state.day = 9;
      e.state.flags.should_not_persist = 1;
      // 新档比旧档多约 100KB（未知字段上限 100 个、每个 1000 字），确保不是「同尺寸替换」而侥幸写进去。
      for(let i = 0; i < 120; i++) e.state['quota_pad_' + i] = 'p'.repeat(1000);
      const ok = e.save('slot1', { note: 'quota-new' });
      return { ok, error: e.lastStorageError, raw: localStorage.getItem(key) };
    }, { key: SAVE_KEY });

    expect(result.ok).toBe(false);
    expect(result.error).toBe('浏览器存储已满');
    expect(result.raw).toBe(oldRaw);
    await expect(page.locator('#save-health-notice')).toBeVisible();
    await expect(page.locator('#save-health-text')).toContainText('浏览器存储已满');
    // v0.9.49：配额失败时锁屏提示必须给出“导出备份”动作，而不是只显示失败原因。
    await expect(page.locator('#save-health-action')).toBeVisible();
    await expect(page.locator('#save-health-action')).toContainText('导出备份');

    // 旧档仍能读回：第 3 天、旧标记还在，新标记没有落盘。
    const loaded = await page.evaluate(() => {
      const e = window.__neonTest.engine;
      const ok = e.load('slot1');
      return { ok, day: e.state.day, old: e.state.flags.old_save_marker, fresh: e.state.flags.should_not_persist };
    });
    expect(loaded.ok).toBe(true);
    expect(loaded.day).toBe(3);
    expect(loaded.old).toBe(1);
    expect(loaded.fresh).toBeUndefined();
    expect(pageErrors).toEqual([]);
  });

  test('0.9.40 旧档迁移：共通 / 男主 / 女主 3/3', async ({ page }) => {
    const pageErrors = [];
    page.on('pageerror', error => pageErrors.push(String(error).slice(0, 300)));
    await page.goto('/');
    await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine, null, { timeout: 20000 });

    const cases = [
      { name: '共通', file: 'v0.9.40-common.json', day: 5, route: null, flag: 'common_intro' },
      { name: '男主', file: 'v0.9.40-shenyan.json', day: 15, route: 'shenyan', flag: 'shenyan_hold' },
      { name: '女主', file: 'v0.9.40-solo.json', day: 16, route: 'solo', flag: 'solo_path' },
    ];
    let passed = 0;
    for(const c of cases){
      const raw = fixture(c.file);
      const result = await page.evaluate(({ raw }) => {
        const e = window.__neonTest.engine;
        e.newGame();
        const res = e.importSave(raw, 'slot1');
        const loaded = res.ok && e.load('slot1');
        return {
          res, loaded, day: e.state.day, route: e.state.route,
          flag: e.state.flags[raw.state.flags && Object.keys(raw.state.flags)[0]],
          hasFlag: !!(e.state.flags[raw.state.flags && Object.keys(raw.state.flags)[0]]),
          pendingRouteEvents: Array.isArray(e.state.pendingRouteEvents),
        };
      }, { raw });
      expect(result.res.ok).toBe(true);
      expect(result.res.migratedFrom).toBe(3);
      expect(result.res.migrated).toBe(true);
      expect(result.loaded).toBe(true);
      expect(result.day).toBe(c.day);
      expect(result.route).toBe(c.route);
      expect(result.hasFlag).toBe(true);
      expect(result.pendingRouteEvents).toBe(true);
      passed++;
    }
    expect(passed).toBe(3);
    expect(pageErrors).toEqual([]);
  });
});
