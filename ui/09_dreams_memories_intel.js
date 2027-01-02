/* ===== 霓虹心事 · UI：梦境、偶遇、回忆杀、苏苏情报、性格画像 =====
 * 本文件由 app.js 拆分而来（v0.1.7），代码逐字搬移；原 IIFE 顶层作用域改为全局脚本共享。
 */

  // ===== 梦境 =====
  function openDreamScreen(dreamId, dream){
    if(!dream) return;
    $('dream-title').textContent = optTranslate(dream.title);
    $('dream-desc').textContent = dream.desc;
    const opts = $('dream-options');
    opts.innerHTML = '';
    dream.options.forEach((opt, i)=>{
      const btn = document.createElement('button');
      btn.className = 'dream-opt';
      btn.textContent = optText(opt);
      btn.dataset.dreamOpt = dreamId;
      btn.dataset.optIdx = i;
      opts.appendChild(btn);
    });
    showScreen('dream');
  }
  engine.on('dreamStart', ({dreamId, dream})=>{
    openDreamScreen(dreamId, dream);
  });
  /* v0.9.236：梦境兜底——activeDream 挂着、界面却没弹出来时，把它补弹出来。
   * 实测（江屿线 8 分钟跑测）：状态里 `activeDream=dream_day3` 一直挂着，但 `#dream-screen` 从未 active，
   * 玩家在别处怎么点都没有任何反应：`待交互` 涨到 8、路线到 day10 还是「未选线」，
   * 整局再也推进不了。原因是梦境只由 `dreamStart` 一次性事件驱动——那次事件若在界面还没就绪、
   * 或被别的弹层挡着时被吞掉，就再没有第二次机会。
   * 兜底每秒对一次账：有 activeDream 但梦境界面没开，就重新渲染一次（来电、照片大图等真阻塞层优先）。
   */
  function ensureDreamVisible(){
    const id = engine.state && engine.state.activeDream;
    if(!id) return;
    if(screens.dream && screens.dream.classList.contains('active')) return;
    // v0.9.338：锁屏阶段不能补弹梦境（与 restorePendingUi / ensureFlashbackVisible 同口径）。
    // 带未结算梦境的存档刷新后，旧兜底每秒对账会把 lock-screen 切走直接弹出 dream-screen，
    // 绕过「继续游戏」锁屏；答完梦境还会直接回首页，玩家的锁屏入口/继续按钮从未生效。
    if(document.getElementById('lock-screen')?.classList.contains('active')) return;
    // v0.9.333：梦魇未结算/梦魇屏在时不能补弹梦境把梦魇盖掉。旧实现只避让来电/弹层，
    // 同夜梦境+梦魇共存时每秒兜底会把梦魇屏顶成梦境屏；答完梦境后 activeNightmare 残留且再无入口恢复。
    if(engine.state && engine.state.activeNightmare) return;
    if(document.querySelector('#nightmare-screen.active, #incoming-call.active')) return;            // 梦魇/来电优先
    // v0.9.343：旧判断 `.overlay-screen.open` 是死选择器（全仓从未给任何元素加 open），照片大图实际是
    // `#photo-view.active`，语音抽屉是 `#vm-overlay:not([hidden])`，旧兜底会在 1 秒内把玩家从大图/留言里切走
    // （切屏还会连带关掉抽屉）。档案编辑、约会场景、发动态同属正在交互的覆盖屏，先等玩家关闭/离开，
    // 下一轮每秒对账时再补弹未结算梦境。偶遇/闪回/来电/梦魇的优先级由上面的判断和 restorePendingUi 决定。
    if(document.querySelector('#photo-view.active, #player-edit-screen.active, #date-scene-screen.active, #post-moment-screen.active, #vm-overlay:not([hidden])')) return;
    const bar = document.getElementById('chat-input-bar');
    if(bar && !bar.hidden) return;                                         // 正在答会话里的选择，先答完
    if(document.querySelector('#narrator-choice-modal, #route-choice-modal, .gift-send-modal, #gift-send-modal')) return;
    const dream = engine.story && engine.story.dreams && engine.story.dreams[id];
    if(dream) openDreamScreen(id, dream);
  }
  if(typeof setInterval === 'function') setInterval(ensureDreamVisible, 1000);

  engine.on('dreamResolved', ({choice})=>{
    setUiTimeout(()=>{
      if(choice.shard) toast('✦ ' + t('获得记忆碎片：{shard}', {shard: choice.shard}));
    }, 500);
    // 碎片提示后恢复其余挂起交互，没有才回主屏（若 timeAdvance 随后触发会自动覆盖）
    // v0.9.334：梦境可能压住未结算偶遇（如后台梦境到点/刷新恢复顺序），旧实现直接 showScreen('home')
    // 会把偶遇留在 pendingInteractions 且 visitedEncounters 已标记，界面再无入口恢复；先走统一恢复。
    setUiTimeout(()=>{
      if(!screens.dream.classList.contains('active')) return;
      if(typeof restorePendingUi === 'function' && restorePendingUi()) return;
      showScreen('home');
    }, 1800);
  });

  // ===== 偶遇 =====
  engine.on('encounterTriggered', ({locId, enc})=>{
    showEncounter(enc);
  });
  engine.on('encounterEmpty', ()=>{
    toast('这里暂时没有新发现…');
  });

  // ===== 回忆杀 =====
  engine.on('memoryStart', ({memId, mem})=>{
    // 复用偶遇屏显示回忆
    showEncounter({
      id: memId,
      title: mem.title,
      desc: mem.desc,
      choice: { prompt:'', options: mem.options },
      isMemory: true,
      char: 'narrator'
    });
  });
  engine.on('memoryResolved', ({opt})=>{
    // v0.9.323：记住本次结算的回忆屏对象；延时回相册只认它，不能误伤 1.5 秒内新开的另一段回忆
    const resolvedEnc = currentEncounter && currentEncounter.isMemory ? currentEncounter : null;
    setUiTimeout(()=>{
      if(opt.shard) toast('✦ ' + t('获得回忆碎片：{shard}', {shard: opt.shard}));
    }, 300);
    setUiTimeout(()=>{
      if(resolvedEnc && currentEncounter === resolvedEnc && screens.encounter.classList.contains('active')) closeEncounter();
    }, 1500);
  });

  // ===== 苏苏情报 =====
  engine.on('intelReceived', ({id, intel})=>{
    toast('📨 苏苏发来一条情报');
  });

  // ===== 性格画像 =====
  function renderProfile(){
    const content = $('profile-content');
    const profile = engine.getPersonalityProfile();
    const p = engine.state.personality;
    if(profile.shards === 0 && p.active + p.passive + p.emotional + p.rational === 0){
      const invHtml = renderInvitationsList();
      content.innerHTML = '<div class="profile-empty">' + window.t('梦境尚未开始') + '<br>' + window.t('你的画像正在形成中…') + '</div>' + (invHtml || '');
      return;
    }
    // v0.9.12：主角名与碎片数量都走翻译（数量是拼接文字，用带占位符的模板）
    let html = '<div class="profile-hero"><div class="profile-hero-title">' + escapeHtml(optTranslate(engine.state.player?.name || '林夏')) + '</div><div class="profile-hero-sub">' + escapeHtml(window.t('已收集 {n} 个记忆碎片', {n: profile.shards})) + '</div></div>';
    // 三维画像
    const dims = [
      {label:'行动力', a:'active', b:'passive', aLabel:'主动', bLabel:'被动'},
      {label:'决策方式', a:'rational', b:'emotional', aLabel:'理性', bLabel:'感性'},
      {label:'依赖度', a:'independent', b:'dependent', aLabel:'独立', bLabel:'依赖'}
    ];
    // 倾向的完整说法（整词查字典，不用「主动」+「型」拼——拼接文字对不上字典）
    const traitWord = { 主动:'主动型', 被动:'被动型', 理性:'理性型', 感性:'感性型', 独立:'独立型', 依赖:'依赖型' };
    dims.forEach(d=>{
      const aVal = p[d.a], bVal = p[d.b];
      const total = aVal + bVal;
      const aPct = total > 0 ? (aVal / total) * 100 : 50;
      const bPct = total > 0 ? (bVal / total) * 100 : 50;
      const value = aVal > bVal ? traitWord[d.aLabel] : (bVal > aVal ? traitWord[d.bLabel] : '平衡型');   // 主动型 / 被动型 / 平衡型…
      const sideLabel = (label, n) => escapeHtml(window.t('{label} {n}', {label: window.t(label), n}));
      html += `<div class="profile-trait">
        <div class="profile-trait-dim">${tEsc(d.label)}</div>
        <div class="profile-trait-value">${tEsc(value)}</div>
        <div class="profile-trait-bar">
          <div class="profile-trait-fill ${d.a}" style="width:${aPct}%"></div>
        </div>
        <div style="display:flex;justify-content:space-between;margin-top:4px;font-size:11px;color:var(--ink-mute)">
          <span>${sideLabel(d.aLabel, aVal)}</span><span>${sideLabel(d.bLabel, bVal)}</span>
        </div>
      </div>`;
    });
    // 记忆碎片
    if(profile.shardDetails.length > 0){
      html += '<div class="profile-shards"><div class="profile-shards-title">记忆碎片</div>';
      profile.shardDetails.forEach(s=>{
        html += `<div class="profile-shard">
          <div class="profile-shard-title">✦ ${escapeHtml(s.shard || s.title)}</div>
          ${s.meaning ? `<div class="profile-shard-meaning">${escapeHtml(s.meaning)}</div>` : ''}
        </div>`;
      });
      html += '</div>';
    }
    // 回忆碎片
    if(profile.memoryShards && profile.memoryShards.length > 0){
      html += '<div class="profile-shards"><div class="profile-shards-title">回忆碎片</div>';
      profile.memoryShards.forEach(s=>{
        html += `<div class="profile-shard">
          <div class="profile-shard-title">✦ ${escapeHtml(s.shard || s.title)}</div>
          ${s.meaning ? `<div class="profile-shard-meaning">${escapeHtml(s.meaning)}</div>` : ''}
        </div>`;
      });
      html += '</div>';
    }
    // 邀约列表
    const invHtml = renderInvitationsList();
    if(invHtml) html += invHtml;
    content.innerHTML = html;
  }

  // 邀约列表渲染（嵌入性格画像App）
  function renderInvitationsList(){
    if(!STORY.invitations) return '';
    const entries = Object.entries(STORY.invitations);
    if(entries.length === 0) return '';
    let html = '<div class="profile-shards"><div class="profile-shards-title">' + window.t('邀约记录') + '</div>';
    entries.forEach(([id, inv])=>{
      const char = STORY.characters[inv.from] || {name:'?'};
      const resolved = engine.state.resolvedInvitations[id];
      const pending = engine.state.invitations.find(p=>p.id===id && p.status==='pending');
      let status = window.t('未触发'), cls = 'inv-pending';
      if(resolved === 'accepted'){ status = window.t('已赴约'); cls = 'inv-accepted'; }
      else if(resolved === 'declined'){ status = window.t('已拒绝'); cls = 'inv-declined'; }
      else if(resolved === 'missed'){ status = window.t('已错过'); cls = 'inv-missed'; }
      else if(pending){ status = window.t('待回复') + ' · ' + window.t(inv.schedule || '邀约'); cls = 'inv-active'; }
      else { status = window.t('尚未达成'); cls = 'inv-locked'; }
      html += `<div class="profile-shard ${cls}">
        <div class="profile-shard-title">${escapeHtml(optTranslate(char.avatar))} ${escapeHtml(window.t(char.name))} · ${escapeHtml(window.t(inv.schedule||'邀约'))}</div>
        <div class="profile-shard-meaning">${escapeHtml(window.t(inv.text))}</div>
        <div style="margin-top:4px;font-size:11px;color:var(--ink-mute)"><span>${escapeHtml(window.t('状态：'))}</span>${escapeHtml(status)}</div>
      </div>`;
    });
    html += '</div>';
    return html;
  }
