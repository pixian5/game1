/* ===== 霓虹心事 · UI：消息列表与单个会话渲染 =====
 * 本文件由 app.js 拆分而来（v0.1.7），代码逐字搬移；原 IIFE 顶层作用域改为全局脚本共享。
 */

  // ===== 消息列表 =====
  // v0.9.172：从聊天页返回消息页时把焦点还给刚打开的会话按钮
  let convReturnFocusId = null;
  function restoreConvFocus(){
    const id = convReturnFocusId;
    convReturnFocusId = null;
    if(!id) return;
    const buttons = document.querySelectorAll('#conv-list [data-conv]');
    for(const btn of buttons){
      if(btn.dataset.conv === id){
        try { btn.focus(); } catch(_) {}
        break;
      }
    }
  }
  function renderConvList(){
    const list = $('conv-list');
    // v0.9.172：重绘前记住列表内当前焦点会话，重绘后恢复，避免新消息刷新把键盘焦点打回 body
    const active = document.activeElement;
    const focusedConv = active && list.contains(active) && active.closest('[data-conv]')
      ? active.closest('[data-conv]').dataset.conv : null;
    list.innerHTML = '';
    const convs = engine.state.conversations;
    const visibleConvs = Object.entries(convs).filter(([id,c])=> c.messages.length > 0 || id==='susu');
    visibleConvs.sort((a,b)=>{
      if(a[1].unread !== b[1].unread) return b[1].unread - a[1].unread;
      const aLast = a[1].messages[a[1].messages.length-1];
      const bLast = b[1].messages[b[1].messages.length-1];
      return (bLast?.ts||0) - (aLast?.ts||0);
    });
    visibleConvs.forEach(([id, conv])=>{
      const char = STORY.characters[id];
      if(!char) return;
      const last = conv.messages[conv.messages.length-1];
      // v0.9.172：会话项改用原生按钮（外层保留 listitem），键盘 Enter/Space 与读屏都能进入会话
      const item = document.createElement('button');
      item.type = 'button';
      // v0.9.236：挂着待答选择的会话要有可见提示。
      // 旧实现只看 unread：玩家打开会话、看到选项条后返回（没答），unread 已清零，
      // 列表与 Dock 都没任何标记 —— 接着就会一直在地图/其它应用里晃，主线永远停在那个选择上
      // （工具实测：江屿线 day17-18 仍挂着 luci/jiangyu 两个 pendingChoice，整局到不了结局）。
      const wantChoice = !!(conv.pendingChoice || (Array.isArray(conv.choiceQueue) && conv.choiceQueue.length));
      item.className = 'conv-item' + (conv.unread>0?' unread':'') + (wantChoice?' has-pending-choice':'');
      item.dataset.conv = id;
      const preview = last ? (last.from==='me'? window.t('你') + ': ' : '') + window.t(last.text) : window.t('暂无消息');
      item.innerHTML = `
        <span class="conv-avatar" style="background:${char.bg}">${avatarImg(char)}</span>
        <span class="conv-info">
          <span class="conv-top">
            <span class="conv-name">${escapeHtml(window.t(char.name))}</span>
            <span class="conv-time">${last?.time || ''}</span>
          </span>
          <span class="conv-preview">${conv.typing?`<span style="color:var(--accent)">${window.t('正在输入…')}</span>`:escapeHtml(preview)}</span>
        </span>
        ${conv.unread>0?`<span class="conv-unread">${conv.unread}</span>`:''}
        ${wantChoice && !(conv.unread>0)?`<span class="conv-pending" title="${escapeHtml(window.t('有一个选择还没回答'))}" aria-label="${escapeHtml(window.t('有一个选择还没回答'))}">?</span>`:''}
      `;
      const row = document.createElement('div');
      row.className = 'conv-list-item';
      row.setAttribute('role', 'listitem');
      row.appendChild(item);
      list.appendChild(row);
    });
    updateBadges();
    if(typeof refreshSyncHint === 'function') refreshSyncHint();
    if(focusedConv){
      const buttons = list.querySelectorAll('[data-conv]');
      for(const btn of buttons){
        if(btn.dataset.conv === focusedConv){
          try { btn.focus(); } catch(_) {}
          break;
        }
      }
    }
  }

  function updateBadges(){
    let totalMsg = 0;
    Object.values(engine.state.conversations).forEach(c=>{
      // v0.9.236：待答选择本身也算「需要你处理」，即使消息都已读
      const waiting = c.pendingChoice || (Array.isArray(c.choiceQueue) && c.choiceQueue.length);
      totalMsg += Math.max(c.unread, waiting ? 1 : 0);
    });
    const badge = $('badge-messages');
    if(totalMsg > 0){
      badge.textContent = totalMsg;
      badge.hidden = false;
    } else {
      badge.hidden = true;
    }
    // v0.9.123：一键已读要连群聊一起清，所以按钮显隐按「会话 + 群聊」总未读算；
    // 没有未读时按钮不再是一个点了没反应的死控件（只在消息页标题栏出现）。
    let totalUnread = totalMsg;
    Object.values(engine.state.groups || {}).forEach(g=> totalUnread += Number(g && g.unread) || 0);
    const markAll = $('mark-all-read');
    if(markAll) markAll.hidden = totalUnread === 0;
    // v0.0.15 结局图鉴/约会徽章
    updateEndingsBadge();
    updateDatesBadge();
    // v0.0.16 梦魇徽章
    updateDreamsBadge();
    // v0.1.0 存档徽章
    updateSavesBadge();
    // v0.7.3 语音信箱徽章（未听条数）
    // v0.9.57：语音信箱 UI 已拆到 life chunk，首屏更新徽标时允许尚未加载。
    if(typeof updateVmBadges === 'function') updateVmBadges();
  }
  function updateDreamsBadge(){
    const b = $('badge-dreams');
    if(!b) return;
    if(!engine.state.nightmaresSeen) return;
    const seenCount = Object.keys(engine.state.nightmaresSeen).filter(k=>engine.state.nightmaresSeen[k]).length;
    if(seenCount > 0){
      b.textContent = seenCount;
      b.hidden = false;
    } else {
      b.hidden = true;
    }
    const counter = $('dreams-counter');
    const total = Object.keys(STORY.nightmares||{}).length;
    if(counter && total){
      counter.textContent = `${seenCount}/${total}`;
    }
  }
  function updateEndingsBadge(){
    const b = $('badge-endings');
    if(!b) return;
    const all = engine.getEndingGallery ? engine.getEndingGallery() : [];
    const seenCount = all.filter(e=>e.seen).length;
    if(seenCount > 0){
      b.textContent = seenCount;
      b.hidden = false;
    } else {
      b.hidden = true;
    }
    const counter = $('endings-counter');
    if(counter && all.length){
      // v0.9.50：主计数只算 16 个常规结局；真结局仍显示在图鉴隐藏区，不混入 16 宫格口径。
      const regular = all.filter(e=>e.id !== 'true_ending');
      const seenRegular = regular.filter(e=>e.seen).length;
      counter.textContent = `${seenRegular}/${regular.length}`;
    }
  }
  function updateDatesBadge(){
    const b = $('badge-dates');
    if(!b) return;
    if(!engine.getDateStats) return;
    const stats = engine.getDateStats();
    const availableCount = stats.filter(s=>s.canDate && s.availableScenes.length > 0).length;
    if(availableCount > 0){
      b.textContent = availableCount;
      b.hidden = false;
    } else {
      b.hidden = true;
    }
  }

  // ===== 单个会话 =====
  function openConversation(convId){
    currentConvId = convId;
    const char = STORY.characters[convId];
    const conv = engine.state.conversations[convId];
    if(!char || !conv) return;
    $('chat-avatar').innerHTML = avatarImg(char);
    $('chat-avatar').style.background = char.bg;
    $('chat-name').textContent = window.t(char.name);
    $('chat-status').textContent = conv.typing ? window.t('正在输入…') : window.t('在线');
    renderChatBody(convId);
    engine.markRead(convId);
    updateBadges();
    // 关闭可能存在的旧选项栏
    $('chat-input-bar').hidden = true;
    const chatChoiceSr = $('chat-choice-sr'); if(chatChoiceSr) chatChoiceSr.textContent = '';   // v0.9.167：清掉上一个会话残留的读屏播报
    convReturnFocusId = convId;
    showScreen('chat');
    // v0.9.172：打开会话后把焦点移入聊天页返回键，键盘/读屏不会停在已隐藏的列表项上
    const chatBack = document.querySelector('#chat-screen .back-btn');
    if(chatBack) chatBack.focus();
    // 如果有待处理选项，立即显示
    if(conv.pendingChoice){
      setUiTimeout(()=> showChatChoice(convId, conv.pendingChoice), 400);
    }
    setUiTimeout(()=>{
      const body = $('chat-body');
      body.scrollTop = body.scrollHeight;
      markNewMsgBottom('chat', convId);   // v0.9.281：打开会话即视为看到最新
    }, 50);
  }

  /* v0.9.281：会话内「有新消息 ↓」胶囊。
   * 0.9.280 修好「上翻读旧消息不会被拽回底部」之后，暴露出另一半缺口：
   * 玩家停在会话里上翻期间到达的新消息完全没有提示（只有列表页未读角标），
   * 只能靠他自己想起来往下翻——新消息等于看不见。
   * 做法：每个会话记一个「锚点 = 玩家最后一次贴底时的消息条数」，
   * 重绘时若玩家不在底部且条数变多，就在消息区右下角浮一颗「↓ N 条新消息」；
   * 点胶囊、或自己滚回底部、或打开会话（会定位到底），锚点前移并收起胶囊。
   * N 的语义严格是「离开底部之后到达的条数」，不是会话总未读数。 */
  const newMsgAnchors = { chat: Object.create(null), group: Object.create(null) };
  function newMsgPillEl(scope){ return $(scope === 'group' ? 'group-chat-newmsg-pill' : 'chat-newmsg-pill'); }
  function newMsgBodyEl(scope){ return $(scope === 'group' ? 'group-chat-body' : 'chat-body'); }
  function newMsgBarEl(scope){ return $(scope === 'group' ? 'group-chat-input-bar' : 'chat-input-bar'); }
  function newMsgTotal(scope, key){
    if(scope === 'group'){
      const g = engine.state.groups && engine.state.groups[key];
      return g ? g.messages.length : 0;
    }
    const c = engine.state.conversations[key];
    return c ? c.messages.length : 0;
  }
  function hideNewMsgPill(scope){
    const p = newMsgPillEl(scope);
    if(!p) return;
    p.hidden = true;
    p.dataset.count = '';
  }
  // 胶囊抬高到选项栏之上：栏是 position:absolute 吸底浮层，不抬就会被它整块盖住
  function positionNewMsgPill(scope){
    const p = newMsgPillEl(scope);
    if(!p || p.hidden) return;
    const bar = newMsgBarEl(scope);
    const h = bar && !bar.hidden ? bar.offsetHeight : 0;
    p.style.bottom = (h > 0 ? h + 10 : 14) + 'px';
  }
  function showNewMsgPill(scope, count){
    const p = newMsgPillEl(scope);
    if(!p || !(count > 0)) return;
    p.dataset.count = String(count);
    p.textContent = window.t('↓ {n} 条新消息', {n: count});
    p.setAttribute('aria-label', window.t('有 {n} 条新消息，点一下跳到最新', {n: count}));
    p.hidden = false;
    positionNewMsgPill(scope);
  }
  function markNewMsgBottom(scope, key){
    if(!key) return;
    newMsgAnchors[scope][key] = newMsgTotal(scope, key);
    hideNewMsgPill(scope);
  }
  // 重绘后统一收口：贴底→前移锚点并收起；不贴底→按「条数差额」决定显示/隐藏
  function syncNewMsgPill(scope, key, wasAtBottom){
    if(!key) return;
    if(wasAtBottom){ markNewMsgBottom(scope, key); return; }
    const total = newMsgTotal(scope, key);
    const anchor = newMsgAnchors[scope][key];
    if(typeof anchor !== 'number'){ newMsgAnchors[scope][key] = total; hideNewMsgPill(scope); return; }
    const delta = total - anchor;
    if(delta > 0) showNewMsgPill(scope, delta);
    else hideNewMsgPill(scope);
  }
  function installNewMsgPill(scope, getKey){
    const body = newMsgBodyEl(scope), pill = newMsgPillEl(scope);
    if(!body || !pill || pill.dataset.wired === '1') return;
    pill.dataset.wired = '1';
    // 自己滚回底部（含键盘 End / 惯性滚动）→ 视为已看到最新
    body.addEventListener('scroll', ()=>{
      if(body.scrollHeight - body.scrollTop - body.clientHeight < 40) markNewMsgBottom(scope, getKey());
    }, { passive: true });
    pill.addEventListener('click', ()=>{
      const key = getKey();
      body.scrollTop = body.scrollHeight;
      markNewMsgBottom(scope, key);
      // 胶囊点完就藏起来，焦点不能掉回 body：交给消息区（-1 不进入 Tab 序列）
      try { body.tabIndex = -1; body.focus({ preventScroll: true }); } catch(_) {}
    });
    // 语言/字号切换会重绘文案
    window.addEventListener('i18nchange', ()=>{
      const p = newMsgPillEl(scope);
      const n = p && p.dataset.count ? parseInt(p.dataset.count, 10) : 0;
      if(n > 0) showNewMsgPill(scope, n);
    });
  }

  function renderChatBody(convId){
    const conv = engine.state.conversations[convId];
    const body = $('chat-body');
    /* v0.9.280：全量重绘必须保住玩家的阅读位置。
     * 此前这里末尾无条件 scrollTop=scrollHeight，而「新消息到达」走的正是这条全量重绘路径
     * （conversationUpdate → renderChatBody），于是玩家用手指翻到中间读旧消息时，
     * 一来新消息就被拽回底部。v0.9.164 的「贴底才跟随」只接在 appendMessage 增量路径上，
     * 重绘路径没接——既有用例也只覆盖了增量路径，所以一直没被发现。
     * 现在重绘前记住「是否贴底」和当时的 scrollTop：贴底才跟到最新，否则原位置还原。 */
    const wasAtBottom = body.scrollHeight - body.scrollTop - body.clientHeight < 40;
    const prevTop = body.scrollTop;
    body.innerHTML = '';
    // v0.9.209：跨天插日期分隔，避免多天会话里时间戳看起来倒退（13:30 后面接 08:00）
    let prevDay = 0;
    conv.messages.forEach(m=>{ appendMessage(m, prevDay); prevDay = dayOfMsg(m, prevDay); });
    if(conv.typing){
      const t = document.createElement('div');
      t.className = 'typing-indicator';
      t.innerHTML = '<span></span><span></span><span></span>';
      body.appendChild(t);
    }
    if(wasAtBottom){
      body.scrollTop = body.scrollHeight;
    } else {
      // 还原原位置（夹在合法范围内），玩家正在读的那几行不跳
      body.scrollTop = Math.min(Math.max(prevTop, 0), Math.max(0, body.scrollHeight - body.clientHeight));
    }
    syncNewMsgPill('chat', convId, wasAtBottom);   // v0.9.281：上翻期间到达的新消息给可见提示
  }

  // v0.9.209：消息发生日。旧存档里的剧情消息没有 day 字段（按 0 处理），
  // 这时沿用上一条的日期，绝不画“第 0 天”。
  function dayOfMsg(m, fallback){
    const d = m && m.day;
    return (typeof d === 'number' && d >= 1) ? d : fallback;
  }
  function appendMessage(m, prevDay){
    const day = dayOfMsg(m, prevDay);
    // 只在「日期前进」时插分隔：补发/回填带来的更早日期不画分隔，
    // 否则会出现「第 3 天 → 第 1 天」这种更迷惑的倒退标签
    if(prevDay >= 1 && day > prevDay){
      const sep = document.createElement('div');
      sep.className = 'msg-day-sep';
      sep.textContent = window.t('第 {day} 天', {day});
      $('chat-body').appendChild(sep);
    }
    const body = $('chat-body');
    const div = document.createElement('div');
    const _t = window.t;  // v0.5.3（E4）：剧情文本英译出口
    if(m.from === 'me'){
      div.className = 'msg send';
      div.textContent = _t(m.text);
    } else if(m.from === 'narrator'){
      div.className = 'msg sys';
      div.textContent = _t(m.text);
    } else {
      div.className = 'msg recv' + (m.isFollowup ? ' is-followup' : '');
      div.textContent = _t(m.text);
    }
    const time = document.createElement('span');
    time.className = 'time';
    time.textContent = m.time || '';
    div.appendChild(time);
    body.appendChild(div);
  }

  /* v0.9.118：消息列表顶部的云存档提示。
   * 自动同步失败时出现，附带「重试」；恢复后自动收起。只读 AccountUI 的状态，
   * 不往剧情会话里插系统消息，免得污染叙事记录、也不进存档。 */
  // v0.9.118：云存档异常在消息列表顶部给一条提示（玩家必经界面）
  // v0.9.119：冲突（要选边）和失败（可重试）语义不同，同一条横幅按状态换文案与按钮
  function refreshSyncHint(){
    const box = document.getElementById('sync-hint');
    if(!box) return;
    const st = window.AccountUI && window.AccountUI.state;
    const me = !!(st && st.me);
    const conflict = !!(me && st.conflict);
    // 冲突比失败优先：冲突没解决时重试毫无意义
    const failing = !!(me && st.autoSync && st.syncFail);
    const mode = conflict ? 'conflict' : (failing ? 'fail' : '');
    box.dataset.mode = mode;
    box.hidden = !mode;
    if(!mode) return;
    const text = document.getElementById('sync-hint-text');
    const btn = document.getElementById('sync-hint-retry');
    if(mode === 'conflict'){
      if(text) text.textContent = window.t('云端存档有更新要你选一份 · 本机存档安全');
      if(btn){ btn.disabled = false; btn.textContent = window.t('去设置处理'); }
    } else {
      if(text) text.textContent = window.t('云存档暂时没同步上 · 本机存档安全');
      if(btn){ btn.disabled = false; btn.textContent = window.t('重试'); }
    }
  }
  window.refreshSyncHint = refreshSyncHint;

  (function bindSyncHint(){
    const box = document.getElementById('sync-hint');
    const btn = document.getElementById('sync-hint-retry');
    if(!box || !btn) return;
    btn.addEventListener('click', () => {
      if(!window.AccountUI) return;
      // v0.9.119：冲突态下按钮是「去设置处理」——冲突必须由玩家选边，不能拿重试硬顶
      if(window.AccountUI.state && window.AccountUI.state.conflict){
        if(typeof openApp === 'function') openApp('settings');
        setTimeout(() => {
          const root = document.getElementById('account-root');
          if(root && typeof root.scrollIntoView === 'function') root.scrollIntoView({ block: 'start' });
        }, 80);
        return;
      }
      if(typeof window.AccountUI.retryNow !== 'function') return;
      btn.disabled = true;
      btn.textContent = window.t('正在重试…');
      window.AccountUI.retryNow();
      // 兜底：本机无存档等情况下不会走失败/成功分支，8 秒后恢复按钮可用
      setTimeout(() => { btn.disabled = false; refreshSyncHint(); }, 8000);
    });
    window.addEventListener('neonsyncstate', refreshSyncHint);
    window.addEventListener('i18nchange', refreshSyncHint);
    refreshSyncHint();
  })();

// v0.9.6：一键已读（缓解消息过载）
// v0.9.123：原来调用的 renderConversations() 并不存在（typeof 兜底把问题吞了），
// 改为真正的 renderConvList()；列表刷新本身也由 markAllRead 的 stateChange 触发，这里只做兜底。
(function(){
  const btn = document.getElementById('mark-all-read');
  if(!btn) return;
  btn.addEventListener('click', ()=>{
    const n = engine.markAllRead();
    if(typeof renderConvList === 'function') renderConvList();
    if(typeof toast === 'function') toast(n ? window.t('已全部标为已读') : window.t('没有未读消息'));
  });
})();

  // v0.9.281：单聊胶囊接线（getKey 每次点击/滚动时现取，避免切会话后还认旧会话）
  installNewMsgPill('chat', ()=> (typeof currentConvId === 'string' && currentConvId ? currentConvId : null));
