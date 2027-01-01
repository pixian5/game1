/* ===== 霓虹心事 · UI：空窗期引导（v0.6.6 P0-1）=====
 * 问题：玩家回复完所有消息后游戏静默停摆——唯一推进时间的方式（出行）无任何提示，
 * 玩家不知道该做什么，误以为"没内容了"。
 * 方案：检测"无待办空窗"（消息全清 + 无待发 + 无挂起交互 + 非结局态）持续 ~8 秒后，
 * 弹出可点击的引导气泡（带 10 分钟冷却），点击直达出行页。
 */
  // ===== 空窗期引导 =====
  let idleHintEl = null;
  let idleHintTimer = null;
  let idleHintLastAt = 0;      // 上次展示时间（冷却 10 分钟）
  let idleWatchStart = null;   // 空窗开始时刻

  function dismissIdleHint(){
    if(idleHintEl){ idleHintEl.remove(); idleHintEl = null; }
  }

  function isIdleHintActionable(){
    // v0.9.319：气泡唯一出口是 openApp('map')，而地图第 2 天才上线（ui/24_app_unlock.js）。
    // 第 1 天（如 22:30 空窗）弹出只会被解锁拦截成「这个 App 还没上线」，变成点了没用的假引导；
    // 直接复用 App 解锁规则作为唯一判定，解锁 API 不在时退回 day>=2。
    const api = window.__neonAppUnlock;
    if(api && typeof api.compute === 'function'){
      try { return api.compute(engine.state).has('map'); } catch(_) {}
    }
    return engine.state.day >= 2;
  }

  function isIdleWindow(){
    const e = engine.state;
    if(e.ended) return false;
    if(!isIdleHintActionable()) return false;
    const hasUnread = Object.values(e.conversations).some(c => c.unread > 0);
    const hasPendingChoice = Object.values(e.conversations).some(c => c.pendingChoice);
    const hasPendingMsgs = (e.pendingMessages || []).length > 0;
    const hasPendingQueue = engine.getPendingInteractions?.().length > 0;
    // v0.7.3：忽略 activeDream（梦境屏是全屏覆盖层有强制选择，不会真正卡住玩家）
    const hasActiveNightmare = !!e.activeNightmare;
    return !hasUnread && !hasPendingChoice && !hasPendingMsgs && !hasPendingQueue && !hasActiveNightmare;
  }

  const IDLE_MESSAGES = [
    '消息都回完了。出门走走？霓城的街角，说不定有人等你 🚶',
    '现在的你很闲——去「出行」转转，时间会往前走 ✨',
    '手机安静下来了。出门一趟，也许会遇见谁 🌃',
  ];

  function showIdleHint(){
    if(!isIdleHintActionable()) return;
    if(idleHintEl || Date.now() - idleHintLastAt < 10 * 60 * 1000) return;
    idleHintLastAt = Date.now();
    dismissIdleHint();
    idleHintEl = document.createElement('div');
    idleHintEl.className = 'idle-hint';
    idleHintEl.setAttribute('role', 'button');
    idleHintEl.tabIndex = 0;
    idleHintEl.textContent = IDLE_MESSAGES[Math.floor(Math.random() * IDLE_MESSAGES.length)];
    idleHintEl.onclick = ()=>{
      dismissIdleHint();
      openApp('map');
    };
    idleHintEl.addEventListener('keydown', ev=>{ if(ev.key === 'Enter' || ev.key === ' ') idleHintEl.click(); });
    document.body.appendChild(idleHintEl);
    // 12 秒后自动消失
    setUiTimeout(dismissIdleHint, 12000);
  }

  // 每秒检查一次空窗状态；连续空窗 8 秒触发（避免通知间隙误触）
  function startIdleWatch(){
    if(idleHintTimer) return;
    idleHintTimer = setInterval(()=>{
      const screen = document.querySelector('.screen.active')?.id || '';
      // v0.9.318：只在主屏展示；进入其它屏立即收起并清空空窗计时，回到主屏后重新计 8 秒。
      if(screen !== 'home-screen'){
        if(idleHintEl) dismissIdleHint();
        idleWatchStart = null;
        return;
      }
      // 只在主屏/锁屏之外的轻打扰：主屏展示，其他 App 内不打扰（玩家正在探索）
      if(isIdleWindow()){
        if(!idleWatchStart) idleWatchStart = Date.now();
        else if(Date.now() - idleWatchStart > 8000 && (screen === 'home-screen')){
          showIdleHint();
          idleWatchStart = null;
        }
      } else {
        idleWatchStart = null;
        dismissIdleHint();
      }
    }, 1000);
  }
  // 游戏加载完成后启动观察（锁屏/结局态自动被 isIdleWindow/屏检测排除）
  startIdleWatch();
