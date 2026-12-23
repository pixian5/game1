#!/usr/bin/env node
/* ===== 点击命中巡检（hit-test-scan）=====
 * 目的：把「控件看得见、但点下去落在别人身上」这类层级遮挡缺陷变成可重复执行的巡检。
 * 缘起（v0.9.219）：照片大图开着时来一条消息通知，`.notif-stack`(z-index 180) 盖在 `.overlay-screen`(150) 之上，
 * 右上角「关闭」点不动——功能测试抓不到（探针脚本与产品代码单看都没错），全靠 `elementFromPoint` 才现形。
 *
 * 做法：逐个应用首层，对每个「真的看得见」的控件做命中测试：
 *   取控件中心点 → document.elementFromPoint → 最上层元素必须是控件自身或其子/祖先节点；
 *   落在别的元素上即记为候选，候选要连同「挡住它的元素」一起报出来，便于直接定位层级矛盾。
 *
 * 不算缺陷（登记在 ALLOW 里，或按规则直接忽略）：
 *   - 通知横幅 / toast / 里程碑通知盖在普通界面之上：这是设计（横幅本身可点、几秒后淡出）；
 *   - 控件自身就在通知横幅里（横幅被模态盖住时点不到是应有行为，由 0.9.219 的用例单测覆盖）；
 *   - 控件不可见（`display:none` / 零尺寸 / `visibility:hidden`）；
 *   - v0.9.221 起顺带扫三类浮层：照片大图（含叠通知）、赠礼弹窗、阻塞式决策弹窗（含叠通知）。
 *   - v0.9.222 起再补语音信箱详情抽屉（`#vm-overlay .vm-sheet`，`.vm-overlay` 是 185 层，和照片大图同级），
 *     并叠一条通知复查——它和 0.9.219 的事故是同一类层级风险。
 *   - v0.9.226 起再补结局图鉴的「展开详情」态：图鉴要 17 个结局都解锁才有 17 个「查看详情」按钮，
 *     数据现造，展开后再扫——这是唯一一处在应用首层之外才长出来的卡片按钮。
 *   - v0.9.223 起支持一次跑多档视口（`--viewport 390x844 --viewport 320x480`），总闸跑 390×844 与 320×480 两档：
 *     小屏是抽屉/弹层最容易压住底部按钮的地方，逐档独立做覆盖自检。
 *
 * 用法：
 *   node test_server.js &                        # 先起本地服务（默认 4187）
 *   node tools/hit-test-scan.mjs                 # 中文、默认 390×844
 *   node tools/hit-test-scan.mjs --lang en-US
 *   node tools/hit-test-scan.mjs --strict        # 出现未登记候选时退出码 1（总闸用这个）
 *   node tools/hit-test-scan.mjs --base http://127.0.0.1:4199   # 扫 dist 生产形态
 *   node tools/hit-test-scan.mjs --viewport 390x844 --viewport 320x480   # 多档视口
 *   node tools/hit-test-scan.mjs --selftest      # 自检：给首屏首个按钮盖一层遮挡，必须被抓到
 * 退出码：0 正常；1 --strict 下有未登记候选 / 覆盖失效 / 参数或环境错误。
 */
'use strict';
import pw from 'playwright';

const { chromium } = pw;

const argv = process.argv.slice(2);
const has = (f) => argv.includes(f);
const val = (f, d) => {
  const i = argv.indexOf(f);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : d;
};

const BASE = val('--base', process.env.HIT_SCAN_BASE || 'http://127.0.0.1:4187');
const LANG = val('--lang', 'zh-CN');
const STRICT = has('--strict');
const SELFTEST = has('--selftest');
/* v0.9.249：字号档。小屏 + 系统 200% 字号是最容易「按钮被邻居挡住点击」的真实场景
 * （放大后按钮高度翻倍、底栏挤在一起），而此前这档从未被命中测试覆盖。
 * `--zoom 200` 时先尝试 text-size-adjust（iOS/部分 Chromium 生效），不支持就逐元素翻倍。
 * 逐元素翻倍**必须可重复调用**：切屏后新渲染的 DOM 不带内联放大，只在 boot 后调一次等于没测。 */
const ZOOM = (() => {
  const raw = Number(val('--zoom', '100'));   // v0.9.250 修：默认值曾误写成 '1'，不带 --zoom 时第 12 步直接判失败
  if(!Number.isFinite(raw) || raw < 100 || raw > 300){
    process.stdout.write(`HIT SCAN | FAIL | --zoom 应为 100~300 的百分数（例如 200），收到「${val('--zoom', '100')}」\n`);
    process.exit(1);
  }
  return raw;
})();

// 视口：--viewport 可重复出现，也允许逗号分隔（390x844,320x480）；默认只是 390×844
const VIEWPORTS = (() => {
  const raw = [];
  argv.forEach((a, i) => { if (a === '--viewport' && argv[i + 1]) raw.push(argv[i + 1]); });
  const list = (raw.length ? raw : ['390x844'])
    .flatMap((s) => String(s).split(','))
    .map((s) => String(s).trim())
    .filter(Boolean)
    .map((s) => {
      const m = /^(\d+)x(\d+)$/.exec(s);
      if (!m) {
        process.stdout.write(`HIT SCAN | FAIL | --viewport 格式应为 宽x高（例如 320x480），收到「${s}」\n`);
        process.exit(1);
      }
      return { width: Number(m[1]), height: Number(m[2]) };
    });
  return list;
})();

// 设计上就该浮在最上层的容器：它们盖住普通界面不算遮挡缺陷
const OVERLAY_SELECTORS = ['#notif-stack', '#toast', '#milestone-notif-stack', '.ach-notif', '.egg-notif'];

// 人工确认过「点了确实有反应 / 遮挡属设计」的候选：前缀匹配，[应用, 控件文案, 原因]
const ALLOW = [
  // 目前没有已知项；出现新候选请先人工确认再登记，别默默加白名单
];

function log(line) {
  process.stdout.write(`${line}\n`);
}

const vpLabel = (vp) => `${vp.width}x${vp.height}` + (ZOOM > 100 ? `@${ZOOM}%` : '');

/** 按 ZOOM 放大页面字号；幂等，可在每次切屏/开浮层后重复调用 */
async function applyZoom(page){
  if(ZOOM <= 100) return 'off';
  return await page.evaluate((pct) => {
    const probe = document.createElement('div');
    probe.style.cssText = 'position:absolute;left:-9999px;font-size:16px;';
    probe.textContent = 'x';
    document.body.appendChild(probe);
    const before = parseFloat(getComputedStyle(probe).fontSize);
    document.documentElement.style.textSizeAdjust = pct + '%';
    document.documentElement.style.webkitTextSizeAdjust = pct + '%';
    const after = parseFloat(getComputedStyle(probe).fontSize);
    probe.remove();
    if(after >= before * (pct / 100) * 0.95) return 'text-size-adjust';   // 浏览器自己放大
    document.documentElement.style.textSizeAdjust = '';
    document.documentElement.style.webkitTextSizeAdjust = '';
    // 先撤上一轮内联覆盖再按原生字号重新放大，否则叠加成 4×
    for(const el of document.querySelectorAll('[data-hs-zoom]')){
      el.style.fontSize = '';
      delete el.dataset.hsZoom;
    }
    const items = [];
    for(const el of document.body.querySelectorAll('*')){
      const size = parseFloat(getComputedStyle(el).fontSize);
      if(Number.isFinite(size) && size > 0) items.push([el, size]);
    }
    for(const [el, size] of items){ el.style.fontSize = (size * pct / 100) + 'px'; el.dataset.hsZoom = '1'; }
    return 'inline-doubling';
  }, ZOOM);
}

/** 档位生效证明：200% 档下量一次首页可见文本的字号，必须大于 1.6 倍基准，否则这一档等于没测 */
async function assertZoomApplied(page){
  if(ZOOM <= 100) return true;
  return await page.evaluate((pct) => {
    const el = [...document.querySelectorAll('.screen.active span, .screen.active div')]
      .find((n) => n.childElementCount === 0 && (n.textContent || '').trim().length > 0 && n.getBoundingClientRect().width > 0);
    if(!el) return false;
    const size = parseFloat(getComputedStyle(el).fontSize);
    return Number.isFinite(size) && size >= 20 * (pct / 100) * 0.8;   // 基准按 20px 估，留 20% 余量
  }, ZOOM);
}

async function boot(page) {
  await page.goto(`${BASE}/?debug=1&lang=${LANG}`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine, null, { timeout: 30000 });
  await page.evaluate(() => { try { localStorage.clear(); } catch (_) {} });
  await page.click('#lock-screen');
  await page.evaluate(async () => {
    const e = window.__neonTest.engine;
    e.state.day = 12;
    e.state.minute = 20 * 60;
    e.emit('stateChange', e.state);
    await new Promise((r) => setTimeout(r, 600));
    e.state.appsUnlocked = Object.fromEntries(
      [...document.querySelectorAll('[data-app]')].map((el) => [el.dataset.app, true])
    );
  });
}

// 在页面里做命中测试（一次 evaluate 扫完当前首层，避免逐控件往返）
// rootSelector 非空时只扫该容器内的控件（弹层场景），否则扫整页（普通应用首层）
const probe = (page, scope, rootSelector = null) => page.evaluate((args) => {
  const { scopeName, overlaySelectors, rootSelector } = args;
  const isOverlay = (el) => overlaySelectors.some((sel) => {
    const node = document.querySelector(sel);
    return node && (node === el || node.contains(el) || el.contains(node));
  });
  const root = rootSelector ? document.querySelector(rootSelector) : document;
  if (!root) return { count: -1, items: [] };
  const list = [...root.querySelectorAll('button:not([disabled]), [data-action]:not([disabled]), [data-back]')];
  const out = [];
  let count = 0;
  for (const el of list) {
    const st = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) continue;
    if (st.display === 'none' || st.visibility === 'hidden' || el.offsetParent === null) continue;
    const x = r.left + r.width / 2;
    const y = r.top + r.height / 2;
    if (x < 0 || y < 0 || x > innerWidth || y > innerHeight) continue; // 滚出屏幕的先不算
    count += 1;
    const hit = document.elementFromPoint(x, y);
    if (!hit) continue;
    if (hit === el || el.contains(hit) || hit.contains(el)) continue;
    if (isOverlay(el)) continue; // 控件自己在横幅/toast 里：它被模态盖住是应有行为
    // 横幅/toast 盖住**普通界面**属设计；盖住**模态浮层**（.overlay-screen / role=dialog）不属设计，
    // 正是 v0.9.219 的事故形态，必须报出来。
    const inModal = !!el.closest('.overlay-screen, [role="dialog"]');
    if (isOverlay(hit) && !inModal) continue;
    out.push({
      scope: scopeName,
      label: (el.textContent || el.getAttribute('aria-label') || el.dataset.action || el.id || '?').trim().replace(/\s+/g, ' ').slice(0, 28),
      covering: (String(hit.className || '') || hit.tagName).slice(0, 60),
      coveringText: (hit.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 28),
    });
  }
  return { count, items: out };
}, { scopeName: scope, overlaySelectors: OVERLAY_SELECTORS, rootSelector });

const allowed = (item) => ALLOW.some(([scope, label]) => item.scope === scope && item.label.startsWith(label));

// 覆盖自检：某个浮层一个控件都没扫到，说明入口失效/弹层没打开，不能当作「没问题」静默通过
// 注意 endings-expanded 只在窄屏存在：`.card-toggle`（「查看详情」）在宽屏是 `display:none`，
// 宽屏卡片直接铺开正文、不需要展开按钮（v0.9.226 实测 390×844 扫到 0 个，属设计）。下面按视口加这一项。
const MIN_EXPECT = { apps: 25, photoView: 1, 'photoView+notif': 1, 'modal:gift-send': 3, 'modal:narrator': 3, 'modal:narrator+notif': 3, 'vm-sheet': 2, 'vm-sheet+notif': 2 };

// 一档视口跑完整套扫描，返回该档的候选、覆盖计数与页面错误
async function scanViewport(browser, vp) {
  const page = await browser.newPage({ viewport: vp });
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(String(e)));
  const candidates = [];
  const counts = new Map();
  let zoomMode = 'off';

  await boot(page);
  zoomMode = await applyZoom(page);
  if(!(await assertZoomApplied(page))){
    pageErrors.push(`字号档 ${ZOOM}% 没有真正生效（mode=${zoomMode}），这一档的命中结果不可信`);
  }

  // v0.9.235：先把全部应用解锁再扫。
  // 旧实现在新档（day1）直接 openApp 遍历，而 APP_UNLOCK_RULES 里 map/profile/contacts/shop/tarot/mood/… 二十多个
  // 应用当天是锁着的——openApp 被拦住只弹 toast、不换屏，探针扫的还是上一屏，
  // 于是这些应用的按钮**从未被命中测试覆盖**，却因为「没报错」看着像全绿。
  await page.evaluate(() => {
    const e = window.__neonTest.engine;
    const ids = [...document.querySelectorAll('[data-app]')].map((el) => el.dataset.app);
    e.state.day = Math.max(e.state.day || 1, 6);   // 让 day 条件（map>=2 / shop>=3 / dates>=6）全部满足
    e.state.appsUnlocked = Object.fromEntries(ids.map((id) => [id, true]));
    if (typeof applyAppUnlocks === 'function') applyAppUnlocks();
  });
  const apps = await page.evaluate(() => [...document.querySelectorAll('[data-app]')].map((el) => el.dataset.app));
  // 逐应用核对「真的换屏了」：没换屏说明入口被拦（解锁规则/渲染失败），不能静默算通过。
  const scannedScreens = new Set();
  for (const app of apps) {
    await page.evaluate((id) => { window.openApp(id); }, app);
    await applyZoom(page);   // 内联翻倍模式：切屏后新渲染的 DOM 需要重新放大
    // 等控件数量稳定两拍：有的卡片要等一次异步渲染才长出按钮
    await page.waitForFunction(() => {
      const n = document.querySelectorAll('button:not([disabled]), [data-action]:not([disabled]), [data-back]').length;
      if (window.__hitLast === n) return true;
      window.__hitLast = n;
      return false;
    }, null, { timeout: 4000, polling: 120 }).catch(() => {});
    {
      const r = await probe(page, `app:${app}`);
      candidates.push(...r.items);
      const active = await page.evaluate(() => document.querySelector('.screen.active')?.id || '');
      if (active) scannedScreens.add(active);
    }
  }
  // 覆盖自检：解锁了 N 个应用，至少扫到 N-2 个不同屏幕（个别应用共用屏幕/纯 toast 入口，留 2 个余量）
  counts.set('apps', scannedScreens.size);

  // 照片大图（模态）单独测一遍：这正是 0.9.219 的事故场景
  await page.evaluate(() => {
    const e = window.__neonTest.engine;
    e.state.photos = Object.keys(e.story.photos).map((id) => ({ id, ...e.story.photos[id], unlocked: true }));
    renderAlbum();
    window.openApp('album');
  });
  await page.waitForTimeout(300);
  await page.evaluate(() => {
    const first = document.querySelector('#album-grid [data-photo]');
    if (first) viewPhoto(first.dataset.photo);
  });
  await page.waitForTimeout(300);
  await applyZoom(page);
  {
    const r = await probe(page, 'photoView');
    counts.set('photoView', r.count);
    candidates.push(...r.items);
  }
  // 再叠一条通知横幅测一遍：v0.9.219 的事故正是「大图开着时来通知，关闭按钮被横幅吃掉点击」
  await page.evaluate(() => showNotif('susu', '命中巡检用通知'));
  await page.waitForTimeout(250);
  {
    const r = await probe(page, 'photoView+notif');
    counts.set('photoView+notif', r.count);
    candidates.push(...r.items);
  }
  await page.evaluate(() => { const s = document.getElementById('notif-stack'); if (s) s.innerHTML = ''; });

  // 先关掉照片大图再测弹层：否则大图上的控件会被后开的弹层盖住，报成假候选
  await page.evaluate(() => { if (typeof showScreen === 'function') showScreen('album'); });
  await page.waitForTimeout(200);

  // 弹层：赠礼弹窗与阻塞式决策弹窗（都是 `position:absolute; inset:0` 的整屏浮层，最容易层级打架）
  // v0.9.221：赠礼弹窗此前从未被命中测试覆盖；决策弹窗还额外叠加一条通知，确认横幅不会压住选项
  await page.evaluate(() => {
    const id = Object.keys(STORY.shop.items)[0];
    if (id && typeof openGiftSendModal === 'function') openGiftSendModal(id);
  });
  await page.waitForTimeout(300);
  await applyZoom(page);
  {
    const r = await probe(page, 'modal:gift-send', '#gift-send-modal');
    counts.set('modal:gift-send', r.count);
    candidates.push(...r.items);
  }
  await page.evaluate(() => { const m = document.getElementById('gift-send-modal'); if (m) m.remove(); });

  await page.evaluate(() => {
    showNarratorChoice({ prompt: '命中巡检用决策弹窗', options: [{ text: '选项一' }, { text: '选项二' }, { text: '选项三' }] });
  });
  await page.waitForTimeout(300);
  await applyZoom(page);
  {
    const r = await probe(page, 'modal:narrator', '#narrator-choice-modal');
    counts.set('modal:narrator', r.count);
    candidates.push(...r.items);
  }
  await page.evaluate(() => showNotif('susu', '命中巡检用通知（弹层）'));
  await page.waitForTimeout(250);
  {
    const r = await probe(page, 'modal:narrator+notif', '#narrator-choice-modal');
    counts.set('modal:narrator+notif', r.count);
    candidates.push(...r.items);
  }
  await page.evaluate(() => {
    const s = document.getElementById('notif-stack'); if (s) s.innerHTML = '';
    const m = document.getElementById('narrator-choice-modal'); if (m) m.remove();
  });

  // v0.9.222：语音信箱详情抽屉（#vm-overlay，185 层）——列表项点开后是整屏浮层，和照片大图同级，
  // 同样会被通知横幅（180 层）盯上。数据现造一条，避免依赖存档。
  await page.evaluate(() => {
    const e = window.__neonTest.engine;
    if (typeof e.addVoicemail === 'function') e.addVoicemail('shenyan', '（语音信箱 8"）：命中巡检用留言。', '', null);
    openApp('phone');
  });
  await page.waitForTimeout(250);
  await page.evaluate(() => {
    const tab = document.querySelector('[data-phone-tab="voicemail"]');
    if (tab) tab.click();
  });
  await page.waitForTimeout(250);
  await page.evaluate(() => {
    const btn = document.querySelector('#voicemail-list .vm-open-btn');
    if (btn) btn.click();
  });
  await page.waitForTimeout(350);
  await applyZoom(page);
  {
    const r = await probe(page, 'vm-sheet', '#vm-overlay');
    counts.set('vm-sheet', r.count);
    candidates.push(...r.items);
  }
  await page.evaluate(() => showNotif('susu', '命中巡检用通知（语音信箱）'));
  await page.waitForTimeout(250);
  {
    const r = await probe(page, 'vm-sheet+notif', '#vm-overlay');
    counts.set('vm-sheet+notif', r.count);
    candidates.push(...r.items);
  }
  await page.evaluate(() => {
    const s = document.getElementById('notif-stack'); if (s) s.innerHTML = '';
    const ov = document.getElementById('vm-overlay'); if (ov) ov.classList.remove('open');
  });

  // v0.9.226：结局图鉴的「查看详情」展开态。
  // 图鉴首层在应用扫描里能扫到，但每个结局的「查看详情」按钮要在该结局**已解锁**后才生成，
  // 新档默认 0 个已解锁 → 那 17 个按钮从来没被命中测试覆盖过。这里先解锁全部结局，
  // 全部展开，再把第一张卡滚到视口中间，保证扫到的是真的看得见的按钮。
  const endingsReady = await page.evaluate(async () => {
    const e = window.__neonTest.engine;
    const ids = Object.keys(e.story.endingGallery || {});
    if (!ids.length || typeof renderEndings !== 'function') return 0;
    e.state.endingGallerySeen = Object.fromEntries(ids.map((id) => [id, true]));
    e.state.endingGalleryMeta = Object.fromEntries(ids.map((id) => [id, { unlockedAt: new Date().toISOString(), routeId: 'shenyan' }]));
    e.state.endingGalleryCounts = Object.fromEntries(ids.map((id) => [id, 1]));
    e.state.appsUnlocked = Object.fromEntries([...document.querySelectorAll('[data-app]')].map((el) => [el.dataset.app, true]));
    renderEndings();
    if (typeof showScreen === 'function') showScreen('endings');
    await new Promise((r) => setTimeout(r, 350));
    [...document.querySelectorAll('#endings-content .card-toggle')].forEach((b) => b.click());
    await new Promise((r) => setTimeout(r, 200));
    const content = document.getElementById('endings-content');
    const firstToggle = document.querySelector('#endings-content .card-toggle');
    if (content) content.scrollTop = 0;
    if (firstToggle && firstToggle.scrollIntoView) firstToggle.scrollIntoView({ block: 'center' });
    await new Promise((r) => setTimeout(r, 200));
    return document.querySelectorAll('#endings-content .card-toggle').length;
  });
  if (endingsReady) {
    const r = await probe(page, 'endings-expanded', '#endings-content');
    counts.set('endings-expanded', r.count);
    candidates.push(...r.items);
  }

  // v0.9.228：统计页（stats）的「查看详情」展开态。
  // 统计卡走的是同一套 setupCompactCards()：`.card-toggle` 只在窄屏显示，
  // 且要等 renderStats() 跑过才插入 → 此前同样零覆盖。这里现造一次统计渲染再全部展开。
  const statsReady = await page.evaluate(async () => {
    if (typeof renderStats !== 'function' || typeof showScreen !== 'function') return 0;
    const e = window.__neonTest.engine;
    e.state.appsUnlocked = Object.assign({}, e.state.appsUnlocked, { stats: true });
    renderStats();
    showScreen('stats');
    await new Promise((r) => setTimeout(r, 300));
    [...document.querySelectorAll('#stats-content .card-toggle')].forEach((b) => b.click());
    await new Promise((r) => setTimeout(r, 200));
    const content = document.getElementById('stats-content');
    if (content) content.scrollTop = 0;
    const firstToggle = document.querySelector('#stats-content .card-toggle');
    if (firstToggle && firstToggle.scrollIntoView) firstToggle.scrollIntoView({ block: 'center' });
    await new Promise((r) => setTimeout(r, 200));
    return document.querySelectorAll('#stats-content .card-toggle').length;
  });
  if (statsReady) {
    const r = await probe(page, 'stats-expanded', '#stats-content');
    counts.set('stats-expanded', r.count);
    candidates.push(...r.items);
  }

  await page.close();
  return { apps: apps.length, candidates, counts, pageErrors, zoomMode };
}

async function main() {
  const browser = await chromium.launch();

  if (SELFTEST) {
    const vp = VIEWPORTS[0];
    const page = await browser.newPage({ viewport: vp });
    await boot(page);
    // 自检：给首屏第一个可见按钮盖一层同尺寸的透明遮挡，命中测试必须报出来
    const covered = await page.evaluate(() => {
      const btn = [...document.querySelectorAll('#home-screen button, .home-dock button')]
        .find((b) => { const r = b.getBoundingClientRect(); return r.width > 0 && r.height > 0; });
      if (!btn) return null;
      const r = btn.getBoundingClientRect();
      const mask = document.createElement('div');
      mask.id = 'hit-selftest-mask';
      mask.className = 'hit-selftest-mask'; // 让探针回报里能一眼看出是自己注入的遮挡
      mask.style.cssText = `position:fixed;left:${r.left}px;top:${r.top}px;width:${r.width}px;height:${r.height}px;background:transparent;z-index:9999;`;
      document.body.appendChild(mask);
      return (btn.textContent || '?').trim().slice(0, 28);
    });
    if (!covered) {
      log('HIT SCAN SELFTEST | FAIL | 首屏没有可用按钮，自检无法进行');
      await browser.close();
      process.exit(1);
    }
    const { items: found } = await probe(page, 'selftest');
    if (has('--debug')) log(`  自检诊断：遮挡了「${covered}」，探针回报 ${found.length} 个候选：${JSON.stringify(found.slice(0, 3))}`);
    const norm = (t) => String(t).replace(/\s+/g, ' ').trim();
    const hit = found.find((f) => f.covering.includes('hit-selftest-mask') || norm(f.label) === norm(covered));
    await browser.close();
    if (hit) {
      log('HIT SCAN SELFTEST | 注入的遮挡已被抓出，判定口径有效');
      process.exit(0);
    }
    log('HIT SCAN SELFTEST | FAIL | 注入的遮挡没有被抓出，命中口径失效');
    process.exit(1);
  }

  let failed = false;
  for (const vp of VIEWPORTS) {
    const label = vpLabel(vp);
    const { apps, candidates, counts, pageErrors, zoomMode } = await scanViewport(browser, vp);

    const minExpect = { ...MIN_EXPECT };
    // 展开按钮只在 CSS 断点 ≤360px 才 display:inline-block（宽屏 .card-toggle{display:none}）
  if (vp.width <= 360) minExpect['endings-expanded'] = 2;
  if (vp.width <= 360) minExpect['stats-expanded'] = 2;
    const skipped = Object.entries(minExpect)
      .filter(([k, min]) => (counts.get(k) || 0) < min)
      .map(([k, min]) => `${k}(扫到 ${counts.get(k) || 0} < 期望 ${min})`);
    const unregistered = candidates.filter((c) => !allowed(c));

    log(`HIT SCAN | ${LANG} | ${label} | apps ${apps} | candidates ${candidates.length} | 未登记 ${unregistered.length} | pageErrors ${pageErrors.length}${ZOOM > 100 ? ` | 放大方式 ${zoomMode}` : ''}`);
    log(`  浮层覆盖：${[...counts.entries()].map(([k, v]) => `${k}=${v}`).join(' / ')}`);
    for (const c of candidates) log(`  · [${label}] ${c.scope} | ${c.label} ← 被 ${c.covering}（${c.coveringText}）挡住${allowed(c) ? ' (已登记)' : ''}`);
    for (const e of pageErrors.slice(0, 5)) log(`  pageError(${label}): ${e.slice(0, 160)}`);

    if (pageErrors.length) {
      log(`HIT SCAN | FAIL | ${label} 页面报错，命中结果不可信`);
      failed = true;
      continue;
    }
    if (skipped.length) {
      log(`HIT SCAN | FAIL | ${label} 浮层没扫到控件，覆盖失效：${skipped.join('、')}`);
      failed = true;
      continue;
    }
    if (STRICT && unregistered.length) {
      log(`HIT SCAN | FAIL | ${label} 存在未登记的遮挡候选`);
      failed = true;
    }
  }

  await browser.close();
  process.exit(failed ? 1 : 0);
}

main().catch((err) => {
  log(`HIT SCAN | FAIL | ${err && err.message ? err.message : err}`);
  process.exit(1);
});
