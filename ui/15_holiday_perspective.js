/* ===== 霓虹心事 · UI：节日 App 与男主视角 =====
 * 本文件由 app.js 拆分而来（v0.1.7），代码逐字搬移；原 IIFE 顶层作用域改为全局脚本共享。
 */

  // ===== v0.0.10 节日App =====
  function renderCalendar2(){
    const content = $('calendar2-content');
    const season = engine.getCurrentSeason();
    const today = engine.getDateLabel();
    const todayHoliday = STORY.seasons?.holidays[`${today.month}-${today.date}`];
    let html = `<div class="cal2-season">
      <div class="cal2-season-icon">${season.icon}</div>
      <div class="cal2-season-name">${tEsc(season.name)} · ${window.t('{m}月{d}日', {m: today.month, d: today.date})}</div>
      <div class="cal2-season-desc">"${tEsc(season.desc)}"</div>
    </div>`;
    if(todayHoliday){
      html += `<div class="cal2-today-holiday">
        <div class="cal2-today-holiday-icon">${todayHoliday.icon}</div>
        <div class="cal2-today-holiday-name">${tEsc(todayHoliday.name)}</div>
        <div class="cal2-today-holiday-text">${tEsc(todayHoliday.text)}</div>
      </div>`;
    } else {
      html += '<div class="cal2-section-title">' + window.t('今日') + '</div>';
      html += '<div style="font-size:12px;color:var(--ink-mute);padding:8px 0;">今天没有特别的日子。</div>';
    }
    // 即将到来的节日
    const upcoming = engine.getUpcomingHolidays(30);
    if(upcoming.length > 0){
      html += '<div class="cal2-section-title">即将到来</div>';
      upcoming.forEach(u=>{
        html += `<div class="cal2-upcoming-item">
          <div class="cal2-upcoming-icon">${u.holiday.icon}</div>
          <div class="cal2-upcoming-info">
            <div class="cal2-upcoming-name">${escapeHtml(u.holiday.name)}</div>
            <div class="cal2-upcoming-date">${window.t('{m}月{d}日', {m: u.date.month, d: u.date.date})}</div>
          </div>
          <div class="cal2-upcoming-in">${window.t('{n}天后', {n: u.inDays})}</div>
        </div>`;
      });
    }
    // 全部节日列表
    html += '<div class="cal2-section-title">霓城节日历</div>';
    Object.values(STORY.seasons?.holidays || {}).forEach(h=>{
      html += `<div class="cal2-upcoming-item">
        <div class="cal2-upcoming-icon">${h.icon}</div>
        <div class="cal2-upcoming-info">
          <div class="cal2-upcoming-name">${tEsc(h.name)}</div>
          <div class="cal2-upcoming-date">${tEsc(h.text)}</div>
        </div>
      </div>`;
    });
    content.innerHTML = html;
  }
  engine.on('holidayTriggered', ({holiday, date})=>{
    const holidayName = optTranslate(holiday.name);
    showNotif('susu', `${window.t('今日节日：{name}', {name: holidayName})}`, ()=>{
      // v0.9.320：节日历第 10 天才上线，但第 1 天（固定 7 月 15 日）首次推进时间必触发「抵达霓城纪念日」，
      // 此时点通知直接 openApp('calendar2') 会被解锁拦截成「这个 App 还没上线」的死出口。
      // 未解锁时改为把节日正文展示出来；解锁后仍直达节日历（v0.9.275 口径不变）。
      const unlocked = window.__neonAppUnlock
        ? window.__neonAppUnlock.compute(engine.state).has('calendar2')
        : engine.state.day >= 10;
      if(unlocked && window.openApp){ window.openApp('calendar2'); return; }
      const detail = `${holiday.icon ? holiday.icon + ' ' : '🎉 '}${holidayName}${holiday.text ? '：' + optTranslate(holiday.text) : ''}`;
      if(typeof showMilestoneNotif === 'function') showMilestoneNotif(detail, 'egg', 4000);
      else toast(detail);
    });
  });

  // ===== v0.0.10 男主视角+反向剧情 =====
  let currentPerspectiveCharId = null;
  let currentPsceneId = null;
  // v0.9.316：场景会话号 + 延时返回句柄。选完选项的 1.5s 自动返回若在玩家已点返回/切到别的屏后才触发，
  // 会把玩家从首页或其它 App 强行拉回视角页；重开场景也要作废旧定时器与选项锁。
  let psceneSession = 0;
  let psceneReturnTimer = null;
  let psceneChoiceLocked = false;
  function cancelPsceneReturn(){
    if(psceneReturnTimer){
      window.clearTimeout(psceneReturnTimer);
      if(typeof uiTimers !== 'undefined' && uiTimers && uiTimers.delete) uiTimers.delete(psceneReturnTimer);
      psceneReturnTimer = null;
    }
  }
  // v0.9.173：从视角场景返回列表时把焦点还给刚打开的场景按钮
  let perspReturnFocusId = null;
  function restorePerspFocus(){
    const id = perspReturnFocusId;
    perspReturnFocusId = null;
    if(!id) return;
    const buttons = document.querySelectorAll('#perspective-content [data-pscene]');
    for(const btn of buttons){
      if(btn.dataset.pscene === id){ try { btn.focus(); } catch(_) {} break; }
    }
  }
  function renderPerspective(){
    const content = $('perspective-content');
    const perspectives = engine.getAllPerspectives();
    if(perspectives.length === 0){
      content.innerHTML = '<div class="shop-empty">' + window.t('暂无视角') + '</div>';
      return;
    }
    content.innerHTML = perspectives.map(p=>{
      const char = STORY.characters[p.charId] || {};
      const lockedCls = p.unlocked ? '' : 'locked';
      const statusText = p.unlocked
        ? (p.truthEndingSeen ? '✓ 真相已揭示' : `${p.scenesSeen}/${p.totalScenes} 场景已看`)
        : '通关对应路线后解锁';
      let scenesHtml = '';
      if(p.unlocked){
        scenesHtml = '<div class="persp-card-scenes">';
        p.scenes.forEach(s=>{
          // v0.9.173：视角场景改原生按钮，键盘 Enter/Space 可打开
          scenesHtml += `<button type="button" class="persp-scene-item ${s.seen?'seen':''}" data-pscene="${p.charId}:${s.id}">
            <span class="persp-scene-item-title">${tEsc(s.title)}</span>
            ${s.seen ? '<span class="persp-scene-item-check">✓</span>' : '<span style="font-size:10px;color:var(--ink-mute)">未看</span>'}
          </button>`;
        });
        scenesHtml += '</div>';
        // 真相结局按钮
        const allScenesSeen = p.scenesSeen === p.totalScenes;
        if(allScenesSeen){
          scenesHtml += `<button class="persp-truth-btn ${p.truthEndingSeen?'':'unlocked'}" data-action="show-truth" data-char-id="${p.charId}">
            ${p.truthEndingSeen ? '✓ 重看真相结局' : '✦ 揭示真相结局'}
          </button>`;
        }
      }
      return `<div class="persp-card ${lockedCls}">
        <div class="persp-card-header">
          <div class="persp-card-avatar" style="background:${char.bg||'#333'}">${avatarImg(char)}</div>
          <div>
            <div class="persp-card-title">${tEsc(p.title)}</div>
            <div class="persp-card-status">${statusText}</div>
          </div>
        </div>
        ${scenesHtml}
      </div>`;
    }).join('');
  }
  function openPerspectiveScene(charSceneId){
    // v0.9.316：每次打开/重开场景都作废旧场景的延时返回并解锁选项，防止跨场景误切屏
    cancelPsceneReturn();
    psceneSession++;
    psceneChoiceLocked = false;
    const [charId, sceneId] = charSceneId.split(':');
    currentPerspectiveCharId = charId;
    currentPsceneId = sceneId;
    const p = STORY.malePerspectives?.[charId];
    const scene = p?.scenes.find(s=>s.id === sceneId);
    if(!scene) return;
    perspReturnFocusId = charSceneId;
    $('pscene-title').textContent = optTranslate(p.title);
    const content = $('pscene-content');
    let html = `<div class="pscene-time">${escapeHtml(scene.time)}</div>`;
    html += `<div class="pscene-title">${tEsc(scene.title)}</div>`;
    html += `<div class="pscene-narration">${escapeHtml(scene.narration)}</div>`;
    // v0.9.315：心声前缀从 CSS ::before 移进 DOM 并经 tEsc 翻译（原先英文模式下仍显示中文「心声 · 」）
    html += `<div class="pscene-inner"><span class="pscene-inner-label">${tEsc('心声 ·')}</span> ${escapeHtml(scene.innerVoice)}</div>`;
    if(scene.choice){
      html += `<div class="pscene-choice-prompt">${tEsc(scene.choice.prompt)}</div>`;
      html += '<div class="pscene-options">';
      scene.choice.options.forEach((opt, i)=>{
        // v0.9.173：心声选项改原生按钮，键盘可选择
        html += `<button type="button" class="pscene-opt" data-pscene-opt="${i}">
          ${escapeHtml(optText(opt))}
          <span class="pscene-opt-inner">${tEsc(opt.inner)}</span>
        </button>`;
      });
      html += '</div>';
    }
    content.innerHTML = html;
    showScreen('pscene');
    // v0.9.173：打开场景后焦点移入返回键
    const back = document.querySelector('#perspective-scene-screen .back-btn');
    if(back) back.focus();
  }
  function handlePsceneOption(idx){
    const p = STORY.malePerspectives?.[currentPerspectiveCharId];
    const scene = p?.scenes.find(s=>s.id === currentPsceneId);
    if(!scene || !scene.choice) return;
    const opt = scene.choice.options[idx];
    if(!opt) return;
    // v0.9.316：同一场景只受理第一次选择，避免连点重复弹心声提示/叠多次延时返回
    if(psceneChoiceLocked) return;
    psceneChoiceLocked = true;
    // 标记场景已看
    engine.markPerspectiveSceneSeen(currentPerspectiveCharId, currentPsceneId);
    toast(t('心声：{inner}', {inner: opt.inner}));
    // 返回视角列表（v0.9.316：玩家已离开场景或已重开其它场景时，延时回调只安静退出，不抢屏）
    const session = psceneSession;
    cancelPsceneReturn();
    psceneReturnTimer = setUiTimeout(()=>{
      psceneReturnTimer = null;
      if(session !== psceneSession) return;
      if(!screens.pscene || !screens.pscene.classList.contains('active')) return;
      renderPerspective();
      showScreen('perspective');
    }, 1500);
  }
  function showTruthEnding(charId){
    const p = STORY.malePerspectives?.[charId];
    if(!p || !p.truthEnding) return;
    $('truth-title').textContent = p.truthEnding.title;
    $('truth-text').textContent = p.truthEnding.text;
    showScreen('truthEnding');
  }
  engine.on('truthEndingUnlocked', ({charId, perspective})=>{
    showMilestoneNotif(window.t('✦ 真相结局解锁：{title}', {title: window.t(perspective.title)}), 'egg', 4000);
  });
