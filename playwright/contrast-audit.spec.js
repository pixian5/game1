const { test, expect } = require('@playwright/test');
const { PNG } = require('playwright-core/lib/utilsBundle');

/* ===== 对比度「只读审计」：把 0.9.166 的 11 屏扩到全部 App 首层（v0.9.261 测试轮）=====
 *
 * 为什么要有这个文件：contrast.spec.js 只挑 11 个屏、按精选选择器取样 95 处；其余 21 个 App 首层
 * 完全没有对比度数据。但「扩面」不能直接改成断言——没跑过一遍就入闸，要么一次引入几十条待修把闸压红，
 * 要么为了绿而放宽阈值。所以先做只读审计：**只打印清单，不断言、不阻塞**。
 *
 * 口径与 contrast.spec.js 完全一致（真实截图取色众数当背景、前景乘祖先 opacity、≥4.5:1，大字号 ≥3:1），
 * 唯一的区别是取样方式从「精选选择器」换成「所有含直接文本的元素」，所以会把图标字、装饰字也扫进来——
 * 这些就是要人工过一遍的噪声，不是判据。
 *
 * 跑法：AUDIT=1 npx playwright test playwright/contrast-audit.spec.js --project=chromium
 * 默认（不设 AUDIT）整文件 skip，不会影响 test:browser 与总闸。
 */
const ENABLED = !!process.env.AUDIT;
test.skip(!ENABLED, '只读审计，默认跳过（AUDIT=1 才跑）');
test.use({ viewport: { width: 390, height: 844 } });

function srgbLum(c){
  const f = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
  return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]);
}
function contrast(a, b){
  const l1 = srgbLum(a), l2 = srgbLum(b);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

/** 在元素盒内取颜色众数当底色：抗锯齿像素落在前景/背景之间，众数仍是背景。 */
function sampleBg(png, it){
  // v0.9.262 口径修正：内联 span（如商城的「·摄影」）框宽约等于文字宽，框内几乎全是笔画，
  // 众数会落到「文字与背景的混合色」上，算出来 1.48 这种假红。左右各外扩 6px 借周边留白。
  const PAD_X = 6, PAD_Y = 1;
  const x0 = Math.max(0, Math.round(it.x - PAD_X)), y0 = Math.max(0, Math.round(it.y - PAD_Y));
  const x1 = Math.min(png.width - 1, Math.round(it.x + it.w + PAD_X)), y1 = Math.min(png.height - 1, Math.round(it.y + it.h + PAD_Y));
  const buckets = new Map();
  let n = 0;
  for(let y = y0; y <= y1; y += 2){
    for(let x = x0; x <= x1; x += 2){
      const i = (y * png.width + x) << 2;
      const r = png.data[i], g = png.data[i + 1], b = png.data[i + 2];
      const key = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
      const e = buckets.get(key) || { n: 0, r: 0, g: 0, b: 0 };
      e.n++; e.r += r; e.g += g; e.b += b; buckets.set(key, e); n++;
    }
  }
  if(!n) return [0, 0, 0];
  let top = null;
  for(const e of buckets.values()) if(!top || e.n > top.n) top = e;
  return [top.r / top.n, top.g / top.n, top.b / top.n];
}

async function collectAllTexts(page){
  return page.evaluate(() => {
    const parse = c => { const m = String(c).match(/rgba?\(([^)]+)\)/); if(!m) return null; const p = m[1].split(',').map(s => parseFloat(s)); return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 }; };
    const out = [];
    for(const el of document.querySelectorAll('body *')){
      // 只认「自己直接含文本」的元素，避免父容器把整屏文字各算一遍
      const direct = [...el.childNodes].filter(n => n.nodeType === 3).map(n => n.textContent.trim()).join('').trim();
      if(direct.length < 2) continue;
      if(el.closest('[disabled], .locked, .unseen, .past, .inv-locked, .theme-card-overlay, .sr-only')) continue;
      const box = el.getBoundingClientRect();
      if(box.width < 2 || box.height < 2) continue;
      if(box.top < 0 || box.left < 0 || box.bottom > innerHeight || box.right > innerWidth) continue;
      let op = 1;
      for(let n = el; n && n.nodeType === 1; n = n.parentElement) op *= parseFloat(getComputedStyle(n).opacity || '1');
      if(op < 0.999) continue;                       // 未激活态不纳入
      const st = getComputedStyle(el);
      if(st.visibility !== 'visible' || st.display === 'none') continue;
      // 被浮层盖住的元素不采样：语音抽屉/照片大图是全屏 fixed 层，下面首页的 .app-name 仍「可见」，
      // 截图取到的是浮层底色，会算出 fg=白/bg=白 = 1.00 这种假红（0.9.255 命中巡检的 topLayer 同理）。
      const topEl = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
      if(!topEl || !(el === topEl || el.contains(topEl))) continue;
      const fg = parse(st.color); if(!fg) continue;
      const fs = parseFloat(st.fontSize);
      if(!fs || fs < 10) continue;
      // 纯 emoji / 纯符号不算文字：彩色字形不受 color 影响，量出来是「黑色 vs 深底」的假红
      if(!/[\p{L}\p{N}]/u.test(direct)) continue;
      out.push({
        text: direct.slice(0, 12),
        x: box.left, y: box.top, w: box.width, h: box.height,
        fg: [fg.r, fg.g, fg.b, fg.a], fs, fw: parseInt(st.fontWeight, 10) || 400,
        cls: (el.className && typeof el.className === 'string' ? el.className : '').slice(0, 40),
      });
    }
    return out;
  });
}

async function measure(page){
  const items = await collectAllTexts(page);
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

async function settleScreen(page){
  await page.evaluate(async () => {
    const finite = document.getAnimations().filter(a => {
      try { return a.playState === 'running' && a.effect.getTiming().iterations !== Infinity; } catch (_) { return false; }
    });
    await Promise.race([Promise.all(finite.map(a => a.finished.catch(() => {}))), new Promise(r => setTimeout(r, 2000))]);
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
  });
}

test('只读审计：全部 App 首层的低对比文字清单', async ({ page }) => {
  test.setTimeout(600000);
  await page.goto('/?debug=1');
  await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine, null, { timeout: 20000 });
  await page.evaluate(() => { try { localStorage.clear(); } catch (_) {} });
  await page.click('#lock-screen');
  await page.addStyleTag({ content: '#toast, #notif-stack, .egg-notif { visibility: hidden !important; }' });
  await page.evaluate(async () => {
    const sleep = ms => new Promise(r => setTimeout(r, ms));
    const e = window.__neonTest.engine, S = window.STORY;
    e.state.day = 12; e.state.minute = 20 * 60;
    e.state.affection = { shenyan: 16, luci: 16, jiangyu: 16 };
    e.state.collected = Object.keys(S.collectibles || {});
    e.state.photos = Object.keys(S.photos || {}).map(id => ({ id, ...S.photos[id], unlocked: true }));
    e.state.achievements = Object.fromEntries(Object.keys(S.achievements).map(k => [k, 1]));
    e.state.flags = { ...(e.state.flags || {}), group_created_group_neon: true };
    await window.I18N.setLang('zh-CN');
    e.emit('stateChange', e.state);
    await sleep(400);
    e.state.appsUnlocked = Object.fromEntries([...document.querySelectorAll('[data-app]')].map(el => [el.dataset.app, true]));
    e.emit('stateChange', e.state);
    await sleep(200);
  });

  const apps = await page.evaluate(() => [...document.querySelectorAll('[data-app]')].map(el => el.dataset.app));
  const rows = [];
  for(const app of apps){
    await page.evaluate(a => { try { window.goHome(); } catch (_) {} window.openApp(a); }, app);
    await settleScreen(page);
    const m = await measure(page);
    for(const r of m) rows.push({ app, ...r });
  }

  const bad = rows.filter(r => r.ratio < r.need - 0.05)
    .sort((a, b) => a.ratio - b.ratio);
  console.log(`[audit] 扫描 ${apps.length} 个 App 首层，取样 ${rows.length} 处，不达标 ${bad.length} 处`);
  for(const r of bad.slice(0, 40)){
    console.log(`[audit] ${r.app}｜${r.fs}px「${r.text}」${r.ratio.toFixed(2)} < ${r.need}｜fg=${r.fg.slice(0, 3).map(Math.round)} bg=${r.bg.map(Math.round)}｜.${r.cls}`);
  }
  const byApp = {};
  for(const r of rows){ byApp[r.app] = byApp[r.app] || { n: 0, bad: 0 }; byApp[r.app].n++; if(r.ratio < r.need - 0.05) byApp[r.app].bad++; }
  console.log('[audit] 逐屏：' + JSON.stringify(byApp));
  // 只防「扫描失效变成空跑」，不拿对比度当断言
  expect(rows.length, '取样过少，检查扫描是否失效').toBeGreaterThan(100);
});

/* ===== 二级界面 / 浮层的对比度审计（v0.9.263）=====
 *
 * 第一段只扫 App 首层；单聊、设置、照片大图、群聊、档案编辑、旁白选择弹窗这些「必须点进去才看得见」的
 * 界面一直没有对比度数据。同样只读：只打印清单，不断言。
 *
 * 每个场景用独立的 `page.reload()` 重来一次：浮层会层层叠着（照片大图、语音抽屉都是 fixed 全屏），
 * 上一个场景的浮层不关掉，下一个场景的截图就全被它盖住——这是 0.9.255 命中巡检踩过的坑。
 */
const DEEP_SCENES = [
  ['单聊页', async (page) => {
    await page.evaluate(async () => {
      const e = window.__neonTest.engine;
      const c = e.state.conversations.shenyan;
      c.messages = [
        { from: 'them', text: '刚下戏，你睡了吗？', time: '23:10', ts: Date.now() - 60000 },
        { from: 'narrator', text: '（对方正在输入……）', time: '23:10', ts: Date.now() - 50000 },
        { from: 'me', text: '还没，在等你消息。', time: '23:11', ts: Date.now() - 30000 },
      ];
      e.emit('stateChange', e.state);
      await new Promise(r => setTimeout(r, 200));
      window.openApp('messages');
    });
    await settleScreen(page);
    await page.evaluate(() => { const r = document.querySelector('[data-conv="shenyan"]'); if(r) r.click(); });
  }],
  ['设置页', async (page) => { await page.evaluate(() => window.openApp('settings')); }],
  ['照片大图', async (page) => {
    await page.evaluate(() => window.openApp('album'));
    await settleScreen(page);
    await page.evaluate(() => { const f = document.querySelector('#album-grid [data-photo]'); if(f) window.viewPhoto(f.dataset.photo); });
  }],
  ['群聊页', async (page) => {
    await page.evaluate(() => window.openApp('groups'));
    await settleScreen(page);
    await page.evaluate(() => { const r = document.querySelector('#group-list [data-group]'); if(r) r.click(); });
  }],
  ['关系详情', async (page) => {
    await page.evaluate(() => window.openApp('relations'));
    await settleScreen(page);
    await page.evaluate(() => { const c = document.querySelector('#relations-screen [data-char], .rel-card'); if(c) c.click(); });
  }],
  ['档案编辑弹窗', async (page) => {
    await page.evaluate(() => window.openApp('profile'));
    await settleScreen(page);
    await page.evaluate(() => { const b = document.querySelector('#profile-screen [data-edit], #profile-edit'); if(b) b.click(); });
  }],
  ['音乐播放器', async (page) => { await page.evaluate(() => window.openApp('music')); }],
  ['塔罗页', async (page) => { await page.evaluate(() => window.openApp('tarot')); }],
  ['图鉴详情', async (page) => {
    await page.evaluate(() => window.openApp('collection'));
    await settleScreen(page);
    await page.evaluate(() => { const c = document.querySelector('#collection-screen [data-coll], .coll-card'); if(c) c.click(); });
  }],
  ['旁白选择弹窗', async (page) => {
    await page.evaluate(() => window.showNarratorChoice({
      prompt: '如果今晚只能问他一个问题，你会问什么——关于三年前那个下雨的下午，所有人都默契地不再提起。',
      options: [
        { text: '问他为什么那条消息一直没有回，那三天他到底在哪里' },
        { text: '什么都不问，就把手放在他手上，等他自己开口' },
        { text: '问他是不是一开始就知道，只是选择瞒着你' },
      ],
    }));
  }],
  ['语音抽屉', async (page) => {
    // 抽屉由 openVmDetail 打开，但那是闭包内函数、没暴露。走真实路径：电话 → 语音 tab → 点一条留言。
    await page.evaluate(async () => {
      const e = window.__neonTest.engine;
      e.state.voicemails = [{ id: 'vm_probe', from: 'shenyan', day: 12, time: '21:40', text: '录给你的第三通留言，还是没说完', heard: false }];
      e.emit('stateChange', e.state);
      await new Promise(r => setTimeout(r, 200));
      window.openApp('phone');
    });
    await settleScreen(page);
    await page.evaluate(() => { const t = document.querySelector('[data-phone-tab="voicemail"]'); if(t) t.click(); });
    await settleScreen(page);
    await page.evaluate(() => { const b = document.querySelector('#voicemail-list [data-vm-open]'); if(b) b.click(); });
  }],
];

async function bootDeep(page){
  await page.goto('/?debug=1');
  await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine, null, { timeout: 20000 });
  await page.evaluate(() => { try { localStorage.clear(); } catch (_) {} });
  await page.click('#lock-screen');
  await page.addStyleTag({ content: '#toast, #notif-stack, .egg-notif { visibility: hidden !important; }' });
  await page.evaluate(async () => {
    const sleep = ms => new Promise(r => setTimeout(r, ms));
    const e = window.__neonTest.engine, S = window.STORY;
    e.state.day = 12; e.state.minute = 20 * 60;
    e.state.affection = { shenyan: 16, luci: 16, jiangyu: 16 };
    e.state.coins = 9999;
    e.state.collected = Object.keys(S.collectibles || {});
    e.state.photos = Object.keys(S.photos || {}).map(id => ({ id, ...S.photos[id], unlocked: true }));
    e.state.achievements = Object.fromEntries(Object.keys(S.achievements).map(k => [k, 1]));
    e.state.flags = { ...(e.state.flags || {}), group_created_group_neon: true, voicemail_unlocked: true };
    await window.I18N.setLang('zh-CN');
    e.emit('stateChange', e.state);
    await sleep(400);
    e.state.appsUnlocked = Object.fromEntries([...document.querySelectorAll('[data-app]')].map(el => [el.dataset.app, true]));
    e.emit('stateChange', e.state);
    await sleep(200);
  });
}

test('只读审计：二级界面与浮层的低对比文字清单', async ({ page }) => {
  test.setTimeout(600000);
  const all = [];
  for(const [name, open] of DEEP_SCENES){
    await bootDeep(page);
    try { await open(page); } catch (e) { console.log(`[audit-deep] ${name}｜打开失败：${String(e).slice(0, 80)}`); continue; }
    await settleScreen(page);
    const m = await measure(page);
    for(const r of m) all.push({ scene: name, ...r });
  }
  const bad = all.filter(r => r.ratio < r.need - 0.05).sort((a, b) => a.ratio - b.ratio);
  const byScene = {};
  for(const r of all){ byScene[r.scene] = byScene[r.scene] || { n: 0, bad: 0 }; byScene[r.scene].n++; if(r.ratio < r.need - 0.05) byScene[r.scene].bad++; }
  console.log(`[audit-deep] 扫描 ${DEEP_SCENES.length} 个二级界面，取样 ${all.length} 处，不达标 ${bad.length} 处`);
  for(const r of bad.slice(0, 40)){
    console.log(`[audit-deep] ${r.scene}｜${r.fs}px「${r.text}」${r.ratio.toFixed(2)} < ${r.need}｜fg=${r.fg.slice(0, 3).map(Math.round)} bg=${r.bg.map(Math.round)}｜.${r.cls}`);
  }
  console.log('[audit-deep] 逐场景：' + JSON.stringify(byScene));
  expect(all.length, '取样过少，检查场景是否都没打开').toBeGreaterThan(50);
});
