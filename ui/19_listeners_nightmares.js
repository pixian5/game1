/* ===== 霓虹心事 · UI：引擎事件监听、梦魇、智能提示、朋友圈互动 =====
 * 本文件由 app.js 拆分而来（v0.1.7），代码逐字搬移；原 IIFE 顶层作用域改为全局脚本共享。
 */

  // ===== v0.0.15 引擎事件监听 =====
  engine.on('themesUnlocked', (items)=>{
    if(!items || items.length === 0) return;
    items.forEach(it => {
      const kind = window.t(it.type === 'theme' ? '壁纸' : '图标');
      showMilestoneNotif(window.t('🎨 解锁{kind}主题：{name}', {kind, name: window.t(it.name)}), 'egg', 4500);
    });
    if(screens.themes && screens.themes.classList.contains('active')){
      renderThemes();
    }
  });
  engine.on('themeChanged', ()=>{
    applyThemeToBody();
  });
  engine.on('endingGalleryUpdated', ()=>{
    updateEndingsBadge();
    if(screens.endings && screens.endings.classList.contains('active')){
      renderEndings();
    }
  });
  engine.on('dateStarted', ({charId, scene})=>{
    // 用引擎事件触发模态（外部触发也支持）
    if(scene && !currentDateScene){
      openDateScene(scene.id);
    }
  });
  engine.on('dateFinished', ()=>{
    updateDatesBadge();
  });

  // ===== v0.0.16 梦魇 App =====
  function renderDreams(){
    const content = $('dreams-content');
    if(!content) return;
    const all = Object.values(STORY.nightmares || {});
    const seen = engine.state.nightmaresSeen || {};
    let html = `<div class="watch-info" style="margin-bottom:12px;">
      💡 当三轴好感过低或暧昧却不够信任时，夜晚会触发梦魇。梦魇影响次日心情与性格画像。<br>
      已触发 ${all.filter(n=>seen[n.id]).length}/${all.length} 个梦魇。
    </div>`;
    all.forEach(nm => {
      const isSeen = !!seen[nm.id];
      html += `<div class="dream-card ${isSeen?'seen':'unseen'}">
        <div class="dream-card-status">${isSeen?window.t('已触发'):window.t('未触发')}</div>
        <div class="dream-card-icon">🌙</div>
        <div class="dream-card-name">${isSeen ? tEsc(nm.name) : '???'}</div>
        <div class="dream-card-desc">${isSeen ? tEsc(nm.desc) : window.t('尚未触发此梦魇。')}</div>
      </div>`;
    });
    content.innerHTML = html;
    updateDreamsBadge();
  }

  // 梦魇触发模态
  let currentNightmare = null;
  function openNightmareScreen(nm){
    currentNightmare = nm;
    const content = $('nightmare-content');
    // v0.5.2（E5）：空舞台梦魇配专属 CG
    const nmCg = nm.id === 'nightmare_stage' ? '<img class="nightmare-cg" src="assets/cg/cg_nightmare_stage.jpg" alt="" loading="lazy">' : '';
    let html = `<div class="nightmare-title">🌙 ${tEsc(nm.name)}</div>${nmCg}`;
    html += '<div class="nightmare-dialogue">';
    (nm.dialogue||[]).forEach(d => {
      const who = d.who === 'me' ? 'me' : (d.who === 'narrator' ? 'narrator' : 'him');
      html += `<div class="nightmare-dialogue-item ${who}">${escapeHtml(d.text||'')}</div>`;
    });
    html += '</div>';
    if(nm.resolve){
      html += `<div class="nightmare-prompt">${tEsc(nm.resolve.prompt||'你的选择：')}</div>`;
      html += '<div class="nightmare-options">';
      nm.resolve.options.forEach((opt, idx) => {
        html += `<button class="nightmare-opt" data-nightmare-opt="${idx}">${escapeHtml(optText(opt))}</button>`;
      });
      html += '</div>';
    } else {
      html += `<div class="nightmare-options">
        <button class="nightmare-opt" data-action="close-nightmare">醒来</button>
      </div>`;
    }
    content.innerHTML = html;
    showScreen('nightmare');
  }
  function closeNightmareScreen(){
    currentNightmare = null;
    if(!restorePendingUi()) showScreen('home');
  }
  function handleNightmareOpt(optIdx){
    if(!currentNightmare) return;
    const nm = currentNightmare;
    if(!engine.resolveNightmare(nm.id, optIdx)) return;
    toast('梦魇已解');
    currentNightmare = null;
    if(!restorePendingUi()) showScreen('home');
  }

  // v0.9.332：未结算闪回已持久化到 state.activeFlashback；页面刷新后 social chunk 可能尚未加载，
  // 这里负责按需拉 chunk 并恢复闪回屏，避免 unlock 当刻函数不存在就把闪回永久漏掉。
  function ensureFlashbackRestored(){
    const hasUi = typeof restoreInterruptedFlashback === 'function';
    // 先兼容同页面内被来电等打断的 currentFlashback（可能并未经过引擎 triggerFlashback）
    if(hasUi && restoreInterruptedFlashback()){
      const ta = document.getElementById('time-adv');
      if(ta) ta.hidden = true;
      return true;
    }
    const id = engine.state && engine.state.activeFlashback;
    if(!id || !STORY.flashbacks || !STORY.flashbacks[id]) return false;
    if(!hasUi && typeof window.__neonLoadChunk === 'function'){
      window.__neonLoadChunk('social').then(()=>ensureFlashbackVisible(), ()=>{});
    }
    return false;
  }
  function ensureFlashbackVisible(){
    const id = engine.state && engine.state.activeFlashback;
    if(!id || !STORY.flashbacks || !STORY.flashbacks[id]) return;
    if(screens.flashback && screens.flashback.classList.contains('active')) return;
    if(document.getElementById('lock-screen')?.classList.contains('active')) return;
    if(engine.state.activeDream || engine.state.activeNightmare) return;
    if(document.querySelector('#incoming-call.active, #encounter-screen.active, #nightmare-screen.active, #dream-screen.active')) return;
    if(document.querySelector('#narrator-choice-modal, #route-choice-modal, #gift-send-modal')) return;
    // v0.9.344：照片大图 / 档案编辑 / 约会场景 / 发动态 / 语音信箱抽屉是玩家正在交互的覆盖层，
    // 闪回兜底每秒对账时必须避让；关闭覆盖层后下一轮对账再补弹闪回屏。
    if(document.querySelector('#photo-view.active, #player-edit-screen.active, #date-scene-screen.active, #post-moment-screen.active, #vm-overlay:not([hidden])')) return;
    const bar = document.getElementById('chat-input-bar');
    if(bar && !bar.hidden) return;
    ensureFlashbackRestored();
  }
  if(typeof setInterval === 'function') setInterval(ensureFlashbackVisible, 1000);

  function restorePendingUi(){
    // v0.9.1：弹窗改挂 #phone 顶层后，锁屏期间恢复会盖住解锁界面（弹窗 z-index 高于锁屏）。
    // 锁屏阶段先不恢复，解锁时再调用一次即可正常弹出。
    if(document.getElementById('lock-screen')?.classList.contains('active')) return false;
    // v0.9.337：挂起队列原始数组按入队顺序、不是优先级顺序（call:100 > encounter:80 > narrator_choice:70 > route_choice:60）。
    // 偶遇屏响铃期间刷新，队列为 [encounter, call]；旧实现取原始 [0] 得到 encounter，跳过 call 恢复分支，
    // 来电屏被偶遇屏盖住但仍在后台 25 秒倒计时，最终直接记成未接来电并留语音。
    // getPendingInteractions() 会经 InteractionQueue.ensure→syncLegacy 把 state.pendingInteraction 同步为优先级最高项。
    const pendingList = engine.getPendingInteractions ? engine.getPendingInteractions() : null;
    const pending = engine.state.pendingInteraction || (pendingList && pendingList[0]);
    // v0.9.333：响铃中的来电有 25 秒未接倒计时，必须先于未结算的梦魇/梦境恢复。
    // 旧顺序先恢复梦魇/梦境，刷新后来电被盖住却仍在后台计时，最终被记成未接来电。
    // 来电接完/挂断后 resumeAfterCall 会再次调用 restorePendingUi，再回到梦魇/梦境。
    if(pending?.type === 'call'){
      const evt = STORY.events?.[pending.eventId];
      const char = evt && STORY.characters?.[evt.from];
      if(evt?.type === 'call' && char){
        showIncomingCall({from:evt.from, name:char.name, script:evt.script, eventId:pending.eventId});
        return true;
      }
    }
    const activeNightmareId = engine.state.activeNightmare;
    if(activeNightmareId && STORY.nightmares?.[activeNightmareId]){
      openNightmareScreen(STORY.nightmares[activeNightmareId]);
      return true;
    }
    const activeDreamId = engine.state.activeDream;
    if(activeDreamId && STORY.dreams?.[activeDreamId]){
      openDreamScreen(activeDreamId, STORY.dreams[activeDreamId]);
      return true;
    }
    if(pending?.type === 'encounter'){
      const encounter = engine.getPendingEncounter?.();
      if(encounter){
        showEncounter(encounter);
        return true;
      }
    }
    if(pending?.type === 'narrator_choice' && pending.choice){
      showScreen('home');
      showNarratorChoice(pending.choice);
      return true;
    }
    if(pending?.type === 'route_choice' && !engine.state.route){
      showRouteChoiceModal(STORY.routeChoice);
      return true;
    }
    // v0.9.328：闪回屏被来电/梦魇等抢占后仍在等待选择，恢复时优先把它切回来（social chunk 未加载时无此函数）
    // v0.9.332：改为经 ensureFlashbackRestored 恢复，兼容刷新后 social chunk 尚未加载的情况
    if(ensureFlashbackRestored()) return true;
    const advancing = engine.state.pendingTimeAdvances?.[0];
    if(advancing) showTimeAdvanceOverlay(STORY.events?.[advancing.eventId]?.text);
    return false;
  }

  // ===== v0.0.16 智能提示 App =====
  function renderHints(){
    const content = $('hints-content');
    if(!content) return;
    const isOn = !!engine.state.showOptionHints;
    let html = `<div class="hints-status-card">
      <div class="hints-status-icon">${isOn ? '💡' : '💤'}</div>
      <div class="hints-status-title">${isOn ? '智能提示 · 开启' : '智能提示 · 关闭'}</div>
      <div class="hints-status-sub">${isOn ? '选项下方会显示好感度/性格/剧情标记的影响预测' : '开启后，剧情选项会显示潜在影响提示'}</div>
      <button class="hints-toggle-btn ${isOn?'off':''}" data-action="toggle-hints">${isOn ? '关闭提示' : '开启提示'}</button>
    </div>`;
    html += `<div class="hints-example">
      <div class="hints-example-title">提示样式示例</div>
      <div class="hints-example-text">${escapeHtml(window.STORY?.optionHints?.generate ? window.STORY.optionHints.generate({effects:{affection:{shenyan:2}, affectionDetail:{shenyan:{closeness:1, trust:2}}, flags:{sample:1}, personality:{active:1, emotional:1}}}) : '')}</div>
    </div>`;
    html += `<div class="watch-info" style="margin-top:14px;">
      💡 适合二周目玩家或想提前规划路线的人。提示文案由选项的 effects 字段自动生成，不会泄露隐藏剧情。<br>
      · 数字提示：综合好感度增减<br>
      · 三轴提示：亲密度/信任度/暧昧度<br>
      · 标记提示：会影响哪些剧情分支<br>
      · 性格提示：会被记录的性格画像维度
    </div>`;
    content.innerHTML = html;
  }
  function toggleOptionHints(){
    engine.setShowOptionHints(!engine.state.showOptionHints);
    toast(engine.state.showOptionHints ? '智能提示已开启' : '智能提示已关闭');
    renderHints();
  }

  // ===== v0.0.16 男主朋友圈互动 UI =====
  // 在 renderMoments 时为每条朋友圈追加男主评论+回复选项
  // 这里给 engine.on('momentPosted') 添加触发评论生成的钩子
  // （renderMoments 内部直接读取 moment.comments 渲染）

  // ===== v0.0.16 引擎事件监听 =====
  engine.on('nightmareTriggered', (nm)=>{
    // 顶部通知
    showMilestoneNotif(window.t('🌙 梦魇触发：{name}', {name: window.t(nm.name)}), 'egg', 4500);
    // 弹出梦魇模态
    openNightmareScreen(nm);
    updateDreamsBadge();
  });
  engine.on('nightmareResolved', ()=>{
    updateDreamsBadge();
  });
  engine.on('optionHintsToggled', ()=>{
    // 重新渲染聊天界面（如果正在显示）
    if(currentConvId && screens.chat.classList.contains('active')){
      const conv = engine.state.conversations[currentConvId];
      if(conv && conv.pendingChoice){
        showChatChoice(currentConvId, conv.pendingChoice);
      }
    }
  });
  engine.on('ambienceChange', (amb)=>{
    applyAmbienceToBody(amb);
    // v0.2.4: 氛围变化同步切换环境音底噪档（雨声/夜晚底噪）
    AudioSys.applyAmbience(amb?.id || 'day');
  });
  engine.on('momentCommentsGenerated', ({momentId, comments})=>{
    // 把评论写到对应 moment 对象上（供 renderMoments 显示）
    const moment = engine.state.moments.find(m => m.id === momentId);
    if(moment){
      moment.charComments = comments;
    }
    if(screens.moments && screens.moments.classList.contains('active')){
      renderMoments();
    }
  });
  engine.on('momentReplySent', ({momentId, charId})=>{
    if(screens.moments && screens.moments.classList.contains('active')){
      renderMoments();
    }
    toast('已回复');
  });
