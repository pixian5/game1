const { test, expect } = require('@playwright/test');

/* ===== 小屏 + 200% 字号：全部应用首层的布局体检（v0.9.160）=====
 * 起因：英文 + 320×568 + 200% 字号下，消息页右上角的「Mark all read」被挤出屏幕右侧 17.9px，
 * 父容器 overflow:hidden 把它裁掉——文字放大用户看到的是一个点不到的残缺按钮。
 * 这条用例对 28 个应用的**首层界面**做三件事：
 *   1. 页面本身不能横向溢出；
 *   2. 可见元素不能跑出视口右边（可横向滚动的容器内部除外，那是设计允许的）；
 *   3. 按钮里的文字不能超出按钮边框。
 * 中英各跑一遍：英文词更长、放大后最容易先坏。
 * 放大方式优先用 CSS `text-size-adjust: 200%`（真正的「文字缩放」：字号整体翻倍、布局宽度不变，
 * 渲染函数后来新建的节点也会跟着放大）；Firefox 桌面不支持时退回「逐元素 font-size ×2」。
 * 注意：屏幕切换动画 screenIn 是 0.35 秒的 scale(1.03)，动画没结束时量宽度会把整屏误判成溢出，
 * 所以每次打开应用后要等动画 finished（见 settleScreen）。
 */
// isMobile 不能省：Chromium 的 text-size-adjust 只在移动端仿真下生效，桌面模式下会静默退回逐元素放大。
test.use({ viewport: { width: 320, height: 568 }, isMobile: true, hasTouch: true });

const APPS_MIN = 25;

// 把全页字号按当前计算值放大一倍（等价浏览器 200% 文字缩放），同一元素只放大一次
async function applyTextScale200(page){
  await page.evaluate(() => {
    if(window.__font200Applied) return;
    const items = [];
    for(const el of document.body.querySelectorAll('*')){
      if(el.dataset && el.dataset.font200 === '1') continue;
      const st = getComputedStyle(el);
      if(st.display === 'none' || st.visibility === 'hidden') continue;
      const size = parseFloat(st.fontSize);
      if(Number.isFinite(size) && size > 0) items.push([el, size]);
    }
    // 先全部取完再写，避免父元素先放大导致子元素被重复翻倍
    for(const [el, size] of items){
      el.style.fontSize = (size * 2) + 'px';
      if(el.dataset) el.dataset.font200 = '1';
    }
    window.__font200Applied = true;
  });
}

// 打开 200% 文字缩放。返回实际使用的方式，测试标题里会打出来——两种方式强度不同，不能混为一谈。
async function enableTextZoom200(page){
  const mode = await page.evaluate(() => {
    const probe = document.createElement('div');
    probe.style.cssText = 'position:absolute;left:-9999px;font-size:16px;';
    probe.textContent = 'x';
    document.body.appendChild(probe);
    const before = parseFloat(getComputedStyle(probe).fontSize);
    document.documentElement.style.textSizeAdjust = '200%';
    document.documentElement.style.webkitTextSizeAdjust = '200%';
    const after = parseFloat(getComputedStyle(probe).fontSize);
    probe.remove();
    if(after >= before * 1.9) return 'text-size-adjust';
    document.documentElement.style.textSizeAdjust = '';
    document.documentElement.style.webkitTextSizeAdjust = '';
    return 'inline-font-doubling';
  });
  if(mode === 'inline-font-doubling') await applyTextScale200(page);
  return mode;
}

// 等屏幕切换动画真正结束：screenIn 是 0.35 秒的 scale(1.03→1)，
// 固定 sleep 在 firefox 上偶发不够（实测 450ms 仍量到 323.8/320 的缩放态），所以直接等动画 finished。
async function settleScreen(page){
  await page.evaluate(async () => {
    const finite = document.getAnimations().filter(a => {
      try { return a.playState === 'running' && a.effect.getTiming().iterations !== Infinity; } catch (_) { return false; }
    });
    await Promise.race([
      Promise.all(finite.map(a => a.finished.catch(() => {}))),
      new Promise(r => setTimeout(r, 1500)),
    ]);
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
  });
  await page.waitForTimeout(50);
}

async function scanLayout(page, lang){
  await page.goto('/?debug=1');
  await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine, null, { timeout: 20000 });
  await page.evaluate(() => { try { localStorage.clear(); } catch (_) {} });
  await page.click('#lock-screen');

  // 补齐进度，避免渐进解锁拦住大部分应用；弹窗一律按取消处理
  await page.evaluate(async (lang) => {
    const sleep = ms => new Promise(r => setTimeout(r, ms));
    const e = window.__neonTest.engine, S = window.STORY;
    window.confirm = () => false; window.alert = () => {}; window.prompt = () => null;
    e.state.day = 12; e.state.minute = 20 * 60;
    e.state.affection = { shenyan: 16, luci: 16, jiangyu: 16 };
    e.state.collected = Object.keys(S.collectibles || {}).slice(0, 12);
    e.state.photos = Object.keys(S.photos || {}).map(id => ({ id, ...S.photos[id], unlocked: true }));
    e.state.achievements = Object.fromEntries(Object.keys(S.achievements).slice(0, 8).map(k => [k, 1]));
    e.state.moments = Object.keys(S.moments || {}).slice(0, 4).map(id => ({ id, ...S.moments[id], likes: [], comments: [] }));
    e.state.flags = { ...(e.state.flags || {}), group_created_group_neon: true };
    e.state.endingSeen = { shenyan_normal: { day: 12 } };
    await window.I18N.setLang(lang);
    e.emit('stateChange', e.state);
    await sleep(400);
    e.state.appsUnlocked = Object.fromEntries([...document.querySelectorAll('[data-app]')].map(el => [el.dataset.app, true]));
  }, lang);

  const zoomMode = await enableTextZoom200(page);
  console.log(`[layout-200] ${lang} 放大方式：${zoomMode}`);

  const apps = await page.evaluate(() => [...document.querySelectorAll('[data-app]')].map(el => el.dataset.app));
  expect(apps.length).toBeGreaterThan(APPS_MIN);

  const issues = [];
  for(const id of apps){
    await page.evaluate(appId => window.openApp(appId), id);
    await settleScreen(page);   // 等 screenIn 动画（0.35 秒）结束，否则 scale(1.03) 会误判成整屏溢出
    const found = await page.evaluate(() => {
      const out = [];
      const vw = window.innerWidth;
      const labelOf = el => (el.id ? '#' + el.id : el.tagName.toLowerCase() + (typeof el.className === 'string' && el.className ? '.' + el.className.trim().split(/\s+/).slice(0, 2).join('.') : ''));
      // 祖先里有「真的能横向滚」的容器时，元素超出视口是设计允许的（例如图鉴标签条）
      const inScrollableX = el => {
        for(let p = el.parentElement; p && p !== document.body; p = p.parentElement){
          const st = getComputedStyle(p);
          if(/(auto|scroll)/.test(st.overflowX) && p.scrollWidth > p.clientWidth + 1) return true;
        }
        return false;
      };
      if(document.documentElement.scrollWidth > vw + 1) out.push(`页面横向溢出 ${document.documentElement.scrollWidth}/${vw}`);
      let visibleTexts = 0;
      for(const el of document.querySelectorAll('#phone-frame *')){
        const st = getComputedStyle(el);
        if(el.offsetParent === null || st.visibility === 'hidden') continue;   // 顺带跳过 position:fixed 的浮层
        if(el.closest('#toast, .notif, #save-health-notice, [hidden], script, style')) continue;
        const box = el.getBoundingClientRect();
        if(box.width <= 0 || box.height <= 0) continue;
        if(el.childElementCount === 0 && (el.textContent || '').trim()) visibleTexts++;
        if(inScrollableX(el)) continue;
        if(box.right > vw + 1) out.push(`${labelOf(el)} 跑出视口右边 right=${box.right.toFixed(1)} vw=${vw}`);
        if(el.matches('button, .btn, [data-route], [data-narrator-choice]')){
          for(const child of el.querySelectorAll('*')){
            if(child.childElementCount !== 0) continue;
            const c = child.getBoundingClientRect();
            if(c.width > 0 && (c.left < box.left - 1 || c.right > box.right + 1)) out.push(`${labelOf(el)} 内文字超出按钮 "${(child.textContent || '').trim().slice(0, 24)}"`);
          }
        }
      }
      return { out: [...new Set(out)], visibleTexts };
    });
    expect(found.visibleTexts, `${id} 在 ${lang} 下几乎看不到文字，检查是否被解锁拦截`).toBeGreaterThan(0);
    for(const item of found.out) issues.push(`${id}｜${item}`);
  }
  return { issues, zoomMode };
}

for(const lang of ['en-US', 'zh-CN']){
  test(`${lang} + 320×568 + 200% 字号：全部应用首层无溢出、按钮文字不越界`, async ({ page }) => {
    const { issues, zoomMode } = await scanLayout(page, lang);
    expect(zoomMode === 'text-size-adjust' || zoomMode === 'inline-font-doubling').toBe(true);
    expect(issues, `${lang}（${zoomMode}）布局问题：\n${issues.join('\n')}`).toEqual([]);
  });
}
/* ===== 聊天页选项栏：200% 字号下不能被顶出屏幕（v0.9.162）=====
 * 真问题：.chat-input-bar 是 position:absolute;bottom:0 的吸底浮层，没有高度上限也没有内部滚动。
 * 200% 字号 + 三条长英文选项时实测浮层 top=-154——提示语（玩家要看的问题）整段在屏幕外，
 * 第一个选项也被切掉一截，而且因为绝对定位不可滚动，用户怎么拖都看不到。
 * 修法是 max-height:calc(100% - 88px) + overflow-y:auto；这条用例锁住三件事：
 *   1. 浮层整体在视口内（top >= 0）；
 *   2. 提示语可见（top >= 0 且高度 > 0）；
 *   3. 内容超高时必须可滚动（overflowY 是 auto/scroll），否则底部选项又点不到。
 */
const LONG_OPTIONS_EN = [
  'Tell her you were scared too, and that you stayed up all night thinking about what she said',
  'Change the subject and ask whether she has eaten anything since yesterday afternoon',
  'Say nothing for now, keep the message unread and open it again after the shift ends',
];

test('en-US + 320×568 + 200% 字号：聊天页三条长选项不把吸底选项栏顶出屏幕', async ({ page }) => {
  await page.goto('/?debug=1');
  await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine, null, { timeout: 20000 });
  await page.evaluate(() => { try { localStorage.clear(); } catch (_) {} });
  await page.click('#lock-screen');
  await page.evaluate(async () => {
    const sleep = ms => new Promise(r => setTimeout(r, ms));
    const e = window.__neonTest.engine;
    window.confirm = () => false; window.alert = () => {}; window.prompt = () => null;
    e.state.day = 12; e.state.minute = 20 * 60;
    e.state.affection = { shenyan: 16, luci: 16, jiangyu: 16 };
    await window.I18N.setLang('en-US');
    e.emit('stateChange', e.state);
    await sleep(400);
    e.state.appsUnlocked = Object.fromEntries([...document.querySelectorAll('[data-app]')].map(el => [el.dataset.app, true]));
  });

  const zoomMode = await enableTextZoom200(page);
  // 造一个真实的三选一：pendingChoice 挂在会话上，openConversation 会在 400ms 后渲染选项
  await page.evaluate((options) => {
    const e = window.__neonTest.engine;
    const conv = e.state.conversations.shenyan;
    // 会话列表只显示有消息的会话（renderConvList 的过滤条件），先补两条真实消息
    conv.messages = [
      { from: 'them', text: 'Are you still awake?', time: '23:40', ts: Date.now() - 60000 },
      { from: 'me', text: 'Yes. Could not sleep.', time: '23:41', ts: Date.now() - 30000 },
    ];
    conv.unread = 1;
    conv.pendingChoice = {
      id: 'layout_probe_long',
      prompt: 'She finally replied after three days of silence. You are still holding the phone, standing in the hallway with your coat half off.',
      options: options.map(text => ({ text })),
      timeout: 0,
    };
    e.emit('stateChange', e.state);
    window.openApp('messages');
  }, LONG_OPTIONS_EN);
  await page.waitForSelector('[data-conv="shenyan"]', { timeout: 10000 });
  await page.click('[data-conv="shenyan"]');
  await page.waitForFunction(() => document.querySelectorAll('#chat-options .chat-opt').length === 3, null, { timeout: 10000 });
  await settleScreen(page);

  const m = await page.evaluate(() => {
    const bar = document.getElementById('chat-input-bar');
    const prompt = document.getElementById('chat-prompt');
    const b = bar.getBoundingClientRect(), p = prompt.getBoundingClientRect();
    return {
      barTop: b.top, barBottom: b.bottom, barHeight: b.height,
      promptTop: p.top, promptHeight: p.height,
      overflowY: getComputedStyle(bar).overflowY,
      scrollH: bar.scrollHeight, clientH: bar.clientHeight,
      vh: window.innerHeight,
      pageScrollWidth: document.documentElement.scrollWidth,
      vw: window.innerWidth,
    };
  });
  console.log(`[chat-200] 放大方式：${zoomMode}，浮层 top=${m.barTop.toFixed(1)} 高=${m.barHeight.toFixed(1)} 滚动=${m.overflowY} ${m.scrollH}/${m.clientH}`);
  expect(m.pageScrollWidth, '聊天页出现横向溢出').toBeLessThanOrEqual(m.vw + 1);
  expect(m.barTop, '吸底选项栏被顶出屏幕上沿，提示语不可见也不可滚').toBeGreaterThanOrEqual(0);
  expect(m.barBottom).toBeLessThanOrEqual(m.vh + 1);
  expect(m.promptTop, '提示语跑到屏幕外').toBeGreaterThanOrEqual(0);
  expect(m.promptHeight, '提示语被压扁成 0 高').toBeGreaterThan(0);
  if(m.scrollH > m.clientH + 1) expect(['auto', 'scroll']).toContain(m.overflowY);
});
