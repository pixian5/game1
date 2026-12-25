/* 通知栈满时排队而不是丢弃（v0.9.285）
 *
 * 修前：栈里已有 3 条时 showNotif 直接把最旧一条 remove()——那条通知玩家永远看不到，
 * 既无提示也无痕迹（横幅 5 秒后自动消失，玩家回头根本不知道自己漏了什么）。
 * 修后：满栈入队（上限 20），任一横幅被点掉或自动消失后按顺序补显示；同时可见仍是 3 条。
 *
 * 驱动方式：直接 emit `messageReceived`（这就是真实的 UI 入口，ui/04_engine_events.js 里
 * 收到该事件就调 showNotif），不用 queueMessage —— queueMessage 走的是剧情脚本队列，
 * 里面是写死的台词，注入的文本根本不会到达。
 */
const { test, expect } = require('@playwright/test');

async function boot(page) {
  await page.goto('/index.html');
  await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine, null, { timeout: 20000 });
  await page.evaluate(() => document.getElementById('lock-screen').click());
  await page.waitForTimeout(200);
}

const visible = (page) => page.evaluate(() => {
  const stack = document.getElementById('notif-stack');
  return stack ? [...stack.querySelectorAll('.notif')].map(n => n.innerText.replace(/\s+/g, ' ').trim()) : [];
});

const emitSeq = (page, n, prefix) => page.evaluate(([count, text]) => {
  const e = window.__neonTest.engine;
  for (let i = 1; i <= count; i += 1) e.emit('messageReceived', { from: 'shenyan', text: `${text}第 ${i} 条` });
}, [n, prefix]);

test('满栈时不丢通知：点掉一条就补一条，5 条全都能看到', async ({ page }) => {
  await boot(page);
  await page.waitForTimeout(4200);   // 跳过开局 4 秒静默窗口
  await emitSeq(page, 5, '队列测试');
  await page.waitForFunction(() => document.querySelectorAll('#notif-stack .notif').length === 3, null, { timeout: 10000 });
  expect((await visible(page)).length).toBe(3);   // 视觉上限仍是 3 条，没有变成一堵墙

  const seen = new Set();
  const collect = (texts) => texts.forEach(t => {
    const m = t.match(/第 \d 条/);
    if (m) seen.add(m[0]);
  });
  collect(await visible(page));
  // 一条条点掉，中间不留空档，直到 5 条都露过面
  for (let i = 0; i < 6 && seen.size < 5; i += 1) {
    await page.evaluate(() => document.querySelector('#notif-stack .notif')?.click());
    await page.waitForTimeout(250);
    collect(await visible(page));
  }
  for (let i = 1; i <= 5; i += 1) expect([...seen], `第 ${i} 条必须出现过（不许被静默丢弃）`).toContain(`第 ${i} 条`);
});

test('静默窗口（开局/读档 4 秒）内的通知不入队、之后也不补弹', async ({ page }) => {
  await page.goto('/index.html');
  await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine, null, { timeout: 20000 });
  await page.evaluate(() => document.getElementById('lock-screen').click());
  // 此刻仍在 init 设置的 4 秒静默窗口内
  await emitSeq(page, 4, '静默期');
  await page.waitForTimeout(800);
  expect((await visible(page)).filter(t => t.includes('静默期')).length).toBe(0);
  // 静默窗口结束后也不许突然补出一堆旧通知
  await page.waitForTimeout(4200);
  expect((await visible(page)).filter(t => t.includes('静默期')).length).toBe(0);
});
