const { test, expect } = require('@playwright/test');

/* 观赏模式的开关在设置屏与观赏 App 之间必须一致（v0.9.293）
 *
 * 缺陷：`ui/22_settings.js` 读的是 `!!engine.state.watchMode?.enabled`，
 * 而引擎存的 `watchMode` 是**布尔值**（`setWatchMode` 里 `= !!enabled`）。
 * 对布尔值取 `.enabled` 恒为 undefined → 设置屏的「观赏模式」复选框
 * **永远显示未勾选**，哪怕观赏 App 里已经写着「运行中」；
 * 而且玩家在设置屏点一下只会再「开启」一次（勾选态又被同一条错误读取抹掉），
 * 从设置屏**根本关不掉**观赏模式。
 *
 * 本用例钉住三件事：
 *   1) 在观赏 App 开启 → 设置屏复选框必须是勾选的；
 *   2) 在设置屏取消勾选 → 引擎状态真的变为 false，且观赏 App 显示「未开启」；
 *   3) 在设置屏勾选 → 引擎状态真的变为 true（双向都通，不是单向巧合）。
 */

async function boot(page) {
  await page.goto('/?debug=1', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine, null, { timeout: 30000 });
  // 观赏 App 要 day>=8 才解锁（ui/24_app_unlock.js），否则 openApp('watch') 会被拦截器吞掉、
  // 屏幕根本不切——用例会误判成「观赏屏渲染坏了」。
  await page.evaluate(() => { window.__neonTest.engine.state.day = 12; });
  await page.click('#lock-screen');
  await page.waitForTimeout(1200);
}

const stateWatch = (page) => page.evaluate(() => !!window.__neonTest.engine.state.watchMode);

async function openSettings(page) {
  await page.evaluate(() => window.openApp('settings'));
  await expect(page.locator('#settings-app')).toHaveClass(/active/);
  await page.waitForTimeout(300);
}

test('观赏 App 开启后，设置屏的观赏模式复选框必须是勾选的', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => window.__neonTest.engine.setWatchMode(true));
  await page.waitForTimeout(200);
  expect(await stateWatch(page)).toBe(true);

  await openSettings(page);
  const box = page.locator('#set-watch');
  await expect(box).toBeChecked();

  // 观赏 App 里也要是「运行中」，两处不能打架
  await page.evaluate(() => window.openApp('watch'));
  await page.waitForTimeout(400);
  await expect(page.locator('#watch-content .watch-status-title')).toContainText('运行中');
});

test('设置屏取消勾选能真的关掉观赏模式（不是只能开、不能关）', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => window.__neonTest.engine.setWatchMode(true));
  await openSettings(page);
  const box = page.locator('#set-watch');
  await expect(box).toBeChecked();

  await box.click();
  await page.waitForTimeout(300);
  expect(await stateWatch(page), '取消勾选后引擎状态必须变 false').toBe(false);
  await expect(box).not.toBeChecked();

  await page.evaluate(() => window.openApp('watch'));
  await page.waitForTimeout(400);
  await expect(page.locator('#watch-content .watch-status-title')).toContainText('未开启');
});

test('设置屏勾选能开启观赏模式，且重进设置屏仍保持勾选（读取与写入同源）', async ({ page }) => {
  await boot(page);
  await openSettings(page);
  const box = page.locator('#set-watch');
  await expect(box).not.toBeChecked();

  await box.click();
  await page.waitForTimeout(300);
  expect(await stateWatch(page)).toBe(true);

  // 离开再回来：复选框必须仍勾着（重绘走的就是同一条读取路径）
  await page.evaluate(() => window.openApp('home'));
  await page.waitForTimeout(200);
  await openSettings(page);
  await expect(page.locator('#set-watch')).toBeChecked();
});

/* v0.9.308：存储被禁时设置屏也要能打开
 * 缺陷：renderSettings() 里 `localStorage.getItem('neon_reduce_motion')` 没包 try，
 * 而设置入口的调用顺序是 `renderSettings(); showScreen('settings');`——
 * 浏览器禁用站点数据（或隐私策略让 localStorage 抛 SecurityError）时，
 * 读一下偏好就抛错，整条分支中断：点「设置」毫无反应，还冒一条未捕获错误。
 * 修法：读取包 try，异常按「未开启减弱动效」渲染。
 */
test('浏览器禁用站点数据（localStorage 抛 SecurityError）时，设置屏仍能打开并渲染', async ({ page }) => {
  // 用 init script 把 Storage 的方法一律改成抛 SecurityError，模拟「禁用站点数据」
  await page.addInitScript(() => {
    const deny = () => { throw new DOMException('The operation is insecure.', 'SecurityError'); };
    for (const k of ['getItem', 'setItem', 'removeItem', 'clear', 'key']) {
      try { Object.defineProperty(Storage.prototype, k, { value: deny, configurable: true }); } catch (e) {}
    }
  });
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));

  await page.goto('/?debug=1', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine, null, { timeout: 30000 });
  await page.evaluate(() => { window.__neonTest.engine.state.day = 12; });
  await page.click('#lock-screen');
  await page.waitForTimeout(800);

  const before = pageErrors.length;
  // 走真实入口：点桌面上的「设置」图标（不是直接调 openApp）
  await page.click('[data-app="settings"]');
  await page.waitForTimeout(400);

  await expect(page.locator('#settings-app'), '存储不可用时设置屏也必须切进来').toHaveClass(/active/);
  const bodyLen = await page.locator('#settings-body').evaluate((el) => el.innerHTML.length);
  expect(bodyLen, '设置屏内容必须真的渲染出来').toBeGreaterThan(200);
  expect(pageErrors.slice(before), '打开设置屏不应抛未捕获错误').toEqual([]);
});
