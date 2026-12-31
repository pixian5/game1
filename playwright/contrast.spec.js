const { test, expect } = require('@playwright/test');
const { PNG } = require('playwright-core/lib/utilsBundle');

/* ===== 无障碍对比度（WCAG AA）：次要文字与强调文字 ≥ 4.5:1（v0.9.166）=====
 * 起因：v0.9.165 把倒计时文字从 --ink-mute 改成 --ink-dim 时顺手算了对比度，发现 --ink-mute(#7d6d9b)
 * 在面板/毛玻璃/气泡底上只有 3.1–4.3:1（10–13px 的时间戳、描述、提示语全不达标），
 * --accent2(#7a5cff) 当文字色也只有 3.3–4.0:1；发送气泡 #5a3a8a 上的 --ink-mute 更是只有 1.88:1。
 * 修法（style.css）：--ink-mute 提亮到 #a092c8；新增 --accent2-ink:#a08cff 专供文字（渐变/描边仍用 --accent2）；
 * .msg.send .time 单独用 #d8cbf0。
 *
 * 这条用例用「真实截图取色」验：元素盒内出现最多的颜色即背景（抗锯齿像素落在前景/背景之间，众数仍是背景），
 * 再用 getComputedStyle 的前景色（乘上祖先 opacity）算 WCAG 对比度。比「祖先 background-color 逐层合成」可靠——
 * 各应用的底是渐变（background-image），纯 CSS 合成算不出来。
 * 只验不透明、非锁定/禁用态的文字：opacity<1 的 locked/unseen/past 属于「未激活控件」，WCAG 不要求。
 * 说明：pngjs 取自 playwright-core 自带的 utilsBundle（package-lock 锁版本），免新增依赖；
 * 实测真 Chromium 149 / 真 Firefox 151 / 真 WebKit 26.5 均可跑通（0.9.167 轮补测；
 * 注意 0.9.166 那次的「三浏览器全量」实为 3×Chromium，见 docs/20261216-0631-三浏览器回归实为Chromium-豆包.md）。
 */
test.use({ viewport: { width: 390, height: 844 } });

const PLAN = {
  // v0.9.262：补三个「白字压在亮底上」的按钮 —— 0.9.166 时只挑了正文类选择器，
  // 按钮类一直是空白，实测 shop 购买按钮 2.82、观赏模式/真相按钮（同一条粉紫渐变）2.83–4.31。
  shop: ['.shop-item-name span', '.shop-item-desc', '.shop-buy-btn'],
  collection: ['.coll-card-how', '.coll-card-desc'],
  affection: ['.aff-dim-stage', '.aff-dim-value strong'],
  player: ['.player-quiz-a'],
  achievements: ['.ach-item-desc'],
  map: ['.map-item-hint'],
  dates: ['.date-scene-desc'],
  tasks: ['.task-desc'],
  calendar2: ['.cal2-upcoming-date'],
  watch: ['.watch-strategy-desc', '.watch-toggle-btn'],
  relations: ['.rel-card-stage'],
  // 注意：.persp-truth-btn（视角屏「真相」）默认不渲染（要某角色真相已看才出现），放进来只会 0 样本假覆盖；
  // 它和 watch-toggle-btn 共用同一条渐变声明，已被 watch 的样本覆盖。
};

function srgbLum(c){
  const f = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
  return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]);
}
function contrast(a, b){
  const l1 = srgbLum(a), l2 = srgbLum(b);
  const [hi, lo] = l1 > l2 ? [l1, l2] : [l2, l1];
  return (hi + 0.05) / (lo + 0.05);
}
// 盒内像素按 16 级量化找众数桶，取桶内均值当背景色
function sampleBg(png, box){
  const x0 = Math.max(0, Math.floor(box.x)), y0 = Math.max(0, Math.floor(box.y));
  const x1 = Math.min(png.width, Math.ceil(box.x + box.w)), y1 = Math.min(png.height, Math.ceil(box.y + box.h));
  const buckets = new Map();
  for(let y = y0; y < y1; y++){
    for(let x = x0; x < x1; x++){
      const i = (y * png.width + x) * 4;
      const r = png.data[i], g = png.data[i + 1], b = png.data[i + 2];
      const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
      let e = buckets.get(key);
      if(!e){ e = { n: 0, r: 0, g: 0, b: 0 }; buckets.set(key, e); }
      e.n++; e.r += r; e.g += g; e.b += b;
    }
  }
  let top = null;
  for(const e of buckets.values()) if(!top || e.n > top.n) top = e;
  return [top.r / top.n, top.g / top.n, top.b / top.n];
}

function collectTexts(page, selectors){
  return page.evaluate((sels) => {
    const parse = c => { const m = String(c).match(/rgba?\(([^)]+)\)/); if(!m) return null; const p = m[1].split(',').map(s => parseFloat(s)); return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 }; };
    const out = [];
    for(const sel of sels){
      for(const el of document.querySelectorAll(sel)){
        if(el.offsetParent === null) continue;
        // 锁定/未解锁/已过去/禁用态属「未激活控件」，不纳入 4.5:1 断言
        if(el.closest('[disabled], .locked, .unseen, .past, .inv-locked, .theme-card-overlay')) continue;
        const box = el.getBoundingClientRect();
        if(box.width < 2 || box.height < 2) continue;
        if(box.top < 0 || box.left < 0 || box.bottom > innerHeight || box.right > innerWidth) continue;
        let op = 1;
        for(let n = el; n && n.nodeType === 1; n = n.parentElement) op *= parseFloat(getComputedStyle(n).opacity || '1');
        if(op < 0.999) continue;
        const st = getComputedStyle(el);
        const fg = parse(st.color); if(!fg) continue;
        if(!(el.textContent || '').trim()) continue;
        out.push({
          sel, text: (el.textContent || '').trim().slice(0, 14),
          x: box.left, y: box.top, w: box.width, h: box.height,
          fg: [fg.r, fg.g, fg.b, fg.a],
          fs: parseFloat(st.fontSize), fw: parseInt(st.fontWeight, 10) || 400,
        });
      }
    }
    return out;
  }, selectors);
}

async function measure(page, selectors){
  const items = await collectTexts(page, selectors);
  if(!items.length) return [];
  const png = PNG.sync.read(await page.screenshot());
  return items.map(it => {
    const bg = sampleBg(png, it);
    const a = it.fg[3];
    const fg = [it.fg[0] * a + bg[0] * (1 - a), it.fg[1] * a + bg[1] * (1 - a), it.fg[2] * a + bg[2] * (1 - a)];
    const large = it.fs >= 24 || (it.fs >= 18.66 && it.fw >= 700);
    return { ...it, bg, ratio: contrast(fg, bg), need: large ? 3 : 4.5 };
  });
}

// v0.9.179：等切屏动画（screenIn 0.35s）真正结束再取样。
// 原来固定 waitForTimeout(560) 只比动画多 210ms 余量：容器负载高、主线程卡顿时，动画还没走到 opacity=1，
// collectTexts 会把整屏元素都当成「opacity<1 未激活态」过滤掉，出现「商城没取到样本」的假失败。
// 与 layout-apps-200.spec.js 的 settleScreen 同一思路：等有限动画 finished，再等两帧 rAF 刷完样式。
async function settleScreen(page){
  await page.evaluate(async () => {
    const finite = document.getAnimations().filter(a => {
      try { return a.playState === 'running' && a.effect.getTiming().iterations !== Infinity; } catch (_) { return false; }
    });
    await Promise.race([
      Promise.all(finite.map(a => a.finished.catch(() => {}))),
      new Promise(r => setTimeout(r, 2000)),
    ]);
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
  });
}

test('不透明文字在真实底色上对比度 ≥ 4.5:1（v0.9.166）', async ({ page }) => {
  await page.goto('/?debug=1');
  await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine, null, { timeout: 20000 });
  await page.evaluate(() => { try { localStorage.clear(); } catch (_) {} });
  await page.click('#lock-screen');
  // 解锁横幅/吐司是 4.5 秒的浮层，截图取样会被它盖住正文，扫描期间一律隐藏
  await page.addStyleTag({ content: '#toast, #notif-stack, .egg-notif { visibility: hidden !important; }' });
  await page.evaluate(async () => {
    const sleep = ms => new Promise(r => setTimeout(r, ms));
    const e = window.__neonTest.engine, S = window.STORY;
    window.confirm = () => false; window.alert = () => {}; window.prompt = () => null;
    e.state.day = 12; e.state.minute = 20 * 60;
    e.state.affection = { shenyan: 16, luci: 16, jiangyu: 16 };
    e.state.collected = Object.keys(S.collectibles || {}).slice(0, 12);
    e.state.photos = Object.keys(S.photos || {}).map(id => ({ id, ...S.photos[id], unlocked: true }));
    e.state.achievements = Object.fromEntries(Object.keys(S.achievements).slice(0, 8).map(k => [k, 1]));
    e.state.flags = { ...(e.state.flags || {}), group_created_group_neon: true };
    await window.I18N.setLang('zh-CN');
    e.emit('stateChange', e.state);
    await sleep(500);
    e.state.appsUnlocked = Object.fromEntries([...document.querySelectorAll('[data-app]')].map(el => [el.dataset.app, true]));
  });

  const fails = [];
  const counts = {};
  const run = async (name, selectors) => {
    const rows = await measure(page, selectors);
    counts[name] = rows.length;
    for(const r of rows){
      if(r.ratio < r.need - 0.05){
        fails.push(`${name}｜${r.sel}「${r.text}」${r.fs}px 对比度 ${r.ratio.toFixed(2)} < ${r.need}（fg=${r.fg.slice(0, 3).map(v => Math.round(v))} bg=${r.bg.map(v => Math.round(v))}）`);
      }
    }
  };

  for(const [app, sels] of Object.entries(PLAN)){
    await page.evaluate(a => window.openApp(a), app);
    await settleScreen(page);
    await run(app, sels);
  }

  // 消息列表（时间戳）与聊天页（气泡时间戳 / 提示语 / 系统消息）
  await page.evaluate(async () => {
    const sleep = ms => new Promise(r => setTimeout(r, ms));
    const e = window.__neonTest.engine;
    const c = e.state.conversations.shenyan;
    c.messages = [
      { from: 'them', text: '刚下戏，你睡了吗？', time: '23:10', ts: Date.now() - 60000 },
      { from: 'narrator', text: '（对方正在输入……）', time: '23:10', ts: Date.now() - 50000 },
      { from: 'me', text: '还没，在等你消息。', time: '23:11', ts: Date.now() - 30000 },
    ];
    c.pendingChoice = { id: 'contrast_probe', prompt: '沈砚在等你回复：', options: [{ text: '好，我去' }, { text: '抱歉，去不了' }], timeout: 0 };
    e.emit('stateChange', e.state);
    await sleep(200);
    window.openApp('messages');
  });
  await settleScreen(page);
  await page.waitForSelector('.conv-time', { state: 'visible' });
  await run('messages', ['.conv-time']);
  await page.waitForSelector('[data-conv="shenyan"]');
  await page.click('[data-conv="shenyan"]');
  // 聊天页选项栏由 openConversation 里 400ms 的 setUiTimeout 延迟显示，直接等提示语可见再量
  await page.waitForSelector('.chat-prompt', { state: 'visible' });
  await settleScreen(page);
  await run('chat', ['.msg .time', '.chat-prompt', '.msg.sys', '.msg.recv', '.msg.send']);

  // v0.9.314：来电屏是阻塞场景（必须接听/挂断才能继续），此前一直不在对比度断言范围：
  // 白字压在 --green/--red 亮底上实测只有 1.74 / 2.77:1，远低于 WCAG AA 4.5:1。
  await page.evaluate(() => {
    window.__neonTest.engine.emit('incomingCall', {
      from: 'shenyan', name: '沈砚', script: [{ who: 'him', text: '喂，是我。' }], eventId: 'contrast_probe_call',
    });
  });
  await page.waitForSelector('#incoming-call.active', { timeout: 10000 });
  await settleScreen(page);
  await run('call', ['#incoming-call .call-btn', '#incoming-call .call-name', '#incoming-call .call-label']);

  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  console.log(`[contrast] 取样 ${total} 处：${JSON.stringify(counts)}`);
  // 防止选择器失效后用例变成空跑：关键屏必须真的取到样本
  expect(counts.chat, '聊天页没取到样本').toBeGreaterThanOrEqual(6);
  expect(counts.messages, '消息列表没取到时间戳样本').toBeGreaterThanOrEqual(1);
  expect(counts.shop, '商城没取到样本').toBeGreaterThanOrEqual(2);
  expect(counts.collection, '图鉴没取到样本').toBeGreaterThanOrEqual(2);
  expect(counts.call, '来电屏没取到接听/挂断按钮样本').toBeGreaterThanOrEqual(2);
  expect(total, '总样本数过少，检查选择器是否失效').toBeGreaterThanOrEqual(20);
  expect(fails, `对比度不达标的文字：\n${fails.join('\n')}`).toEqual([]);
});