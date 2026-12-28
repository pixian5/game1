// 触摸目标尺寸巡检（v0.9.250）
//
// 背景：命中巡检（tools/hit-test-scan.mjs）只判「控件中心点会不会点到别的东西」，
// 不判「这个控件本身够不够大」。320 宽 + 200% 字号档实测出三处低于 44×44 的可点目标：
//   返回 ‹(35×56)、朋友圈发帖 ✎(37×51)、全部已读(118×37)。
// 44×44 是 iOS HIG / WCAG 2.5.5 给出的触摸下限，低于它手指容易点偏。
//
// 判定方式：getBoundingClientRect() 拿不到伪元素撑开的热区，所以这里
// **不量盒子**，而是围绕控件中心在 44×44 方框的四角 + 中心共 5 点做 elementFromPoint 采样：
// 5 点全部命中该控件（或其子孙、或其自身伪元素 → 返回宿主元素）才算热区够大。
// 这样「用 ::after 把热区补到 44×44、视觉尺寸不变」的做法能被正确识别，
// 单纯把按钮画大但被邻元素盖住一半的做法则会被判出来。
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
const STRICT = has('--strict');   // 尺寸/命中任一不足即非零退出（总闸用）
// v0.9.255：严格执行口径——只有「点到元素自身或其子孙」才算命中，**默认开启**。
// 旧口径额外放行「点到包含该元素的祖先（父容器）」，会掩盖「被大片背景包住的小控件」：
// 存档页 31 高的按钮、语音抽屉 29x34 的关闭键、维护横幅 50x19 的外链，全都是这么被判绿的。
// 需要复现旧行为时用 `--loose-hit`（只在排查历史差异时用，不要接进总闸）。
const STRICT_HIT = !has('--loose-hit');
const SELFTEST = has('--selftest');
const MIN = Number(val('--min', '44'));
const ZOOM = (() => {
  const z = Number(val('--zoom', '100'));
  if (!Number.isFinite(z) || z < 100 || z > 300) throw new Error('--zoom 只接受 100~300');
  return z;
})();
const VIEWPORT = (() => {
  const raw = val('--viewport', '320x568');
  const m = /^(\d+)x(\d+)$/.exec(raw);
  if (!m) throw new Error(`--viewport 格式应为 宽x高，收到 ${raw}`);
  return { width: Number(m[1]), height: Number(m[2]) };
})();

function log(line) {
  console.log(line);
}

/** 按 ZOOM 放大字号；与 tools/hit-test-scan.mjs 的 applyZoom 同源（幂等，可反复调用） */
async function applyZoom(page) {
  if (ZOOM <= 100) return 'off';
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
    if (after >= before * (pct / 100) * 0.95) return 'text-size-adjust';
    document.documentElement.style.textSizeAdjust = '';
    document.documentElement.style.webkitTextSizeAdjust = '';
    for (const el of document.querySelectorAll('[data-hs-zoom]')) {
      el.style.fontSize = '';
      delete el.dataset.hsZoom;
    }
    const items = [];
    for (const el of document.body.querySelectorAll('*')) {
      const size = parseFloat(getComputedStyle(el).fontSize);
      if (Number.isFinite(size) && size > 0) items.push([el, size]);
    }
    for (const [el, size] of items) { el.style.fontSize = (size * pct / 100) + 'px'; el.dataset.hsZoom = '1'; }
    return 'inline-doubling';
  }, ZOOM);
}

/** 开一把能开所有 App 的存档（day12 + appsUnlocked 全开），再进首页 */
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

/**
 * 在当前屏上测每个可见控件的热区是否够大。
 * 通知横幅（.notif）会自己淡出并压到 2px 高，且 JS 5 秒后自行 remove —— 它不是常驻控件，
 * 先清掉，避免把动画中间态当成缺陷。
 */
const scan = (page, scope, min, rootSelector = null) => page.evaluate((args) => {
  const { scopeName, min: minSide, rootSelector: rootSel, strictHit } = args;
  for (const n of document.querySelectorAll('.notif')) n.remove();
  const half = minSide / 2 - 1;   // 内缩 1px，保证采样点落在 44×44 方框内
  const root = rootSel ? document.querySelector(rootSel) : document;
  if (!root) return { checked: 0, small: [] };
  const list = [...root.querySelectorAll('button:not([disabled]), a[href]:not([disabled]), [data-action]:not([disabled]), [data-back]')];
  const small = [];
  let checked = 0;
  for (const el of list) {
    const st = getComputedStyle(el);
    // 可滚动容器（首页在 320×568@200% 下要滚两屏）里靠下的控件，不滚就直接量会被
    // 底部 sticky dock 压住、误判成「热区不足」。这里滚到视口中间再量：
    // 能滚到中间 = 可达，量的就是它真正暴露出来的那 44×44 区域。
    if (el.scrollIntoView) el.scrollIntoView({ block: 'center', inline: 'center' });
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) continue;
    // 可见性判据用 getClientRects().length，不要用 offsetParent === null：
    // position:fixed 的元素 offsetParent 恒为 null，会把通知条/浮层里所有 fixed 控件漏掉
    // （0.9.250 自检第一版就是这么漏掉注入的负例的）。
    if (st.display === 'none' || st.visibility === 'hidden' || el.getClientRects().length === 0) continue;
    if (Number(st.opacity) < 0.1) continue;            // 正在淡出的元素不算常驻控件
    if (st.pointerEvents === 'none') continue;          // 自己不接收点击（如装饰层）
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;
    if (cx < minSide / 2 || cy < minSide / 2) continue;                     // 贴边控件按屏内可点面积算，跳过
    if (cx > innerWidth - minSide / 2 || cy > innerHeight - minSide / 2) continue;
    checked += 1;
    // 4 角 + 中心：任意一点命中别的控件，说明这个方向的 44×44 区域不属于它
    const pts = [[cx, cy], [cx - half, cy - half], [cx + half, cy - half], [cx - half, cy + half], [cx + half, cy + half]];
    let ok = 0;
    const blockers = [];
    for (const [x, y] of pts) {
      const hit = document.elementFromPoint(x, y);
      // 严格口径：只认「点到元素自身或其子孙」；宽松口径额外放行「点到祖先（父容器）」
      const own = hit && (hit === el || el.contains(hit));
      const viaAncestor = hit && !own && hit.contains(el);
      if (own || (!strictHit && viaAncestor)) ok += 1;
      else if (hit) blockers.push(`${hit.tagName.toLowerCase()}.${String(hit.className || '').split(' ')[0]}`);
    }
    if (ok === pts.length) continue;
    const centerHit = document.elementFromPoint(cx, cy);
    small.push({
      scope: scopeName,
      label: (el.textContent || el.getAttribute('aria-label') || el.dataset.action || el.id || '?')
        .trim().replace(/\s+/g, ' ').slice(0, 26),
      box: `${Math.round(r.width)}x${Math.round(r.height)}`,
      hits: `${ok}/${pts.length}`,
      at: `(${Math.round(cx)},${Math.round(cy)})`,
      center: centerHit ? `${centerHit.tagName.toLowerCase()}.${String(centerHit.className || '').split(' ')[0]}` : 'null',
      self: `${el.tagName.toLowerCase()}.${String(el.className || '').split(' ')[0]}`,
      blockers: [...new Set(blockers)].slice(0, 2).join(','),
    });
  }
  return { checked, small };
}, { scopeName: scope, min, rootSelector, strictHit: STRICT_HIT });

/** 浮层专用：只在 rootSelector 内量，且**不滚动**（浮层固定定位，scrollIntoView 无意义） */
async function scanIn(page, scope, min, rootSelector) {
  return page.evaluate((args) => {
    const { scopeName, min: minSide, rootSelector: rootSel, strictHit } = args;
    for (const n of document.querySelectorAll('.notif')) n.remove();
    const root = rootSel ? document.querySelector(rootSel) : document;
    if (!root) return { checked: 0, small: [] };
    const half = minSide / 2 - 1;
    const list = [...root.querySelectorAll('button:not([disabled]), a[href]:not([disabled]), [data-action]:not([disabled]), [data-back]')];
    const small = [];
    let checked = 0;
    for (const el of list) {
      const st = getComputedStyle(el);
      // 与首层 scan() 一致：先滚到视口中间再量，避免内层可滚容器里靠下的按钮被漏掉
      if (el.scrollIntoView) el.scrollIntoView({ block: 'center', inline: 'center' });
      let r = el.getBoundingClientRect();
      // 整屏浮层（如结局图鉴）内容比视口长，200% 字号下底部按钮会被推出视口。
      // 不滚就量等于没测，这里先滚到视口中间再取矩形；固定定位的小浮层本来就在视口内，不会触发滚动。
      if (r.height > 0 && (r.bottom < 0 || r.top > innerHeight)) {
        el.scrollIntoView({ block: 'center' });
        r = el.getBoundingClientRect();
      }
      if (r.width <= 0 || r.height <= 0) continue;
      if (st.display === 'none' || st.visibility === 'hidden' || el.getClientRects().length === 0) continue;
      if (Number(st.opacity) < 0.1) continue;
      if (st.pointerEvents === 'none') continue;
      const cx = r.left + r.width / 2;
      const cy = r.top + r.height / 2;
      if (cx < minSide / 2 || cy < minSide / 2) continue;
      if (cx > innerWidth - minSide / 2 || cy > innerHeight - minSide / 2) continue;
      checked += 1;
      const pts = [[cx, cy], [cx - half, cy - half], [cx + half, cy - half], [cx - half, cy + half], [cx + half, cy + half]];
      let ok = 0;
      const blockers = [];
      for (const [x, y] of pts) {
        const hit = document.elementFromPoint(x, y);
        // 严格口径：只认「点到元素自身或其子孙」；宽松口径额外放行「点到祖先（父容器）」
      const own = hit && (hit === el || el.contains(hit));
      const viaAncestor = hit && !own && hit.contains(el);
      if (own || (!strictHit && viaAncestor)) ok += 1;
        else if (hit) blockers.push(`${hit.tagName.toLowerCase()}.${String(hit.className || '').split(' ')[0]}`);
      }
      if (ok === pts.length) continue;
      small.push({
        scope: scopeName,
        label: (el.textContent || el.getAttribute('aria-label') || el.dataset.action || el.id || '?')
          .trim().replace(/\s+/g, ' ').slice(0, 26),
        box: `${Math.round(r.width)}x${Math.round(r.height)}`,
        hits: `${ok}/${pts.length}`,
        at: `(${Math.round(cx)},${Math.round(cy)})`,
        center: (() => { const h = document.elementFromPoint(cx, cy); return h ? `${h.tagName.toLowerCase()}.${String(h.className || '').split(' ')[0]}` : 'null'; })(),
        self: `${el.tagName.toLowerCase()}.${String(el.className || '').split(' ')[0]}`,
        blockers: [...new Set(blockers)].slice(0, 2).join(','),
      });
    }
    return { checked, total: list.length, small };
  }, { scopeName: scope, min, rootSelector, strictHit: STRICT_HIT });
}

async function main() {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: VIEWPORT });
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(String(e)));

  await boot(page);
  const zoomMode = await applyZoom(page);

  /**
   * v0.9.256：浮层「装不装得下」检查。
   * 触摸巡检此前只判「控件热区够不够大」，不判「这层整体有没有越出手机框、里面有没有按钮被裁掉」。
   * 0.9.243 修的 `.vm-sheet-close` 跑到屏外、以及 200% 字号下「底部按钮看不见」都属于这一类，
   * 当时只能靠人眼看截图发现。这里把它变成机械判据：
   *   ① 层容器矩形越出视口（底/顶/右）→ 算缺陷：越出部分玩家看不见也点不到；
   *   ② 层内按钮整体落在层可视裁剪区之外、且**没有任何祖先滚动容器**能把它带回来 → 内容永久不可达。
   * 有祖先可滚时不报：那是「内容比屏幕长、滑一下就到」的设计，不算缺陷（本层实测就靠这条区分）。
   */
  const fitCheck = (selector) => page.evaluate((sel) => {
    const root = document.querySelector(sel);
    if (!root) return null;
    const r = root.getBoundingClientRect();
    const vh = innerHeight, vw = innerWidth;
    const out = {
      box: `${Math.round(r.width)}x${Math.round(r.height)}`,
      below: Math.max(0, Math.round(r.bottom - vh)),
      above: Math.max(0, Math.round(-r.top)),
      right: Math.max(0, Math.round(r.right - vw)),
      clipped: [],
      scrolls: [],
    };
    for (const el of [root, ...root.querySelectorAll('*')]) {
      const st = getComputedStyle(el);
      if (!/auto|scroll/.test(st.overflowY)) continue;
      const over = el.scrollHeight - el.clientHeight;
      if (over < 4) continue;
      out.scrolls.push(`${el.tagName.toLowerCase()}.${String(el.className || '').split(' ')[0]}+${over}`);
    }
    const clipTop = Math.max(r.top, 0), clipBottom = Math.min(r.bottom, vh);
    for (const el of root.querySelectorAll('button:not([disabled]), a[href], [data-action], [data-back]')) {
      const st = getComputedStyle(el);
      if (st.display === 'none' || st.visibility === 'hidden' || el.getClientRects().length === 0) continue;
      const br = el.getBoundingClientRect();
      if (br.width <= 0 || br.height <= 0) continue;
      if (!(br.top > clipBottom + 1 || br.bottom < clipTop - 1)) continue;
      let reachable = false;
      for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
        const ps = getComputedStyle(p);
        if (/auto|scroll/.test(ps.overflowY) && p.scrollHeight - p.clientHeight > 4) { reachable = true; break; }
      }
      if (reachable) continue;
      out.clipped.push({
        label: (el.textContent || el.getAttribute('aria-label') || el.dataset.action || el.id || '?')
          .trim().replace(/\s+/g, ' ').slice(0, 20),
        why: br.top > clipBottom ? '在层下方' : '在层上方',
      });
    }
    return out;
  }, selector);


  // 负例自检：注入一个明显小于 MIN 的按钮，工具必须把它抓出来。
  // 注意故意**不加** ::after 热区——这里要验的正是「盒子小 = 热区小」这条链路没断。
  if (SELFTEST) {
    await page.evaluate((min) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = 'X';
      btn.style.cssText = `position:fixed;left:40px;top:${Math.round(innerHeight / 2)}px;` +
        `width:${Math.round(min * 0.45)}px;height:${Math.round(min * 0.45)}px;z-index:9999;`;
      btn.id = 'touch-selftest-small';
      document.body.appendChild(btn);
    }, MIN);
    await page.waitForTimeout(80);
    const r = await scan(page, 'selftest', MIN);
    const caught = r.small.some((it) => it.label === 'X');
    console.log(caught
      ? `✓ 负例自检通过：注入的 ${Math.round(MIN * 0.45)}×${Math.round(MIN * 0.45)} 按钮被抓出（判定口径有效）`
      : `✗ 负例自检失败：注入的小按钮没被抓出，这一档的结果不可信`);
    await page.evaluate(() => document.getElementById('touch-selftest-small')?.remove());

    // 负例自检 2（v0.9.256）：注入一个底部越出视口 120px、且内含一枚被裁按钮的浮层，
    // 验证「层装不装得下」这条判据没断。只验尺寸判据不会顺带发现这一类（按钮本身够大也不行）。
    await page.evaluate(() => {
      const box = document.createElement('div');
      box.id = 'touch-selftest-overflow';
      box.style.cssText = `position:fixed;left:0;top:0;width:100vw;height:${innerHeight + 120}px;` +
        'background:#123;z-index:9998;overflow:hidden;';
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = 'OUT';
      btn.style.cssText = 'position:absolute;left:20px;bottom:10px;width:120px;height:60px;';
      box.appendChild(btn);
      document.body.appendChild(box);
    });
    await page.waitForTimeout(80);
    const fit = await fitCheck('#touch-selftest-overflow');
    const fitCaught = !!fit && fit.below >= 100 && fit.clipped.length === 1;
    console.log(fitCaught
      ? `✓ 负例自检 2 通过：越界 ${fit.below}px + 被裁按钮 ${fit.clipped.length} 个被抓出（浮层装载判据有效）`
      : `✗ 负例自检 2 失败：越界浮层没被抓出（below=${fit && fit.below} clipped=${fit && fit.clipped.length}）`);
    await page.evaluate(() => document.getElementById('touch-selftest-overflow')?.remove());

    await browser.close();
    if (!caught || !fitCaught) process.exit(1);
    return;
  }

  const found = [];
  let checked = 0;
  // 切屏动画 `.screen.active{animation:screenIn .35s}` 带 scale(1.03)，
  // 动画期间 getBoundingClientRect 与真实渲染位置有偏差，采样点会算错、误报成「被邻居挡住」。
  // 每次都等动画收干净再量。
  const take = async (scope) => {
    await page.waitForTimeout(450);
    const r = await scan(page, scope, MIN);
    checked += r.checked;
    found.push(...r.small);
  };

  await take('home');
  const apps = await page.evaluate(() => [...document.querySelectorAll('[data-app]')].map((el) => el.dataset.app));
  for (const app of apps) {
    await page.evaluate(async (id) => {
      window.openApp(id);
      await new Promise((r) => setTimeout(r, 260));
    }, app);
    await applyZoom(page);
    await take(`app:${app}`);
    await page.evaluate(async () => {
      if (typeof window.goHome === 'function') window.goHome();
      await new Promise((r) => setTimeout(r, 140));
    });
  }

  /* ===== 浮层内控件（v0.9.252）=====
   * 此前只量「首页 + 36 个 App 首层」。照片大图、赠礼弹窗、阻塞式决策弹窗、语音信箱抽屉、
   * 结局/统计卡的展开态里都有各自的关闭/返回/选项按钮，从没量过尺寸。
   * 这里复用 hit-test-scan 已验证过的那套开启序列（同一批页面接口，不重新发明），
   * 每开一个浮层就单独量一次。
   * 注意：**只量尺寸、不判遮挡**——遮挡由 hit-test-scan 负责；这里把通知横幅先清掉，
   * 否则会拿「通知压住浮层」当成「按钮太小」误报。 */
  const scopeCounts = [];
  // 浮层打开瞬间会有 screenIn / 淡入动画，动画期间 getBoundingClientRect 与真实渲染位置不一致，
  // 采样会整片落到 body（假红）。这里等所有运行中的动画结束，最多 1 秒，再补一帧。
  const settle = async () => {
    await page.waitForTimeout(120);
    await page.evaluate(() => new Promise((resolve) => {
      const running = (document.getAnimations ? document.getAnimations() : [])
        .filter((a) => a.playState === 'running');
      if (!running.length) return resolve();
      Promise.race([
        Promise.all(running.map((a) => a.finished.catch(() => {}))),
        new Promise((r) => setTimeout(r, 1000)),
      ]).then(() => resolve());
    }));
    await page.waitForTimeout(60);
  };
  // 层顺序自检：浮层叠加时，若上层没关掉，下层量到的全是「被盖住」的假红。
  // 这里在测量前确认该层中心点确实命中了它自己，否则显式报一条失败并写明被谁盖住。
  const topLayer = (selector) => page.evaluate((sel) => {
    const root = document.querySelector(sel);
    if (!root) return { ok: false, reason: '找不到容器' };
    const rect = root.getBoundingClientRect();
    const el = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
    if (!el) return { ok: false, reason: '中心点无任何元素' };
    const desc = `${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''}.${String(el.className || '').split(' ')[0]}`;
    return root.contains(el) ? { ok: true } : { ok: false, reason: desc };
  }, selector);

  // v0.9.255：层与层之间用「重新加载页面 + 重新 boot」隔离。
  // 之前靠上一层的关闭按钮退出，实测 photo-view（z=185）点完关闭按钮后并非真的消失，
  // 后面 5 层全部变成「中心=body」的假红；决策弹窗/语音抽屉这类阻塞层也很难用一次点击收干净。
  // 一层一个干净页面，状态确定、互不干扰，代价只是每层多一次本地加载（约 2 秒）。
  const reloadAndBoot = async () => {
    await boot(page);
    await page.waitForTimeout(150);
  };

  const overlay = async (scope, selector, setup) => {
    await reloadAndBoot();
    if (typeof setup === 'string' || typeof setup === 'function') {
      await page.evaluate(setup);
    }
    await settle();
    await applyZoom(page);
    const top = await topLayer(selector);
    if (!top.ok) {
      found.push({ scope, label: `（该层不在最前，被 ${top.reason} 盖住）`, box: '-', hits: '0/0', at: '-', center: '-', self: '-', blockers: '' });
      scopeCounts.push(`${scope}=被遮挡`);
      return;
    }
    const r = await scanIn(page, scope, MIN, selector);
    const fit = await fitCheck(selector);   // v0.9.256：层装不装得下
    checked += r.checked;
    found.push(...r.small);
    // 0 个控件要分两种情况：容器里压根没有可点元素 = 入口/选择器失效（假绿，必须报）；
    // 容器里有元素但被媒体查询藏起来（如 +360 宽时 .card-toggle 整组 display:none）= 设计如此，记 skipped。
    const hiddenByResponsive = r.checked === 0 && r.total > 0;
    const scrollNote = fit && fit.scrolls.length ? `（层内可滚 ${fit.scrolls.join(',')}）` : '';
    scopeCounts.push(`${scope}=${r.checked}${hiddenByResponsive ? `（${r.total} 个控件被响应式隐藏）` : ''}${scrollNote}`);
    if (r.checked === 0 && r.total === 0) found.push({ scope, label: '（该浮层没扫到任何控件，入口或选择器失效）', box: '-', hits: '0/0', at: '-', center: '-', self: '-', blockers: '' });
    if (fit && (fit.below || fit.above || fit.right || fit.clipped.length)) {
      const parts = [];
      if (fit.below) parts.push(`底越界+${fit.below}px`);
      if (fit.above) parts.push(`顶越界-${fit.above}px`);
      if (fit.right) parts.push(`右越界+${fit.right}px`);
      if (fit.clipped.length) parts.push(`被裁按钮 ${fit.clipped.length}：${fit.clipped.map((c) => `${c.label}${c.why}`).join('/')}`);
      found.push({ scope, label: `（浮层装不下：${parts.join('，')}）`, box: fit.box, hits: '层越界', at: '-', center: '-', self: 'overlay-fit', blockers: '' });
    }
  };

  // ===== 浮层序列：每层都从干净页面开始，测完直接抛弃这个页面状态 =====
  // 照片大图：一个人看图的场景，只有关闭/左右切换几个按钮
  await overlay('photoView', '#photo-view', async () => {
    const e = window.__neonTest.engine;
    e.state.photos = Object.keys(e.story.photos).map((id) => ({ id, ...e.story.photos[id], unlocked: true }));
    if (typeof renderAlbum === 'function') renderAlbum();
    window.openApp('album');
    await new Promise((r) => setTimeout(r, 300));
    const first = document.querySelector('#album-grid [data-photo]');
    if (first) viewPhoto(first.dataset.photo);
  });

  // 赠礼弹窗：整屏浮层，含数量加减与「送出」按钮
  await overlay('modal:gift-send', '#gift-send-modal', async () => {
    const id = Object.keys(STORY.shop.items)[0];
    if (id && typeof openGiftSendModal === 'function') openGiftSendModal(id);
  });

  // 阻塞式决策弹窗：三条选项 + 关闭，玩家必须点中才能继续
  await overlay('modal:narrator', '#narrator-choice-modal', () => {
    showNarratorChoice({ prompt: '触摸巡检用决策弹窗', options: [{ text: '选项一' }, { text: '选项二' }, { text: '选项三' }] });
  });

  // 语音信箱抽屉：整屏 sheet，关闭键曾在 200% 字号下跑到屏外（v0.9.243 修过）
  await overlay('vm-sheet', '#vm-overlay', async () => {
    const e = window.__neonTest.engine;
    if (typeof e.addVoicemail === 'function') e.addVoicemail('shenyan', '（语音信箱 8"）：触摸巡检用留言。', '', null);
    openApp('phone');
    await new Promise((r) => setTimeout(r, 250));
    const tab = document.querySelector('[data-phone-tab="voicemail"]');
    if (tab) tab.click();
    await new Promise((r) => setTimeout(r, 250));
    const btn = document.querySelector('#voicemail-list .vm-open-btn');
    if (btn) btn.click();
  });

  // 结局图鉴展开态：17 个「查看详情」胶囊只有解锁后才生成
  await overlay('endings-expanded', '#endings-content', async () => {
    const e = window.__neonTest.engine;
    const ids = Object.keys(e.story.endingGallery || {});
    if (!ids.length || typeof renderEndings !== 'function') return;
    e.state.endingGallerySeen = Object.fromEntries(ids.map((id) => [id, true]));
    e.state.endingGalleryMeta = Object.fromEntries(ids.map((id) => [id, { unlockedAt: new Date().toISOString(), routeId: 'shenyan' }]));
    e.state.endingGalleryCounts = Object.fromEntries(ids.map((id) => [id, 1]));
    renderEndings();
    if (typeof showScreen === 'function') showScreen('endings');
    await new Promise((r) => setTimeout(r, 350));
    [...document.querySelectorAll('#endings-content .card-toggle')].forEach((b) => b.click());
  });

  // 统计页展开态：同一套 setupCompactCards()，四张维度卡的查看详情
  await overlay('stats-expanded', '#stats-content', async () => {
    if (typeof renderStats !== 'function' || typeof showScreen !== 'function') return;
    const e = window.__neonTest.engine;
    e.state.appsUnlocked = Object.assign({}, e.state.appsUnlocked, { stats: true });
    renderStats();
    showScreen('stats');
    await new Promise((r) => setTimeout(r, 300));
    [...document.querySelectorAll('#stats-content .card-toggle')].forEach((b) => b.click());
  });

  // 云端维护横幅：免费箱冷却时玩家必经的顶部浮层。
  // 直接改 DOM 显示（不 mock /api/health），要量的是 CSS 尺寸，与横幅因何出现无关。
  await overlay('maintenance-notice', '#maintenance-notice', async () => {
    const box = document.getElementById('maintenance-notice');
    if (!box) return;
    box.hidden = false;
    const text = document.getElementById('maintenance-text');
    if (text) text.textContent = '云端维护中，本地存档仍可玩';
    const count = document.getElementById('maintenance-countdown');
    if (count) { count.hidden = false; count.textContent = '05:00'; }
    await new Promise((r) => setTimeout(r, 100));
  });

  /* ===== v0.9.296：二级/剧情屏补扫 =====
   * 此前只量首页 + App 首层 + 7 个浮层。发动态、结局/真相/来电、档案编辑、约会、
   * 梦魇、梦境、偶遇、闪回这些独立屏里的小按钮从未被量过，320×568@200% 实测出
   * 发表(32 高)、配图 emoji(36×36)、底色圆钮(30×30)、称谓钮(37 高)、真相收口(41 高)
   * 五处热区不足。这里按既有 overlay 流程逐屏补扫，每层独立干净页面。 */
  // 发动态浮层：取消 / 发表 / 三枚配图 emoji
  await overlay('post-moment', '#post-moment-screen', () => { showScreen('postMoment'); });
  // 真相结局屏：「合上这页」收口钮
  await overlay('truth-ending', '#truth-ending-screen', () => { showScreen('truthEnding'); });
  // 结局屏：再过一天 / 重新开始 / 二周目
  await overlay('ending', '#ending-screen', () => { showScreen('ending'); });
  // 来电屏：挂断 / 接听
  await overlay('incoming-call', '#incoming-call', () => { showScreen('incomingCall'); });
  // 主角档案编辑弹窗：底色 ×8 / 称谓 ×3 / 问卷选项 / 保存取消
  await overlay('player-edit', '#player-edit-screen', () => { openPlayerEdit(); });
  // 约会场景屏：先离开 / 完成约会
  await overlay('date-scene', '#date-scene-screen', () => {
    const e = window.__neonTest.engine;
    const cid = Object.keys(e.story.dateScenes || {})[0];
    const sc = e.story.dateScenes[cid] && e.story.dateScenes[cid][0];
    if (sc) openDateScene(sc.id);
  });
  // 梦魇屏：梦魇选项
  await overlay('nightmare', '#nightmare-screen', () => {
    const e = window.__neonTest.engine;
    const nm = Object.values(e.story.nightmares || {})[0];
    if (nm) openNightmareScreen(nm);
  });
  // 梦境屏：梦境选项
  await overlay('dream', '#dream-screen', () => {
    const e = window.__neonTest.engine;
    const id = Object.keys(e.story.dreams || {})[0];
    if (id) openDreamScreen(id, e.story.dreams[id]);
  });
  // 偶遇屏：选项 + 右上关闭
  await overlay('encounter', '#encounter-screen', () => {
    showEncounter({ title: '触摸巡检偶遇', desc: '探针描述', choice: { options: [{ text: '选项一' }, { text: '选项二' }] } });
  });
  // 闪回屏：前传选项
  await overlay('flashback', '#flashback-screen', () => {
    const e = window.__neonTest.engine;
    const id = Object.keys(e.story.flashbacks || {})[0];
    if (id) showFlashback(id, e.story.flashbacks[id]);
  });

  /* ===== v0.9.297：单聊 / 群聊屏补扫 =====
   * 此前 messages / groups 只量到列表首层；进会话后的 `.chat-opt` 选项、自由输入「发送」钮、
   * 群聊选项都没进过扫描。这里挂 pendingChoice 后进会话，量选项栏与发送钮。 */
  // 单聊屏：三条选项 + 返回 + 新消息胶囊
  await overlay('chat-solo', '#chat-screen', async () => {
    const e = window.__neonTest.engine;
    const conv = e.state.conversations['susu'];
    conv.pendingChoice = { prompt: '触摸巡检单聊选项', options: [{ text: '选项一' }, { text: '选项二' }, { text: '选项三' }] };
    e.state.appsUnlocked = Object.assign({}, e.state.appsUnlocked, { messages: true });
    openApp('messages');
    await new Promise((r) => setTimeout(r, 400));
    const row = document.querySelector('[data-conv="susu"]');
    if (row) row.click();
    await new Promise((r) => setTimeout(r, 900));
  });

  // 单聊屏·自由输入（v0.9.298 修复输入栏未解锁后可达）：输入框 + 发送钮 + 返回 + 新消息胶囊
  await overlay('chat-solo-free', '#chat-screen', async () => {
    const e = window.__neonTest.engine;
    const conv = e.state.conversations['susu'];
    conv.pendingChoice = {
      prompt: '触摸巡检自由输入',
      options: [{ text: '选项一' }],
      freeInput: { placeholder: '输入你想说的话…', keywords: [], defaultEffect: {} },
    };
    e.state.appsUnlocked = Object.assign({}, e.state.appsUnlocked, { messages: true });
    openApp('messages');
    await new Promise((r) => setTimeout(r, 400));
    const row = document.querySelector('[data-conv="susu"]');
    if (row) row.click();
    await new Promise((r) => setTimeout(r, 900));
  });

  // 群聊屏：群选项 + 返回 + 新消息胶囊
  await overlay('group-chat', '#group-chat-screen', async () => {
    const e = window.__neonTest.engine;
    let g = e.state.groups['group_neon'];
    if (!g) {
      e.state.groups['group_neon'] = {
        name: '闺蜜群', members: ['苏苏', '江屿', '沈砚之'],
        messages: [{ from: 'susu', text: '测试群消息', time: e.getTime().time, day: e.state.day, ts: Date.now() }],
        unread: 0, typing: false, finished: false,
      };
      g = e.state.groups['group_neon'];
    }
    g.pendingChoice = { prompt: '触摸巡检群聊选项', options: [{ text: '选项一' }, { text: '选项二' }, { text: '选项三' }] };
    e.state.flags = Object.assign({}, e.state.flags, { group_created_group_neon: 1 });
    openApp('groups');
    await new Promise((r) => setTimeout(r, 400));
    const row = document.querySelector('[data-group]');
    if (row) row.click();
    await new Promise((r) => setTimeout(r, 900));
  });

  await browser.close();

  const vpLabel = `${VIEWPORT.width}x${VIEWPORT.height}` + (ZOOM > 100 ? `@${ZOOM}%` : '');
  log(`触摸目标巡检 | ${vpLabel} | 最小边长 ${MIN} | 放大方式 ${zoomMode} | 应用 ${apps.length} | 检查控件 ${checked}`);
  if (scopeCounts.length) log(`  浮层覆盖：${scopeCounts.join(' / ')}`);
  if (!found.length) {
    log(`✓ 全部控件热区 ≥ ${MIN}×${MIN}`);
  } else {
    log(`✗ 热区不足的控件 ${found.length} 个：`);
    for (const f of found) log(`   ${f.box.padEnd(9)} 命中 ${f.hits}  ${f.scope.padEnd(20)} "${f.label}" [${f.self} @${f.at} 中心=${f.center}]${f.blockers ? `  被 ${f.blockers} 挡住` : ''}`);
  }
  if (pageErrors.length) log(`页面错误 ${pageErrors.length}: ${pageErrors.slice(0, 2).join(' | ')}`);

  const failed = found.length > 0 || pageErrors.length > 0;
  if (STRICT && failed) process.exit(1);
}

await main();
