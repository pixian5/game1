/* 重开一局要清掉上一局的通知（v0.9.288）
 *
 * 修前：`engine.newGame()`（新游戏/二周目，ui/01_input_delegate.js 的两处入口）只换引擎状态，
 * 既不 emit `gameLoaded` 也不清通知——屏幕上 3 条旧局横幅继续挂着，队列里排队的那几条
 * 还会在玩家点掉横幅后一条条补出来。玩家在新档里点开旧局的会话，看到的是空会话/对不上的台词。
 *
 * 修后：newGame 广播 `newGame` 事件，ui/20_saves.js 收到后调 `clearAllNotifs()`
 * （清可见横幅 + 里程碑提示 + 排队），新局自己的通知照常弹。
 *
 * 驱动方式同 notif-overflow-queue.spec.js：直接 emit `messageReceived`（真实 UI 入口），
 * 不能用 queueMessage（那是剧情脚本队列，注入文本不会到达通知层）。
 */
const { test, expect } = require('@playwright/test');

const visible = (page) => page.evaluate(() => {
  const stack = document.getElementById('notif-stack');
  return stack ? [...stack.querySelectorAll('.notif')].map(n => n.innerText.replace(/\s+/g, ' ').trim()) : [];
});

async function boot(page) {
  await page.goto('/index.html');
  await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine, null, { timeout: 20000 });
  await page.evaluate(() => document.getElementById('lock-screen').click());
  await page.waitForTimeout(4200);   // 跳过开局 4 秒静默窗口
}

test('重开一局后，上一局的横幅和排队通知都不再出现', async ({ page }) => {
  await boot(page);
  // 先把开局自带的横幅（苏苏欢迎之类）点掉，保证下面 3 条可见位全是本用例注入的
  for (let i = 0; i < 5; i += 1) {
    if (!(await visible(page)).length) break;
    await page.evaluate(() => document.querySelector('#notif-stack .notif')?.click());
    await page.waitForTimeout(200);
  }
  // 5 条：3 条上屏、2 条进队列
  await page.evaluate(() => {
    const e = window.__neonTest.engine;
    for (let i = 1; i <= 5; i += 1) e.emit('messageReceived', { from: 'shenyan', text: `旧局遗留 第 ${i} 条` });
  });
  await page.waitForFunction(() => document.querySelectorAll('#notif-stack .notif').length === 3, null, { timeout: 10000 });
  expect((await visible(page)).filter(t => t.includes('旧局遗留')).length, '前置条件：旧局横幅已上屏').toBe(3);

  await page.evaluate(() => window.__neonTest.engine.newGame());
  await page.waitForTimeout(300);

  // ① 换局那一刻，屏幕上不许还留着旧局横幅
  const rightAfter = (await visible(page)).filter(t => t.includes('旧局遗留'));
  expect(rightAfter, '重开后旧局横幅必须立刻从屏幕上消失').toHaveLength(0);

  // ② 点掉新局自己的横幅，队列里也不许再补出旧局那两条
  const seenOld = [];
  for (let i = 0; i < 5; i += 1) {
    const texts = await visible(page);
    texts.filter(t => t.includes('旧局遗留')).forEach(t => seenOld.push(t));
    if (!texts.length) break;
    await page.evaluate(() => document.querySelector('#notif-stack .notif')?.click());
    await page.waitForTimeout(260);
  }
  (await visible(page)).filter(t => t.includes('旧局遗留')).forEach(t => seenOld.push(t));
  expect(seenOld, '重开后队列里的旧局通知也必须被清掉（不许补弹）').toHaveLength(0);
});

test('重开一局不会把新局自己的通知也一起吞掉', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => window.__neonTest.engine.newGame());
  await page.waitForTimeout(300);
  // 新局里到达的消息仍要照常弹（清的只是旧局残留）
  await page.evaluate(() => {
    window.__neonTest.engine.emit('messageReceived', { from: 'susu', text: '新局照常弹' });
  });
  await page.waitForFunction(() => [...document.querySelectorAll('#notif-stack .notif')].some(n => n.innerText.includes('新局照常弹')), null, { timeout: 10000 });
  expect((await visible(page)).some(t => t.includes('新局照常弹'))).toBe(true);
});

// v0.9.289：读档（engine.load → gameLoaded）也是换档。修前只清队列，屏上旧档横幅照样挂着，
// 点开落到新档里对不上的会话——与重开那条是同一个洞，漏在另一条换档路径上。
test('读档后，旧档的横幅也不再留在屏幕上', async ({ page }) => {
  await boot(page);
  for (let i = 0; i < 5; i += 1) {
    if (!(await visible(page)).length) break;
    await page.evaluate(() => document.querySelector('#notif-stack .notif')?.click());
    await page.waitForTimeout(200);
  }
  await page.evaluate(() => {
    const e = window.__neonTest.engine;
    for (let i = 1; i <= 5; i += 1) e.emit('messageReceived', { from: 'shenyan', text: `读档前遗留 第 ${i} 条` });
  });
  await page.waitForFunction(() => document.querySelectorAll('#notif-stack .notif').length === 3, null, { timeout: 10000 });

  const loaded = await page.evaluate(() => window.__neonTest.engine.load('auto'));
  expect(loaded, '前置条件：自动存档能读回').toBe(true);
  await page.waitForTimeout(400);

  const seen = [];
  for (let i = 0; i < 5; i += 1) {
    const texts = await visible(page);
    texts.filter(t => t.includes('读档前遗留')).forEach(t => seen.push(t));
    if (!texts.length) break;
    await page.evaluate(() => document.querySelector('#notif-stack .notif')?.click());
    await page.waitForTimeout(260);
  }
  (await visible(page)).filter(t => t.includes('读档前遗留')).forEach(t => seen.push(t));
  expect(seen, '读档后旧档横幅与排队通知都不许再出现').toHaveLength(0);
});
