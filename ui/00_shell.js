/* ===== 霓虹心事 · UI：壳：引擎实例、屏幕表、屏幕切换、Toast、通知、时间显示、锁屏 =====
 * 本文件由 app.js 拆分而来（v0.1.7），代码逐字搬移；原 IIFE 顶层作用域改为全局脚本共享。
 */

/* ===== 霓虹心事 · 手机模拟应用入口 ===== */
  const engine = new PhoneEngine(window.STORY);
  // v0.9.61：debug.js 改为首帧后懒加载，先暴露引擎；debug.js onload 后由加载器补 attach。
  window.__neonEngine = engine;
  // v0.9.270：切后台的时间不算邀约响应窗口（详见 engine_content.js compensateHiddenTime）。
  // 只在前后台切换时补偿一次，不干预其他基于真实时间的判定（每日任务、动态等仍按真实时间走）。
  (function(){
    let hiddenAt = 0;
    document.addEventListener('visibilitychange', () => {
      if(document.visibilityState === 'hidden'){ hiddenAt = Date.now(); return; }
      if(!hiddenAt) return;
      const delta = Date.now() - hiddenAt;
      hiddenAt = 0;
      if(delta > 1000){
        try { engine.compensateHiddenTime(delta); } catch(_) {}
      }
    }, { passive: true });
  })();
  // v0.6.4：调试日志挂接（?debug=1 启用；默认零开销）
  if(typeof NeonDebug !== 'undefined') NeonDebug.attach(engine);  // v0.5.6（F2.1）：story 已 ESM 化，从 window 取
  const $ = id => document.getElementById(id);
  const screens = {
    lock:$('lock-screen'), home:$('home-screen'),
    messages:$('messages-app'), chat:$('chat-screen'),
    phone:$('phone-app'), incomingCall:$('incoming-call'),
    moments:$('moments-app'), postMoment:$('post-moment-screen'),
    album:$('album-app'), photoView:$('photo-view'),
    calendar:$('calendar-app'), music:$('music-app'),
    notes:$('notes-app'), profile:$('profile-app'),
    dream:$('dream-screen'), ending:$('ending-screen'),
    map:$('map-app'), encounter:$('encounter-screen'),
    groups:$('groups-app'), groupChat:$('group-chat-screen'),
    contacts:$('contacts-app'), charProfile:$('char-profile-screen'),
    flashback:$('flashback-screen'),
    shop:$('shop-app'), mood:$('mood-app'),
    tarot:$('tarot-app'), achievements:$('achievements-app'),
    collection:$('collection-app'), puzzles:$('puzzles-app'),
    puzzleDetail:$('puzzle-detail-screen'), calendar2:$('calendar2-app'),
    perspective:$('perspective-app'), pscene:$('perspective-scene-screen'),
    truthEnding:$('truth-ending-screen'),
    // v0.0.13 新玩法
    player:$('player-app'), playerEdit:$('player-edit-screen'),
    relations:$('relations-app'), tasks:$('tasks-app'),
    watch:$('watch-app'),
    // v0.0.15 新玩法
    affection:$('affection-app'), themes:$('themes-app'),
    endings:$('endings-app'), dates:$('dates-app'), stats:$('stats-app'),
    dateScene:$('date-scene-screen'),
    // v0.0.16 新玩法
    dreams:$('dreams-app'), hints:$('hints-app'),
    nightmare:$('nightmare-screen'),
    // v0.1.0 存档
    saves:$('saves-app'), settings:$('settings-app')
  };
  let currentConvId = null;
  let currentGroupId = null;
  let timeoutTimer = null;
  // v0.8.1: 限时回复按会话管理，切换会话只重建视图、不重置截止时间
  const chatTimeouts = new Map();
  function clearChatTimeout(convId){
    const item = chatTimeouts.get(convId);
    if(item){ window.clearTimeout(item.handle); chatTimeouts.delete(convId); }
  }
  function clearAllChatTimeouts(){
    chatTimeouts.forEach(item=>window.clearTimeout(item.handle));
    chatTimeouts.clear();
    if(timeoutTimer){ window.clearTimeout(timeoutTimer); timeoutTimer = null; }
  }
  let selectedMomentArt = '';
  const uiTimers = new Set();

  function setUiTimeout(fn, delay){
    const id = window.setTimeout(()=>{
      uiTimers.delete(id);
      fn();
    }, delay);
    uiTimers.add(id);
    return id;
  }
  /* ===== v0.9.169：阻塞式决策弹窗（旁白选择 / 路线选择）的模态无障碍控制器 =====
   * 修复前的问题：
   *   1) 旁白弹窗 #narrator-choice-modal 连 role="dialog" / aria-modal 都没有，提示语与弹窗无关联；
   *   2) 路线弹窗虽有 role="dialog" / aria-modal，但提示语没挂 aria-labelledby，读屏进入时不知道在问什么；
   *   3) 两个弹窗打开后焦点仍留在背后的页面上，按 Tab 会跑到被弹窗盖住、看不见的控件；
   *   4) 关闭后焦点掉回 body，键盘/读屏用户丢失当前位置。
   * 统一做法：role=dialog + aria-modal=true + aria-labelledby=提示语 id；
   * 打开时把 #phone 下其它直接子元素设为 inert（移出 Tab 顺序与可访问性树），焦点移到第一个选项；
   * Tab / Shift+Tab 在选项间循环；关闭时撤销 inert，并把焦点还给打开前的元素（若它仍在文档中）。
   * 弹窗必须经 closeDecisionModal() 关闭，不要直接 .remove()，否则背景 inert 与焦点恢复不会执行。
   */
  const decisionModalStates = new WeakMap();
  function openDecisionModal(modal, promptId, carryPrevFocus){
    if(!modal) return;
    // 连续弹出（旧弹窗被新弹窗替换）时沿用最早那次打开前的焦点，避免恢复目标落在已被移除的旧按钮上
    const prevFocus = carryPrevFocus || (document.activeElement && document.activeElement !== document.body ? document.activeElement : null);
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    if(promptId && modal.querySelector('#' + promptId)) modal.setAttribute('aria-labelledby', promptId);
    const inerted = [];
    if(modal.parentElement){
      for(const sib of modal.parentElement.children){
        if(sib === modal || sib.inert) continue;
        sib.inert = true;
        inerted.push(sib);
      }
    }
    // 弹窗内可聚焦控件（跳过隐藏元素）；目前只有选项按钮
    const focusables = ()=> [...modal.querySelectorAll('button:not([disabled]), [href], [tabindex]:not([tabindex="-1"])')]
      .filter(el => el.offsetParent !== null);
    const onKeydown = (e)=>{
      if(e.key !== 'Tab') return;
      const list = focusables();
      if(!list.length) return;
      const first = list[0], last = list[list.length - 1];
      const active = document.activeElement;
      if(e.shiftKey){
        if(active === first || !modal.contains(active)){ e.preventDefault(); last.focus(); }
      } else if(active === last || !modal.contains(active)){
        e.preventDefault(); first.focus();
      }
    };
    // 兜底：若焦点因浏览器默认行为逃到弹窗外（如点遮罩空白处后 Tab），拉回第一个选项
    const onFocusIn = (e)=>{
      if(!modal.isConnected || modal.contains(e.target)) return;
      const list = focusables();
      if(list.length) list[0].focus();
    };
    modal.addEventListener('keydown', onKeydown);
    document.addEventListener('focusin', onFocusIn);
    decisionModalStates.set(modal, { prevFocus, inerted, onFocusIn });
    const list = focusables();
    if(list.length) list[0].focus();
    // v0.9.327：阻塞式决策弹窗打开期间暂停来电未接倒计时（赠礼等非阻塞弹窗由 showScreen 收起，不受影响）
    if(typeof syncIncomingCallPause === 'function') syncIncomingCallPause();
  }
  function closeDecisionModal(modal, restoreFocus = true){
    if(!modal) return null;
    const st = decisionModalStates.get(modal);
    if(st){
      decisionModalStates.delete(modal);
      document.removeEventListener('focusin', st.onFocusIn);
      for(const sib of st.inerted) sib.inert = false;
    }
    if(modal.parentElement) modal.remove();
    if(restoreFocus && st && st.prevFocus && st.prevFocus.isConnected){
      try { st.prevFocus.focus(); } catch(_) {}
    }
    // v0.9.327：用微任务等连续弹出的下一个决策弹窗先挂上，再决定是否恢复来电倒计时
    if(typeof syncIncomingCallPause === 'function') Promise.resolve().then(syncIncomingCallPause);
    return st ? (st.prevFocus || null) : null;
  }
  function resetTransientUi(){
    uiTimers.forEach(id=>window.clearTimeout(id));
    uiTimers.clear();
    clearAllChatTimeouts();
    currentConvId = null;
    currentGroupId = null;
    currentEncounter = null;
    currentNightmare = null;
    // v0.9.327：清屏（读档/开新档）时丢弃阻塞弹窗期间暂停来电的 UI 记录，避免恢复旧局的来电计时
    if(typeof resetDecisionCallPause === 'function') resetDecisionCallPause();
    window._currentCall = null;
    if($('time-adv')) $('time-adv').hidden = true;
    // v0.9.169：决策弹窗改为经控制器关闭（撤销背景 inert + 移除焦点监听）；清屏场景不再恢复焦点
    const rcModal = document.getElementById('route-choice-modal');
    if(rcModal) closeDecisionModal(rcModal, false);
    const ncModal = document.getElementById('narrator-choice-modal');
    if(ncModal) closeDecisionModal(ncModal, false);
    // v0.7.3：清掉语音信箱详情抽屉（内部会停掉正在播放的留言）
    // v0.9.57：语音信箱 UI 已拆到 life chunk，首屏启动时可能尚未加载，必须做存在性判断。
    if(typeof closeVmDetail === 'function') closeVmDetail(false);
    // v0.9.174：重置场景时同步关闭主角档案编辑弹窗（不抢焦点）
    if(typeof closePlayerEditModal === 'function') closePlayerEditModal(false);
  }

  // ===== 屏幕切换 =====
  // v0.9.341：全局切屏代际。openApp 等依赖懒加载 chunk 的异步回调靠它判断加载期间画面是否已被来电/弹窗/其它切屏接管，
  // 避免过期的回调在 chunk 到达后强行 showScreen(app) 把正在响的来电屏盖掉。
  let screenNavEpoch = 0;
  // v0.9.183：记录每个屏最后聚焦的可交互元素，返回该屏时优先还原（如从 App 返回主屏 → 原 App 图标）
  const lastScreenFocus = new Map();
  // v0.9.183：普通切屏后把焦点移入新屏——已有屏内焦点钩子的场景（照片查看/聊天返回列表等）会被 activeScreen.contains 判定跳过
  function focusNewScreen(activeScreen){
    if(!activeScreen || activeScreen.id === 'lock-screen') return;
    const ae = document.activeElement;
    if(ae && ae !== document.body && activeScreen.contains(ae)) return;
    const saved = lastScreenFocus.get(activeScreen.id);
    if(saved && saved.isConnected && activeScreen.contains(saved) && saved.offsetParent !== null && !saved.disabled){
      try { saved.focus({ preventScroll: true }); } catch(_) {}
      if(activeScreen.contains(document.activeElement)) return;
    }
    // v0.9.185：跳过 sr-only（仅读屏可见）的标题——它给读屏用，不该抢走可见首控件的焦点
    const heading = [...activeScreen.querySelectorAll('h1, h2, [role="heading"]')]
      .find(el => el.offsetParent !== null && !el.closest('.sr-only') && el.textContent.trim().length > 0);
    if(heading){
      if(!heading.hasAttribute('tabindex')) heading.setAttribute('tabindex', '-1');
      heading.classList.add('screen-focus-target');
      try { heading.focus({ preventScroll: true }); } catch(_) {}
      if(heading === document.activeElement) return;
    }
    const focusable = [...activeScreen.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])')]
      .find(el => !el.disabled && el.offsetParent !== null && el.getAttribute('aria-hidden') !== 'true');
    if(focusable){
      try { focusable.focus({ preventScroll: true }); } catch(_) {}
      return;
    }
    // 无标题也无控件的屏：让屏容器自身可被聚焦，读屏焦点仍落到新区域
    if(!activeScreen.hasAttribute('tabindex')) activeScreen.setAttribute('tabindex', '-1');
    activeScreen.classList.add('screen-focus-target');
    try { activeScreen.focus({ preventScroll: true }); } catch(_) {}
  }
  function showScreen(name){
    // v0.9.341：每次切屏推进代际，使加载中的 openApp 回调在 chunk 到达后发现自己已过期而放弃切屏（如来电抢占场景）。
    screenNavEpoch++;
    // v0.7.3：离开当前屏幕即停播留言，避免声音与进度条残留在后台继续走
    // v0.9.57：life chunk 未加载时没有 stopVmPlayback，首屏 showScreen('lock') 不能因此抛错。
    if(typeof stopVmPlayback === 'function') stopVmPlayback();
    // v0.9.318：空窗引导只在主屏展示，切到任何 App/覆盖屏立即收起，避免气泡悬浮在新屏底部拦截点击。
    if(name !== 'home-screen' && typeof dismissIdleHint === 'function') dismissIdleHint();
    // v0.9.170：记录离开前的屏幕，供照片查看页返回相册时恢复焦点
    const prevScreen = document.querySelector('.screen.active');
    // v0.9.339：离开电话 App（如来电抢占）时收起语音信箱详情抽屉并撤销背景 inert。
    // 旧实现只停播不关抽屉，挂断回首页后再进电话 App 会带着旧抽屉重新弹出，且 5 个兄弟节点仍保持 inert。
    if(prevScreen && prevScreen.id === 'phone-app' && name !== 'phone' && typeof closeVmDetail === 'function'){
      closeVmDetail(false);
    }
    // v0.9.324：离开约会屏（例如被定时来电抢占）时取消未结算的约会，防止 _pendingDate 残留卡死约会入口
    if(prevScreen && prevScreen.id === 'date-scene-screen' && name !== 'dateScene' && typeof cancelInterruptedDate === 'function'){
      cancelInterruptedDate();
    }
    // v0.9.325：离开档案编辑屏（如来电抢占）时关闭编辑弹窗并撤销背景 inert，防止来电屏与首页全部锁死
    if(prevScreen && prevScreen.id === 'player-edit-screen' && name !== 'playerEdit' && typeof abandonPlayerEditOnLeave === 'function'){
      abandonPlayerEditOnLeave();
    }
    // v0.9.326：赠礼弹窗挂在 body 顶层（z-index 1000）并把 #phone-frame 设为 inert；切屏（如来电抢占）时必须收起并撤销 inert，
    // 否则来电屏被弹窗完全盖住且接挂按钮 inert，玩家只能看着漏接，25 秒后直接在背后记未接。
    if(name !== 'shop' && typeof closeGiftSendModal === 'function' && document.getElementById('gift-send-modal')){
      closeGiftSendModal();
    }
    const targetScreen = screens[name] || null;
    // v0.9.183：离开前记下本屏当前焦点元素（同一屏重复 showScreen 不覆盖）
    if(prevScreen && prevScreen !== targetScreen){
      const prevFocus = document.activeElement;
      if(prevFocus && prevFocus !== document.body && prevScreen.contains(prevFocus)){
        lastScreenFocus.set(prevScreen.id, prevFocus);
      }
    }
    Object.values(screens).forEach(s=>{ if(s) s.classList.remove('active'); });
    if(targetScreen) targetScreen.classList.add('active');
    if(prevScreen && prevScreen.id === 'photo-view' && name === 'album' && typeof restorePhotoViewFocus === 'function'){
      restorePhotoViewFocus();
    }
    // v0.9.172：从聊天/群聊/角色主页返回列表时把焦点还给刚打开的列表项
    if(prevScreen && prevScreen.id === 'chat-screen' && name === 'messages' && typeof restoreConvFocus === 'function') restoreConvFocus();
    if(prevScreen && prevScreen.id === 'group-chat-screen' && name === 'groups' && typeof restoreGroupFocus === 'function') restoreGroupFocus();
    if(prevScreen && prevScreen.id === 'char-profile-screen' && name === 'contacts' && typeof restoreContactFocus === 'function') restoreContactFocus();
    // v0.9.173：从谜题/视角/约会详情返回时把焦点还给刚打开的卡片
    if(prevScreen && prevScreen.id === 'puzzle-detail-screen' && name === 'puzzles' && typeof restorePuzzleFocus === 'function') restorePuzzleFocus();
    if(prevScreen && prevScreen.id === 'perspective-scene-screen' && name === 'perspective' && typeof restorePerspFocus === 'function') restorePerspFocus();
    if(prevScreen && prevScreen.id === 'date-scene-screen' && name === 'dates' && typeof restoreDateFocus === 'function') restoreDateFocus();
    // v0.9.183：普通切屏把焦点移入新屏标题（无标题则首控件），返回时优先还给离开前的元素
    if(prevScreen && prevScreen !== targetScreen) focusNewScreen(targetScreen);
    // v0.9.192：焦点兜底——原焦点元素随旧屏一起被隐藏时，浏览器会把 activeElement 丢回 body；
    // 同一屏被重复 showScreen（读档恢复队列会连调同一屏）也走不到上面的焦点迁移。
    // 两种情况都会让读屏用户停在「什么都没选中」，故下一轮事件循环确认焦点仍为空时补一次。
    if(targetScreen){
      const ts = targetScreen;
      setTimeout(()=>{
        if(!ts.classList.contains('active')) return;
        if(document.activeElement !== document.body) return;
        focusNewScreen(ts);
      }, 0);
    }
    // v0.9.126：切屏后重排通知横幅，避免它压在应用标题栏上
    if(typeof positionNotifStack === 'function') positionNotifStack();
  }

  // ===== Toast =====
  let toastTimer = null;
  function toast(msg){
    const t = $('toast');
    // v0.3.6: i18n 文案集中层——按当前语言包翻译，未命中回退原文（中文为源）
    // v0.9.12：先按整条文字查；对不上（多半是带名字、数字的拼接文字）再按模板形状套用，都对不上保留原文
    let out = (typeof I18N !== 'undefined' && I18N.translate) ? I18N.translate(msg) : msg;
    if(out === msg && typeof I18N !== 'undefined' && typeof I18N.translateAuto === 'function'){
      const auto = I18N.translateAuto(msg);
      if(auto != null) out = auto;
    }
    t.textContent = out;
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setUiTimeout(()=>{ t.hidden = true; }, 1500);
  }

  // ===== 里程碑通知（v0.9.182） =====
  // 彩蛋/成就/谜题/真相结局/关系阶段/每日任务/连胜/主题/梦魇等解锁提示统一走这里：
  // ① 追加到 index.html 里持久的 #milestone-notif-stack（role=status aria-live=polite），读屏能听到新增提示；
  // ② 容器是纵向 flex，同一时刻多条提示不再全叠在 top:80px 同一位置；
  // ③ 调用方显式传 window.t 文案，英文模式不依赖 DOM 变更后的自动翻译兜底。
  function showMilestoneNotif(text, kind, duration){
    const stack = $('milestone-notif-stack');
    if(!stack || !text) return;
    // 最多同时保留 3 条，避免一批解锁叠太高盖住屏幕
    while(stack.children.length >= 3){
      stack.firstElementChild.remove();
    }
    const n = document.createElement('div');
    n.className = kind === 'ach' ? 'ach-notif' : 'egg-notif';
    n.textContent = text;
    stack.appendChild(n);
    setUiTimeout(()=> n.remove(), duration || 3000);
  }

  // ===== 云端维护提示（v0.9.96） =====
  // 免费箱冷却时平台在边缘直接返回 409；若页面来自 SW 缓存，仍能进入游戏。
  // 这里主动探测 /api/health，明确拿到 409/503 才提示；普通断网/离线不误报。
  let maintenanceTimer = null;
  let maintenanceChecking = false;
  let maintenanceUntil = 0;
  let maintenanceEtaTimer = null;
  let maintenanceEtaProbed = false;
  let maintenanceTextCache = '';
  let maintenanceSrCache = '';

  // v0.9.98：平台真实 409 只在 JSON 的 retryAfterSeconds / message 里给恢复时间，
  // HTTP Retry-After 头不一定存在。三种来源都解析，避免横幅只剩“维护中”没有时间。
  // v0.9.111：字段格式不保证只有纯数字，兼容「300s / 5m / 5 分钟」这类带单位字符串。
  function maintenanceSecondsFromValue(value){
    const raw = String(value == null ? '' : value).trim();
    if(!raw) return 0;
    const unit = raw.match(/^(\d+(?:\.\d+)?)\s*(s|sec|secs|second|seconds|\u79d2|m|min|mins|minute|minutes|\u5206|\u5206\u949f)?$/i);
    if(unit){
      const n = Number(unit[1]);
      if(!Number.isFinite(n) || n <= 0) return 0;
      const u = String(unit[2] || 's').toLowerCase();
      const isMinute = u === 'm' || u.startsWith('min') || u === '\u5206' || u === '\u5206\u949f';
      return Math.round(n * (isMinute ? 60 : 1));
    }
    const at = Date.parse(raw);
    if(Number.isFinite(at)) return Math.max(0, Math.round((at - Date.now()) / 1000));
    return 0;
  }

  function maintenanceSecondsFromRetryAfter(value){
    return maintenanceSecondsFromValue(value);
  }

  function maintenanceSecondsFromPayload(payload){
    const roots = [payload, payload && payload.error].filter(Boolean);
    for(const item of roots){
      for(const key of ['retryAfterSeconds', 'retry_after_seconds', 'retryAfter', 'retry_after']){
        const fromKey = maintenanceSecondsFromValue(item[key]);
        if(fromKey > 0) return fromKey;
      }
      // message 里的时间不限动词（until / at / resumes…），带 Z 或 +08:00 偏移都能认。
      const msg = String(item.message == null ? '' : item.message);
      const iso = msg.match(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})/);
      if(iso){
        const at = Date.parse(iso[0]);
        if(Number.isFinite(at)) return Math.max(0, Math.round((at - Date.now()) / 1000));
      }
    }
    return 0;
  }

  async function readMaintenanceRetrySeconds(res){
    const fromHeader = maintenanceSecondsFromRetryAfter(res.headers.get('Retry-After'));
    if(fromHeader > 0) return fromHeader;
    try {
      const text = await res.text();
      if(!text) return 0;
      return maintenanceSecondsFromPayload(JSON.parse(text));
    } catch(_) {
      return 0;
    }
  }

  function formatMaintenanceClock(ts){
    const at = new Date(ts);
    const hh = String(at.getHours()).padStart(2, '0');
    const mm = String(at.getMinutes()).padStart(2, '0');
    return `${hh}:${mm}`;
  }

  function formatMaintenanceRemaining(ts){
    const seconds = Math.ceil((ts - Date.now()) / 1000);
    if(!Number.isFinite(seconds) || seconds <= 0) return '';
    // 以分钟为粒度，20 秒刷新一次；既能量化剩余时间，也不让 aria-live 每秒播报。
    const minutes = Math.max(1, Math.round(seconds / 60));
    return window.t('约 {n} 分钟后', {n: minutes});
  }

  // v0.9.112：秒级倒计时。数字走 tabular-nums，超过一小时自动变成 h:mm:ss。
  function formatMaintenanceCountdown(ts){
    const total = Math.max(0, Math.ceil((ts - Date.now()) / 1000));
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;
    const mm = String(m).padStart(2, '0');
    const ss = String(s).padStart(2, '0');
    return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
  }

  // 可见文案不写“约 N 分钟”，留给旁边的秒级倒计时；读屏文案仍带分钟级剩余时间。
  function buildMaintenanceText(){
    if(!maintenanceUntil) return window.t('云端维护中，本地存档可正常游玩');
    const time = formatMaintenanceClock(maintenanceUntil);
    const when = window.t('预计 {time} 恢复', {time});
    return window.t('云端维护中，{when}；本地存档可正常游玩', {when});
  }

  function buildMaintenanceAccessibleText(){
    if(!maintenanceUntil) return window.t('云端维护中，本地存档可正常游玩');
    const time = formatMaintenanceClock(maintenanceUntil);
    const remaining = formatMaintenanceRemaining(maintenanceUntil);
    const when = remaining
      ? window.t('预计 {time} 恢复（{left}）', {time, left: remaining})
      : window.t('预计 {time} 恢复', {time});
    return window.t('云端维护中，{when}；本地存档可正常游玩', {when});
  }

  function renderMaintenanceText(){
    const text = $('maintenance-text');
    if(text){
      const msg = buildMaintenanceText();
      if(msg !== maintenanceTextCache){
        text.textContent = msg;
        maintenanceTextCache = msg;
      }
    }
    const count = $('maintenance-countdown');
    if(count){
      const left = maintenanceUntil ? formatMaintenanceCountdown(maintenanceUntil) : '';
      if(!left){
        count.hidden = true;
        count.textContent = '';
      } else {
        count.hidden = false;
        if(count.textContent !== left) count.textContent = left;
      }
    }
    const sr = $('maintenance-text-sr');
    if(sr){
      const msg = buildMaintenanceAccessibleText();
      // 分钟级文案多数秒不变，命中缓存就不动 DOM，读屏不会被每秒打断。
      if(msg !== maintenanceSrCache){
        sr.textContent = msg;
        maintenanceSrCache = msg;
      }
    }
  }

  function startMaintenanceEtaTicker(){
    if(maintenanceEtaTimer) return;
    // 秒级倒计时需要每秒刷新；只在横幅可见时更新，收起后立即停。
    maintenanceEtaTimer = setInterval(()=>{
      const box = $('maintenance-notice');
      if(!box || box.hidden) return;
      renderMaintenanceText();
      // v0.9.113：倒计时归零就立刻探一次，不必再等最长 60 秒的定时重试。
      if(maintenanceUntil && !maintenanceEtaProbed && Date.now() >= maintenanceUntil){
        maintenanceEtaProbed = true;
        checkMaintenanceNotice();
      }
    }, 1000);
  }

  function showMaintenanceNotice(retryAfter){
    const box = $('maintenance-notice');
    const text = $('maintenance-text');
    if(!box || !text) return;
    const seconds = Number(retryAfter);
    maintenanceUntil = Number.isFinite(seconds) && seconds > 0
      ? Date.now() + seconds * 1000
      : 0;
    maintenanceEtaProbed = false;
    maintenanceTextCache = '';
    maintenanceSrCache = '';
    // 先显示横幅再写读屏文案：live region 隐藏时的变更不会被播报。
    box.hidden = false;
    renderMaintenanceText();
    startMaintenanceEtaTicker();
    if(!maintenanceTimer){
      // 维护期间每分钟重试一次；恢复后自动收起，不需要玩家刷新页面。
      maintenanceTimer = setInterval(()=>checkMaintenanceNotice(), 60000);
    }
  }

  function hideMaintenanceNotice(){
    const box = $('maintenance-notice');
    if(box) box.hidden = true;
    if(maintenanceTimer){
      clearInterval(maintenanceTimer);
      maintenanceTimer = null;
    }
    if(maintenanceEtaTimer){
      clearInterval(maintenanceEtaTimer);
      maintenanceEtaTimer = null;
    }
    maintenanceUntil = 0;
    maintenanceEtaProbed = false;
    maintenanceTextCache = '';
    maintenanceSrCache = '';
    const count = $('maintenance-countdown');
    if(count){ count.hidden = true; count.textContent = ''; }
  }

  async function checkMaintenanceNotice(){
    if(maintenanceChecking) return;
    const box = $('maintenance-notice');
    if(!box) return;
    if(navigator.onLine === false){ hideMaintenanceNotice(); return; }
    maintenanceChecking = true;
    const controller = new AbortController();
    const abortTimer = setTimeout(()=>controller.abort(), 5000);
    try {
      const res = await fetch('/api/health', {
        cache: 'no-store',
        headers: { 'Accept': 'application/json' },
        signal: controller.signal,
      });
      if(res.status === 409 || res.status === 503){
        showMaintenanceNotice(await readMaintenanceRetrySeconds(res));
      } else {
        hideMaintenanceNotice();
      }
    } catch(_) {
      // 超时/断网不等于维护：保留当前状态，避免把离线玩家吓到。
    } finally {
      clearTimeout(abortTimer);
      maintenanceChecking = false;
    }
  }

  const maintenanceRetryBtn = $('maintenance-retry');
  if(maintenanceRetryBtn) maintenanceRetryBtn.addEventListener('click', ()=>checkMaintenanceNotice());

  // ===== 共享工具 =====
  function escapeHtml(s){
    return String(s == null ? '' : s).replace(/[&<>"']/g, c=> ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  }
  function nl2brEscaped(s){
    return escapeHtml(s).replace(/\n/g, '<br>');
  }
  /* ===== v0.9.12：选项类文字的统一翻译出口 =====
   * 规则：凡是把数据里的文字渲染成选项按钮、提示语、内心话、碎片说明、标签、题目，
   * 一律经过这里，不要直接写 escapeHtml(opt.text)。
   * 之前 10 处界面各自直接渲染原文，结果字典里明明有译文，英文模式下选项却全是中文。
   * check_ui.js 会对这种写法报错。
   * 只影响显示：发给引擎、存进存档的仍然是中文原文（「中文快照 + 显示层翻译」的既有约定）。 */
  function optTranslate(s){
    return (typeof window.t === 'function' && s != null) ? window.t(s) : s;
  }
  // 选项文字（已翻译、未转义）；空值返回空字符串
  function optText(opt){ return opt && opt.text != null ? optTranslate(opt.text) : ''; }
  // 选项附带说明（已翻译、未转义）；没有则返回空字符串
  function optHint(opt){ return opt && opt.hint != null ? optTranslate(opt.hint) : ''; }
  // 任意数据文字：先翻译再转义。用于提示语、内心话、碎片说明、标签、题目等
  function tEsc(s){ return escapeHtml(s == null ? '' : optTranslate(s)); }
  // 同 tEsc，另外把换行转成 <br>（用于多行的说明文字）
  function tBr(s){ return tEsc(s).replace(/\n/g, '<br>'); }

  /* ===== v0.9.12：显示层兜底翻译 =====
   * 界面每次更新后，把界面上「能对上字典」的中文换成英文。两步：
   *   1. 整条文字与字典某个键完全相同 → 直接用（固定文字，如「关系网」「保存」）；
   *   2. 文字是拼接出来的（如「第13天的牌阵 · 逆位」「策略：好感优先」）→
   *      按字典里带占位符的模板比对形状后套用（见 i18n/index.js 的 translateAuto）。
   *
   * 为什么需要：界面模板里写死了大量固定中文，还有几十处带数字、名字的拼接，
   *   逐行包 window.t() 容易改错也难以穷尽。
   *   数据驱动的文字已经在渲染处显式翻译（见上面的 optText / tEsc / tBr），
   *   这里兜的是模板里的固定文字、拼接文字，以及以后新代码漏掉翻译的那一类。
   *   2026-11-24 首次实测：英文模式下 31 个应用里 20 个显示中文；点进详情页后还有几十种。
   *
   * 边界：
   *   - 只在英文模式下工作；
   *   - 只处理「整条文字」：要么与字典键完全相同，要么完全贴合某个模板，不做局部替换；
   *   - 不碰输入框、可编辑区域和标了 data-i18n-skip 的元素里的文字——玩家自己输入的内容不能被改
   *     （输入框的占位提示、无障碍标签属于界面文字，会翻译）；
   *   - 只改显示，不改数据：存档、发给引擎的仍是中文原文。
   * 新代码仍应显式写 window.t() / tEsc()，不要依赖这里的兜底。
   */
  const I18N_SKIP = 'input, textarea, [contenteditable], [data-i18n-skip]';
  const I18N_ATTRS = ['alt', 'title', 'placeholder', 'aria-label'];
  function i18nEnglish(){ return !!(window.I18N && window.I18N.getLang() && window.I18N.getLang() !== 'zh-CN'); }
  // 整条文字的译文；没有译文（或已是译文）返回 null
  function displayTranslate(raw){
    const key = raw.trim();
    if(!key || !/[\u4e00-\u9fff]/.test(key)) return null;
    const direct = window.t(key);
    if(direct !== key) return direct;
    const auto = (typeof window.tAuto === 'function') ? window.tAuto(key) : null;
    return auto != null && auto !== key ? auto : null;
  }
  function autoTranslateText(node){
    const raw = node.nodeValue;
    const parent = node.parentElement;
    if(!parent || parent.closest(I18N_SKIP)) return;
    const out = displayTranslate(raw);
    if(out == null) return;
    // 用函数替换：译文里若含 $ 不会被当成特殊符号；只替换去掉首尾空白后的那一段
    node.nodeValue = raw.replace(raw.trim(), () => out);
  }
  function autoTranslateAttrs(el){
    for(const name of I18N_ATTRS){
      const raw = el.getAttribute && el.getAttribute(name);
      if(!raw) continue;
      const out = displayTranslate(raw);
      if(out == null) continue;
      el.setAttribute(name, raw.replace(raw.trim(), () => out));
    }
  }
  // 月份标签：中文显示「7月」，英文显示缩写「Jul」（数字没法靠字典映射成月份名，所以在代码里分语言）
  const MONTHS_EN = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  function monthLabel(m){ return i18nEnglish() ? (MONTHS_EN[m - 1] || String(m)) : (m + '月'); }
  function autoTranslateTree(root){
    if(!root || typeof window.t !== 'function' || !i18nEnglish()) return;
    if(root.nodeType === 3){ autoTranslateText(root); return; }
    if(root.nodeType !== 1 && root.nodeType !== 9 && root.nodeType !== 11) return;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let node;
    while((node = walker.nextNode())) autoTranslateText(node);
    // 图片替代文字、悬停提示、输入框占位提示、无障碍标签
    if(root.nodeType === 1 && root.matches && root.matches('[alt], [title], [placeholder], [aria-label]')) autoTranslateAttrs(root);
    if(root.querySelectorAll) root.querySelectorAll('[alt], [title], [placeholder], [aria-label]').forEach(autoTranslateAttrs);
  }
  (function startAutoTranslate(){
    // 观察整个页面而不只是手机容器：解锁横幅、礼物弹层、闲逛提示等都直接挂在 body 上
    const host = document.body;
    if(!host || typeof MutationObserver === 'undefined') return;
    new MutationObserver(records=>{
      for(const r of records){
        if(r.type === 'characterData'){ autoTranslateTree(r.target); continue; }
        if(r.type === 'attributes'){ if(i18nEnglish()) autoTranslateAttrs(r.target); continue; }
        for(const n of r.addedNodes) autoTranslateTree(n);
      }
    }).observe(host, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: I18N_ATTRS });
    // 浏览器标签页标题：字典里只有游戏名，版本号（每个版本都变）从 <meta name="version"> 里取
    function applyDocumentTitle(){
      const name = '霓虹心事 · 林夏的手机';
      const meta = document.querySelector('meta[name="version"]');
      const title = name + (meta && meta.content ? ' · ' + meta.content : '');
      const tr = window.t(name);
      document.title = tr && tr !== name ? title.replace(name, () => tr) : title;
    }
    // 切换语言后各界面会重新渲染；再整体兜一遍，覆盖没有重绘的部分
    window.addEventListener('i18nchange', ()=>{ applyDocumentTitle(); setTimeout(()=>autoTranslateTree(host), 0); });
    try { applyDocumentTitle(); } catch(_){}
    autoTranslateTree(host);
  })();
  function mergeOptionEffects(opt){
    return engine.normalizeOptionEffects ? engine.normalizeOptionEffects(opt) : {...(opt?.effects||{})};
  }

  // ===== 角色头像 =====
  function avatarImg(char){
    if(char && char.avatarImg){
      return `<img class="avatar-img" src="${char.avatarThumb || char.avatarImg}" alt="" loading="lazy" decoding="async" width="128" height="128">`;
    }
    return escapeHtml(char && char.avatar ? char.avatar : '?');
  }

  // ===== 通知 =====
  // v0.6.3：读档/新开局后的静默窗口——期间到达的消息只计未读，不弹通知。
  // 修复「打开就看到一堆弹窗」：恢复 pending 消息时玩家还没进入状态。
  let notifMuteUntil = 0;
  function muteNotifs(ms){ notifMuteUntil = Date.now() + ms; }
  // v0.9.285：通知栈满 3 条时不再丢弃最旧一条（原来玩家永远看不到它），改为排队，有空位按序补显示
  const notifQueue = [];
  // v0.9.295：队列 20 条也封顶之后，原来新到的通知被静默丢弃（玩家永远不知道漏了什么）。
  // 现在改为累计进 notifOverflow，等排队的 20 条都露过面后补一条「还有 N 条新消息」合并横幅。
  let notifOverflow = 0;
  function clearNotifQueue(){ notifQueue.length = 0; notifOverflow = 0; }   // 换档时清（别放进 muteNotifs：静音复用它，会吞掉排队通知）
  // v0.9.288：重开一局（engine.newGame，不经过 gameLoaded）时，上一局的横幅与排队通知还会留在屏幕上，
  // 点开会落到新档里已经不存在的旧会话。换局要连可见横幅一起清掉，不能只清队列。
  function clearAllNotifs(){
    clearNotifQueue();
    const st = $('notif-stack');
    if(st) st.innerHTML = '';
    const mst = $('milestone-notif-stack');   // 里程碑提示各自 3 秒自动消失，这里只清掉换局那一刻残留在屏上的
    if(mst) mst.innerHTML = '';
  }

  // v0.9.126：通知横幅原来固定 top:32px，而应用标题栏从屏幕顶部起、高约 77px，正好压住标题行；
  // 玩家在消息页收到推送时，标题、返回键和「全部已读」都被盖住，5 秒内点不到。
  // 改为跟随当前屏幕：有标题栏就贴在标题栏下方 4px，锁屏/主屏仍贴状态栏。
  function positionNotifStack(){
    const stack = $('notif-stack');
    if(!stack) return;
    const active = document.querySelector('.screen.active');
    const header = active ? active.querySelector('.app-header') : null;
    if(header && header.offsetHeight > 0){
      // 用 offsetTop/offsetHeight 而不是 getBoundingClientRect：
      // 切屏入场是 scale(1.03)→1 动画，动画中途 rect 会偏小/偏上，通知会停在半空。
      stack.style.top = Math.round(header.offsetTop + header.offsetHeight + 4) + 'px';
    } else {
      stack.style.top = '32px';
    }
  }

  // 有空位就按先后顺序补显示
  function flushNotifQueue(){
    const st = $('notif-stack');
    while(st && notifQueue.length && st.children.length < 3) showNotif(...notifQueue.shift(), true);
    // v0.9.295：排队的 20 条都露过面之后，把封顶后被合并的溢出通知补成一条「还有 N 条」横幅
    if(st && !notifQueue.length && notifOverflow > 0 && st.children.length < 3) showNotifOverflow(st);
  }

  // v0.9.176：自动消失改为「悬停/聚焦时暂停、离开后按剩余时间继续」
  // 修复前 5 秒定时无条件 n.remove()：键盘用户刚 Tab 到横幅、或鼠标正要点击时横幅突然消失，
  // 被删除的按钮若正带焦点还会把焦点甩回 body，读屏与键盘用户丢失当前位置。
  // v0.9.295：从 showNotif 抽出，普通通知与「还有 N 条」合并横幅共用同一套计时/暂停规则。
  function attachNotifDismiss(n){
    let notifRemaining = 5000;   // 剩余可见时间（毫秒）
    let notifTimer = null;       // 当前计时器句柄
    let notifStartedAt = 0;      // 本段计时开始时刻（performance.now）
    const pauseNotifDismiss = ()=>{
      if(!notifTimer) return;
      const elapsed = performance.now() - notifStartedAt;
      notifRemaining = Math.max(0, notifRemaining - elapsed);
      window.clearTimeout(notifTimer);
      notifTimer = null;
    };
    const scheduleNotifDismiss = ()=>{
      if(notifTimer || !n.isConnected) return;
      notifStartedAt = performance.now();
      notifTimer = setUiTimeout(()=>{
        notifTimer = null;
        notifRemaining = Math.max(0, notifRemaining - (performance.now() - notifStartedAt));
        // 兜底：到点时仍被悬停或正带焦点（例如横幅恰好出现在指针下），绝不删掉焦点所在横幅，稍后再判断
        if(n.matches(':hover') || n === document.activeElement || n.contains(document.activeElement)){
          notifRemaining = Math.max(notifRemaining, 1000);
          scheduleNotifDismiss();
          return;
        }
        n.remove();
        flushNotifQueue();
      }, notifRemaining);
    };
    n.addEventListener('mouseenter', pauseNotifDismiss);
    n.addEventListener('mouseleave', scheduleNotifDismiss);
    n.addEventListener('focus', pauseNotifDismiss);
    n.addEventListener('blur', scheduleNotifDismiss);
    scheduleNotifDismiss();
  }

  // v0.9.295：队列 20 条封顶后被合并的溢出通知，补一条「还有 N 条新消息」横幅。
  // 点开进消息列表（未读角标与未读会话都在那里），自动消失/悬停暂停与普通横幅一致。
  // 说明：模板写单行是首屏 core 体积所迫（注释/空白会被压缩器剥掉，但模板字面量里的空白原样保留）。
  function showNotifOverflow(stack){
    const n = notifOverflow;
    if(!n) return;
    notifOverflow = 0;
    if(!stack) return;
    const b = document.createElement('button');
    b.className = 'notif notif-overflow';
    b.innerHTML = `<span class="n-icon">…</span><span class="n-content"><span class="n-title">${escapeHtml(window.t('新消息'))}</span><span class="n-text">${escapeHtml(window.t('还有 {n} 条新消息未显示，点开查看', {n}))}</span></span>`;
    b.onclick = ()=>{ b.remove(); flushNotifQueue(); openApp('messages'); };
    stack.appendChild(b);
    attachNotifDismiss(b);
  }

  // fromQueue=true：这是从队列补显示，不再判静默窗口/同源去重（否则刚被上一条横幅带进会话，补显示那条会被吞）
  function showNotif(from, text, onClick, fromQueue){
    const char = STORY.characters[from];
    if(!char) return;   // 角色不存在（换档），跳过
    if(!fromQueue){
      if(Date.now() < notifMuteUntil) return;   // 静默窗口内不打扰
      // v0.9.276 同源去重：玩家正看着这个人的聊天就不再弹（只在到达时判一次）
      if(typeof onClick !== 'function' && currentConvId === from && screens.chat && screens.chat.classList.contains('active')) return;
      const st0 = $('notif-stack');
      if(st0 && st0.children.length >= 3){
        if(notifQueue.length < 20) notifQueue.push([from, text, onClick]);   // 满栈：排队而不是丢弃
        else notifOverflow += 1;   // v0.9.295：队列也满 20 条了，不静默丢——计入队尾的「还有 N 条」合并横幅
        return;
      }
    }
    AudioSys.play('msg');  // v0.1.7: 消息提示音
    const stack = $('notif-stack');
    positionNotifStack();
    // v0.9.285：满栈由这里拦住，不再需要「挤掉最旧一条」（那条通知玩家永远看不到）
    // v0.9.174：通知横幅改原生按钮，键盘可 Tab 聚焦、Enter/Space 打开会话
    const n = document.createElement('button');
    n.type = 'button';
    n.className = 'notif';
    n.innerHTML = `
      <span class="n-icon" style="background:${char.bg}">${avatarImg(char)}</span>
      <span class="n-content">
        <span class="n-title">${escapeHtml(window.t(char.name))}</span>
        <span class="n-text">${escapeHtml((window.I18N && typeof window.I18N.translateAuto === 'function' && window.I18N.translateAuto(text)) || text)}</span>
      </span>
    `;
    n.onclick = ()=>{
      if(typeof onClick === 'function') onClick();
      else openConversation(from);
      n.remove();
      flushNotifQueue();
    };
    stack.appendChild(n);
    attachNotifDismiss(n);
  }

  // ===== 时间显示 =====
  function updateTimeDisplay(){
    const t = engine.getTime();
    const d = engine.getDateLabel();
    $('sb-time').textContent = t.time;
    $('lock-time').textContent = t.time;
    $('lock-date').textContent = window.localizeDateLabel(d.full);   // v0.7.8：中文快照显示层重拼（英文模式 7/15 Wed）
    $('widget-time').textContent = t.time;
    $('widget-date').textContent = window.t('{m}月{d}日', {m: d.month, d: d.date});   // v0.7.7：日期走 i18n 模板（英文模式显示 7/15）
  }

  // ===== 锁屏 =====
  // v0.9.1：锁屏期间 restorePendingUi 不恢复弹窗，解锁后需再调用一次
  function unlock(){
    if(restorePendingUi()) return;
    // v0.9.342：读回已结局存档后刷新，启动时 afterLoadRefresh 已在锁屏背后渲染过结局屏；
    // 玩家点锁屏解锁时旧逻辑直接 showScreen('home')，把结局玩家丢回主屏（结局屏成了一次性展示）。
    // 与存档 App「读取」/继续游戏 / 来电挂断一致：无更高优先级挂起界面时，已结局直接回结局屏。
    // 注意必须先 showScreen 把锁屏摘掉，第二遍 restorePendingUi 才能恢复挂起来电/剧情屏（锁屏期间它会直接返回 false）。
    const endedSave = !!(engine.state && engine.state.ended && engine.state.lastEndingId && screens.ending);
    showScreen(endedSave ? 'ending' : 'home');
    restorePendingUi();
  }
  $('lock-screen').addEventListener('click', unlock);
  let lockSwipeStart = null;
  $('lock-screen').addEventListener('touchstart', e=>{
    lockSwipeStart = e.touches[0].clientY;
  });
  $('lock-screen').addEventListener('touchend', e=>{
    if(lockSwipeStart === null) return;
    const dy = e.changedTouches[0].clientY - lockSwipeStart;
    if(dy < -30) unlock();
    lockSwipeStart = null;
  });
