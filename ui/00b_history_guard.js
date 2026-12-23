// 返回键 / 返回手势守护（v0.9.258）
//
// 缺陷：游戏是纯前端 PWA，此前**全项目没有任何 popstate / history 处理**。
// 手机上滑返回（iOS 边缘手势）或按 Android 返回键，浏览器直接执行真正的后退——
// 实测在 phone-app 里返回会跳到 /health.json，也就是离开游戏；浮层里返回同样直接离开。
// 玩家看到的是「按一下就退出去了」，而不是「关掉这层、回到上一屏」。
//
// 做法（最小侵入，不改 showScreen 的兜底逻辑）：
//   1) 进入非首页的屏时布防：pushState 压一个哨兵；
//   2) popstate 时逐层关闭：赠礼弹窗 → 语音抽屉 → 当前屏的 [data-back] → 回首页；
//   3) 关掉一层后把哨兵补回，保证还能继续逐层退；
//   4) 在锁屏/首页时**不拦截**，玩家可以真的退出——不制造「返回陷阱」。
//
// 刻意不处理 #narrator-choice-modal：那是阻塞式剧情决策，玩家必须选，不能靠返回跳过。
(function () {
  const GUARD_STATE = { __neonHistoryGuard: 1 };
  let armed = false;

  const visible = (sel) => {
    const el = document.querySelector(sel);
    if (!el || el.hasAttribute('hidden')) return false;
    const st = getComputedStyle(el);
    if (st.display === 'none' || st.visibility === 'hidden') return false;
    // 注意：position:fixed 元素的 offsetParent 恒为 null，不能用它判可见（巡检里踩过）
    return el.getClientRects().length > 0;
  };

  const clickIn = (sel, btnSel) => {
    const btn = document.querySelector(`${sel} ${btnSel}`);
    if (!btn) return false;
    btn.click();
    return true;
  };

  /** 关掉一层界面；返回 true 表示确实关掉了一层 */
  function backOne() {
    if (visible('#gift-send-modal') && clickIn('#gift-send-modal', '[data-action="cancel-gift"]')) return true;
    if (visible('#vm-overlay') && clickIn('#vm-overlay', '[data-vm-close]')) return true;
    const active = document.querySelector('.screen.active');
    if (active && active.id !== 'home-screen' && active.id !== 'lock-screen') {
      // [data-back] 的取值就是目标屏名（home/messages/album...），点它等于页面原本的「返回」
      const back = active.querySelector('[data-back]');
      if (back) { back.click(); return true; }
      if (typeof window.goHome === 'function') { window.goHome(); return true; }
    }
    return false;
  }

  function arm() {
    if (armed) return;
    try {
      history.pushState(GUARD_STATE, '', location.href);
      armed = true;
    } catch (_) { armed = false; }
  }

  /** 跟着当前屏同步布防状态：进 App 就布防，回到首页/锁屏就解除 */
  function sync() {
    const active = document.querySelector('.screen.active');
    const id = active ? active.id : '';
    const inGame = !!id && id !== 'home-screen' && id !== 'lock-screen';
    if (inGame) arm();
    else armed = false;
  }

  window.addEventListener('popstate', () => {
    const active = document.querySelector('.screen.active');
    if (!active || active.id === 'lock-screen' || active.id === 'home-screen') {
      // 锁屏/首页交给浏览器，玩家能正常退出
      armed = false;
      return;
    }
    if (!backOne()) { armed = false; return; }
    // 关掉了一层，补回哨兵：下一次返回继续关下一层，而不是一次退出整站
    try { history.pushState(GUARD_STATE, '', location.href); armed = true; } catch (_) {}
    sync();
  });

  // 屏切换没有统一事件，用 MutationObserver 盯 .screen.active 的 class 变化
  const obs = new MutationObserver(() => { try { sync(); } catch (_) {} });
  obs.observe(document.documentElement, { subtree: true, attributes: true, attributeFilter: ['class'] });

  // 暴露给用例做定向验证（不是产品 API）
  window.__neonHistoryGuard = { backOne, sync, isArmed: () => armed };
})();
