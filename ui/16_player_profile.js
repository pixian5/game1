/* ===== 霓虹心事 · UI：主角档案 App =====
 * 本文件由 app.js 拆分而来（v0.1.7），代码逐字搬移；原 IIFE 顶层作用域改为全局脚本共享。
 */

  // ===== v0.0.13 主角档案 App =====
  const PLAYER_COLORS = ['#5a2a4a','#2a2f5a','#2a5a3a','#5a3a1a','#3a1a3a','#1a3a4a','#4a1a2a','#3a3a3a'];
  let playerEditState = null;  // 临时编辑态
  // v0.9.174：编辑档案弹窗模态焦点管理状态（背景 inert + Tab 循环 + 关闭归还焦点）
  let playerEditModalState = null;
  function renderPlayer(){
    const content = $('player-content');
    const p = engine.getPlayer();
    let html = `<div class="player-hero">
      <div class="player-hero-avatar" style="background:${p.bg || '#5a2a4a'}">${escapeHtml(p.avatar || (p.name ? p.name[0] : '林'))}</div>
      <div class="player-hero-name">${escapeHtml(window.t(p.name || '林夏'))}</div>
      <div class="player-hero-nick">${escapeHtml(window.t('昵称 · {nick}', {nick: window.t(p.nickname || '夏夏')}))}</div>
      <div class="player-hero-meta">
        <span>${window.t('{n} 岁', {n: p.age || 24})}</span>
        <span>${window.t('称谓 · {p}', {p: optTranslate(p.pronoun || '她')})}</span>
        ${engine.state.playerQuizDone ? '<span style="color:#4ade80">✓ 性格已画像</span>' : '<span style="color:var(--accent2-ink)">性格问答待完成</span>'}
      </div>
      <div class="player-hero-meta">
        ${engine.state.ngPlus ? `<span style="color:#fbbf24">${window.t('周目 {n}', {n: engine.state.ngPlus + 1})}</span>` : '<span>一周目</span>'}
        <span>${window.t('结局达成 {n}/{total}', {n: Object.keys(engine.state.endingSeen || {}).length, total: 17})}</span>
      </div>
    </div>`;
    // 性格问答回顾
    const quiz = STORY.playerCustomization?.personalityQuiz || [];
    if(quiz.length > 0){
      html += '<div class="player-section-title">性格画像回顾</div>';
      html += '<div class="player-quiz-list">';
      quiz.forEach(q=>{
        const ansIdx = p.answers?.[q.id];
        const opt = (ansIdx !== undefined) ? q.options[ansIdx] : null;
        html += `<div class="player-quiz-item">
          <div class="player-quiz-q">${tEsc(q.question)}</div>
          <div class="player-quiz-a">${opt ? ('→ ' + escapeHtml(optText(opt)) + (opt.label ? ` (${tEsc(opt.label)})` : '')) : tEsc('未作答')}</div>
        </div>`;
      });
      html += '</div>';
    }
    // 动态称谓表
    const chars = ['shenyan','luci','jiangyu','susu'];
    html += '<div class="player-section-title">男主对你的称谓</div>';
    html += '<div class="player-nick-table">';
    chars.forEach(cid=>{
      const char = STORY.characters[cid];
      if(!char) return;
      const nick = engine.getCharNickname(cid);
      const hasRelStage = !!(STORY.relationshipStages && STORY.relationshipStages[cid]);
      const stageNum = hasRelStage ? engine.getRelationshipStageNum(cid) : '—';
      html += `<div class="player-nick-row">
        <div class="player-nick-char" style="background:${char.bg}">${avatarImg(char)}</div>
        <div class="player-nick-info">
          <div class="player-nick-call">${escapeHtml(window.t(nick.call))}</div>
          ${nick.inner ? `<div class="player-nick-inner">"${tEsc(nick.inner)}"</div>` : ''}
        </div>
        <div class="player-nick-stage">${hasRelStage ? window.t('阶段 {n}', {n: stageNum}) : window.t('闺蜜')}</div>
      </div>`;
    });
    html += '</div>';
    content.innerHTML = html;
  }

  // v0.9.174：打开编辑档案弹窗后记录原焦点、把 #phone 其它直接子元素设 inert、焦点入首个输入框、Tab 循环兜底
  function openPlayerEditModal(prevFocus){
    const modal = $('player-edit-screen');
    if(!modal || playerEditModalState) return;
    const inerted = [];
    if(modal.parentElement){
      for(const sib of modal.parentElement.children){
        if(sib === modal || sib.inert) continue;
        sib.inert = true;
        inerted.push(sib);
      }
    }
    const focusables = ()=> [...modal.querySelectorAll('button:not([disabled]), input:not([disabled]), [href], [tabindex]:not([tabindex="-1"])')]
      .filter(el => el.offsetParent !== null);
    const onKeydown = (e)=>{
      // Esc 在弹窗内统一等价于「取消」（含焦点在姓名/昵称/年龄输入框时，全局 Esc 对 INPUT 会提前返回）
      if(e.key === 'Escape'){
        e.preventDefault();
        e.stopPropagation();
        const cancelBtn = modal.querySelector('[data-action="cancel-player-edit"]');
        if(cancelBtn) cancelBtn.click();
        return;
      }
      // Enter 在姓名/昵称/年龄输入框等价点「保存」（与 Esc 等价取消对称；按钮原生 Enter 不拦）
      if(e.key === 'Enter' && e.target && e.target.tagName === 'INPUT'){
        e.preventDefault();
        e.stopPropagation();
        const saveBtn = modal.querySelector('[data-action="save-player"]');
        if(saveBtn) saveBtn.click();
        return;
      }
      if(e.key !== 'Tab') return;
      const list = focusables();
      if(!list.length) return;
      const first = list[0], last = list[list.length - 1];
      const activeNow = document.activeElement;
      if(e.shiftKey){
        if(activeNow === first || !modal.contains(activeNow)){ e.preventDefault(); last.focus(); }
      } else if(activeNow === last || !modal.contains(activeNow)){
        e.preventDefault(); first.focus();
      }
    };
    const onFocusIn = (e)=>{
      if(!modal.isConnected || !modal.classList.contains('active') || modal.contains(e.target)) return;
      const list = focusables();
      if(list.length) list[0].focus();
    };
    modal.addEventListener('keydown', onKeydown);
    document.addEventListener('focusin', onFocusIn);
    playerEditModalState = { prevFocus, inerted, onFocusIn, onKeydown };
    const first = $('pe-name') || focusables()[0];
    if(first) first.focus();
  }
  function closePlayerEditModal(restoreFocus = true){
    const modal = $('player-edit-screen');
    const st = playerEditModalState;
    if(st){
      playerEditModalState = null;
      if(modal && st.onKeydown) modal.removeEventListener('keydown', st.onKeydown);
      document.removeEventListener('focusin', st.onFocusIn);
      for(const sib of st.inerted) sib.inert = false;
    }
    if(restoreFocus && st && st.prevFocus && st.prevFocus.isConnected){
      try { st.prevFocus.focus(); } catch(_) {}
    }
  }
  // v0.9.325：档案编辑弹窗被外部全屏（如来电）抢屏离开时，必须撤销背景 inert 并丢弃未保存草稿。
  // 原实现只在取消/保存按钮里 closePlayerEditModal；showScreen('incomingCall') 会把编辑屏切走，
  // 却留下 #phone 下 55 个兄弟节点（含来电屏、首页）全部 inert，来电无法接挂、首页也点不动，整机锁死到刷新。
  function abandonPlayerEditOnLeave(){
    if(!playerEditState && !playerEditModalState) return;
    playerEditState = null;
    closePlayerEditModal(false);
  }

  function openPlayerEdit(){
    // 只记录用户主动操作时的原焦点（如 #player-edit-btn），用于关闭后归还
    const prevFocus = document.activeElement && document.activeElement !== document.body ? document.activeElement : null;
    const p = engine.getPlayer();
    playerEditState = {
      name: p.name || '林夏',
      nickname: p.nickname || '夏夏',
      avatar: p.avatar || (p.name ? p.name[0] : '林'),
      bg: p.bg || '#5a2a4a',
      age: p.age || 24,
      pronoun: p.pronoun || '她',
      answers: {...(p.answers || {})}
    };
    renderPlayerEdit();
    showScreen('playerEdit');
    openPlayerEditModal(prevFocus);
  }

  function renderPlayerEdit(){
    const s = playerEditState;
    if(!s) return;
    const content = $('player-edit-content');
    // v0.9.174：选项点击后整段重绘，重绘前记住当前焦点选项并在重绘后恢复
    const activeEl = document.activeElement;
    const inside = activeEl && content && content.contains(activeEl);
    const colorEl = inside ? activeEl.closest('[data-pe-color]') : null;
    const pronounEl = inside ? activeEl.closest('[data-pe-pronoun]') : null;
    const quizEl = inside ? activeEl.closest('[data-pe-quiz]') : null;
    const focusedColor = colorEl ? colorEl.dataset.peColor : null;
    const focusedPronoun = pronounEl ? pronounEl.dataset.pePronoun : null;
    const focusedQuiz = quizEl ? { q: quizEl.dataset.peQuiz, idx: quizEl.dataset.peIdx } : null;
    const quiz = STORY.playerCustomization?.personalityQuiz || [];
    const nameMax = engine.playerNameMaxLength ? engine.playerNameMaxLength() : 6;   // v0.9.12：中文 6 个字，其他语言 12 个字符
    let html = `<div class="player-edit-title" id="player-edit-title">编辑主角档案</div>
      <div class="player-edit-sub">自定义姓名、昵称和性格画像</div>`;
    // 基本信息
    // v0.9.178：可见标签与输入框用 label[for] 显式关联，读屏不再只读出「textbox / spinbutton」而无名称
    html += `<div class="player-edit-field">
      <label class="player-edit-label" for="pe-name">姓名</label>
      <input class="player-edit-input" id="pe-name" type="text" maxlength="${nameMax}" enterkeyhint="done" value="${escapeHtml(s.name)}">
    </div>`;
    html += `<div class="player-edit-field">
      <label class="player-edit-label" for="pe-nick">昵称（闺蜜/男主称呼你的小名基础）</label>
      <input class="player-edit-input" id="pe-nick" type="text" maxlength="${nameMax}" enterkeyhint="done" value="${escapeHtml(s.nickname)}">
    </div>`;
    html += `<div class="player-edit-field">
      <label class="player-edit-label" for="pe-age">年龄</label>
      <input class="player-edit-input" id="pe-age" type="number" min="18" max="40" enterkeyhint="done" value="${s.age}">
    </div>`;
    // 头像底色
    html += `<div class="player-edit-field">
      <div class="player-edit-label">头像底色</div>
      <div class="player-edit-color-row" id="pe-colors">
        ${PLAYER_COLORS.map((c, ci)=>`<button type="button" class="player-edit-color-opt ${c===s.bg?'selected':''}" data-pe-color="${c}" aria-label="${escapeHtml(window.t('头像底色'))} ${ci+1}" aria-pressed="${c===s.bg}" style="background:${c}"></button>`).join('')}
      </div>
    </div>`;
    // 称谓
    html += `<div class="player-edit-field">
      <div class="player-edit-label">称谓</div>
      <div class="player-edit-pronoun-row" id="pe-pronouns">
        ${['她','他','TA'].map(pn=>`<button type="button" class="player-edit-pronoun-opt ${pn===s.pronoun?'selected':''}" data-pe-pronoun="${pn}" aria-pressed="${pn===s.pronoun}">${escapeHtml(optTranslate(pn))}</button>`).join('')}
      </div>
    </div>`;
    // 性格问答
    html += '<div class="player-edit-label" style="margin-top:8px;">性格问答（影响初始画像）</div>';
    quiz.forEach(q=>{
      const sel = s.answers[q.id];
      html += `<div class="player-edit-question">
        <div class="player-edit-question-text">${tEsc(q.question)}</div>
        <div class="player-edit-options">`;
      q.options.forEach((opt, i)=>{
        html += `<button type="button" class="player-edit-opt ${i===sel?'selected':''}" data-pe-quiz="${q.id}" data-pe-idx="${i}" aria-pressed="${i===sel}">
          ${escapeHtml(optText(opt))}
          ${opt.label ? `<span class="player-edit-opt-label">${tEsc(opt.label)}</span>` : ''}
        </button>`;
      });
      html += '</div></div>';
    });
    // 操作按钮
    html += `<div class="player-edit-actions">
      <button class="player-edit-btn secondary" data-action="cancel-player-edit">取消</button>
      <button class="player-edit-btn" data-action="save-player">保存</button>
    </div>`;
    content.innerHTML = html;
    // v0.9.174：把焦点还给刚才点击/回车选择的同类新选项
    if(focusedColor){
      for(const btn of content.querySelectorAll('[data-pe-color]')){
        if(btn.dataset.peColor === focusedColor){ try { btn.focus(); } catch(_) {} break; }
      }
    } else if(focusedPronoun){
      for(const btn of content.querySelectorAll('[data-pe-pronoun]')){
        if(btn.dataset.pePronoun === focusedPronoun){ try { btn.focus(); } catch(_) {} break; }
      }
    } else if(focusedQuiz){
      for(const btn of content.querySelectorAll('[data-pe-quiz]')){
        if(btn.dataset.peQuiz === focusedQuiz.q && btn.dataset.peIdx === focusedQuiz.idx){ try { btn.focus(); } catch(_) {} break; }
      }
    }
  }

  function capturePlayerEditInputs(){
    if(!playerEditState) return;
    const name = $('pe-name');
    const nickname = $('pe-nick');
    const age = $('pe-age');
    const nameMax = engine.playerNameMaxLength ? engine.playerNameMaxLength() : 6;
    if(name) playerEditState.name = name.value.slice(0, nameMax);
    if(nickname) playerEditState.nickname = nickname.value.slice(0, nameMax);
    if(age) playerEditState.age = Math.max(18, Math.min(40, parseInt(age.value) || 24));
  }

  function handlePlayerEditClick(target){
    // 颜色选择
    const colorOpt = target.closest('[data-pe-color]');
    if(colorOpt){
      capturePlayerEditInputs();
      playerEditState.bg = colorOpt.dataset.peColor;
      renderPlayerEdit();
      return true;
    }
    // 称谓选择
    const pronounOpt = target.closest('[data-pe-pronoun]');
    if(pronounOpt){
      capturePlayerEditInputs();
      playerEditState.pronoun = pronounOpt.dataset.pePronoun;
      renderPlayerEdit();
      return true;
    }
    // 性格问答选择
    const quizOpt = target.closest('[data-pe-quiz]');
    if(quizOpt){
      capturePlayerEditInputs();
      playerEditState.answers[quizOpt.dataset.peQuiz] = parseInt(quizOpt.dataset.peIdx);
      renderPlayerEdit();
      return true;
    }
    return false;
  }

  function savePlayer(){
    if(!playerEditState) return;
    capturePlayerEditInputs();
    const nameInput = $('pe-name');
    const nickInput = $('pe-nick');
    const ageInput = $('pe-age');
    const name = (nameInput?.value || '').trim() || '林夏';
    const nickname = (nickInput?.value || '').trim() || '夏夏';
    const age = Math.max(18, Math.min(40, parseInt(ageInput?.value) || 24));
    // 头像取姓名首字
    const avatar = name[0];
    const newAnswers = playerEditState.answers;
    const quiz = STORY.playerCustomization?.personalityQuiz || [];
    engine.updatePlayerProfile({
      name, nickname, avatar, age,
      bg: playerEditState.bg,
      pronoun: playerEditState.pronoun,
      answers: newAnswers
    });
    // 完成性问答题标志
    if(Object.keys(newAnswers).length >= quiz.length){
      engine.state.playerQuizDone = true;
      engine.emit('stateChange', engine.state);
    }
    playerEditState = null;
    toast('档案已保存');
    renderPlayer();
    showScreen('player');
    closePlayerEditModal(true);
  }

  // 监听主角变化刷新
  engine.on('playerChanged', ()=>{
    if(screens.player && screens.player.classList.contains('active')) renderPlayer();
  });
