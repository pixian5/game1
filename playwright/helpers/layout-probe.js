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

  /* 浮层类「层」：显式登记 + id 以 -modal 结尾。命中这些元素的祖先就停在这一层 */
  const LAYER_SEL = '.overlay-screen, .vm-overlay, .gift-send-modal, .notif-stack, #maintenance-notice, .time-adv, [id$="-modal"]';

  /** 最近的浮层祖先（没有就 null） */
  const layerAncestor = node => {
    for(let n = node; n && n !== document.body; n = n.parentElement){
      if(n.matches && n.matches(LAYER_SEL)) return n;
    }
    return null;
  };

  /** 命中元素所属的「层容器」：#phone 的直属子，或更近的浮层节点 */
  const containerOf = node => {
    const lay = layerAncestor(node);
    if(lay) return lay;
    let n = node, last = node;
    while(n && n !== document.body && n.id !== 'phone'){ last = n; n = n.parentElement; }
    return last;
  };

  /**
   * 当前真正盖在最上面的层（v0.9.247 改口径）。
   * 旧口径「z-index >= 100 且覆盖视口 60%×40%」是拍出来的数字：只要哪天新增一个 z-index 50、
   * 只盖下半屏的浮层，就会被漏判成「没有浮层」，随后把浮层背后的主屏控件算成屏外控件误报。
   * 新口径不看 z-index，直接问渲染结果：在视口里布 5×7 个采样点，各自 elementFromPoint，
   * 各自上溯到「层容器」，票数最多且覆盖足够多的那个就是最上层；若它就是当前全屏页面，返回 null。
   */
  const frontLayer = () => {
    const vw = window.innerWidth, vh = window.innerHeight;
    const tally = new Map();
    let total = 0;
    for(let iy = 1; iy <= 7; iy++){
      for(let ix = 1; ix <= 5; ix++){
        const hit = document.elementFromPoint(vw * ix / 6, vh * iy / 8);
        if(!hit) continue;
        total++;
        const c = containerOf(hit);
        if(c) tally.set(c, (tally.get(c) || 0) + 1);
      }
    }
    /* 候选层：不是全屏页面、不是窄横条、面积盖住视口 12% 以上。
     * 三条门槛各自防一种错：
     * ① 剔除 .screen：半屏浮层与页面票数并列（15:15）时，页面不能因为「先插入 + 严格大于」占住位置；
     * ② 高度 ≥ 60px：状态栏（约 44px）、通知堆叠单行（约 40px）能吃到整整一行采样点（5 票），
     *    一旦被当成「最上层」，扫描范围只剩顶部一条，整屏控件全部漏检（假绿）；
     * ③ 面积 ≥ 视口 12%：v0.9.247 原定 25%，会把 20vh 的底部小抽屉（20%×100% = 20%）挡在外面——
     *    20vh 抽屉在 568 高屏幕上只有 113px，是真实存在的形态（语音信箱抽屉、时间推进条同类），
     *    按 25% 判就会漏判成「没有浮层」，背后主屏控件随即被当成屏外控件误报。 */
    let best = null, bestN = 0;
    for(const [c, n] of tally){
      if(c.classList && c.classList.contains('screen')) continue;
      const r = c.getBoundingClientRect();
      if(r.height < 60) continue;
      if(r.width * r.height < vw * vh * 0.12) continue;
      if(n > bestN){ best = c; bestN = n; }
    }
    /* 票数只要 ≥ 4（约一整行采样点）：20vh 小抽屉在本机 568 高屏幕上只覆盖 iy=7 那一行（5 票），
     * 按「总数 20% = 7 票」的门槛会把它挡掉。防误报交给上面两道几何门槛（高度 ≥ 60px、面积 ≥ 12%），
     * 不再用票数比例——采样点是 5×7 的粗网格，比例阈值在小元素上等于随屏幕高度漂移。 */
    if(best && bestN >= 4) return best;
    // 兜底：显式打开且盖住视口 30% 以上的 overlay（采样被极端布局挤空时仍能认出）
    const ov = [...document.querySelectorAll('.overlay-screen.open')].filter(el => {
      const r = el.getBoundingClientRect();
      return r.width > vw * 0.3 && r.height > vh * 0.3;
    }).pop();
    return ov || null;
  };

  /* 元素是否被盖住。
   * 先看「有没有明确的前层」：有前层而元素不在前层里，直接算被盖住——
   * 决策弹窗这类内联 z-index:160 的绝对定位块匹配不到 rootOf 的界面根，
   * 只靠中心点命中判定会漏。给了 front 参数就复用调用方已经算好的前层，避免逐控件重算。 */
  const occluded = (el, front) => {
    const vh = window.innerHeight;
    const f = front === undefined ? frontLayer() : front;
    if(f && !f.contains(el)) return true;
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
