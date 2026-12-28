/* 通知队列 20 条封顶后的溢出合并横幅（v0.9.295）
 *
 * 背景：v0.9.285 把「满栈丢最旧」改成排队（上限 20 条）；但 20 条也排满之后，
 * 新到的通知仍是**静默丢弃**——漏了几条、漏了谁，界面上没有任何痕迹。
 * v0.9.295：封顶后的条数累计进 notifOverflow，等排队的 20 条都露过面后，
 * 队尾补一条「还有 N 条新消息未显示，点开查看」合并横幅，点开直达消息列表。
 *
 * 驱动方式同 notif-overflow-queue.spec.js：emit `messageReceived` 是真实 UI 入口。
 */
const { test, expect } = require('@playwright/test');

async function boot(page) {
  await page.goto('/index.html');
  await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine, null, { timeout: 20000 });
  await page.evaluate(() => document.getElementById('lock-screen').click());
  await page.waitForTimeout(200);
}

const emitSeq = (page, n, prefix) => page.evaluate(([count, text]) => {
  const e = window.__neonTest.engine;
  for (let i = 1; i <= count; i += 1) e.emit('messageReceived', { from: 'shenyan', text: `${text}第 ${i} 条` });
}, [n, prefix]);

/** 清掉开局自带的那条剧情通知横幅（照 messages-header.spec.js 的既定做法直接移除 DOM），
 *  让「3 个可见槽位 + 20 条排队」的账从干净状态开始算 */
const clearStack = (page) => page.evaluate(() => document.querySelectorAll('#notif-stack .notif').forEach(n => n.remove()));

/** 把通知栈里的横幅一条条点掉（真实点击路径），一路记录出现过的文案，直到合并横幅出现或栈空 */
async function drain(page) {
  return page.evaluate(() => {
    const stack = document.getElementById('notif-stack');
    const seen = [];
    let summary = null;
    for (let guard = 0; guard < 60; guard += 1) {
      const items = [...stack.querySelectorAll('.notif')];
      items.forEach(n => {
        const t = n.innerText.replace(/\s+/g, ' ').trim();
        if (t && !seen.includes(t)) seen.push(t);
      });
      const ov = stack.querySelector('.notif-overflow');
      if (ov) { summary = ov.innerText.replace(/\s+/g, ' ').trim(); break; }
      const first = stack.querySelector('.notif');
      if (!first) break;
      first.click();
    }
    return { seen, summary };
  });
}

test('队列 20 条封顶后不静默丢弃：排空后出现「还有 N 条」合并横幅，点开进消息列表', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await boot(page);
  await page.waitForTimeout(4200);   // 跳过开局 4 秒静默窗口
  await clearStack(page);

  await emitSeq(page, 25, '溢出合并');   // 3 条可见 + 20 条排队 + 2 条溢出
  await page.waitForFunction(() => document.querySelectorAll('#notif-stack .notif').length === 3, null, { timeout: 10000 });

  const { seen, summary } = await drain(page);

  // 3 + 20 = 23 条真实通知一条不少地露过面
  for (let i = 1; i <= 23; i += 1) {
    expect(seen.some(t => t.includes(`溢出合并第 ${i} 条`)), `第 ${i} 条真实通知必须出现过`).toBe(true);
  }
  // 第 24、25 条不单独弹——合并成「还有 2 条」横幅
  expect(seen.some(t => t.includes('溢出合并第 24 条')), '溢出通知不该单独占横幅').toBe(false);
  expect(summary, '队列排空后必须出现「还有 N 条」合并横幅').toBeTruthy();
  expect(summary).toContain('还有 2 条');
  expect(summary).toContain('未显示');
  // 图标底色由 style.css 的 .notif-overflow .n-icon 提供（v0.9.295 从内联 style 挪进 CSS 省 core 字节）
  const bg = await page.evaluate(() => getComputedStyle(document.querySelector('#notif-stack .notif-overflow .n-icon')).backgroundColor);
  expect(bg, '合并横幅图标要有专属底色').toBe('rgb(122, 92, 255)');

  // 点合并横幅 → 直达消息列表
  await page.evaluate(() => document.querySelector('#notif-stack .notif-overflow').click());
  await page.waitForTimeout(400);
  const active = await page.evaluate(() => (document.querySelector('.screen.active') || {}).id || '');
  expect(active, '点「还有 N 条」要进消息列表').toBe('messages-app');
  expect(await page.evaluate(() => !!document.querySelector('#notif-stack .notif-overflow')), '点完合并横幅应移除').toBe(false);
});

test('没溢出时不出合并横幅：23 条（3 可见 + 20 排队）全部露完就结束', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await boot(page);
  await page.waitForTimeout(4200);
  await clearStack(page);

  await emitSeq(page, 23, '刚好满');
  await page.waitForFunction(() => document.querySelectorAll('#notif-stack .notif').length === 3, null, { timeout: 10000 });

  const { seen, summary } = await drain(page);
  expect(summary, '没有溢出就不该出现合并横幅').toBeNull();
  for (let i = 1; i <= 23; i += 1) {
    expect(seen.some(t => t.includes(`刚好满第 ${i} 条`)), `第 ${i} 条真实通知必须出现过`).toBe(true);
  }
});