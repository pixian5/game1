const { test, expect } = require('@playwright/test');
// v0.9.246：可达性判定/最上层探测/遮挡过滤统一走公共探针，不再在两份 spec 里各抄一份
const { installLayoutProbe } = require('./helpers/layout-probe');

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

/* 把全页字号按「原生计算值」放大一倍（等价浏览器 200% 文字缩放）。
 * v0.9.244：改成幂等可重复调用——先撤上一轮的带标记覆盖，再统一按原生字号重量、整体翻倍。
 * 旧实现只跑一次且用 window.__font200Applied 上锁，于是切到某个 App 后**新渲染出来的列表/卡片**
 * 不带放大，纵向判定量到的都是原尺寸，等于没测（与 0.9.243 在二级屏踩的坑同源）。
 */
async function applyTextScale200(page){
  await page.evaluate(() => {
    for(const el of document.querySelectorAll('[data-font200]')){
      el.style.fontSize = '';
      delete el.dataset.font200;
    }
    const items = [];
    for(const el of document.body.querySelectorAll('*')){
      const size = parseFloat(getComputedStyle(el).fontSize);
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
    // v0.9.244：App 内容多是切屏后才渲染的，内联翻倍模式下必须重新放大一次再量
    if(zoomMode === 'inline-font-doubling'){ await applyTextScale200(page); await settleScreen(page); }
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
      /* v0.9.244：纵向可达性（此前只判横向）。口径同 layout-second-level-200：
       * 可见交互控件完全落在视口上下之外、且没有任何「overflowY 可滚且确实溢出」的祖先 → 玩家点不到。
       */
      const vh = window.innerHeight;
      // v0.9.246：判定实现收敛到 playwright/helpers/layout-probe.js（v0.9.244 两份 spec 各抄一份，
      // 改口径时漏改自检那份导致假绿，这里统一取 window.__layoutProbe.reachable）。
      const reachable = window.__layoutProbe.reachable;
      const interSel = '#phone-frame button, #phone-frame [data-app], #phone-frame [data-route], #phone-frame .opt, #phone-frame .dream-opt, #phone-frame input, #phone-frame a[href]';
      for(const el of document.querySelectorAll(interSel)){
        const st = getComputedStyle(el);
        if(el.offsetParent === null || st.visibility === 'hidden') continue;
        if(el.closest('#toast, .notif, [hidden], script, style')) continue;
        const r = el.getBoundingClientRect();
        if(r.width <= 0 || r.height <= 0) continue;
        if(r.bottom > 1 && r.top < vh - 1) continue;
        if(reachable(el)) continue;
        out.push(`${labelOf(el)} 在视口外且没有可滚容器 top=${r.top.toFixed(0)} bottom=${r.bottom.toFixed(0)} vh=${vh}`);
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
    // v0.9.237：这条要遍历 36 个应用、每个应用都等一次进场动画，是全集里最重的用例。
    // 机器负载高（三内核并发 / 其它浏览器进程）时实测会撞 30 秒默认超时，
    // 报出来的是 `settleScreen` 超时而不是布局问题——纯假红。放宽到 120 秒。
    test.setTimeout(120000);
    await installLayoutProbe(page);
    const { issues, zoomMode } = await scanLayout(page, lang);
    expect(zoomMode === 'text-size-adjust' || zoomMode === 'inline-font-doubling').toBe(true);
    expect(issues, `${lang}（${zoomMode}）布局问题：\n${issues.join('\n')}`).toEqual([]);
  });
}
/* ===== 360×640 + 200% 字号：常见安卓宽度（v0.9.246）=====
 * 320 是「最窄的 iPhone SE 一代」，360 才是安卓主力宽度（dp）。两者不是等比缩放：
 * 360 宽能多放两个字，反而更容易把「本来就刚好塞满」的按钮挤到换行、把底栏顶出屏幕。
 * 只跑中文一轮，控制耗时（英文长词问题 320 已覆盖）。
 */
test.describe('360×640 常见安卓宽度', () => {
  // 必须在 describe 里改 viewport（上下文创建时就定），不能在用例里 setViewportSize：
  // Firefox 不支持 isMobile 仿真，运行时改视口会直接挂住直到超时（报成 setViewportSize 假红）。
  test.use({ viewport: { width: 360, height: 640 }, isMobile: true, hasTouch: true });

  test('zh-CN + 360×640 + 200% 字号：全部应用首层无溢出', async ({ page }) => {
    test.setTimeout(240000);
    await installLayoutProbe(page);
    const { issues, zoomMode } = await scanLayout(page, 'zh-CN');
    expect(zoomMode === 'text-size-adjust' || zoomMode === 'inline-font-doubling').toBe(true);
    expect(issues, `zh-CN（${zoomMode}）360 宽布局问题：\n${issues.join('\n')}`).toEqual([]);
  });
});

/* v0.9.247：390×844（iPhone 14/15 逻辑尺寸）长屏档。长屏一屏塞得下，更容易露出「吸底栏与长内容
 * 间距」这类短屏看不见的问题，顺手锁住。 */
test.describe('390×844 长屏', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test('zh-CN + 390×844 + 200% 字号：全部应用首层无溢出', async ({ page }) => {
    test.setTimeout(300000);
    await installLayoutProbe(page);
    const { issues, zoomMode } = await scanLayout(page, 'zh-CN');
    expect(zoomMode === 'text-size-adjust' || zoomMode === 'inline-font-doubling').toBe(true);
    expect(issues, `zh-CN（${zoomMode}）390 长屏布局问题：\n${issues.join('\n')}`).toEqual([]);
  });
});

/* ===== 自检：纵向判定必须真的抓得住「屏外且滚不到」的控件（v0.9.244）=====
 * 纵向判定很容易写成空转（比如只判「有没有可滚祖先」就放过，或者量的是被浮层盖住的屏），
 * 全绿但什么都没测。这条用例自己往屏里塞两个按钮：一个在不可滚的容器里越界（必须报红），
 * 一个在真能滚的列表里越界（必须放过），以此证明判定既敏感又不误报。
 */
test('纵向可达判定自检：不可滚容器里的屏外控件会被抓到，可滚列表里的不会误报', async ({ page }) => {
  test.setTimeout(60000);
  await installLayoutProbe(page);
  await page.goto('/?debug=1');
  await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine, null, { timeout: 20000 });
  await page.evaluate(() => { try { localStorage.clear(); } catch (_) {} });
  await page.click('#lock-screen');
  await page.evaluate(() => openApp('settings'));
  await page.waitForTimeout(400);

  const result = await page.evaluate(() => {
    const vh = window.innerHeight;
    const host = document.querySelector('.screen.active');
    // ① 不可滚容器里的屏外按钮：容器本身 overflow 可见、没有滚动能力
    const frozen = document.createElement('div');
    frozen.id = 'probe-frozen';
    // fixed 定位：任何祖先或窗口滚动都动不了它，模拟「嵌在固定容器里、又没有滚动条」的屏外控件
    frozen.style.cssText = 'position:fixed;left:0;top:0;width:200px;height:100px;overflow:hidden;';
    const offBtn = document.createElement('button');
    offBtn.id = 'probe-off';
    offBtn.textContent = 'offscreen';
    offBtn.style.cssText = 'position:absolute;left:0;top:' + (vh + 300) + 'px;width:80px;height:40px;';
    frozen.appendChild(offBtn);
    host.appendChild(frozen);
    // ② 可滚列表里的屏外按钮：祖先能滚，滚过去就能看见
    const list = document.createElement('div');
    list.id = 'probe-list';
    list.style.cssText = 'position:absolute;left:0;top:0;width:200px;height:120px;overflow-y:auto;';
    for(let i = 0; i < 30; i++){
      const filler = document.createElement('div');
      filler.style.height = '40px';
      list.appendChild(filler);
    }
    const inListBtn = document.createElement('button');
    inListBtn.id = 'probe-in-list';
    inListBtn.textContent = 'in list';
    inListBtn.style.cssText = 'display:block;width:80px;height:40px;';
    list.appendChild(inListBtn);
    host.appendChild(list);

    // 与 scanLayout 用的是同一份实现（公共探针），自检才有意义
    const reachable = window.__layoutProbe.reachable;
    const flagged = el => {
      const r = el.getBoundingClientRect();
      if(r.bottom > 1 && r.top < vh - 1) return false;
      return !reachable(el);
    };
    // 页面本身可滚时，scrollIntoView 会把「固定容器 + 深埋按钮」整体挪进裁剪带，探针就失效了。
    // 这里临时锁死文档滚动，确保只有容器自身的裁剪能力在起作用。
    const htmlOverflow = document.documentElement.style.overflow;
    const bodyOverflow = document.body.style.overflow;
    document.documentElement.style.overflow = 'hidden';
    document.body.style.overflow = 'hidden';
    const out = { off: flagged(offBtn), inList: flagged(inListBtn) };
    document.documentElement.style.overflow = htmlOverflow;
    document.body.style.overflow = bodyOverflow;
    frozen.remove();
    list.remove();
    return out;
  });
  expect(result.off, '不可滚容器里的屏外按钮必须被抓到').toBe(true);
  expect(result.inList, '可滚列表里的按钮不该误报').toBe(false);
});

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

// 进入「沈砚之会话 + 三条长英文选项」现场：造数两个坑——
// ①renderConvList 只显示有消息的会话，必须先塞 conv.messages；②选项要挂 conv.pendingChoice 后点会话项，400ms 才渲染。
async function openChatWithThreeLongOptions(page, { zoom = false, timeout = 0 } = {}){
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
  const zoomMode = zoom ? await enableTextZoom200(page) : 'none';
  await page.evaluate(({ options, timeout }) => {
    const e = window.__neonTest.engine;
    const conv = e.state.conversations.shenyan;
    // 十二条消息：让消息区真的能滚起来，才能量「最新一条是否被选项栏盖住」
    conv.messages = Array.from({ length: 12 }, (_, i) => ({
      from: i % 2 ? 'me' : 'them',
      text: 'Line ' + (i + 1) + ' of the conversation, long enough to wrap once or twice on a small screen.',
      time: '23:' + String(10 + i),
      ts: Date.now() - (60 - i) * 1000,
    }));
    conv.unread = 1;
    conv.pendingChoice = {
      id: 'layout_probe_long',
      prompt: 'She finally replied after three days of silence. You are still holding the phone, standing in the hallway with your coat half off.',
      options: options.map(text => ({ text })),
      timeout,
    };
    e.emit('stateChange', e.state);
    window.openApp('messages');
  }, { options: LONG_OPTIONS_EN, timeout });
  await page.waitForSelector('[data-conv="shenyan"]', { timeout: 10000 });
  await page.click('[data-conv="shenyan"]');
  await page.waitForFunction(() => document.querySelectorAll('#chat-options .chat-opt').length === 3, null, { timeout: 10000 });
  await settleScreen(page);
  return zoomMode;
}

function measureChat(page, ids){
  const sel = Object.assign({ bar: 'chat-input-bar', prompt: 'chat-prompt', body: 'chat-body' }, ids || {});
  return page.evaluate(({ barId, promptId, bodyId }) => {
    const bar = document.getElementById(barId);
    const prompt = document.getElementById(promptId);
    const body = document.getElementById(bodyId);
    const msgs = [...body.querySelectorAll('.msg')];
    const last = msgs[msgs.length - 1];
    const b = bar.getBoundingClientRect(), p = prompt.getBoundingClientRect(), lr = last.getBoundingClientRect();
    return {
      barTop: b.top, barBottom: b.bottom, barHeight: b.height,
      promptTop: p.top, promptHeight: p.height,
      overflowY: getComputedStyle(bar).overflowY,
      scrollH: bar.scrollHeight, clientH: bar.clientHeight,
      bodyPad: parseFloat(getComputedStyle(body).paddingBottom),
      lastTop: lr.top, lastBottom: lr.bottom,
      coveredPx: lr.bottom - b.top,
      vh: window.innerHeight,
      pageScrollWidth: document.documentElement.scrollWidth,
      vw: window.innerWidth,
    };
  }, { barId: sel.bar, promptId: sel.prompt, bodyId: sel.body });
}

test('en-US + 320×568 + 200% 字号：聊天页三条长选项不把吸底选项栏顶出屏幕', async ({ page }) => {
  const zoomMode = await openChatWithThreeLongOptions(page, { zoom: true });
  const m = await measureChat(page);
  console.log(`[chat-200] 放大方式：${zoomMode}，浮层 top=${m.barTop.toFixed(1)} 高=${m.barHeight.toFixed(1)} 滚动=${m.overflowY} ${m.scrollH}/${m.clientH}`);
  expect(m.pageScrollWidth, '聊天页出现横向溢出').toBeLessThanOrEqual(m.vw + 1);
  expect(m.barTop, '吸底选项栏被顶出屏幕上沿，提示语不可见也不可滚').toBeGreaterThanOrEqual(0);
  expect(m.barBottom).toBeLessThanOrEqual(m.vh + 1);
  expect(m.promptTop, '提示语跑到屏幕外').toBeGreaterThanOrEqual(0);
  expect(m.promptHeight, '提示语被压扁成 0 高').toBeGreaterThan(0);
  if(m.scrollH > m.clientH + 1) expect(['auto', 'scroll']).toContain(m.overflowY);
});

/* ===== 限时回复倒计时：秒数必须真的看得见（v0.9.165）=====
 * 真问题：旧 .chat-timeout-bar 整条只有 3px 高且 overflow:hidden，而 .chat-timeout-text 绝对定位在 top:-16px，
 * 文字框（常规字号实测 top 432–443）整体落在进度条（448–451）之外的裁切区里：
 * DOM 里有字、textContent 能读到，屏幕截图里却只有一根 3px 渐变条，玩家根本看不到还剩几秒。
 * playwright/timeout-reset.spec.js 只读 textContent 断言数字递减，所以一直没暴露。
 * 修法：改为 flex 一行——左侧 3px 轨道自己 overflow:hidden，右侧秒数回到正常文档流。
 * 这条用例在 200% 字号 + 三条长英文选项的最坏布局下量：文字框非零、不被任何祖先裁切、
 * 不出视口、不压提示语与选项。
 */
function measureTimeout(page){
  return page.evaluate(() => {
    const txt = document.getElementById('chat-timeout-text');
    const bar = document.getElementById('chat-timeout-bar');
    const prompt = document.getElementById('chat-prompt');
    const opts = document.getElementById('chat-options');
    const t = txt.getBoundingClientRect();
    const b = bar.getBoundingClientRect();
    // 逐级检查祖先裁切：任一 overflow 非 visible 的祖先，其盒子必须完整包住文字框（>0.5px 即算被裁）
    let clippedBy = '';
    for(let el = txt.parentElement; el && el !== document.documentElement; el = el.parentElement){
      const st = getComputedStyle(el);
      if(st.overflowX === 'visible' && st.overflowY === 'visible') continue;
      const a = el.getBoundingClientRect();
      if(t.left < a.left - 0.5 || t.right > a.right + 0.5 || t.top < a.top - 0.5 || t.bottom > a.bottom + 0.5){
        clippedBy = el.id || String(el.className) || el.tagName;
        break;
      }
    }
    const overlap = x => Math.max(0, Math.min(t.right, x.right) - Math.max(t.left, x.left)) * Math.max(0, Math.min(t.bottom, x.bottom) - Math.max(t.top, x.top));
    return {
      text: txt.textContent, fontSize: parseFloat(getComputedStyle(txt).fontSize),
      w: t.width, h: t.height, top: t.top, bottom: t.bottom, left: t.left, right: t.right,
      barTop: b.top, barBottom: b.bottom, barLeft: b.left, barRight: b.right,
      overlapPrompt: overlap(prompt.getBoundingClientRect()),
      overlapOptions: overlap(opts.getBoundingClientRect()),
      clippedBy, vw: window.innerWidth, vh: window.innerHeight,
    };
  });
}

test('en-US + 320×568 + 200% 字号：限时回复的剩余秒数可见、不被裁切、不压住提示语', async ({ page }) => {
  const zoomMode = await openChatWithThreeLongOptions(page, { zoom: true, timeout: 120 });
  const m = await measureTimeout(page);
  console.log(`[timeout-200] 放大方式：${zoomMode}，文字「${m.text}」字号=${m.fontSize.toFixed(1)} 盒=${m.left.toFixed(1)},${m.top.toFixed(1)}–${m.right.toFixed(1)},${m.bottom.toFixed(1)} 条=${m.barTop.toFixed(1)}–${m.barBottom.toFixed(1)} 裁切=${m.clippedBy || '无'}`);
  expect(m.text, '倒计时秒数没写进文字').toMatch(/^\d+s$/);
  expect(m.fontSize, '文字缩放没生效（应约为 20px）').toBeGreaterThanOrEqual(18);
  expect(m.w, '倒计时文字宽度为 0').toBeGreaterThan(0);
  expect(m.h, '倒计时文字高度为 0').toBeGreaterThan(0);
  expect(m.clippedBy, '倒计时文字被祖先 overflow 裁掉').toBe('');
  expect(m.left).toBeGreaterThanOrEqual(0);
  expect(m.right).toBeLessThanOrEqual(m.vw + 0.5);
  expect(m.top).toBeGreaterThanOrEqual(0);
  expect(m.bottom).toBeLessThanOrEqual(m.vh + 0.5);
  expect(m.top, '文字没落在倒计时条这一行内').toBeGreaterThanOrEqual(m.barTop - 0.5);
  expect(m.bottom, '文字没落在倒计时条这一行内').toBeLessThanOrEqual(m.barBottom + 0.5);
  expect(m.left).toBeGreaterThanOrEqual(m.barLeft - 0.5);
  expect(m.right).toBeLessThanOrEqual(m.barRight + 0.5);
  expect(m.overlapPrompt, '倒计时文字压住了提示语').toBe(0);
  expect(m.overlapOptions, '倒计时文字压住了选项').toBe(0);
});

/* ===== 聊天页：选项栏不能盖住最新一条消息（v0.9.163）=====
 * 真问题：选项栏是 absolute 吸底浮层，而 .chat-body 的下内边距写死 100px。
 * 320×568 + 三条选项时栏高实测 239px，最新一条消息被盖掉 138.8px——玩家看不到自己在回什么；
 * 200% 字号下栏高 478px > 消息区 459px，消息区被完全吃掉。
 * 修法：ResizeObserver + MutationObserver 把栏高实时写成 body 的下内边距（至少留 96px 消息区），
 * 并把选项栏高度上限收到「60% 视口」。这条用例两档都量：常规字号与 200% 字号下，
 * 最新一条消息的下沿都必须在选项栏上沿之上。
 */
test('en-US + 320×568：三条选项不遮住最新一条消息（常规字号与 200% 字号各测一次）', async ({ page }) => {
  await openChatWithThreeLongOptions(page);
  const normal = await measureChat(page);
  console.log(`[chat-cover] 常规：栏高=${normal.barHeight.toFixed(1)} 下内边距=${normal.bodyPad} 最新消息底=${normal.lastBottom.toFixed(1)} 栏顶=${normal.barTop.toFixed(1)} 盖住=${normal.coveredPx.toFixed(1)}px`);
  expect(normal.bodyPad, '消息区没有按选项栏高度补下内边距').toBeGreaterThan(100);
  expect(normal.coveredPx, '常规字号下最新消息被选项栏盖住').toBeLessThanOrEqual(0);

  const zoomMode = await enableTextZoom200(page);
  await page.waitForTimeout(600);   // 等 ResizeObserver 重算内边距
  await settleScreen(page);
  const zoomed = await measureChat(page);
  console.log(`[chat-cover] ${zoomMode}：栏高=${zoomed.barHeight.toFixed(1)} 下内边距=${zoomed.bodyPad} 最新消息底=${zoomed.lastBottom.toFixed(1)} 栏顶=${zoomed.barTop.toFixed(1)} 盖住=${zoomed.coveredPx.toFixed(1)}px`);
  expect(zoomed.barHeight, '200% 字号下选项栏吃掉了整屏').toBeLessThan(zoomed.vh * 0.65);
  expect(zoomed.coveredPx, '200% 字号下最新消息被选项栏盖住').toBeLessThanOrEqual(0);
});

/* 群聊是另一条渲染路径（showGroupChoice + #group-chat-body），单独锁一遍：v0.9.163 实测群聊同样被盖，
 * 修完下内边距 251px、最新消息距选项栏 12px。 */
test('en-US + 320×568：群聊三条选项同样不遮住最新一条消息', async ({ page }) => {
  await page.goto('/?debug=1');
  await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine, null, { timeout: 20000 });
  await page.evaluate(() => { try { localStorage.clear(); } catch (_) {} });
  await page.click('#lock-screen');
  await page.evaluate(async () => {
    const sleep = ms => new Promise(r => setTimeout(r, ms));
    const e = window.__neonTest.engine;
    window.confirm = () => false; window.alert = () => {}; window.prompt = () => null;
    e.state.day = 12; e.state.minute = 20 * 60;
    await window.I18N.setLang('en-US');
    e.state.groups = { gprobe: {
      name: 'Rooftop Group', members: ['shenyan', 'luci', 'jiangyu'], unread: 1,
      messages: Array.from({ length: 12 }, (_, i) => ({
        from: i % 2 ? 'me' : 'luci',
        text: 'Line ' + (i + 1) + ' of the group chat, long enough to wrap on a small screen.',
        time: '23:' + String(10 + i),
      })),
      pendingChoice: { id: 'gp', prompt: 'Everyone is waiting for you to answer.', options: [
        { text: 'Tell them you were scared too and stayed up all night thinking about it' },
        { text: 'Ask whether anyone has eaten since yesterday afternoon' },
        { text: 'Say nothing and open it again after the shift ends' },
      ], timeout: 0 },
    } };
    e.emit('stateChange', e.state);
    await sleep(300);
    window.openGroupChat('gprobe');
  });
  await page.waitForFunction(() => document.querySelectorAll('#group-chat-options .chat-opt').length === 3, null, { timeout: 10000 });
  await settleScreen(page);
  const m = await measureChat(page, { bar: 'group-chat-input-bar', prompt: 'group-chat-prompt', body: 'group-chat-body' });
  console.log(`[group-cover] 栏高=${m.barHeight.toFixed(1)} 下内边距=${m.bodyPad} 盖住=${m.coveredPx.toFixed(1)}px`);
  expect(m.bodyPad, '群聊消息区没有按选项栏高度补下内边距').toBeGreaterThan(100);
  expect(m.coveredPx, '群聊最新消息被选项栏盖住').toBeLessThanOrEqual(0);
});

/* 320×480 短屏：栏高上限用「60% 视口」在 480 高的屏上会给到 288px，
 * 减去 96px 消息保底后最新消息仍会被盖 ~12px。这条用例把短屏也锁住。
 * （0.9.164 把上限改成 min(60%, 100% - 208px)：短屏按比例吃掉的高度更多，长屏行为不变。） */
test.describe('320×480 短屏', () => {
  test.use({ viewport: { width: 320, height: 480 }, isMobile: true, hasTouch: true });

  test('常规与 200% 字号：选项栏不出屏且不遮住最新消息', async ({ page }) => {
    await openChatWithThreeLongOptions(page);
    const normal = await measureChat(page);
    console.log(`[chat-480] 常规：栏高=${normal.barHeight.toFixed(1)} 下内边距=${normal.bodyPad} 盖住=${normal.coveredPx.toFixed(1)}px`);
    expect(normal.coveredPx, '短屏常规字号下最新消息被选项栏盖住').toBeLessThanOrEqual(0);

    const zoomMode = await enableTextZoom200(page);
    await page.waitForTimeout(600);
    await settleScreen(page);
    const m = await measureChat(page);
    console.log(`[chat-480] ${zoomMode}：栏高=${m.barHeight.toFixed(1)} 栏顶=${m.barTop.toFixed(1)} 下内边距=${m.bodyPad} 最新消息底=${m.lastBottom.toFixed(1)} 盖住=${m.coveredPx.toFixed(1)}px`);
    expect(m.pageScrollWidth, '短屏聊天页出现横向溢出').toBeLessThanOrEqual(m.vw + 1);
    expect(m.barTop, '短屏下选项栏被顶出屏幕上沿').toBeGreaterThanOrEqual(0);
    expect(m.barBottom).toBeLessThanOrEqual(m.vh + 1);
    expect(m.promptTop, '短屏下提示语跑到屏幕外').toBeGreaterThanOrEqual(0);
    expect(m.coveredPx, '短屏下最新消息被选项栏盖住').toBeLessThanOrEqual(0);
  });
});

/* 贴底策略的另一面：用户翻旧消息时，新消息不能把他拽回底部（v0.9.164）。
 * 接线里用 scroll 事件记录「是否贴底」，只有贴底才跟着滚。
 * 这条用例滚到顶部后追加一条消息，scrollTop 必须基本不动。 */
test('en-US + 320×568：翻旧消息时新消息不会把视图拽回底部', async ({ page }) => {
  await openChatWithThreeLongOptions(page);
  const r = await page.evaluate(async () => {
    const body = document.getElementById('chat-body');
    body.scrollTop = 0;
    body.dispatchEvent(new WheelEvent('wheel', { deltaY: -240 }));   // 模拟用户往上翻
    await new Promise(done => setTimeout(done, 100));
    const before = body.scrollTop;
    window.appendMessage({ from: 'them', text: 'A brand new line arrives while you are reading older ones.', time: '23:59' });
    await new Promise(done => setTimeout(done, 300));
    return { before, after: body.scrollTop };
  });
  console.log(`[chat-stick] 顶部读到一半：scrollTop ${r.before} → ${r.after}`);
  expect(r.before).toBe(0);
  expect(r.after, '用户翻旧消息时被新消息拽回底部').toBeLessThan(40);
});

test('空窗期引导：入场即在屏内居中，打开 App 后立即收起不盖住新屏（v0.9.318）', async ({ page }) => {
  await page.goto('/');
  await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine, null, { timeout: 20000 });
  await page.click('#lock-screen');
  const idle = await page.evaluate(() => {
    const e = window.__neonTest.engine;
    // v0.9.319：空窗引导出口是「出行」，地图第 2 天才解锁；本用例测气泡样式/收起，造数需在已解锁日。
    e.state.day = Math.max(2, e.state.day || 1);
    Object.values(e.state.conversations).forEach(c => { c.unread = 0; c.pendingChoice = null; c.choiceQueue = []; });
    e.state.pendingMessages = [];
    e.state.activeNightmare = null;
    e.state.ended = false;
    if (e.state.invitations) e.state.invitations.forEach(i => { if(i.status === 'pending') i.status = 'missed'; });
    window.showIdleHint();
    return { isIdle: typeof isIdleWindow === 'function' ? isIdleWindow() : false, hint: !!document.querySelector('.idle-hint') };
  });
  expect(idle).toEqual({ isIdle: true, hint: true });
  // 入场动画期间也必须居中不超出视口（旧 screenIn 动画会覆盖 translateX(-50%) 使气泡偏右出屏）
  await page.waitForTimeout(100);
  const geo = await page.evaluate(() => {
    const el = document.querySelector('.idle-hint');
    const r = el.getBoundingClientRect();
    return { left: r.left, right: r.right, vw: window.innerWidth, transform: getComputedStyle(el).transform };
  });
  expect(geo.left).toBeGreaterThanOrEqual(-0.5);
  expect(geo.right, `气泡入场时超出视口右侧：right=${geo.right} vw=${geo.vw}`).toBeLessThanOrEqual(geo.vw + 0.5);
  // 从主屏打开 App：气泡必须立即被收起（不等 1 秒巡检、更不能悬浮在 App 底部拦截点击）
  await page.evaluate(() => openApp('messages'));
  const state = await page.evaluate(() => ({
    active: document.querySelector('.screen.active')?.id,
    hintNow: !!document.querySelector('.idle-hint')
  }));
  expect(state.active).toBe('messages-app');
  expect(state.hintNow, '打开 App 后空窗引导气泡未立即收起').toBe(false);
  await page.waitForTimeout(1200);
  const later = await page.evaluate(() => !!document.querySelector('.idle-hint'));
  expect(later, '打开 App 1.2 秒后空窗引导气泡又残留').toBe(false);
});

test('地图未解锁时不弹空窗引导，解锁后气泡点击可正常进入出行（v0.9.319）', async ({ page }) => {
  await page.goto('/');
  await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine, null, { timeout: 20000 });
  await page.click('#lock-screen');
  await page.waitForSelector('#home-screen.active', { timeout: 10000 });
  const day1 = await page.evaluate(() => {
    const e = window.__neonTest.engine;
    e.state.day = 1;
    e.state.minute = 22 * 60;
    Object.values(e.state.conversations).forEach(c => { c.unread = 0; c.pendingChoice = null; c.choiceQueue = []; });
    e.state.pendingMessages = [];
    e.state.activeNightmare = null;
    e.state.ended = false;
    if (e.state.invitations) e.state.invitations.forEach(i => { if(i.status === 'pending') i.status = 'missed'; });
    // 强制调一次气泡函数：不仅巡检要判定非空窗，直接调用也不能展示，更不能消耗 10 分钟冷却
    window.showIdleHint();
    return {
      mapUnlocked: window.__neonAppUnlock.compute(e.state).has('map'),
      isIdle: isIdleWindow(),
      hint: !!document.querySelector('.idle-hint')
    };
  });
  expect(day1).toEqual({ mapUnlocked: false, isIdle: false, hint: false });
  // 第二天地图上线后，同样的空窗状态应立刻恢复引导，且气泡点击真正进入出行而非弹「App 还没上线」
  const day2 = await page.evaluate(() => {
    const e = window.__neonTest.engine;
    e.state.day = 2;
    window.showIdleHint();
    return {
      mapUnlocked: window.__neonAppUnlock.compute(e.state).has('map'),
      isIdle: isIdleWindow(),
      hint: !!document.querySelector('.idle-hint')
    };
  });
  expect(day2).toEqual({ mapUnlocked: true, isIdle: true, hint: true });
  await page.locator('.idle-hint').click();
  await expect(page.locator('#map-app')).toHaveClass(/active/, { timeout: 3000 });
  await expect(page.locator('.idle-hint')).toHaveCount(0);
});
