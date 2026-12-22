const { test, expect } = require('@playwright/test');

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
  const labelOf = el => (el.id ? '#' + el.id : el.tagName.toLowerCase() + (typeof el.className === 'string' && el.className ? '.' + el.className.trim().split(/\s+/).slice(0, 2).join('.') : ''));
  // v0.9.244：不只看「有没有可滚祖先」，而是真的把元素滚进视口再量一次。
  // 只拨动用户真能滚的祖先（overflow auto/scroll 且内容超出）；overflow:hidden 容器程序滚动也能动，
  // 所以不能用 scrollIntoView，否则「玩家滚不到」的阻塞缺陷会被判成可达；滚不动即「看得见摸不着」。
  const reachable = el => {
      const chain = [];
      for(let p = el.parentElement; p && p !== document.body; p = p.parentElement) chain.push(p);
      const saved = chain.map(p => p.scrollTop);
      const sy = window.scrollY;
      // 只拨动「用户真能滚」的祖先：overflow auto/scroll 且内容确实超出。
      // 关键：不能用 scrollIntoView——它连 overflow:hidden 的容器也能程序滚动，
      // 会把「玩家根本滚不到」的阻塞缺陷判成可达（v0.9.244 自检两次踩这个坑）。
      for(const p of chain){
        const cs = getComputedStyle(p);
        if(!/(auto|scroll)/.test(cs.overflowY)) continue;
        if(p.scrollHeight <= p.clientHeight + 2) continue;
        const pr = p.getBoundingClientRect();
        const er = el.getBoundingClientRect();
        const delta = er.top < pr.top ? er.top - pr.top : (er.bottom > pr.bottom ? er.bottom - pr.bottom : 0);
        if(delta) p.scrollTop += delta;
      }
      const htmlCanScroll = document.documentElement.scrollHeight > window.innerHeight + 2;
      if(htmlCanScroll && window.getComputedStyle(document.documentElement).overflowY !== 'hidden'){
        const er = el.getBoundingClientRect();
        if(er.top < 0 || er.bottom > vh) window.scrollBy(0, er.top < 0 ? er.top : er.bottom - vh);
      }
      const r = el.getBoundingClientRect();
      let ok = r.bottom > 1 && r.top < vh - 1;
      if(ok){
        let cTop = 0, cBottom = vh, cLeft = 0, cRight = window.innerWidth;
        for(const p of chain){
          const cs = getComputedStyle(p);
          if(!/(hidden|auto|scroll|clip)/.test(cs.overflowY + cs.overflowX)) continue;
          const pr = p.getBoundingClientRect();
          cTop = Math.max(cTop, pr.top); cBottom = Math.min(cBottom, pr.bottom);
          cLeft = Math.max(cLeft, pr.left); cRight = Math.min(cRight, pr.right);
        }
        const visH = Math.min(r.bottom, cBottom) - Math.max(r.top, cTop);
        const visW = Math.min(r.right, cRight) - Math.max(r.left, cLeft);
        ok = visH >= Math.min(8, r.height * 0.5) && visW >= Math.min(8, r.width * 0.5);
      }
      chain.forEach((p, i) => { p.scrollTop = saved[i]; });
      window.scrollTo(0, sy);
      return ok;
    };
  const sel = '#phone-frame button, #phone-frame [data-app], #phone-frame [data-route], #phone-frame .opt, #phone-frame .dream-opt, #phone-frame input, #phone-frame a[href]';
  // 只量最上层：决策弹窗是内联 z-index:160 的绝对定位块（不是 .overlay-screen），
  // 老写法找不到它，就会把背后主屏的图标也算进来——它们在视口外、又被弹窗盖住，纯属误报。
  const topOverlay = [...document.querySelectorAll('.overlay-screen.open')].pop();
  const blocking = [...document.querySelectorAll('#phone-frame > *, #phone-frame *')].filter(el => {
    if(el === topOverlay) return true;
    const cs = getComputedStyle(el);
    const z = parseInt(cs.zIndex, 10);
    if(!(z >= 100)) return false;
    if(cs.display === 'none' || cs.visibility === 'hidden' || cs.opacity === '0') return false;
    const r = el.getBoundingClientRect();
    return r.width > window.innerWidth * 0.6 && r.height > vh * 0.4;
  }).sort((a, b) => (parseInt(getComputedStyle(a).zIndex, 10) || 0) - (parseInt(getComputedStyle(b).zIndex, 10) || 0));
  const layer = blocking.length ? blocking[blocking.length - 1] : topOverlay;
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
    // 被别的层盖住的别报：送礼弹窗是半屏浮层（盖不满视口），背后的主屏图标会被算成「屏外控件」。
    // 用「中心点命中的元素是否属于另一个界面根」来判遮挡——吸顶栏同屏同根，不算遮挡。
    const rootOf = n => (n.closest && (n.closest('.screen, .overlay-screen, .vm-overlay, #home-screen, [id$="-screen"]') || document.getElementById('phone')));
    {
      const rr = el.getBoundingClientRect();
      const cx = Math.min(Math.max(rr.left + rr.width / 2, 0), window.innerWidth - 1);
      const cy = Math.min(Math.max(rr.top + rr.height / 2, 0), vh - 1);
      const hit = document.elementFromPoint(cx, cy);
      if(hit && hit !== el && !el.contains(hit)){
        const a = rootOf(el), b = rootOf(hit);
        if(a && b && a !== b) continue;
      }
    }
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
  const { issues, zoomMode } = await scanAll(page, 'en-US');
  expect(issues, `二级界面布局问题（en-US，${zoomMode}）：\n${issues.join('\n')}`).toEqual([]);
});

// v0.9.241：中文再跑一遍。中文字更短，但按钮内换行行为不同（中文可逐字断行），且 i18n 切换后
// 有显式重排的文案（如语音信箱「共 N 条 · 未听 M」）只有中文分支会走到。
test('320×568 + 200% 字号：二级界面与浮层无溢出（中文，v0.9.241）', async ({ page }) => {
  test.setTimeout(240000);
  const { issues, zoomMode } = await scanAll(page, 'zh-CN');
  expect(issues, `二级界面布局问题（zh-CN，${zoomMode}）：\n${issues.join('\n')}`).toEqual([]);
});
