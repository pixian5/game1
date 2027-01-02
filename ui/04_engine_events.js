  const _t = (typeof window.t === 'function') ? window.t : (x => x);  // v0.5.3（E4）
/* ===== 霓虹心事 · UI：引擎事件订阅（消息送达、状态刷新、限时回复等） =====
 * 本文件由 app.js 拆分而来（v0.1.7），代码逐字搬移；原 IIFE 顶层作用域改为全局脚本共享。
 */

  // ===== 引擎事件 =====
  engine.on('stateChange', ()=>{
    updateBadges();
    if(screens.messages.classList.contains('active')) renderConvList();
    // v0.9.57：朋友圈 UI 已拆到 social chunk，首屏状态变化时允许尚未加载。
    if(typeof updateMomentsBadge === 'function') updateMomentsBadge();
  });
  engine.on('timeChange', updateTimeDisplay);
  engine.on('conversationUpdate', ({id, conv})=>{
    updateBadges();
    if(screens.messages.classList.contains('active')) renderConvList();
    if(currentConvId === id && screens.chat.classList.contains('active')){
      renderChatBody(id);
      $('chat-status').textContent = conv.typing ? window.t('正在输入…') : window.t('在线');
    }
  });
  engine.on('messageReceived', ({from, text})=>{
    if(from === 'narrator'){
      // 旁白以 toast 展示
      toast(text);
      return;
    }
    showNotif(from, text);
  });

  // 选项触发：若玩家正在该会话则立即显示，否则 engine 已挂起 pendingChoice
  // v0.6.6（P1-4）：首支剧情曲解锁 → 引导去音乐 App / 开环境音乐（只提醒一次）
  engine.on('musicUnlocked', (m)=>{
    if(!engine.state.flags.music_guide_shown && m && m.title){
      engine.state.flags.music_guide_shown = true;
      setUiTimeout(()=>{
        toast(`🎧 已解锁 ${m.title}——去「音乐」App 听，或在设置开启环境音乐`);
      }, 1200);
    }
  });

  engine.on('choicePrompt', ({convId, choice, conv})=>{
    /* v0.9.279：群聊选项（convId 形如 'group:<gid>'，conv 是群对象）必须先分流。
     * 此前群选项也掉进下面的单聊逻辑：
     *   ① 观赏模式走 engine.sendMessage('group:xxx') → conversations 里没有这个 key → 静默 return，
     *      效果与 thenEvent 全丢。实测 day6 聚餐投票：pendingChoice 被清、群内无「我」的消息、
     *      group_dinner_* flag 一个都没写，结果消息 group_neon_wave2_after 永不派发，
     *      day7 的三种聚餐现场（按 flag 分歧）整段不触发 —— 观赏模式下主线断链。
     *   ② 非观赏模式走 else 分支 showNotif('group:xxx')，而通知栈按 STORY.characters[from] 取头像，
     *      群 id 不是角色 → 直接 return，玩家一条提示都收不到。
     * 现在：观赏模式改用 sendGroupMessage 真结算；非观赏且正停在该群则立刻亮选项，其余交给群未读角标。 */
    const groupIdOf = (typeof convId === 'string' && convId.indexOf('group:') === 0) ? convId.slice('group:'.length) : null;
    if(groupIdOf){
      if(engine.state.watchMode && choice.options && choice.options.length > 0 && !choice.isInvitation){
        const autoOpt = choice.options[engine.pickAutoChoice(choice.options)];
        const delay = STORY.watchMode?.autoAdvanceDelay || 1500;
        engine._setTimeout(()=>{
          if(!engine.state.watchMode) return;
          const g = engine.state.groups[groupIdOf];
          if(!g) return;
          if(g.pendingChoice && g.pendingChoice !== choice) return;   // 已换成别的选择，不动
          engine.sendGroupMessage(groupIdOf, autoOpt.text, engine.normalizeOptionEffects(autoOpt));
          toast('🎬 ' + t('观赏自动选：{opt}', {opt: t(autoOpt.text)}));
        }, delay);
        return;
      }
      // 选项文字/提示由 showGroupChoice 自己渲染；玩家不在这群时只留角标，不打扰
      if(currentGroupId === groupIdOf && screens.groupChat.classList.contains('active')){
        showGroupChoice(groupIdOf, choice);
      }
      return;
    }
    // v0.0.13 观赏模式：自动选择（用 engine._setTimeout 集中管理，读档/关闭时清理）
    if(engine.state.watchMode && choice.options && choice.options.length > 0 && !choice.isInvitation){
      const autoIdx = engine.pickAutoChoice(choice.options);
      const autoOpt = choice.options[autoIdx];
      const delay = STORY.watchMode?.autoAdvanceDelay || 1500;
      engine._setTimeout(()=>{
        // 二次校验：定时器触发时观赏模式仍开启才执行
        if(!engine.state.watchMode) return;
        // v0.9.11：只清掉「当时亮出的那一个」。若期间它已被系统清理、队列里的下一个已亮出，
        // 这里不能把新的那个一并清掉（否则它的后续事件会丢）。
        if(conv && conv.pendingChoice && conv.pendingChoice !== choice) return;
        if(conv){ conv.pendingChoice = null; }
        engine.sendMessage(convId, autoOpt.text, engine.normalizeOptionEffects(autoOpt));
        toast('🎬 ' + t('观赏自动选：{opt}', {opt: t(autoOpt.text)}));   // v0.9.12：选项文字也走翻译
      }, delay);
      return;
    }
    if(convId === 'narrator'){
      // 旁白决策：直接弹模态框
      showNarratorChoice(choice);
    } else if(currentConvId === convId && screens.chat.classList.contains('active')){
      showChatChoice(convId, choice);
    } else {
      // 给个提示通知
      showNotif(convId, choice.prompt);
    }
  });

  // v0.9.11：某个「正在亮出」的选择被系统清理（目前只有「邀约超时被错过」这一种情况）。
  // 玩家正停在这个会话、选项条上显示的就是它时，立即收起，
  // 避免玩家去点一个已经失效的邀约（更糟的是会误清掉刚亮出来的下一个选择）。
  engine.on('choicePurged', ({convIds}={})=>{
    if(!Array.isArray(convIds) || !convIds.includes(currentConvId)) return;
    const conv = engine.state.conversations[currentConvId];
    if(conv && conv.pendingChoice) return;       // 队列里的下一个已经亮出来，界面已刷新，不动
    clearChatTimeout(currentConvId);
    const bar = $('chat-input-bar');
    if(bar) bar.hidden = true;
    const opts = $('chat-options');
    if(opts) opts.innerHTML = '';
    const sr = $('chat-choice-sr'); if(sr) sr.textContent = '';   // v0.9.167：选项被系统清掉，播报区一起清
  });

  function showNarratorChoice(choice){
    if(!choice || !Array.isArray(choice.options) || choice.options.length === 0) return;
    let modal = document.getElementById('narrator-choice-modal');
    // v0.9.169：旧弹窗若还在（连续旁白选择），先经控制器关闭且不恢复焦点，把最早那次焦点带给新弹窗
    const carryFocus = modal ? closeDecisionModal(modal, false) : null;
    modal = document.createElement('div');
    modal.id = 'narrator-choice-modal';
    // v0.9.243：320 宽 + 200% 字号下「提示语 + 三个长选项」总高超过屏幕，原实现 justify-content:center 且不可滚，
    // 实测第三条选项 top=672（vh=568）——阻塞决策，玩家看不到也点不到，游戏卡死。
    // 改为可滚 + 用子元素的 auto 外边距居中：内容不满一屏仍然居中，超过一屏时从顶部开始排并且能滚到底。
    // v0.9.340：z-index 从 160 提到 191（高于 .overlay-screen 的 185 和 .time-adv 的 190）。旧层级下，
    // 弹窗打开期间若来电/梦境/约会等浮层屏激活，它会被浮层屏盖住（对方又被弹窗设为 inert 点不动），
    // 真实玩家只看到一屏死界面；提升后决策弹窗始终绘制在最上层，仍低于 toast/状态栏(200) 与里程碑通知(2000)。
    modal.style.cssText = 'position:absolute;inset:0;background:rgba(0,0,0,0.88);backdrop-filter:blur(8px);z-index:191;display:flex;flex-direction:column;justify-content:flex-start;align-items:center;padding:24px 16px;overflow-y:auto;animation:fadeIn .18s ease;';
    modal.innerHTML = `
      <div id="narrator-choice-prompt" style="font-family:var(--serif);font-size:15px;color:var(--ink-dim);margin:auto 0 20px;text-align:center;line-height:1.9;letter-spacing:0.05em;max-width:300px;">
        ${escapeHtml(_t(choice.prompt))}
      </div>
      <div style="display:flex;flex-direction:column;gap:10px;width:100%;max-width:280px;margin-bottom:auto;">
        ${choice.options.map((opt, i)=>`
          <button type="button" class="chat-opt" data-narrator-choice="${i}" style="padding:14px;">
            ${escapeHtml(_t(opt.text))}
            ${opt.hint?`<span style="color:var(--ink-mute);font-size:11px;display:block;margin-top:4px;">${escapeHtml(_t(opt.hint))}</span>`:''}
          </button>
        `).join('')}
      </div>
    `;
    document.getElementById('phone').appendChild(modal);
    // v0.9.169：模态语义（dialog / aria-modal / 以提示语命名）+ 背景 inert + 焦点移入首项与 Tab 循环
    openDecisionModal(modal, 'narrator-choice-prompt', carryFocus);
    modal.querySelectorAll('[data-narrator-choice]').forEach(btn=>{
      btn.onclick = (e)=>{
        e.stopPropagation();
        const idx = parseInt(btn.dataset.narratorChoice);
        const opt = choice.options[idx];
        closeDecisionModal(modal);   // v0.9.169：撤销背景 inert 并把焦点还给打开前的元素
        engine.sendMessage('narrator', opt.text, opt.effects);
      };
    });
  }

  /* v0.9.163：选项栏是 position:absolute 吸底浮层，会盖住消息区最后几条。
   * 之前 .chat-body 写死 padding-bottom:100px，而 320 屏 + 三条选项的栏高实测 239px，
   * 最新一条消息被盖掉 138.8px——玩家看不到自己在回什么。
   * 这里用 ResizeObserver + MutationObserver 把栏高实时写进消息区下内边距：
   * 栏隐藏/未渲染时还原 CSS 默认值；至少留 96px 给消息，避免超大字号下把消息区压没。
   */
  function installChatBarInset(barId, bodyId){
    const bar = $(barId), body = $(bodyId);
    if(!bar || !body || bar.dataset.insetWired === '1') return;
    bar.dataset.insetWired = '1';
    // 「用户是否贴着底部」：只在他本来就看着最新消息时才自动滚到底，
    // 否则翻旧消息时会被新消息强行拽下去。重新排版（字号/语言变化）不触发 scroll 事件，
    // 所以这个值会保留上一次滚动后的判断，正好用来决定要不要跟到底部。
    // 只有「用户自己往上翻」才解除贴底：滚动条触底重新贴回。
    // 不能用 scroll 事件直接把 stick 置 false——字号/语言变化时浏览器的滚动锚定会动 scrollTop，
    // 那不是用户意图，否则一改字号就再也不跟到底部了。
    let stick = true;
    const atBottom = ()=> body.scrollHeight - body.scrollTop - body.clientHeight < 40;
    const leaveBottom = ()=>{ stick = false; };
    body.addEventListener('scroll', ()=>{ if(atBottom()) stick = true; }, { passive: true });
    body.addEventListener('wheel', leaveBottom, { passive: true });
    body.addEventListener('touchmove', leaveBottom, { passive: true });
    body.addEventListener('keydown', (e)=>{ if(['PageUp', 'ArrowUp', 'Home'].includes(e.key)) stick = false; });
    const apply = ()=>{
      if(bar.hidden || !bar.offsetHeight){ body.style.paddingBottom = ''; return; }
      const cap = Math.max(bar.offsetHeight + 4, body.clientHeight - 96);
      // v0.9.168：只取 body−96 会在 320×480 短屏 + 真 Firefox 200% 字号（逐元素放大回退）时失守：
      // 标题栏字号翻倍把消息区挤到 354px，body−96=258 反而小于栏高 262，最新消息被盖 3.8px。
      // 新口径：消息区 96px 保底与「不遮最新消息」冲突时优先不遮——下内边距至少 栏高+4px。
      body.style.paddingBottom = Math.min(bar.offsetHeight + 12, cap) + 'px';
      if(stick) body.scrollTop = body.scrollHeight;
      // v0.9.281：选项栏高度变了，「有新消息 ↓」胶囊要跟着抬到栏上方
      if(typeof nmPlace === 'function') nmPlace(bodyId === 'group-chat-body' ? 'group' : 'chat');
    };
    if(typeof ResizeObserver === 'function'){
      const barRO = new ResizeObserver(apply);
      barRO.observe(bar);
      // 观察最后一条消息：字号/语言切换只改排版不改 DOM，栏高也可能被上限卡住不变，
      // 这时只有最后一条消息的尺寸变化能提醒我们重新贴底。
      let lastEl = null;
      const msgRO = new ResizeObserver(apply);
      const watchLast = ()=>{
        const kids = body.children;
        const el = kids[kids.length - 1] || null;
        if(el === lastEl) return;
        if(lastEl) { try { msgRO.unobserve(lastEl); } catch (_) {} }
        lastEl = el;
        if(lastEl) msgRO.observe(lastEl);
      };
      watchLast();
      new MutationObserver(()=>{ watchLast(); apply(); }).observe(body, { childList: true });
    } else {
      window.addEventListener('resize', apply);
    }
    new MutationObserver(apply).observe(bar, { attributes: true, attributeFilter: ['hidden'] });
    apply();
  }

  function showChatChoice(convId, choice){
    installChatBarInset('chat-input-bar', 'chat-body');
    const bar = $('chat-input-bar');
    if(!choice || !Array.isArray(choice.options) || choice.options.length === 0){
      if(bar) bar.hidden = true;
      const sr = $('chat-choice-sr'); if(sr) sr.textContent = '';   // v0.9.167：收起时清掉读屏播报文本
      return;
    }
    if(bar) delete bar.dataset.answered;   // v0.8.6：新选择重置防重复标记
    const promptText = _t(choice.prompt);
    $('chat-prompt').textContent = promptText;
    // v0.9.167：读屏播报——新回复选项出现时把提示语写进常驻的 sr-only 状态区
    const srStatus = $('chat-choice-sr');
    if(srStatus) srStatus.textContent = promptText;
    const opts = $('chat-options');
    const timeoutBar = $('chat-timeout-bar');
    const freeInput = $('chat-free-input');
    opts.innerHTML = '';
    // v0.8.1: 只清理当前会话的旧计时器；截止时间固定，切会话/重开只重建视图
    clearChatTimeout(convId);
    if(choice.timeout && !(choice.dueAt > 0)) choice.dueAt = Date.now() + choice.timeout * 1000;
    timeoutBar.hidden = true;
    freeInput.hidden = true;
    const expired = choice.timeout && choice.dueAt <= Date.now();
    // v0.9.298：解锁输入栏必须放在分支之前——旧实现只在普通选项分支末尾写 bar.hidden=false，
    // 自由输入分支提前 return，导致 #chat-input-bar 一直 hidden，输入框与发送钮都看不见（潜伏缺陷）。
    bar.hidden = false;

    // 自由输入模式
    if(choice.freeInput){
      opts.hidden = true;
      freeInput.hidden = false;
      const field = $('chat-free-input-field');
      field.value = '';
      field.placeholder = choice.freeInput.placeholder || '输入你想说的话…';
      field.focus();
      field.dataset.convId = convId;
      field.dataset.keywords = JSON.stringify(choice.freeInput.keywords || []);
      field.dataset.defaultEffect = JSON.stringify(choice.freeInput.defaultEffect || {});
      // v0.9.304：回车等价点「发送」（与其它单行输入框的键盘对称性保持一致）；
      // 监听只挂一次，用 enterBound 标记去重，避免重复绑导致重复提交。
      if(!field.dataset.enterBound){
        field.dataset.enterBound = '1';
        field.addEventListener('keydown', (ev)=>{
          if(ev.key === 'Enter'){
            ev.preventDefault();
            handleFreeSend(false);
          }
        });
      }
      // 限时
      if(choice.timeout){
        if(expired){ setUiTimeout(()=> handleFreeSend(true), 0); return; }
        startTimeout(convId, choice.dueAt, choice.timeout * 1000, ()=> handleFreeSend(true));
      }
      return;
    }

    // 普通选项模式
    opts.hidden = false;
    choice.options.forEach((opt)=>{
      const btn = document.createElement('button');
      btn.className = 'chat-opt';
      // v0.9.167：读屏无障碍——显式按钮类型 + 用提示语作为可访问描述（聚焦按钮时先读到问题）
      btn.type = 'button';
      btn.setAttribute('aria-describedby', 'chat-prompt');
      // v0.0.16: 当 showOptionHints 开启时，追加智能提示
      const smartHint = engine.getOptionHint(opt);
      const hintHtml = opt.hint ? ` <span style="color:var(--ink-mute);font-size:11px">(${escapeHtml(_t(opt.hint))})</span>` : '';
      const smartHintHtml = smartHint ? ` <span class="chat-opt-smart-hint">💡 ${escapeHtml(smartHint)}</span>` : '';
      btn.innerHTML = escapeHtml(optText(opt)) + hintHtml + smartHintHtml;
      btn.onclick = (e)=>{
        e.stopPropagation();
        // v0.8.6：防重复——点击后立即禁用全部选项按钮并清空容器，
        // 防止快速连点导致同一选择被发送多次（商业级测试发现的真 bug）
        if(bar.dataset.answered === '1') return;
        bar.dataset.answered = '1';
        [...bar.querySelectorAll('.chat-opt')].forEach(b => b.disabled = true);
        clearChatTimeout(convId);
        const conv = engine.state.conversations[convId];
        // v0.9.11：只清掉「界面上显示的这一个」。如果它已被系统清理（如邀约超时）、
        // 队列里的下一个已经亮出，说明这次点击已经过期，直接忽略，
        // 否则会把刚亮出的下一个选择一并清掉（它的后续事件就丢了）。
        if(conv && conv.pendingChoice !== choice){
          // 过期点击：按当前真实状态重绘（有新选择就显示新的，没有就收起）
          if(conv.pendingChoice) showChatChoice(convId, conv.pendingChoice);
          else bar.hidden = true;
          return;
        }
        if(conv) conv.pendingChoice = null;
        engine.sendMessage(convId, opt.text, mergeOptionEffects(opt));
        bar.hidden = true;
        opts.innerHTML = '';
        const sr = $('chat-choice-sr'); if(sr) sr.textContent = '';   // v0.9.167：作答后清掉播报文本
      };
      opts.appendChild(btn);
    });

    // 限时回复
    if(choice.timeout){
      const applyDefault = ()=>{
        // 超时自动选择默认项（最后一个或标记为 default 的）
        const defaultIdx = choice.options.findIndex(o=>o.default) !== -1
          ? choice.options.findIndex(o=>o.default)
          : choice.options.length - 1;
        const opt = choice.options[defaultIdx];
        const conv = engine.state.conversations[convId];
        if(conv) conv.pendingChoice = null;
        engine.sendMessage(convId, opt.text, mergeOptionEffects(opt));
        bar.hidden = true;
        const sr = $('chat-choice-sr'); if(sr) sr.textContent = '';
        toast('（沉默）');
      };
      if(expired){ setUiTimeout(applyDefault, 0); return; }
      startTimeout(convId, choice.dueAt, choice.timeout * 1000, applyDefault);
    }
  }

  function startTimeout(convId, dueAt, totalMs, onTimeout){
    const bar = $('chat-timeout-bar');
    const fill = $('chat-timeout-fill');
    const text = $('chat-timeout-text');
    bar.hidden = false;
    bar.classList.remove('urgent');
    clearChatTimeout(convId);
    const item = {handle:null, dueAt, totalMs, onTimeout};
    chatTimeouts.set(convId, item);
    function tick(){
      const remain = Math.max(0, dueAt - Date.now());
      const pct = Math.min(100, (remain / Math.max(1, totalMs)) * 100);
      fill.style.width = pct + '%';
      text.textContent = Math.ceil(remain / 1000) + 's';
      if(remain < totalMs * 0.3) bar.classList.add('urgent');
      if(remain <= 0){
        chatTimeouts.delete(convId);
        if(timeoutTimer){ clearTimeout(timeoutTimer); timeoutTimer = null; }
        onTimeout();
        return;
      }
      item.handle = setUiTimeout(tick, 100);
      timeoutTimer = item.handle;
    }
    tick();
  }

  function safeJSON(str, fallback){
    try { return JSON.parse(str); } catch(e){ return fallback; }
  }
  function handleFreeSend(isTimeout){
    const field = $('chat-free-input-field');
    const bar = $('chat-input-bar');
    // v0.9.305：防重复派发——与普通选项的 bar.dataset.answered 守卫一致，作答后再触发
    // （重复回车、按钮被程序/失焦异常再次触发、超时回调与手动同时命中）直接忽略，
    // 避免同一选择二次入列、effects 被重复叠加。answered 标记在 showChatChoice 开头重置。
    if(bar.dataset.answered === '1') return;
    const convId = field.dataset.convId;
    if(!convId) return;
    bar.dataset.answered = '1';
    const text = field.value.trim();
    const keywords = safeJSON(field.dataset.keywords || '[]', []);
    const defaultEffect = safeJSON(field.dataset.defaultEffect || '{}', {});
    clearChatTimeout(convId);
    const conv = engine.state.conversations[convId];
    if(conv) conv.pendingChoice = null;
    let matched = null;
    if(text){
      for(const kw of keywords){
        if(kw.words && kw.words.some(w=> text.includes(w))){ matched = kw; break; }
      }
    }
    const finalText = text || '……';
    const finalEffects = matched ? {...(matched.effects||{})} : {...defaultEffect};
    engine.sendMessage(convId, finalText, finalEffects);
    bar.hidden = true;
    // 清掉输入框残留值与会话 id，避免下一选择亮出前残留旧文本/陈旧会话指向
    field.value = '';
    delete field.dataset.convId;
    const sr = $('chat-choice-sr'); if(sr) sr.textContent = '';
    if(matched && matched.reply){
      setUiTimeout(()=> toast(matched.reply), 1200);
    }
  }

  function showTimeAdvanceOverlay(text){
    $('time-adv-text').textContent = text || '时间流逝…';
    $('time-adv').hidden = false;
  }
  engine.on('timeAdvance', ({text})=>{
    showTimeAdvanceOverlay(text);
  });
  engine.on('timeAdvanceEnd', ()=>{
    $('time-adv').hidden = true;
    updateTimeDisplay();
  });
