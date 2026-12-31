const { test, expect } = require('@playwright/test');
// v0.9.246：可达性判定/最上层探测/遮挡过滤统一走公共探针
const { installLayoutProbe } = require('./helpers/layout-probe');

/* ===== 小屏 + 200% 字号：二级界面与浮层的布局体检（v0.9.240）=====
 * 已有 layout-apps-200.spec.js 只覆盖「应用首层」。本轮用临时探针扫了 31 个二级界面/浮层状态
 * （单聊、设置、每日任务、统计、结局图鉴、照片大图、语音信箱抽屉、商城背包/送礼弹窗、关系、约会、
 *  成就、日历、备忘、档案编辑、群聊、音乐、塔罗、心情、收藏、谜题、主题、好感、存档、情报、回忆、
 *  手表、假日、视角、朋友圈、地图、联系人，外加旁白选择/路线选择/来电/梦境/通知堆叠/结局屏），
 * 320×568 / 360×640 / 390×844 三档只有「照片大图」一条真红（.photo-art 固定 280 宽 + 32px 内边距 =
 * 344 > 320，右侧被裁 9px）。这条用例把当时验过的那批状态固化成常驻用例，防止以后再改样式时回退。
 * 判定口径与 layout-apps-200.spec.js 完全一致：页面不横向溢出、可见元素不跑出左右边（真能横向滚的
 * 祖先容器除外）、按钮内文字不越界。放大优先 text-size-adjust:200%，不支持时逐元素 font-size×2。
 */
test.use({ viewport: { width: 320, height: 568 }, isMobile: true, hasTouch: true });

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
    // v0.9.243：可重复调用——先撤上一轮内联覆盖再按原生字号重新翻倍，
    // 否则「场景里后建的弹窗/抽屉」不会被放大，纵向判定永远量不到溢出（假绿）。
    for(const el of document.querySelectorAll('[data-zoom-inline]')){
      el.style.fontSize = '';
      delete el.dataset.zoomInline;
    }
    const items = [];
    for(const el of document.body.querySelectorAll('*')){
      const size = parseFloat(getComputedStyle(el).fontSize);
      if(Number.isFinite(size) && size > 0) items.push([el, size]);
    }
    for(const [el, size] of items){ el.style.fontSize = (size * 2) + 'px'; el.dataset.zoomInline = '1'; }
    return 'inline-font-doubling';
  });
  return mode;
}

// 等 screenIn（0.35 秒 scale(1.03→1)）结束再量，否则缩放态会把整屏误判成溢出
async function settle(page){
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

async function boot(page, lang = 'en-US'){
  await page.goto('/?debug=1');
  await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine, null, { timeout: 20000 });
  await page.evaluate(() => { try { localStorage.clear(); } catch (_) {} });
  await page.click('#lock-screen');
  await page.evaluate(async (lang) => {
    const sleep = ms => new Promise(r => setTimeout(r, ms));
    const e = window.__neonTest.engine, S = window.STORY;
    window.confirm = () => false; window.alert = () => {}; window.prompt = () => null;
    e.state.day = 12; e.state.minute = 20 * 60; e.state.coins = 2000;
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
  return enableTextZoom200(page);
}

const scan = (page) => page.evaluate(() => {
  const out = [];
  const vw = window.innerWidth;
  const labelOf = el => (el.id ? '#' + el.id : el.tagName.toLowerCase() + (typeof el.className === 'string' && el.className ? '.' + el.className.trim().split(/\s+/).slice(0, 2).join('.') : ''));
  const inScrollableX = el => {
    for(let p = el.parentElement; p && p !== document.body; p = p.parentElement){
      const st = getComputedStyle(p);
      if(/(auto|scroll)/.test(st.overflowX) && p.scrollWidth > p.clientWidth + 1) return true;
    }
    return false;
  };
  if(document.documentElement.scrollWidth > vw + 1) out.push(`页面横向溢出 ${document.documentElement.scrollWidth}/${vw}`);
  // v0.9.243：只量当前最上层——被浮层盖住的屏会被滑出/位移（如档案编辑时底下的 profile 屏），
  // 那不是玩家能看见的东西，量它会一直假红。
  const topOverlay = [...document.querySelectorAll('.overlay-screen.open')].pop();
  const inTopLayer = el => {
    if(topOverlay) return topOverlay.contains(el);
    const scr = el.closest('.screen');
    return !scr || scr.classList.contains('active');
  };
  for(const el of document.querySelectorAll('#phone-frame *')){
    if(!inTopLayer(el)) continue;
    const st = getComputedStyle(el);
    if(el.offsetParent === null || st.visibility === 'hidden') continue;
    if(el.closest('#toast, .notif, #save-health-notice, [hidden], script, style')) continue;
    const box = el.getBoundingClientRect();
    if(box.width <= 0 || box.height <= 0) continue;
    if(inScrollableX(el)) continue;
    if(box.right > vw + 1) out.push(`${labelOf(el)} 跑出视口右边 right=${box.right.toFixed(1)} vw=${vw}`);
    if(box.left < -1) out.push(`${labelOf(el)} 跑出视口左边 left=${box.left.toFixed(1)}`);
    if(el.matches('button, .btn, [data-route]')){
      for(const child of el.querySelectorAll('*')){
        if(child.childElementCount !== 0) continue;
        const c = child.getBoundingClientRect();
        if(c.width > 0 && (c.left < box.left - 1 || c.right > box.right + 1)) out.push(`${labelOf(el)} 内文字超出按钮 "${(child.textContent || '').trim().slice(0, 24)}"`);
      }
    }
  }
  return [...new Set(out)];
});

/* v0.9.243：纵向可达性并入同一轮扫描。
 * 横向只看「有没有跑出左右边」，160 的字号放大后真正坑玩家的是「控件在屏外、又没有任何可滚容器」
 * ——看得见摸不着、点不到，等于功能消失（0.9.242 在设置页/照片大图/梦境屏/音乐页各抓到一处）。
 * 口径：可见交互控件（button / [data-app] / .opt / .dream-opt / [data-route] / input / a[href]）
 * 完全落在视口上下之外，且它的所有祖先里没有「overflowY 可滚且确实溢出」的容器 → 判红。
 * 有可滚容器就先放过（滚动可达性另有 text-zoom-vertical-reach.spec.js 逐屏断言滚到底）。
 */
const scanVertical = (page) => page.evaluate(() => {
  const out = [];
  const vh = window.innerHeight;
  const labelOf = window.__layoutProbe.labelOf;
  // v0.9.246：判定与「最上层/遮挡」全部来自公共探针（见 playwright/helpers/layout-probe.js）
  const reachable = window.__layoutProbe.reachable;
  const layer = window.__layoutProbe.frontLayer();
  const occluded = window.__layoutProbe.occluded;
  const sel = '#phone-frame button, #phone-frame [data-app], #phone-frame [data-route], #phone-frame .opt, #phone-frame .dream-opt, #phone-frame input, #phone-frame a[href]';
  for(const el of document.querySelectorAll(sel)){
    if(layer ? !layer.contains(el) : (el.closest('.screen') && !el.closest('.screen').classList.contains('active'))) continue;
    const st = getComputedStyle(el);
    if(el.offsetParent === null || st.visibility === 'hidden') continue;
    if(el.closest('#toast, .notif, [hidden], script, style')) continue;
    const r = el.getBoundingClientRect();
    if(r.width <= 0 || r.height <= 0) continue;
    const inView = r.bottom > 1 && r.top < vh - 1;
    if(inView) continue;
    if(reachable(el)) continue;
    // 被别的层盖住的别报：送礼弹窗是半屏浮层（盖不满视口），背后的主屏图标会被算成「屏外控件」
    if(occluded(el, layer)) continue;
    out.push(`${labelOf(el)} 在视口外且没有可滚容器 top=${r.top.toFixed(0)} bottom=${r.bottom.toFixed(0)} vh=${vh}`);
  }
  return [...new Set(out)];
});

// 每个场景：切到场景、量一次；场景之间先回主屏并把临时浮层收掉
const SCENES = [
  ['聊天页（带三条长选项）', async (page) => {
    await page.evaluate(async () => {
      const e = window.__neonTest.engine;
      const conv = e.state.conversations.shenyan;
      conv.messages = conv.messages || [];
      conv.messages.push({ who: 'other', text: 'Do you remember what you said to me that night on the rooftop?', ts: Date.now() });
      await window.openApp('messages');
    });
    await settle(page);
    await page.evaluate(() => { const r = document.querySelector('#conv-list [data-conv]'); if(r) r.click(); });
    await settle(page);
  }],
  ['设置页', async (page) => { await page.evaluate(() => window.openApp('settings')); }],
  ['每日任务页', async (page) => { await page.evaluate(() => window.openApp('tasks')); }],
  ['统计页', async (page) => { await page.evaluate(() => window.openApp('stats')); }],
  ['结局图鉴', async (page) => { await page.evaluate(() => { window.renderEndings(); window.showScreen('endings'); }); }],
  ['照片大图（v0.9.240 修复点）', async (page) => {
    await page.evaluate(() => window.openApp('album'));
    await settle(page);
    await page.evaluate(() => { const f = document.querySelector('#album-grid [data-photo]'); if(f) window.viewPhoto(f.dataset.photo); });
  }],
  ['关系页', async (page) => { await page.evaluate(() => window.openApp('relations')); }],
  ['约会页', async (page) => { await page.evaluate(() => window.openApp('dates')); }],
  ['成就页', async (page) => { await page.evaluate(() => window.openApp('achievements')); }],
  ['日历备忘页', async (page) => {
    await page.evaluate(() => window.openApp('calendar'));
    await settle(page);
    await page.evaluate(() => {
      const e = window.__neonTest.engine;
      e.state.notes = e.state.notes || [];
      for(let i = 0; i < 3; i++) e.state.notes.push({ id: 'probe' + i, text: 'Remember to ask him about the record store on the corner, and why he never told you about it', day: 12 });
      if(typeof window.renderCalendar === 'function') window.renderCalendar();
    });
  }],
  ['商城背包', async (page) => {
    await page.evaluate(() => window.openApp('shop'));
    await settle(page);
    await page.evaluate(() => { const t = document.querySelector('[data-tab="bag"], .shop-tab-bag, #shop-bag-tab'); if(t) t.click(); });
  }],
  ['档案编辑', async (page) => {
    await page.evaluate(() => window.openApp('profile'));
    await settle(page);
    await page.evaluate(() => { const b = document.querySelector('#profile-screen [data-edit], #profile-edit'); if(b) b.click(); });
  }],
  ['群聊页', async (page) => {
    await page.evaluate(() => window.openApp('groups'));
    await settle(page);
    await page.evaluate(() => { const r = document.querySelector('#group-list [data-group]'); if(r) r.click(); });
  }],
  ['音乐页', async (page) => { await page.evaluate(() => window.openApp('music')); }],
  ['塔罗页', async (page) => { await page.evaluate(() => window.openApp('tarot')); }],
  ['心情页', async (page) => { await page.evaluate(() => window.openApp('mood')); }],
  ['谜题页', async (page) => { await page.evaluate(() => window.openApp('puzzles')); }],
  ['好感页', async (page) => { await page.evaluate(() => window.openApp('affection')); }],
  ['存档页', async (page) => { await page.evaluate(() => window.openApp('saves')); }],
  ['地图页', async (page) => { await page.evaluate(() => window.openApp('map')); }],
  ['联系人页', async (page) => { await page.evaluate(() => window.openApp('contacts')); }],
  ['旁白选择弹窗（超长提示语 + 三个长选项）', async (page) => {
    await page.evaluate(() => window.showNarratorChoice({
      prompt: 'If you could ask him only one question tonight, what would it be — about that rainy afternoon three years ago, the one everybody has quietly agreed never to mention?',
      options: [
        { text: 'Ask him why he never answered that message, and where he actually was for the three days that followed' },
        { text: 'Ask nothing at all, and just leave your hand resting on his until he decides to speak first' },
        { text: 'Ask whether he had known about it all along and simply chose to keep it from you' },
      ],
    }));
  }],
  ['路线选择弹窗', async (page) => {
    // 直接喂 STORY.routeChoice（签名要 {prompt, options:[{route,text,hint}]}，自造数组会炸在 options.map）
    await page.evaluate(() => {
      const rc = JSON.parse(JSON.stringify(window.STORY.routeChoice));
      window.showRouteChoiceModal(rc);
    });
  }],
  ['结局屏', async (page) => {
    // 结局屏没有独立渲染函数，是 engine 的 'ending' 事件驱动的；直接发事件即可
    await page.evaluate(() => {
      const e = window.__neonTest.engine;
      e.state.route = 'shenyan';
      e.emit('ending', window.STORY.endings.shenyan_good);
    });
  }],
  ['语音信箱抽屉（长留言正文 + 标为已听栏）', async (page) => {
    // v0.9.241：这里抓到真缺陷——.vm-filter-bar 单行不换行，320 宽 + 200% 字号时
    // 「全部标为已听 / Mark all as heard」被挤出屏幕右侧 65px（right=385 / vw=320），父面板裁掉后点不到。
    await page.evaluate(() => {
      const e = window.__neonTest.engine;
      e.state.voicemails = [
        { id: 'vm_probe_a', from: 'shenyan', text: '关于那幅画的事我一直想跟你说清楚，但我又怕说清楚之后我们连现在这样都回不去了。你还记得那天下午我在画室门口站了多久吗？如果你还记得，明天同一时间我还在那里。', heard: false, day: 12, time: '20:10' },
        { id: 'vm_probe_b', from: 'luci', text: '明天见。', heard: true, day: 11, time: '19:00' },
      ];
      window.openApp('phone');
    });
    await settle(page);
    await page.evaluate(() => { const t = document.querySelector('[data-phone-tab="voicemail"]'); if(t) t.click(); });
    await settle(page);
    await page.evaluate(() => { const b = document.querySelector('#voicemail-list [data-vm-open]'); if(b) b.click(); });
  }],
  ['送礼弹窗（最长商品名，未选人）', async (page) => {
    await page.evaluate(() => window.openApp('shop'));
    await settle(page);
    await page.evaluate(() => {
      const items = window.STORY.shop.items;
      const id = Object.keys(items).sort((a, b) => (items[b].name || '').length - (items[a].name || '').length)[0];
      window.openGiftSendModal(id);
    });
  }],
  ['送礼弹窗（选中角色后出现喜好提示）', async (page) => {
    await page.evaluate(() => window.openGiftSendModal(Object.keys(window.STORY.shop.items)[0]));
    await settle(page);
    await page.evaluate(() => { const b = document.querySelector('.gift-send-char-btn'); if(b) b.click(); });
  }],
  ['谜题作答面板', async (page) => {
    await page.evaluate(() => window.openApp('puzzles'));
    await settle(page);
    await page.evaluate(() => {
      const b = document.querySelector('#puzzles-content [data-puzzle]');
      if(b){ if(typeof window.openPuzzleDetail === 'function') window.openPuzzleDetail(b.dataset.puzzle); else b.click(); }
    });
  }],
  ['塔罗抽牌结果', async (page) => {
    await page.evaluate(() => window.openApp('tarot'));
    await settle(page);
    await page.evaluate(() => {
      if(typeof window.drawTarot === 'function') window.drawTarot();
      else if(typeof window.drawTarotCard === 'function') window.drawTarotCard();
    });
    await page.waitForTimeout(600);
  }],
  ['商城购买（toast + 背包刷新）', async (page) => {
    await page.evaluate(() => window.openApp('shop'));
    await settle(page);
    await page.evaluate(() => {
      const b = [...document.querySelectorAll('#shop-content button')].find(x => /buy|购买|Buy/i.test(x.textContent || ''));
      if(b) b.click();
    });
  }],
  // v0.9.313：来电屏是阻塞场景（必须接听/挂断），原固定 64×64 圆形按钮在 200% 字号下中英文都撑爆：
  // 英文 Decline 133px 文字横溢出圆并与接听钮相撞，中文两字竖排溢出圆外。放在最后，避免遗留状态。
  ['来电屏（英文长文案按钮，v0.9.313）', async (page) => {
    await page.evaluate(() => window.__neonTest.engine.emit('incomingCall', {
      from: 'shenyan', name: '沈砚', script: [{ who: 'him', text: '喂，是我。' }], eventId: 'call_layout_gate_09313',
    }));
  }],
];

async function scanAll(page, lang){
  const zoomMode = await boot(page, lang);
  expect(zoomMode === 'text-size-adjust' || zoomMode === 'inline-font-doubling').toBe(true);
  const issues = [];
  for(const [name, open] of SCENES){
    await page.evaluate(() => {
      document.querySelectorAll('.overlay-screen.open, #narrator-choice-modal, #route-choice-modal, .gift-send-modal, #gift-send-modal').forEach(el => el.remove());
      window.showScreen('home');
    });
    await settle(page);
    await open(page);
    await settle(page);
    await enableTextZoom200(page);   // 场景是后建的 DOM，重新放大一次再量
    await settle(page);
    for(const item of await scan(page)) issues.push(`${name}｜${item}`);
    for(const item of await scanVertical(page)) issues.push(`${name}｜${item}`);
  }
  return { issues, zoomMode };
}

test('320×568 + 200% 字号：二级界面与浮层无溢出（英文，v0.9.240）', async ({ page }) => {
  test.setTimeout(240000);   // 29 个场景、每个都要等一次进场动画，机器负载高时按 120 秒会撞超时
  await installLayoutProbe(page);
  const { issues, zoomMode } = await scanAll(page, 'en-US');
  expect(issues, `二级界面布局问题（en-US，${zoomMode}）：\n${issues.join('\n')}`).toEqual([]);
});

// v0.9.241：中文再跑一遍。中文字更短，但按钮内换行行为不同（中文可逐字断行），且 i18n 切换后
// 有显式重排的文案（如语音信箱「共 N 条 · 未听 M」）只有中文分支会走到。
// v0.9.246：360×640（常见安卓宽度）再跑一轮中文。决策弹窗这类「刚好塞满」的层最容易在 +40px 宽度时换行错位。
// viewport 只能在 describe 层用 test.use 定（Firefox 不支持 isMobile，运行时 setViewportSize 会挂住）。
test.describe('360×640 常见安卓宽度', () => {
  test.use({ viewport: { width: 360, height: 640 }, isMobile: true, hasTouch: true });

  test('360×640 + 200% 字号：二级界面与浮层无溢出（中文）', async ({ page }) => {
    test.setTimeout(300000);
    await installLayoutProbe(page);
    const { issues, zoomMode } = await scanAll(page, 'zh-CN');
    expect(issues, `二级界面布局问题（360 宽，zh-CN，${zoomMode}）：\n${issues.join('\n')}`).toEqual([]);
  });
});

/* v0.9.247：390×844（iPhone 14/15 逻辑尺寸）长屏档。
 * 长屏不是短屏的等比放大：短屏靠「内容比屏幕高」逼出滚动，长屏容易一次性塞下，
 * 于是「底部吸底栏 + 长内容」的间距、以及浮层里 margin-top:auto 的推底行为会露出另一套问题。
 */
test.describe('390×844 长屏', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test('390×844 + 200% 字号：二级界面与浮层无溢出（中文）', async ({ page }) => {
    test.setTimeout(300000);
    await installLayoutProbe(page);
    const { issues, zoomMode } = await scanAll(page, 'zh-CN');
    expect(issues, `二级界面布局问题（390 长屏，zh-CN，${zoomMode}）：\n${issues.join('\n')}`).toEqual([]);
  });
});

/* v0.9.247：frontLayer 自检。
 * 旧口径「z-index >= 100 且覆盖 60%×40%」是拍出来的数字，实测只要浮层 z-index 是 20、只盖下半屏，
 * 就会被判成「没有浮层」，背后的主屏控件随即被算成屏外控件误报。这条用例自己插一个这样的浮层：
 * 必须被认出来（返回它、且背后的控件算被盖住），移除后必须回到 null，全屏页面也不能被当成浮层。
 */
/* v0.9.248：小抽屉边界自检。真实形态里有一类底部小抽屉只占 20vh（568 高 ≈ 113px），
 * 0.9.247 定的「面积 ≥ 视口 25%」正好把它挡在外面 → 判成「没有浮层」→ 背后主屏控件被误报。
 * 同时反方向也要守住：状态栏/通知堆叠这种 40px 级窄横条不能被当成前层，否则扫描范围只剩一条（假绿）。
 */
test('frontLayer 自检：20vh 底部小抽屉要认，40px 窄横条不能认', async ({ page }) => {
  test.setTimeout(120000);
  await installLayoutProbe(page);
  await page.goto('/?debug=1');
  await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine, null, { timeout: 20000 });
  await page.click('#lock-screen');
  await settle(page);

  const r = await page.evaluate(async () => {
    const wait = () => new Promise(res => requestAnimationFrame(() => requestAnimationFrame(res)));
    const phone = document.getElementById('phone');
    /* ① 20vh 小抽屉。这条只测「面积边界」这一个变量，所以 z-index 用真实浮层级别（180），
     * 不顺手再测低 z-index——低 z-index 已由下一条「低 z-index 半屏浮层」覆盖。
     * 为什么不能两个变量一起测：首页底部有 home-dock / app-emoji 等定位层，z-index 取 3 或 20 时
     * firefox 与 webkit 的 elementFromPoint 会把底部那一行判给 dock（chromium 判给抽屉），
     * 自检就变成「测浏览器堆叠差异」，红得没有信息量（v0.9.248 实测过）。 */
    const drawer = document.createElement('div');
    drawer.id = 'probe-small-drawer';
    drawer.style.cssText = 'position:fixed;left:0;right:0;bottom:0;height:20vh;z-index:180;background:rgba(0,0,0,.5)';
    phone.appendChild(drawer);
    await wait();
    const gotDrawer = window.__layoutProbe.frontLayer();
    drawer.remove();
    await wait();
    // ② 40px 窄横条（满宽，只占顶部一条）
    const bar = document.createElement('div');
    bar.id = 'probe-bar';
    bar.style.cssText = 'position:fixed;left:0;right:0;top:0;height:40px;z-index:4;background:rgba(0,0,0,.5)';
    phone.appendChild(bar);
    await wait();
    const gotBar = window.__layoutProbe.frontLayer();
    bar.remove();
    await wait();
    return { drawer: gotDrawer && gotDrawer.id, bar: gotBar && gotBar.id };
  });
  expect(r.drawer, '20vh 底部小抽屉没被认出来（面积门槛 25% 太高）').toBe('probe-small-drawer');
  expect(r.bar === null || r.bar === undefined, `40px 窄横条被当成了最上层（应返回 null，实际 ${r.bar}）`).toBe(true);
});

test('frontLayer 自检：低 z-index 半屏浮层也要被认出来', async ({ page }) => {
  test.setTimeout(120000);
  await installLayoutProbe(page);
  await page.goto('/?debug=1');
  await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine, null, { timeout: 20000 });
  await page.click('#lock-screen');
  await settle(page);

  const base = await page.evaluate(() => {
    const f = window.__layoutProbe.frontLayer();
    return { isNull: f === null, tag: f ? f.tagName + '#' + f.id : null };
  });
  expect(base.isNull, `没开浮层时 frontLayer 应返回 null，实际 ${base.tag}`).toBe(true);

  const probe = await page.evaluate(async () => {
    const d = document.createElement('div');
    d.id = 'probe-front';
    // 故意用 20：低于旧口径 100 的门槛；只盖下半屏：低于旧口径 60%×40% 的高度要求
    d.style.cssText = 'position:fixed;left:0;right:0;bottom:0;height:45vh;z-index:20;background:rgba(0,0,0,.55)';
    const btn = document.createElement('button');
    btn.id = 'probe-front-btn';
    btn.textContent = 'inside front layer';
    d.appendChild(btn);
    document.getElementById('phone').appendChild(d);
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    const f = window.__layoutProbe.frontLayer();
    // 背后的主屏控件应判为被盖住
    const behind = document.querySelector('#home-screen button, #home-screen [data-app]');
    const covered = behind ? window.__layoutProbe.occluded(behind, f) : null;
    d.remove();
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    const after = window.__layoutProbe.frontLayer();
    return { id: f && f.id, covered, afterNull: after === null };
  });
  expect(probe.id, '低 z-index 半屏浮层没被认出（旧口径 z-index>=100 的漏判）').toBe('probe-front');
  expect(probe.covered, '浮层背后的主屏控件没有被判为被盖住').toBe(true);
  expect(probe.afterNull, '浮层移除后 frontLayer 仍是脏值').toBe(true);
});

test('320×568 + 200% 字号：二级界面与浮层无溢出（中文，v0.9.241）', async ({ page }) => {
  test.setTimeout(240000);
  await installLayoutProbe(page);
  const { issues, zoomMode } = await scanAll(page, 'zh-CN');
  expect(issues, `二级界面布局问题（zh-CN，${zoomMode}）：\n${issues.join('\n')}`).toEqual([]);
});
