/* ===== 霓虹心事 · UI：来电 UI 与通话脚本 =====
 * 本文件由 app.js 拆分而来（v0.1.7），代码逐字搬移；原 IIFE 顶层作用域改为全局脚本共享。
 */

  // ===== 来电 =====
  /* v0.9.277：通话计时与真实时长
   * 修前两处玩家可见的假数据：
   *   1) 接听后 `#call-timer` 只是 `hidden=false`，从来没写过文本，也没有任何计时——
   *      玩家看到「通话中」下面一块空白，不知道自己聊了多久；
   *   2) `addCallLog(from,'incoming','03:24')` 写死 3 分 24 秒，聊 8 秒和聊 5 分钟记录都一样。
   * 现在接听时按墙钟计时、每秒刷新 mm:ss，结束时把真实时长回填到通话记录那一条。
   * 计时器走 setUiTimeout 并按秒续排（不引入 interval），读档/重置时随 uiTimers 一起清掉。
   */
  let callTimerHandle = null;
  let callStartedAt = 0;

  function formatCallElapsed(ms){
    const total = Math.max(0, Math.floor(ms / 1000));
    const mm = String(Math.floor(total / 60)).padStart(2, '0');
    const ss = String(total % 60).padStart(2, '0');
    return `${mm}:${ss}`;
  }

  function stopCallTimer(){
    if(callTimerHandle){
      window.clearTimeout(callTimerHandle);
      if(typeof uiTimers !== 'undefined' && uiTimers && uiTimers.delete) uiTimers.delete(callTimerHandle);
      callTimerHandle = null;
    }
  }

  function tickCallTimer(){
    callTimerHandle = null;
    const el = $('call-timer');
    if(!el || el.hidden) return;
    if(!callStartedAt) return;
    el.textContent = formatCallElapsed(Date.now() - callStartedAt);
    callTimerHandle = setUiTimeout(tickCallTimer, 1000);
  }

  function startCallTimer(call){
    stopCallTimer();
    callStartedAt = Date.now();
    if(call) call.startedAt = callStartedAt;
    const el = $('call-timer');
    if(el){ el.textContent = '00:00'; el.hidden = false; }
    callTimerHandle = setUiTimeout(tickCallTimer, 1000);
  }

  function finishCallTimer(call){
    const startedAt = (call && call.startedAt) || callStartedAt;
    const elapsed = startedAt ? (Date.now() - startedAt) : 0;
    const text = formatCallElapsed(elapsed);
    stopCallTimer();
    const el = $('call-timer');
    if(el) el.textContent = text;   // 结束前 1.5 秒仍显示最终时长，别中途跳回空白
    if(call && call.logRef && typeof call.logRef === 'object'){
      call.logRef.duration = text;
      // 直接改引用不会触发重绘，补一次状态广播让通话记录页拿到新时长
      if(engine && typeof engine.emit === 'function') engine.emit('stateChange', engine.state);
    }
    return text;
  }

  // v0.9.327：阻塞式剧情决策弹窗（旁白选择 #narrator-choice-modal / 路线选择 #route-choice-modal）打开期间，
  // 定时来电会被切到弹窗背后，且 #incoming-call 被 openDecisionModal 设为 inert，玩家必须选完才能看到/接听。
  // 旧实现 25 秒未接倒计时照常走：读完长选项后，来电已在背后被记成「未接来电」并留语音。
  // 现在弹窗打开期间暂停来电未接倒计时，最后一个决策弹窗关闭后再重新给满 25 秒并补响一次铃声。
  const decisionPausedCallIds = new Set();
  function blockingDecisionModalOpen(){
    return !!document.querySelector('#narrator-choice-modal, #route-choice-modal');
  }
  function syncIncomingCallPause(){
    if(typeof engine === 'undefined' || !engine.pauseCallMiss) return;
    if(blockingDecisionModalOpen()){
      const id = window._currentCall && window._currentCall.eventId;
      if(id && engine.pauseCallMiss(id)) decisionPausedCallIds.add(id);
      return;
    }
    if(decisionPausedCallIds.size === 0) return;
    const ids = [...decisionPausedCallIds];
    decisionPausedCallIds.clear();
    let resumedId = null;
    ids.forEach(id=>{
      if(engine.resumeCallMiss(id, 25000)) resumedId = id;
    });
    const call = window._currentCall;
    if(resumedId && call && call.eventId === resumedId && screens.incomingCall){
      // 路线选择弹窗会先 showScreen('home')；若弹窗打开期间来电一直在背后响，恢复时要把来电屏切回前台
      if(!screens.incomingCall.classList.contains('active')) showScreen('incomingCall');
      try { AudioSys.play('ring'); } catch(_) {}
      if(!screens.incomingCall.contains(document.activeElement)){
        const accept = screens.incomingCall.querySelector('[data-call="accept"]');
        if(accept){ try { accept.focus({ preventScroll: true }); } catch(_) {} }
      }
    }
  }
  function resetDecisionCallPause(){
    decisionPausedCallIds.clear();
  }

  function showIncomingCall({from, name, script, eventId}){
    AudioSys.play('ring');  // v0.1.7: 来电铃声
    const char = STORY.characters[from];
    $('call-name').textContent = window.t(name || char?.name || '');
    $('call-bg').style.background = `radial-gradient(ellipse at center, ${char?.bg || '#2a2f5a'}, #000)`;
    $('call-label').textContent = window.t('来电…');
    $('call-actions').hidden = false;
    $('call-timer').hidden = true;
    $('call-script').hidden = true;
    showScreen('incomingCall');
    window._currentCall = {from, name, script, eventId, step:0};
    // v0.9.327：triggerCall 先 emit incomingCall 再挂未接定时器，放到微任务里等定时器挂好后再按弹窗状态决定是否暂停
    Promise.resolve().then(syncIncomingCallPause);
  }
  engine.on('incomingCall', (call)=>{
    showIncomingCall(call);
  });

  // v0.9.328：通话界面收起时先尝试恢复被来电打断的阻塞剧情屏（闪回/梦魇/偶遇等），没有再回首页
  // v0.9.342：结局态来电收尾统一回结局屏。旧实现只在「拒接」里判 ended，接听完（1.5 秒后）与漏接都走
  // resumeAfterCall/restorePendingUi 失败回退 showScreen('home')——已结局存档挂着来电时，接完或漏接都会
  // 被丢回主屏，和拒接/读档行为不一致；把 ended 判定收进统一收尾入口，三种结束方式一致回结局屏。
  function resumeAfterCall(){
    if(engine.state && engine.state.ended && engine.state.lastEndingId && screens.ending){
      showScreen('ending');
      return true;
    }
    if(typeof restorePendingUi === 'function' && restorePendingUi()) return true;
    return false;
  }
  // v0.9.342：漏接监听从 social chunk（ui/11）挪回 core：冷启/刷新恢复挂起来电时，social chunk 还没预取完
  // 或加载失败，25 秒漏接定时器到点后没有人清 _currentCall / 收起来电屏，界面会卡在已漏接的来电页
  // （引擎已删 pending 并记 missed，玩家仍能点接听/挂断）。通话生命周期监听与来电屏同在 core。
  engine.on('callMissed', (eventId)=>{
    if(window._currentCall?.eventId === eventId){
      window._currentCall = null;
      if(screens.incomingCall?.classList.contains('active')){
        // v0.9.328：漏接后也要恢复被来电打断的剧情屏（闪回/梦魇/偶遇等），不能一律丢回首页
        if(!resumeAfterCall()) showScreen('home');
      }
    }
    toast('未接来电');
  });
  function handleCallAction(action){
    const call = window._currentCall;
    if(!call) return;
    if(action === 'accept'){
      engine.answerCall(call.eventId);
      $('call-actions').hidden = true;
      $('call-label').textContent = window.t('通话中');
      $('call-timer').hidden = false;
      $('call-script').hidden = false;
      // v0.9.277：先记一条 "00:00" 占位（接听即落记录，玩家中途退出也不丢），
      // 通话结束时按真实时长回填；同时把计时器跑起来。
      call.logRef = engine.addCallLog(call.from, 'incoming', '00:00');
      startCallTimer(call);
      runCallScript(call);
    } else if(action === 'decline'){
      engine.declineCall(call.eventId);
      window._currentCall = null;
      // v0.9.36/v0.9.342：读回已结局存档时可能还挂着来电，挂断后回结局屏；统一由 resumeAfterCall 判定。
      if(!resumeAfterCall()){
        showScreen('home');
      }
      toast('已挂断');
    }
  }

  function runCallScript(call){
    const scriptEl = $('call-script');
    scriptEl.innerHTML = '';
    call.step = 0;
    function nextStep(){
      if(call.step >= call.script.length){
        // 通话结束：触发后续事件（通过 engine 的 afterEvent 链）
        $('call-label').textContent = window.t('通话结束');
        finishCallTimer(call);
        const evt = engine.story.events[call.eventId];
        const finishedCall = call;
        setUiTimeout(()=>{
          // v0.9.330：1.5 秒等待期内可能已来了另一通电话并被接听。只有 _currentCall 仍是本通来电时
          // 才清引用并恢复剧情屏/回首页；否则旧延时会把接听中的新来电界面踢回首页（脚本与计时器还在跑却看不见）。
          // evt.then 属于本通电话的剧情后续，无论前台是否已被新来电接管都照常派发。
          if(window._currentCall === finishedCall){
            // v0.9.328：先清当前来电，再恢复被这通电话打断的闪回等剧情屏；没有才回首页
            window._currentCall = null;
            if(!resumeAfterCall()) showScreen('home');
          }
          if(evt && evt.then) engine.scheduleEvent(evt.then);
        }, 1500);
        return;
      }
      const line = call.script[call.step];
      if(line.who === 'choice'){
        const choices = document.createElement('div');
        choices.className = 'choices';
        line.options.forEach((opt)=>{
          const btn = document.createElement('button');
          btn.textContent = optText(opt);
          btn.onclick = (e)=>{
            e.stopPropagation();
            engine.applyEffects(mergeOptionEffects(opt));
            choices.remove();
            // 防御：then:0 视为"继续下一步"，避免无限循环
            call.step = (typeof opt.then === 'number' && opt.then > 0) ? opt.then : call.step + 1;
            nextStep();
          };
          choices.appendChild(btn);
        });
        scriptEl.appendChild(choices);
        scriptEl.scrollTop = scriptEl.scrollHeight;
      } else {
        const lineDiv = document.createElement('div');
        lineDiv.className = 'line';
        const speaker = line.who === 'me' ? `<span class="you">${escapeHtml(window.t('你'))}：</span>` : `<span class="speaker">${escapeHtml(window.t(call.name))}：</span>`;
        lineDiv.innerHTML = speaker + tEsc(line.text);
        scriptEl.appendChild(lineDiv);
        scriptEl.scrollTop = scriptEl.scrollHeight;
        call.step++;
        setUiTimeout(nextStep, 1100);
      }
    }
    nextStep();
  }
