// 滚到底末项可达巡检（v0.9.257）
//
// 背景：hit-test-scan 判「控件中心会不会点到别人」，但它在测量前会 `scrollIntoView({block:'center'})`；
// touch-target-scan 量尺寸与浮层装载。两者都**不会**回答「把这一屏滑到底，最后一条内容还在不在」。
// 一旦某屏底部加了常驻条（dock / mini player / 吸底操作栏），末项就可能被它盖住——
// 命中巡检反而因为先把元素滚到屏幕中间，把这个现象抹平了，判绿。
//
// 判据（只在 100% 字号下成立：200% 的 inline-doubling 是极端模拟，布局已非真实，量了没有意义）：
//   1) 滚动到底后，滚动内容区最后一个元素必须在视口内（bottom <= innerHeight + 1）；
//   2) 该元素底部 6px 处不得被 position:fixed / sticky 的常驻条盖住。
// 排除 sticky/fixed 祖先里的元素：固定头部的返回键 `‹` 本来就是常驻，不能当成"末项"。
import pw from 'playwright';

const { chromium } = pw;
const argv = process.argv.slice(2);
const has = (f) => argv.includes(f);
const val = (f, d) => {
  const i = argv.indexOf(f);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : d;
};

const BASE = val('--base', process.env.BOTTOM_SCAN_BASE || 'http://127.0.0.1:4187');
const STRICT = has('--strict');
const SELFTEST = has('--selftest');
const VIEWPORT = (() => {
  const m = /^(\d+)x(\d+)$/.exec(val('--viewport', '320x568'));
  if (!m) throw new Error('--viewport 格式应为 宽x高');
  return { width: Number(m[1]), height: Number(m[2]) };
})();

const log = (s) => console.log(s);

async function boot(page) {
  await page.goto(`${BASE}/?debug=1&lang=zh-CN`, { waitUntil: 'domcontentloaded' });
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
    // 列表类 App 没有数据就不可滚，等于没测：塞几条留言把语音列表撑长
    if (typeof e.addVoicemail === 'function') {
      for (let i = 0; i < 6; i++) e.addVoicemail('shenyan', `巡检留言 ${i}：长度接近真实留言，用来把列表撑出滚动。`, '', null);
    }
  });
  await page.waitForTimeout(300);
}

/** 滚到底并判断末项是否可达 */
const probe = () => page.evaluate(() => {
  // 通知横幅是临时浮层，压住内容不算缺陷（与触摸巡检同一口径）
  for (const n of document.querySelectorAll('.notif')) n.remove();
  const scr = document.querySelector('.screen.active');
  if (!scr) return { none: true };

  let scroller = scr.scrollHeight > scr.clientHeight + 2 ? scr : null;
  if (!scroller) {
    for (const el of scr.querySelectorAll('*')) {
      const st = getComputedStyle(el);
      if (/auto|scroll/.test(st.overflowY) && el.scrollHeight - el.clientHeight > 2) { scroller = el; break; }
    }
  }
  if (!scroller) return { screen: scr.id, scroll: 'none' };

  // 嵌套滚动：外层屏可滚时内部列表往往也能单独滚，只滚外层会把末项误判成不可达
  for (const el of [scr, ...scr.querySelectorAll('*')]) {
    if (el.scrollHeight - el.clientHeight > 2 && /auto|scroll/.test(getComputedStyle(el).overflowY)) {
      el.scrollTop = el.scrollHeight;
    }
  }

  const insideFixed = (el) => {
    for (let n = el; n && n !== document.body; n = n.parentElement) {
      const p = getComputedStyle(n).position;
      if (p === 'fixed' || p === 'sticky') return true;
    }
    return false;
  };

  const cands = [...scr.querySelectorAll('button, a[href], [data-action], p, span, li, div')].filter((el) => {
    const st = getComputedStyle(el);
    if (st.display === 'none' || st.visibility === 'hidden' || !el.getClientRects().length) return false;
    if (!(el.textContent || '').trim()) return false;
    const r = el.getBoundingClientRect();
    if (r.width <= 4 || r.height <= 4 || r.bottom <= 0 || r.top >= innerHeight) return false;
    return !insideFixed(el);
  });
  if (!cands.length) return { screen: scr.id, scroll: 'scrolled', last: null };

  cands.sort((a, b) => b.getBoundingClientRect().bottom - a.getBoundingClientRect().bottom);
  const last = cands[0];
  const r = last.getBoundingClientRect();
  // 采样点取末项底部内侧 6px：常驻条盖住末项时，盖的正是这里
  const x = r.left + r.width / 2;
  const y = Math.min(r.bottom - 6, innerHeight - 2);
  const hit = document.elementFromPoint(x, y);
  const own = !!hit && (hit === last || last.contains(hit) || hit.contains(last));
  let chain = '';
  if (hit && !own) {
    const parts = [];
    for (let n = hit; n && n !== document.body; n = n.parentElement) {
      const p = getComputedStyle(n).position;
      if (p === 'fixed' || p === 'sticky') parts.push(`${n.tagName.toLowerCase()}.${String(n.className || '').split(' ')[0]}(${p})`);
    }
    chain = parts.slice(0, 2).join('<');
  }
  return {
    screen: scr.id,
    scroller: String(scroller.className || scroller.id || 'self').split(' ')[0],
    lastText: (last.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 18),
    lastBottom: Math.round(r.bottom),
    vh: innerHeight,
    covered: !own,
    hit: hit ? `${hit.tagName.toLowerCase()}.${String(hit.className || '').split(' ')[0]}` : 'null',
    fixedChain: chain,
  };
});

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: VIEWPORT });
const pageErrors = [];
page.on('pageerror', (e) => pageErrors.push(String(e)));
await boot(page);

if (SELFTEST) {
  // 负例：内容 + 一条 80px 吸底常驻条，末项必然被盖。抓不到就说明判据失效。
  await page.evaluate(() => {
    const scr = document.createElement('div');
    scr.id = 'bottom-selftest';
    scr.className = 'screen active';
    scr.style.cssText = 'position:fixed;inset:0;z-index:9998;display:flex;flex-direction:column;overflow-y:auto;background:#111;';
    scr.innerHTML = '<div style="height:900px;color:#fff;padding:8px;">自检长内容自检长内容</div>' +
      '<button id="bottom-selftest-last" style="height:44px;margin:0 8px 8px;color:#fff;">最后一颗按钮</button>';
    const bar = document.createElement('div');
    bar.id = 'bottom-selftest-bar';
    bar.style.cssText = 'position:sticky;bottom:0;height:80px;background:#000;color:#fff;z-index:5;';
    bar.textContent = '吸底条';
    scr.appendChild(bar);
    document.body.appendChild(scr);
  });
  await page.waitForTimeout(120);
  const r = await probe();
  const caught = !!r && r.covered && /sticky|fixed/.test(r.fixedChain || '');
  log(caught
    ? `✓ 负例自检通过：吸底条盖住末项被抓出（命中 ${r.hit}，固定链 ${r.fixedChain}）`
    : `✗ 负例自检失败：吸底条没被抓出（covered=${r && r.covered} chain=${r && r.fixedChain}）`);
  await browser.close();
  process.exit(caught ? 0 : 1);   // 顶层模块不能 return，自检跑完直接退出
}

const apps = await page.evaluate(() => [...document.querySelectorAll('[data-app]')].map((el) => el.dataset.app));
const rows = [];
for (const app of ['home', ...apps]) {
  await page.evaluate((a) => {
    try {
      if (a === 'home') { if (typeof window.goHome === 'function') window.goHome(); }
      else window.openApp(a);
    } catch (_) {}
  }, app);
  await page.waitForTimeout(320);
  const r = await probe();
  // 屏没切过去（如群聊需先建群）不代表缺陷，记 skipped
  if (r.screen && app !== 'home' && !String(r.screen).includes(app)) { rows.push({ app, skipped: r.screen }); continue; }
  rows.push({ app, ...r });
}
await browser.close();

const vpLabel = `${VIEWPORT.width}x${VIEWPORT.height}`;
log(`滚到底末项可达巡检 | ${vpLabel} | 应用 ${apps.length} | 100% 字号`);
const bad = [];
for (const r of rows) {
  if (r.skipped) { log(`  · ${r.app.padEnd(12)} 跳过（停在 ${r.skipped}）`); continue; }
  if (r.none || r.scroll === 'none') { log(`  · ${r.app.padEnd(12)} ${r.none ? '无 active 屏' : '不可滚，无末项'} `); continue; }
  if (!r.lastText) { log(`  · ${r.app.padEnd(12)} 只滚不载内容`); continue; }
  const why = [];
  if (r.covered) why.push(`末项被 ${r.hit} 盖住${r.fixedChain ? `（固定链 ${r.fixedChain}）` : ''}`);
  if (r.lastBottom > r.vh + 1) why.push(`末项出视口 +${r.lastBottom - r.vh}px`);
  if (why.length) bad.push({ ...r, why });
}
if (pageErrors.length) log(`页面错误 ${pageErrors.length}: ${pageErrors.slice(0, 2).join(' | ')}`);
if (!bad.length && !pageErrors.length) log(`✓ 全部屏滚到底后末项完整可达（${rows.filter((r) => r.lastText).length} 屏有末项）`);
else {
  log(`✗ 末项不可达 ${bad.length} 处：`);
  for (const b of bad) log(`   ${b.screen.padEnd(16)} 「${b.lastText}」 bottom=${b.lastBottom}/${b.vh}  ${b.why.join('；')}`);
}
if (STRICT && (bad.length || pageErrors.length)) process.exit(1);
