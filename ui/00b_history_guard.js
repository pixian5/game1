// 返回键 / 返回手势守护（v0.9.258）
//
// 缺陷：游戏是纯前端 PWA，此前**全项目没有任何 popstate / history 处理**。
// 手机上滑返回（iOS 边缘手势）或按 Android 返回键，浏览器直接执行真正的后退——
// 实测在 phone-app 里返回会跳到 /health.json，也就是离开游戏；浮层里返回同样直接离开。
// 玩家看到的是「按一下就退出去了」，而不是「关掉这层、回到上一屏」。
//
// 做法（最小侵入，不改 showScreen 的兜底逻辑）：
//   1) 进入非首页的屏时布防：pushState 压一个哨兵；
//   2) popstate 时逐层关闭：赠礼弹窗 → 语音抽屉 → 覆盖屏各自的取消/关闭按钮 → 当前屏的 [data-back] → 回首页；
//   3) 关掉一层后若还在 App/覆盖屏内就把哨兵补回（落地在首页/锁屏时不再补，避免幽灵历史条目）；
//   4) 在锁屏/首页时**不拦截**，玩家可以真的退出——不制造「返回陷阱」；
//   5) 阻塞式决策弹窗与阻塞场景（来电/闪回/梦境/带选项的梦魇）开着时，返回键完全无效。
// v0.9.312 起 Esc 键也走同一套出口（window.__neonHistoryGuard.escapeOne）。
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

  /* v0.9.310：阻塞式决策弹窗（旁白选择 #narrator-choice-modal / 路线选择 #route-choice-modal）打开期间，
   * 返回键必须完全无效。旧实现 backOne() 不认这两类弹窗，会去点弹窗底下那一屏的 [data-back]：
   *   - 实测在单聊屏弹旁白选择后连按返回：底下的屏 chat-screen → messages-app → home-screen 被逐层切走，
   *     弹窗却还盖着；玩家选完后被留在别的屏（甚至首页），而不是原来的对话。
   *   - 路线选择弹窗挂在首页（showScreen('home') 后挂 #phone），连按两次返回直接离开游戏。
   * 两者都违背「阻塞式剧情决策必须选完」的设计，所以这里先认出它们。 */
  const blockingDecisionOpen = () =>
    visible('#narrator-choice-modal') || visible('#route-choice-modal');

  /* v0.9.312：另外几类没有 [data-back] 的覆盖屏是「阻塞场景」，返回键同样必须完全无效：
   *   - 来电 #incoming-call（接听/挂断是剧情选择）；
   *   - 闪回 #flashback-screen（最后场景有选项要选）；
   *   - 梦境 #dream-screen（选项必答；引擎每秒兜底把梦境界面再弹出来）；
   *   - 梦魇 #nightmare-screen 且没有「醒来」按钮（有 resolve 选项必须选）。
   * 旧实现 backOne() 认不出它们：第一次返回没反应还把哨兵弄丢（armed=false），第二次返回直接退出游戏。 */
  const blockingSceneOpen = () => {
    const active = document.querySelector('.screen.active');
    if (!active) return false;
    const id = active.id;
    if (id === 'incoming-call' || id === 'flashback-screen' || id === 'dream-screen') return true;
    if (id === 'nightmare-screen') return !active.querySelector('[data-action="close-nightmare"]');
    return false;
  };

  /** 关掉一层界面；返回 true 表示确实关掉了一层 */
  function backOne() {
    if (blockingDecisionOpen() || blockingSceneOpen()) return false;   // v0.9.310/312：阻塞层不能被返回键绕过
    if (visible('#gift-send-modal') && clickIn('#gift-send-modal', '[data-action="cancel-gift"]')) return true;
    if (visible('#vm-overlay') && clickIn('#vm-overlay', '[data-vm-close]')) return true;
    const active = document.querySelector('.screen.active');
    if (active && active.id !== 'home-screen' && active.id !== 'lock-screen') {
      // v0.9.312：没有 [data-back] 的覆盖屏按各自「取消/关闭」按钮的语义退出（与玩家手点那个按钮完全等价）
      if (active.id === 'player-edit-screen') {
        const cancel = active.querySelector('[data-action="cancel-player-edit"]');
        if (cancel) { cancel.click(); return true; }
        return false;
      }
      if (active.id === 'date-scene-screen') {
        const close = active.querySelector('[data-action="close-date"]');
        if (close) { close.click(); return true; }
        return false;
      }
      if (active.id === 'encounter-screen') {
        const close = active.querySelector('[data-action="close-encounter"]');
        if (close) { close.click(); return true; }
        return false;
      }
      if (active.id === 'nightmare-screen') {
        const close = active.querySelector('[data-action="close-nightmare"]');
        if (close) { close.click(); return true; }
        return false;
      }
      // [data-back] 的取值就是目标屏名（home/messages/album...），点它等于页面原本的「返回」
      const back = active.querySelector('[data-back]');
      if (back) { back.click(); return true; }
      // v0.9.312：旧代码这里调用的 window.goHome 全项目从未定义（死代码），既没关掉这一层也没补哨兵。
      // 留给没有 [data-back] 的收尾屏（如结局屏 #ending-screen）：统一退回首页，与 Esc 键预期一致。
      if (typeof window.showScreen === 'function') { window.showScreen('home'); return true; }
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
    if (blockingDecisionOpen() || blockingSceneOpen()) {
      // v0.9.310/312：阻塞层开着时，返回键什么也不做——界面不动、弹窗/场景不关；
      // 同时把刚被这次返回消耗掉的哨兵补回去（armed 先清再布防），连按返回也留在游戏里直到处理完。
      armed = false;
      arm();
      return;
    }
    if (!active || active.id === 'lock-screen' || active.id === 'home-screen') {
      // 锁屏/首页交给浏览器，玩家能正常退出
      armed = false;
      return;
    }
    if (!backOne()) { armed = false; return; }
    // 关掉了一层：还在 App/覆盖屏内才补回哨兵（下一次返回继续关下一层）；
    // v0.9.312：落地在首页/锁屏时绝不能再 pushState——旧实现无条件补哨兵，会在首页留下一条幽灵历史，
    // 玩家回到首页后第一次按返回毫无反应、要按两次才退出。
    armed = false;
    sync();
  });

  // 屏切换没有统一事件，用 MutationObserver 盯 .screen.active 的 class 变化
  const obs = new MutationObserver(() => { try { sync(); } catch (_) {} });
  obs.observe(document.documentElement, { subtree: true, attributes: true, attributeFilter: ['class'] });

  /** v0.9.312：Esc 键出口，与返回键同一口径；返回 true 表示这次按键已被界面消费（含「阻塞层拒绝」） */
  function escapeOne() {
    if (blockingDecisionOpen() || blockingSceneOpen()) return true;   // 阻塞层：Esc 也不生效、不透传给底层屏
    return backOne();
  }

  // 暴露给用例做定向验证（不是产品 API）
  window.__neonHistoryGuard = { backOne, escapeOne, sync, isArmed: () => armed };
})();
