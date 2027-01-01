/* ===== 霓虹心事 · UI：收集柜与线索解谜 =====
 * 本文件由 app.js 拆分而来（v0.1.7），代码逐字搬移；原 IIFE 顶层作用域改为全局脚本共享。
 */

  // ===== v0.0.10 收集柜 =====
  let collectionCurrentCat = 'all';
  function renderCollection(cat){
    collectionCurrentCat = cat || collectionCurrentCat;
    document.querySelectorAll('.collection-tab').forEach(t=>{
      t.classList.toggle('active', t.dataset.collCat === collectionCurrentCat);
    });
    const allItems = Object.values(STORY.collectibles || {});
    const total = allItems.length;
    const collected = engine.state.collected.length;
    $('collection-count').textContent = `${collected}/${total}`;
    const content = $('collection-content');
    let items = allItems;
    if(collectionCurrentCat !== 'all') items = items.filter(i=>i.cat === collectionCurrentCat);
    content.innerHTML = items.map(item=>{
      const isCollected = engine.state.collected.includes(item.id);
      return `<div class="coll-card ${isCollected?'':'locked'}">
        <div class="coll-card-icon">${isCollected ? item.icon : '❓'}</div>
        <div class="coll-card-name">${isCollected ? tEsc(item.name) : '未收集'}</div>
        <div class="coll-card-desc">${isCollected ? tEsc(item.desc) : '等待霓城的某一个瞬间…'}</div>
        ${isCollected ? `<div class="coll-card-how">${tEsc(item.how)}</div>` : ''}
      </div>`;
    }).join('');
    // 隐藏彩蛋
    const eggsEl = $('collection-eggs');
    const allEggs = Object.values(STORY.easterEggs || {});
    eggsEl.innerHTML = allEggs.map(egg=>{
      const seen = engine.state.easterEggsSeen[egg.id];
      return `<div class="coll-egg ${seen?'':'locked'}">
        <div class="coll-egg-icon">${seen ? egg.icon : '🔒'}</div>
        <div class="coll-egg-info">
          <div class="coll-egg-name">${seen ? tEsc(egg.name) : '???'}</div>
          <div class="coll-egg-desc">${seen ? tEsc(egg.desc) : '尚未触发'}</div>
        </div>
      </div>`;
    }).join('');
  }
  engine.on('itemCollected', ({item, itemId})=>{
    AudioSys.play('achieve');  // v0.1.7: 收集提示音
    // v0.9.275：点「新收集」直达图鉴。此前不传 onClick，落到默认的 openConversation('susu')——
    // 玩家点"新收集"却被丢进和苏苏的聊天（苏苏当时没消息时就是一片空白），反馈与预期完全不符。
    showNotif('susu', window.t('✦ 新收集：{name}', {name: window.t(item.name)}), ()=>{
      // v0.9.321：收集柜第 2 件才上线（APP_UNLOCK_RULES.collection: collected.length >= 2），
      // 首件明信片（新开局 intro_susu 发放）触发本事件时图鉴尚未解锁；旧回调点击 openApp('collection')
      // 会被解锁拦截成「这个 App 还没上线」死出口。未解锁改为展示物品名+描述，解锁后仍直达图鉴。
      const unlocked = window.__neonAppUnlock
        ? window.__neonAppUnlock.compute(engine.state).has('collection')
        : (engine.state.collected || []).length >= 2;
      if(unlocked && window.openApp){ window.openApp('collection'); return; }
      const itemName = window.t(item.name);
      const detail = `${item.icon || '✦'} ${itemName}${item.desc ? '：' + window.t(item.desc) : ''}`;
      if(typeof showMilestoneNotif === 'function') showMilestoneNotif(detail, 'egg', 4000);
      else toast(detail);
    });
    if(screens.collection && screens.collection.classList.contains('active')){
      renderCollection(collectionCurrentCat);
    }
  });
  engine.on('easterEggUnlocked', (eggs)=>{
    eggs.forEach(egg=>{
      showMilestoneNotif(window.t('✦ 彩蛋：{name}', {name: window.t(egg.name)}), 'egg', 3000);
    });
  });

  // ===== v0.0.10 线索本/解谜 =====
  let currentPuzzleId = null;
  // v0.9.173：从谜题详情返回线索本时把焦点还给刚打开的谜题卡片
  let puzzleReturnFocusId = null;
  function restorePuzzleFocus(){
    const id = puzzleReturnFocusId;
    puzzleReturnFocusId = null;
    if(!id) return;
    const buttons = document.querySelectorAll('#puzzles-content [data-puzzle]');
    for(const btn of buttons){
      if(btn.dataset.puzzle === id){ try { btn.focus(); } catch(_) {} break; }
    }
  }
  function renderPuzzles(){
    const content = $('puzzles-content');
    const puzzles = engine.getAllPuzzles();
    if(puzzles.length === 0){
      content.innerHTML = '<div class="shop-empty">' + window.t('暂无线索') + '</div>';
      return;
    }
    content.innerHTML = puzzles.map(p=>{
      const statusCls = p.solved ? 'solved' : '';
      const statusText = p.solved ? window.t('已解开') : (p.attemptCount > 0 ? window.t('已尝试 {n} 次', {n: p.attemptCount}) : window.t('未尝试'));
      const discoveredClues = p.clues.filter(c=>c.discovered).length;
      // v0.9.173：谜题卡片改原生按钮，键盘 Enter/Space 可进入详情
      return `<button type="button" class="puzzle-card ${statusCls}" data-puzzle="${p.id}">
        <span class="puzzle-card-title">
          <span>${tEsc(p.title)}</span>
          <span class="puzzle-card-status ${p.solved?'solved':''}">${statusText}</span>
        </span>
        <span class="puzzle-card-desc">${tEsc(p.desc)}</span>
        <span class="puzzle-card-meta">${window.t('线索 {a}/{b} · 点击进入', {a: discoveredClues, b: p.clues.length})}</span>
      </button>`;
    }).join('');
  }
  function openPuzzleDetail(puzzleId){
    currentPuzzleId = puzzleId;
    puzzleReturnFocusId = puzzleId;
    renderPuzzleDetail(puzzleId);
    showScreen('puzzleDetail');
    // v0.9.173：打开详情后焦点移入返回键，键盘/读屏不留在已隐藏的卡片上
    const back = document.querySelector('#puzzle-detail-screen .back-btn');
    if(back) back.focus();
  }
  function renderPuzzleDetail(puzzleId){
    const puzzle = STORY.puzzles?.[puzzleId];
    if(!puzzle) return;
    const progress = engine.state.puzzleProgress[puzzleId] || {};
    $('puzzle-detail-title').textContent = optTranslate(puzzle.title);
    const content = $('puzzle-detail-content');
    let html = `<div class="pd-desc">${tEsc(puzzle.desc)}</div>`;
    html += '<div class="pd-section-title">线索</div>';
    puzzle.clues.forEach(c=>{
      const discovered = engine.state.discoveredClues[c.id];
      html += `<div class="pd-clue">
        <div class="pd-clue-text">
          ${discovered ? tEsc(c.text) : '<span style="color:var(--ink-mute)">未发现线索 · 点击发现</span>'}
          ${discovered ? `<span class="pd-clue-digit">${c.digit}</span>` : ''}
        </div>
        ${!discovered ? `<button data-clue="${c.id}" style="margin-top:6px;padding:4px 10px;font-size:11px;background:rgba(255,255,255,0.05);color:var(--ink-mute);border:0.5px solid rgba(255,255,255,0.1);border-radius:6px;cursor:pointer;">翻开这条线索</button>` : ''}
      </div>`;
    });
    // 输入区
    if(progress.solved){
      html += `<div class="pd-result success">✓ ${escapeHtml(puzzle.onSuccess)}</div>`;
    } else {
      html += '<div class="pd-section-title" style="margin-top:18px;">输入答案</div>';
      html += `<div class="pd-input-row">
        <input type="text" class="pd-input" id="puzzle-answer-input" maxlength="4" placeholder="____" inputmode="numeric" enterkeyhint="send">
        <button class="pd-submit" data-action="submit-puzzle">提交</button>
      </div>`;
      // v0.3.4: 多级提示链——首次显示 1 条，每次失败多揭示 1 条（无 hints 时回退单条 hint）
      const hintList = puzzle.hints || (puzzle.hint ? [puzzle.hint] : []);
      if(hintList.length){
        const showN = Math.min(hintList.length, Math.max(1, (progress.attemptCount || 0) + 1));
        html += `<div class="pd-hint">${hintList.slice(0, showN).map(h=>escapeHtml(h)).join('<br>')}</div>`;
      }
      if(progress.attemptCount > 0){
        html += `<div class="pd-result fail">✗ ${escapeHtml(puzzle.onFail)}（已尝试 ${progress.attemptCount} 次）</div>`;
      }
    }
    content.innerHTML = html;
    // v0.9.300：答案输入框回车等价点「提交」（growth chunk，不占 core 体积）
    const pdInput = $('puzzle-answer-input');
    if(pdInput){
      pdInput.addEventListener('keydown', ev=>{
        if(ev.key === 'Enter'){ ev.preventDefault(); handlePuzzleSubmit(); }
      });
    }
  }
  function handlePuzzleSubmit(){
    const input = $('puzzle-answer-input');
    if(!input || !currentPuzzleId) return;
    const answer = input.value.trim();
    if(!answer){ toast('请输入答案'); return; }
    const r = engine.attemptPuzzle(currentPuzzleId, answer);
    if(r.solved){
      toast('谜题已解开');
    } else {
      toast(r.message || '答案不对');
    }
    renderPuzzleDetail(currentPuzzleId);
  }
  engine.on('puzzleSolved', ({puzzleId, puzzle, reward})=>{
    showMilestoneNotif(window.t('🔍 谜题解开：{title}', {title: window.t(puzzle.title)}), 'egg', 3000);
  });
