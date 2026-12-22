const { test, expect } = require('@playwright/test');

/* ===== 小屏 + 200% 字号：阻塞式决策弹窗与语音抽屉的纵向可达（v0.9.243）=====
 * 0.9.242 只锁了「设置页 / 照片大图 / 梦境屏 / 音乐页」四个屏的纵向滚动；把纵向判定并进
 * layout-second-level-200.spec.js 的 29 个场景后，又抓到两处「阻塞式」缺陷：
 *   1. 旁白选择弹窗（#narrator-choice-modal）：justify-content:center + 不可滚，
 *      320×568 + 200% 字号下第三条选项 top=672（vh=568）→ 玩家看不到也点不到，决策卡死；
 *   2. 路线选择弹窗（#route-choice-modal）：同款居中 + 不可滚，第三条路线 top=645；
 *   3. 语音信箱抽屉（.vm-sheet）：贴底对齐且不限高，整张 sheet 长过屏幕，
 *      关闭键被顶到 top=-387、播放键 -196（看不见点不到，抽屉退不出去）。
 * 修法：前两个改成「可滚 + 子元素 auto 外边距居中」（不满一屏仍居中，超过一屏从顶部排且能滚）；
 * 抽屉加 max-height:100% + overflow-y:auto，让 sheet 自己在屏内滚。
 * 本文件锁「真能滚到底 + 最后一项进视口 + 点击真的生效」，不只看 scrollHeight。
 */

const VIEWPORT = { width: 320, height: 568 };

test.use({ viewport: VIEWPORT, isMobile: true, hasTouch: true });

/* 放大：优先 text-size-adjust；WebKit / Firefox 桌面不响应时退回逐元素 font-size×2（见 0.9.242 经验）。
 * v0.9.243 补一个坑：逐元素翻倍只作用于「调用那一刻已存在的节点」，之后新建的弹窗/抽屉不会被放大，
 * 于是 Sh>Ch 永远不成立、断言全绿——等于没测。所以这里做成可重复调用：先清掉上一轮的内联覆盖、
 * 按原生字号重新量一遍，再整体翻倍；每个场景开完 DOM 后再调一次。
 */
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
    if(after >= before * 1.9){
      // v0.9.243：如果上一轮走了逐元素翻倍，这里必须把内联覆盖撤掉，否则 text-size-adjust 与
      // 内联 2× 叠加成 4×（实测 Personality 标题宽 385、right=402）。
      for(const el of document.querySelectorAll('[data-zoom-inline]')){
        el.style.fontSize = '';
        delete el.dataset.zoomInline;
      }
      return 'text-size-adjust';
    }
    document.documentElement.style.textSizeAdjust = '';
    document.documentElement.style.webkitTextSizeAdjust = '';
    const items = [];
    // 先撤销上一轮的覆盖，否则重复调用会 2×→4×→8×
    for(const el of document.querySelectorAll('[data-zoom-inline]')){
      el.style.fontSize = '';
      delete el.dataset.zoomInline;
    }
    for(const el of document.body.querySelectorAll('*')){
      const size = parseFloat(getComputedStyle(el).fontSize);
      if(Number.isFinite(size) && size > 0) items.push([el, size]);
    }
    for(const [el, size] of items){ el.style.fontSize = (size * 2) + 'px'; el.dataset.zoomInline = '1'; }
    return 'inline-font-doubling';
  });
  return mode;
}

async function boot(page, lang = 'en-US'){
  await page.goto('/?debug=1');
  await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine, null, { timeout: 20000 });
  await page.evaluate(() => { try { localStorage.clear(); } catch (_) {} });
  await page.click('#lock-screen');
  await page.evaluate(async (lang) => {
    const e = window.__neonTest.engine;
    e.state.day = 12; e.state.minute = 20 * 60;
    await window.I18N.setLang(lang);
    e.emit('stateChange', e.state);
    await new Promise(r => setTimeout(r, 300));
  }, lang);
  const mode = await enableTextZoom200(page);
  await page.waitForTimeout(120);
  return mode;
}

// 量弹窗滚动能力 + 滚动前后最后一项的位置，再点击验证真的生效
async function measureModal(page, modalId, itemSel){
  return page.evaluate(({ modalId, itemSel }) => {
    const m = document.getElementById(modalId);
    if(!m) return { exists: false };
    const st = getComputedStyle(m);
    const items = [...m.querySelectorAll(itemSel)];
    const last = items[items.length - 1];
    const vh = window.innerHeight;
    const before = last ? last.getBoundingClientRect() : null;
    const beforeHit = last ? (() => {
      const r = last.getBoundingClientRect();
      if(r.top < 0 || r.bottom > vh) return false;
      const el = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return !!el && (el === last || last.contains(el));
    })() : false;
    m.scrollTop = m.scrollHeight;   // 滚到底
    const after = last ? last.getBoundingClientRect() : null;
    const afterHit = last ? (() => {
      const r = last.getBoundingClientRect();
      if(r.top < 0 || r.bottom > vh) return false;
      const el = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return !!el && (el === last || last.contains(el));
    })() : false;
    return {
      exists: true,
      overflowY: st.overflowY,
      sh: m.scrollHeight, ch: m.clientHeight, scrolled: m.scrollTop, vh,
      count: items.length,
      beforeTop: before && +before.top.toFixed(0),
      beforeBottom: before && +before.bottom.toFixed(0),
      afterTop: after && +after.top.toFixed(0),
      afterBottom: after && +after.bottom.toFixed(0),
      beforeHit, afterHit,
    };
  }, { modalId, itemSel });
}

test('旁白选择弹窗：200% 字号下可滚，最后一条选项滚进视口且点击生效（v0.9.243）', async ({ page }) => {
  test.setTimeout(120000);
  expect(['text-size-adjust', 'inline-font-doubling']).toContain(await boot(page));
  // 用 spy 记下 engine.sendMessage 的调用，证明点击真的走进了产品逻辑（不是只把弹窗藏了）。
  // 直接看聊天消息数不可靠：本用例是裸造选择、没有真实会话上下文，消息没有落点。
  await page.evaluate(() => {
    window.__sent = [];
    const e = window.__neonTest.engine;
    const orig = e.sendMessage.bind(e);
    e.sendMessage = (...args) => { window.__sent.push(args); return orig(...args); };
  });
  // 造数：超长提示语 + 三条长选项（对应真实剧情里最长的旁白选择），短选择不会溢出、测不到问题
  await page.evaluate(() => window.showNarratorChoice({
    prompt: 'If you could ask him only one question tonight, what would it be — about that rainy afternoon three years ago, the one everybody has quietly agreed never to mention?',
    options: [
      { text: 'Ask him why he never answered that message, and where he actually was for the three days that followed' },
      { text: 'Ask nothing at all, and just leave your hand resting on his until he decides to speak first' },
      { text: 'Ask whether he had known about it all along and simply chose to keep it from you' },
    ],
  }));
  await page.waitForSelector('#narrator-choice-modal [data-narrator-choice]', { timeout: 5000 });
  await page.waitForTimeout(250);   // fadeIn .18s
  expect(await enableTextZoom200(page)).toBeTruthy();   // 弹窗是后建的，必须重新放大

  const m = await measureModal(page, 'narrator-choice-modal', '[data-narrator-choice]');
  expect(m.exists).toBe(true);
  expect(m.count).toBeGreaterThan(1);
  expect(['auto', 'scroll']).toContain(m.overflowY);
  expect(m.sh).toBeGreaterThan(m.ch);        // 真溢出（放大确实生效）
  expect(m.scrolled).toBeGreaterThan(0);     // 真能滚
  expect(m.afterHit).toBe(true);             // 滚到底后最后一项可见且命中自己
  expect(m.afterBottom).toBeLessThanOrEqual(m.vh + 1);

  // 点击最后一条选项：弹窗关闭 + sendMessage 收到最后一条选项的文案
  await page.locator('[data-narrator-choice]').last().click();
  await expect(page.locator('#narrator-choice-modal')).toHaveCount(0);
  const sent = await page.evaluate(() => window.__sent);
  expect(sent.length).toBe(1);
  expect(sent[0][0]).toBe('narrator');
  expect(sent[0][1]).toContain('known about it all along');
});

test('路线选择弹窗：200% 字号下可滚，最后一条路线滚进视口且选完落定（v0.9.243）', async ({ page }) => {
  test.setTimeout(120000);
  expect(['text-size-adjust', 'inline-font-doubling']).toContain(await boot(page));
  await page.waitForSelector('#home-screen.active', { timeout: 15000 });
  await page.evaluate(() => window.__neonTest.engine.emit('routeChoiceReady', window.__neonTest.engine.story.routeChoice));
  await page.waitForSelector('#route-choice-modal [data-route]', { timeout: 5000 });
  await page.waitForTimeout(450);   // screenIn .4s
  expect(await enableTextZoom200(page)).toBeTruthy();

  const m = await measureModal(page, 'route-choice-modal', '[data-route]');
  expect(m.exists).toBe(true);
  expect(m.count).toBeGreaterThan(1);
  expect(['auto', 'scroll']).toContain(m.overflowY);
  expect(m.sh).toBeGreaterThan(m.ch);
  expect(m.scrolled).toBeGreaterThan(0);
  expect(m.afterHit).toBe(true);
  expect(m.afterBottom).toBeLessThanOrEqual(m.vh + 1);

  const route = await page.evaluate(() => {
    const btns = [...document.querySelectorAll('#route-choice-modal [data-route]')];
    return btns[btns.length - 1].dataset.route;
  });
  await page.locator('#route-choice-modal [data-route]').last().click();
  await expect(page.locator('#route-choice-modal')).toHaveCount(0);
  expect(await page.evaluate(() => window.__neonTest.engine.state.route)).toBe(route);
});

test('语音信箱抽屉：200% 字号下 sheet 限高可滚，关闭键始终在视口内且能关掉（v0.9.243）', async ({ page }) => {
  test.setTimeout(120000);
  expect(['text-size-adjust', 'inline-font-doubling']).toContain(await boot(page));
  await page.evaluate(() => {
    const e = window.__neonTest.engine;
    e.addVoicemail('shenyan', '（语音信箱 42"）：' + '展签译名的事我想了很久，还是想跟你说清楚。'.repeat(6), '', null);
    openApp('phone');
  });
  await page.locator('[data-phone-tab="voicemail"]').click();
  await expect(page.locator('.voicemail-item').first()).toBeVisible();
  await page.locator('#voicemail-list .vm-open-btn').first().click();
  await expect(page.locator('.vm-sheet')).toBeVisible();
  await page.waitForTimeout(400);   // vmSheetIn .28s
  expect(await enableTextZoom200(page)).toBeTruthy();

  const sheet = await page.evaluate(() => {
    const s = document.querySelector('.vm-sheet');
    const st = getComputedStyle(s);
    const close = document.querySelector('.vm-sheet-close');
    const vh = window.innerHeight;
    const r0 = close.getBoundingClientRect();
    const hit0 = (() => {
      const el = document.elementFromPoint(r0.left + r0.width / 2, r0.top + r0.height / 2);
      return !!el && (el === close || close.contains(el));
    })();
    s.scrollTop = s.scrollHeight;
    const r1 = close.getBoundingClientRect();
    return {
      overflowY: st.overflowY, sh: s.scrollHeight, ch: s.clientHeight, scrolled: s.scrollTop, vh,
      top0: +r0.top.toFixed(0), bottom0: +r0.bottom.toFixed(0), hit0,
      inView0: r0.top >= 0 && r0.bottom <= vh,
      topAfterScroll: +r1.top.toFixed(0),
    };
  });
  expect(['auto', 'scroll']).toContain(sheet.overflowY);
  expect(sheet.sh).toBeGreaterThan(sheet.ch);   // 内容确实超屏（放大生效）
  expect(sheet.scrolled).toBeGreaterThan(0);    // sheet 自己能滚
  expect(sheet.inView0).toBe(true);             // 打开时关闭键就在视口内
  expect(sheet.hit0).toBe(true);                // 且真的点得到
  expect(sheet.topAfterScroll).toBeLessThanOrEqual(0);  // 滚到底后关闭键已移出上方（内容区确实滚动了）

  await page.locator('.vm-sheet-close').click();
  await expect(page.locator('.vm-overlay')).toBeHidden();
});
