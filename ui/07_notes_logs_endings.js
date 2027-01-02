/* ===== 霓虹心事 · UI：备忘录、通话记录、结局屏、路线选择 =====
 * 本文件由 app.js 拆分而来（v0.1.7），代码逐字搬移；原 IIFE 顶层作用域改为全局脚本共享。
 */

  // ===== 备忘录 =====
  function renderNotes(){
    const list = $('notes-list');
    list.innerHTML = '';
    if(engine.state.notes.length === 0){
      const notes = [
        {title:'入职第一天', preview:'1. 9点前到美术馆\n2. 找人事办手续\n3. 沈砚之——主理人，据说难搞', time:'7月16日'}
      ];
      notes.forEach(n=>{
        const div = document.createElement('div');
        div.className = 'note-item';
        div.innerHTML = `
          <div class="ni-title">${escapeHtml(window.t(n.title))}</div>
          <div class="ni-preview">${nl2brEscaped(window.t(n.preview))}</div>
          <div class="ni-date">${escapeHtml(window.localizeDateLabel(n.time))}</div>
        `;
        list.appendChild(div);
      });
    } else {
      engine.state.notes.forEach(n=>{
        const div = document.createElement('div');
        div.className = 'note-item';
        div.innerHTML = `
          <div class="ni-title">${escapeHtml(window.t(n.title))}</div>
          <div class="ni-preview">${nl2brEscaped(n.preview||'')}</div>
          <div class="ni-date">${escapeHtml(window.localizeDateLabel(n.time))}</div>
        `;
        list.appendChild(div);
      });
    }
  }

  // ===== 通话记录 =====
  function renderCallLog(){
    const list = $('call-list');
    list.innerHTML = '';
    if(engine.state.callLog.length === 0){
      list.innerHTML = '<div style="color:var(--ink-mute);text-align:center;padding:40px;">' + window.t('暂无通话记录') + '</div>';
      return;
    }
    engine.state.callLog.forEach(c=>{
      const char = STORY.characters[c.from];
      const div = document.createElement('div');
      div.className = 'call-item';
      const typeText = c.type==='incoming'?'已接来电':c.type==='missed'?'未接来电':'已拨出';
      div.innerHTML = `
        <div class="call-avatar" style="background:${char?.bg||'#2a2f5a'}">${avatarImg(char)}</div>
        <div class="call-info">
          <div class="call-name">${escapeHtml(window.t(c.name))}</div>
          <div class="call-meta">${escapeHtml(window.t(typeText))} · ${escapeHtml(c.duration)}</div>
        </div>
        <div class="call-type ${escapeHtml(c.type)}">${escapeHtml(c.time)}</div>
      `;
      list.appendChild(div);
    });
  }

  // ===== 结局 =====
  // v0.5.2（E5）：结局 → CG 映射（线隐藏/普通结局挂对应男主 CG，真结局/独行隐藏挂专属）
  const ENDING_CG = {
    shenyan_hidden:'cg_shenyan_confess', shenyan_good:'cg_shenyan_confess', shenyan_normal:'cg_shenyan_confess', shenyan_bad:'cg_shenyan_confess',
    luci_hidden:'cg_luci_confess', luci_good:'cg_luci_confess', luci_normal:'cg_luci_confess', luci_bad:'cg_luci_confess',
    jiangyu_hidden:'cg_jiangyu_confess', jiangyu_good:'cg_jiangyu_confess', jiangyu_normal:'cg_jiangyu_confess', jiangyu_bad:'cg_jiangyu_confess',
    true_ending:'cg_true_ending', solo_hidden:'cg_true_ending', solo_good:'cg_rooftop_night',
    solo_normal:'cg_rooftop_night', solo_bad:'cg_nightmare_stage',
  };
  engine.on('ending', (ending)=>{
    const _t = window.t;  // v0.5.3（E4）
    $('ending-tag').textContent = ending.tag || 'END';
    $('ending-title').textContent = _t(ending.title) || '';
    $('ending-text').textContent = _t(ending.text) || '';
    // v0.9.19：后日谈——每个结局配一小段「之后」的短场景，随结局正文一起展示；没有配置就整块隐藏
    const epi = _t(ending.epilogue) || '';
    // v0.9.21：第 14 天收尾后再落一次结局屏，正文后面补一句「第 14 天也已经过去」。
    // v0.9.25：第 15 天同理，补的是「第 15 天也已经过去」。
    const dayLine = ending.day15 ? _t('（第 15 天也已经过去。）') : ending.day14 ? _t('（第 14 天也已经过去。）') : '';
    // v0.9.28：江屿 / 陆辞 BAD 在第 15 天补一段专属后日谈（正文字句不动，只追加）
    const day15Epi = ending.day15 && ending.day15Epilogue ? _t(ending.day15Epilogue) : '';
    const epiParts = [epi, day15Epi, dayLine].filter(Boolean);
    $('ending-epilogue-text').textContent = epiParts.join('\n');
    $('ending-epilogue').hidden = epiParts.length === 0;
    // v0.9.25：只有一个按钮。还没过第 14 天时是「再过一天」，过完第 14 天变成「再往后一天」，
    // 过完第 15 天按钮彻底消失（canEnterNextDay 两边都为 false）。
    const nextBtn = $('btn-day14');
    if(nextBtn){
      const canNext = !!(engine.canEnterNextDay && engine.canEnterNextDay()) && !ending.day14 && !ending.day15;
      nextBtn.hidden = !canNext;
      if(canNext){
        const label = engine.state.day14Done ? '再往后一天' : '再过一天';
        const span = nextBtn.querySelector('[data-i18n]') || nextBtn;
        span.setAttribute('data-i18n', label);
        span.textContent = _t(label);
      }
    }
    const cg = ENDING_CG[ending.id || ''];
    $('ending-cg').src = cg ? `assets/cg/${cg}.jpg` : '';
    $('ending-cg').hidden = !cg;
    $('ending-bg').style.background = 'linear-gradient(135deg, #1a0a2e, #0a0712)';
    showScreen('ending');
  });

  // ===== 路线选择 =====
  engine.on('routeChoiceReady', (routeChoice)=>{
    if(currentNightmare || engine.state.activeNightmare){
      return;
    }
    showRouteChoiceModal(routeChoice);
  });

  function showRouteChoiceModal(routeChoice){
    // 先回主屏
    showScreen('home');
    // v0.9.1：弹窗挂到 #phone 顶层而不是 #home-screen。
    // 旧实现挂 home-screen，玩家停留在其它 App 时 showScreen 被后续操作覆盖，
    // 弹窗虽然创建成功但 offsetParent 为 null，自动化点击超时、真实玩家也可能看不到。
    const host = $('phone') || $('home-screen');
    let modal = document.getElementById('route-choice-modal');
    // v0.9.169：旧弹窗若还在，先经控制器关闭且不恢复焦点，沿用最早焦点
    const carryFocus = modal ? closeDecisionModal(modal, false) : null;
    modal = document.createElement('div');
    modal.id = 'route-choice-modal';
    // v0.9.169：role/aria-modal/aria-labelledby 与背景 inert、焦点管理统一交给 openDecisionModal（ui/00_shell.js）
    // v0.9.243：同旁白选择弹窗——320 宽 + 200% 字号下第 3 条路线 top=645（vh=568）且不可滚，
    // 选线是结局前必须做的决策，看不到就等于卡死。改可滚 + 子元素 auto 外边距居中。
    // v0.9.340：同旁白弹窗，z-index 160→191，避免被 .overlay-screen(185)/.time-adv(190) 盖死后真实玩家点到 inert 死界面。
    modal.style.cssText = 'position:absolute;inset:0;background:rgba(0,0,0,0.88);backdrop-filter:blur(8px);z-index:191;display:flex;flex-direction:column;justify-content:flex-start;align-items:center;padding:32px;overflow-y:auto;animation:screenIn .4s ease;';
    modal.innerHTML = `
      <div id="route-choice-prompt" style="font-family:var(--serif);font-size:17px;color:var(--ink-dim);margin:auto 0 24px;text-align:center;line-height:1.9;letter-spacing:0.05em;">
        ${escapeHtml(window.t(routeChoice.prompt))}
      </div>
      <div style="display:flex;flex-direction:column;gap:10px;width:100%;max-width:280px;margin-bottom:auto;">
        ${routeChoice.options.map((opt)=>`
          <button type="button" class="chat-opt" data-route="${opt.route}" style="padding:14px;">
            ${escapeHtml(window.t(opt.text))}
            <span style="color:var(--ink-mute);font-size:11px;display:block;margin-top:4px;">${escapeHtml(window.t(opt.hint))}</span>
          </button>
        `).join('')}
      </div>
    `;
    host.appendChild(modal);
    // v0.9.169：以提示语命名 dialog，焦点移入第一个路线选项并锁在弹窗内，背景 inert
    openDecisionModal(modal, 'route-choice-prompt', carryFocus);
  }

  function handleRouteChoice(route){
    const modal = document.getElementById('route-choice-modal');
    if(modal) closeDecisionModal(modal);   // v0.9.169：撤销背景 inert + 焦点归位后再切路线
    const opt = STORY.routeChoice.options.find(o=>o.route===route);
    if(!opt) return;
    engine.chooseRoute(route);
    toast(t('进入{char}线', {char: window.t(STORY.characters[route]?.name || '真结局')}));
    // v0.9.336：showRouteChoiceModal 会先 showScreen('home')，可能把未结算的偶遇/闪回/梦境/梦魇等压到后台；
    // 选完路线后必须走统一恢复入口，否则未结算偶遇会留在 pendingInteractions 且界面再无入口恢复。
    if(typeof restorePendingUi === 'function') restorePendingUi();
  }
