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
const STRICT = has('--strict');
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
const scan = (page, scope, min) => page.evaluate((args) => {
  const { scopeName, min: minSide } = args;
  for (const n of document.querySelectorAll('.notif')) n.remove();
  const half = minSide / 2 - 1;   // 内缩 1px，保证采样点落在 44×44 方框内
  const list = [...document.querySelectorAll('button:not([disabled]), [data-action]:not([disabled]), [data-back]')];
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
      if (hit && (hit === el || el.contains(hit) || hit.contains(el))) ok += 1;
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
}, { scopeName: scope, min });

async function main() {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: VIEWPORT });
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(String(e)));

  await boot(page);
  const zoomMode = await applyZoom(page);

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
    await browser.close();
    if (!caught) process.exit(1);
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

  await browser.close();

  const vpLabel = `${VIEWPORT.width}x${VIEWPORT.height}` + (ZOOM > 100 ? `@${ZOOM}%` : '');
  log(`触摸目标巡检 | ${vpLabel} | 最小边长 ${MIN} | 放大方式 ${zoomMode} | 应用 ${apps.length} | 检查控件 ${checked}`);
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
