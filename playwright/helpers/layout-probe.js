/* 布局体检的公共探针（v0.9.246）
 *
 * 背景：0.9.244 的纵向可达判定在 `layout-apps-200.spec.js` 与 `layout-second-level-200.spec.js`
 * 各抄了一份，0.9.244 改口径时就是因为两份不同步、自检那份忘了跟着改，白跑了一轮。
 * 这里把「可达性判定 / 最上层探测 / 遮挡过滤」收成唯一实现，两份 spec 都从这里取。
 *
 * 用法（在 page.goto 之前调用，之后每次导航都会自动注入）：
 *   const { installLayoutProbe } = require('./helpers/layout-probe');
 *   await installLayoutProbe(page);
 *   ... 在 page.evaluate 里用 window.__layoutProbe.reachable(el) 等
 */

/* 页面侧实现。全部用函数表达式写，注入后挂在 window.__layoutProbe 上。
 * 注意：这里是字符串（要原样塞进页面上下文），不要用模板里的 TS/模块语法。
 */
const PROBE_SOURCE = `(() => {
  if(window.__layoutProbe) return;

  /** 元素的可读标签：优先 id，其次 tag + 前两个类名 */
  const labelOf = el => (el.id ? '#' + el.id
    : el.tagName.toLowerCase() + (typeof el.className === 'string' && el.className
      ? '.' + el.className.trim().split(/\\s+/).slice(0, 2).join('.') : ''));

  /** 元素所属的「界面根」，用于判遮挡：不同根 = 被别的层盖住 */
  const rootOf = n => (n.closest && (n.closest('.screen, .overlay-screen, .vm-overlay, #home-screen, [id$="-screen"]') || document.getElementById('phone')));

  /**
   * 纵向可达性判定：把元素拨进视口后，它是否真的落在可见区域内。
   * 只拨动「用户真能滚」的祖先（overflow auto/scroll 且内容确实溢出）——
   * 不能用 scrollIntoView：它连 overflow:hidden 容器也能程序滚动，会把「玩家滚不到」判成可达。
   * 拨完还要与所有裁剪祖先的矩形求交：被 overflow:hidden 裁掉的控件，矩形照样落在视口里。
   */
  const reachable = el => {
    const vh = window.innerHeight;
    const chain = [];
    for(let p = el.parentElement; p && p !== document.body; p = p.parentElement) chain.push(p);
    const saved = chain.map(p => p.scrollTop);
    const sy = window.scrollY;

    for(const p of chain){
      const cs = getComputedStyle(p);
      if(!/(auto|scroll)/.test(cs.overflowY)) continue;
      if(p.scrollHeight <= p.clientHeight + 2) continue;
      const pr = p.getBoundingClientRect();
      const er = el.getBoundingClientRect();
      const delta = er.top < pr.top ? er.top - pr.top : (er.bottom > pr.bottom ? er.bottom - pr.bottom : 0);
      if(delta) p.scrollTop += delta;
    }

    const htmlCanScroll = document.documentElement.scrollHeight > vh + 2;
    const htmlOverflowY = getComputedStyle(document.documentElement).overflowY;
    if(htmlCanScroll && htmlOverflowY !== 'hidden'){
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

  /** 元素一开始就看不见 → 能否靠滚动看见？能看见返回 false（不该报），看不见返回 true（该报） */
  const flagged = el => {
    const vh = window.innerHeight;
    const r = el.getBoundingClientRect();
    if(r.bottom > 1 && r.top < vh - 1) return false;
    return !reachable(el);
  };

  /**
   * 当前最上层的界面层。只认 .overlay-screen.open 是不够的：
   * 决策弹窗是内联 z-index:160 的绝对定位块，送礼弹窗是半屏浮层（盖不满视口）。
   * 口径：可见且覆盖视口 60%×40% 以上、z-index >= 100 的元素里取最高的一层。
   */
  const frontLayer = () => {
    const vh = window.innerHeight, vw = window.innerWidth;
    const overlay = [...document.querySelectorAll('.overlay-screen.open')].pop() || null;
    const cands = [...document.querySelectorAll('#phone-frame *')].filter(el => {
      if(el === overlay) return true;
      const cs = getComputedStyle(el);
      const z = parseInt(cs.zIndex, 10);
      if(!(z >= 100)) return false;
      if(cs.display === 'none' || cs.visibility === 'hidden' || cs.opacity === '0') return false;
      const r = el.getBoundingClientRect();
      return r.width > vw * 0.6 && r.height > vh * 0.4;
    }).sort((a, b) => (parseInt(getComputedStyle(a).zIndex, 10) || 0) - (parseInt(getComputedStyle(b).zIndex, 10) || 0));
    return cands.length ? cands[cands.length - 1] : overlay;
  };

  /** 元素是否被「另一个界面根」盖住（控件的中心点命中别的根）。吸顶栏同屏同根，不算遮挡 */
  const occluded = el => {
    const vh = window.innerHeight;
    const r = el.getBoundingClientRect();
    const cx = Math.min(Math.max(r.left + r.width / 2, 0), window.innerWidth - 1);
    const cy = Math.min(Math.max(r.top + r.height / 2, 0), vh - 1);
    const hit = document.elementFromPoint(cx, cy);
    if(!hit || hit === el || el.contains(hit)) return false;
    const a = rootOf(el), b = rootOf(hit);
    return !!(a && b && a !== b);
  };

  window.__layoutProbe = { labelOf, rootOf, reachable, flagged, frontLayer, occluded };
})();`;

/** 在导航前调用一次：此后每次 page.goto 都会自动注入探针 */
async function installLayoutProbe(page){
  await page.addInitScript(PROBE_SOURCE);
}

module.exports = { PROBE_SOURCE, installLayoutProbe };
