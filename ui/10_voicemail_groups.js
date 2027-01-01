/* ===== 霓虹心事 · UI：语音信箱与多人聊天群 =====
 * 本文件由 app.js 拆分而来（v0.1.7），代码逐字搬移；原 IIFE 顶层作用域改为全局脚本共享。
 */

  // ===== 语音信箱（v0.7.3 深化：未听计数/筛选、详情抽屉、波形播放）=====
  // 通关一次后这里会攒下 6 条以上留言，成了常驻功能；此前只有「一行摘要 + 播放/回拨」，
  // 且整条 item 是点击死区（样式写了 cursor:pointer 却没绑事件）。本版重做。
  //
  // v0.7.3：剧情文本英译出口——此前留言正文直接 escapeHtml 输出，英文模式下显示中文原文。
  const VMT = (text, vars) => (typeof window.t === 'function')
    ? window.t(text, vars)
    : (vars ? String(text).replace(/\{(\w+)\}/g, (m, k) => (k in vars ? vars[k] : m)) : text);

  let vmFilter = 'all';     // 列表筛选：'all' 全部 | 'unheard' 未听
  let vmOpenId = null;      // 详情抽屉当前展示的留言 id
  let vmPlay = null;        // 播放状态 {id, total, elapsed, paused, stopTick}；纯 UI 态，不入存档
  // v0.9.171：详情抽屉的模态无障碍状态（背景 inert 列表、监听器）与关闭后的焦点归还目标
  let vmModalState = null;
  let vmReturnFocusId = null;

  // 秒 → m:ss
  function fmtVmTime(sec){
    const s = Math.max(0, Math.round(sec));
    return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
  }
  // 稳定伪随机波形：以留言 id 作种子，保证同一条每次打开高度一致，不会闪
  function vmWaveHeights(id, count){
    let h = 2166136261;
    const src = String(id);
    for(let i = 0; i < src.length; i++) h = ((h ^ src.charCodeAt(i)) * 16777619) >>> 0;
    const out = [];
    for(let i = 0; i < count; i++){
      h = (h * 1103515245 + 12345) >>> 0;
      out.push(28 + ((h >>> 16) % 73));   // 28%~100%
    }
    return out;
  }
  // 100ms 节拍定时器：返回停止函数。走 setUiTimeout 以便随 resetTransientUi 统一清理
  function setUiInterval(fn, ms){
    let stopped = false;
    const tick = ()=>{
      if(stopped) return;
      fn();
      if(!stopped) setUiTimeout(tick, ms);
    };
    setUiTimeout(tick, ms);
    return ()=>{ stopped = true; };
  }
  function vmById(vmId){
    return (engine.state.voicemails || []).find(v => v.id === vmId) || null;
  }
  // 留言的展示形态：时长以原文为准（数据源），正文按当前语言显示。
  // 注意顺序——剧情翻译包的 key 是「含前缀的完整原文」（如「（语音信箱 6"）：……霓城没雾。」），
  // 所以必须先整条翻译再剥前缀；反过来先剥前缀就永远查不到译文（v0.7.3 实测踩到）。
  function vmDisplay(vm){
    const src = engine.voicemailMeta(vm.text);
    const localized = engine.voicemailMeta(VMT(vm.text));
    return {durationSec: src.durationSec, body: localized.body || src.body};
  }
  function vmUnreadCount(){
    return (engine.state.voicemails || []).filter(vm => !vm.heard).length;
  }

  // v0.9.175：列表级重绘前记录焦点操作（打开按钮/播放按钮），重绘后把焦点还给同一条留言的新节点
  function vmListFocusKey(list){
    const active = document.activeElement;
    if(!active || !list.contains(active) || !active.dataset) return null;
    if(active.dataset.vmOpen) return {attr: 'vmOpen', value: active.dataset.vmOpen, selector: '.vm-open-btn'};
    if(active.dataset.vmToggle) return {attr: 'vmToggle', value: active.dataset.vmToggle, selector: '.vm-play-btn'};
    return null;
  }
  function restoreVmListFocus(list, keep){
    if(!keep) return;
    const target = Array.from(list.querySelectorAll(keep.selector)).find(b => b.dataset[keep.attr] === keep.value);
    if(target){
      try { target.focus(); } catch(_) {}
      return;
    }
    // 目标条目已从当前筛选消失（如未听筛选里起播即标已听）：落回当前筛选按钮，避免焦点掉回 body
    const fallback = document.querySelector('[data-vm-filter].active') || document.querySelector('[data-phone-tab="voicemail"]');
    if(fallback){ try { fallback.focus(); } catch(_) {} }
  }
  function renderVoicemails(){
    const list = $('voicemail-list');
    if(!list) return;
    const keepFocus = vmListFocusKey(list);
    list.innerHTML = '';
    const all = engine.state.voicemails || [];
    const unheard = all.filter(vm => !vm.heard);
    const shown = vmFilter === 'unheard' ? unheard : all;

    // index.html 里的中文只是首屏占位，这里按当前语言刷一遍，保证英文模式下新 UI 也是英文
    const vmTab = document.querySelector('[data-phone-tab="voicemail"]');
    if(vmTab){
      const dot = vmTab.querySelector('.tab-dot');
      vmTab.textContent = VMT('语音信箱');
      if(dot) vmTab.appendChild(dot);
    }
    document.querySelectorAll('[data-vm-filter]').forEach(b=>{
      b.textContent = VMT(b.dataset.vmFilter === 'all' ? '全部' : '未听');
      // v0.9.175：同步筛选按钮按下态，读屏可知道当前在看「全部」还是「未听」
      b.setAttribute('aria-pressed', String(b.dataset.vmFilter === vmFilter));
    });
    const readAllBtn = $('vm-read-all');
    if(readAllBtn) readAllBtn.textContent = VMT('全部标为已听');

    const hint = $('vm-filter-hint');
    if(hint) hint.textContent = all.length === 0 ? '' : VMT('共 {n} 条 · 未听 {m}', {n: all.length, m: unheard.length});
    if(readAllBtn) readAllBtn.disabled = unheard.length === 0;

    if(shown.length === 0){
      const title = all.length === 0 ? '还没有留言' : '没有未听的留言';
      const sub = all.length === 0 ? '电话打来却没接的时候，对方会在这里留下几秒钟的话。' : '所有留言都听过了。';
      list.innerHTML = `<div class="vm-empty">${escapeHtml(VMT(title))}<span class="vm-empty-sub">${escapeHtml(VMT(sub))}</span></div>`;
      updateVmBadges();
      restoreVmListFocus(list, keepFocus);
      return;
    }
    shown.forEach(vm => list.appendChild(vmListItem(vm)));
    updateVmBadges();
    restoreVmListFocus(list, keepFocus);
  }

  function vmListItem(vm){
    const char = STORY.characters[vm.from] || {name:'未知', avatar:'?', bg:'#3a3a5a'};
    const meta = vmDisplay(vm);
    const isPlaying = !!(vmPlay && vmPlay.id === vm.id && !vmPlay.paused);
    const item = document.createElement('div');
    item.className = 'voicemail-item' + (vm.heard ? '' : ' unheard') + (isPlaying ? ' playing' : '');
    item.dataset.vmItem = vm.id;
    // v0.9.171：整条改为主内容原生按钮 + 并列播放按钮——键盘/读屏可打开详情，且不再嵌套交互控件
    item.innerHTML = `
      <button type="button" class="vm-open-btn" data-vm-open="${escapeHtml(vm.id)}">
        <span class="vm-icon">${avatarImg(char)}</span>
        <span class="vm-info">
          <span class="vm-top">
            <span class="vm-name">${escapeHtml(VMT(char.name))}</span>
            ${vm.heard ? '' : '<span class="vm-new-dot"></span>'}
            <span class="vm-dur">${escapeHtml(fmtVmTime(meta.durationSec))}</span>
          </span>
          <span class="vm-text">${escapeHtml(meta.body)}</span>
          <span class="vm-meta">${escapeHtml(VMT('第 {day} 天', {day: vm.day}))} ${escapeHtml(vm.time)}</span>
        </span>
      </button>
      <button type="button" class="vm-play-btn" data-vm-toggle="${escapeHtml(vm.id)}" aria-label="${escapeHtml(VMT(isPlaying ? '暂停留言' : '播放留言'))}">${isPlaying ? '❙❙' : '▶'}</button>
    `;
    return item;
  }

  // App 徽标 + tab 红点：挂进 updateBadges 统一入口，读档/开局/收到新留言都能刷新
  function updateVmBadges(){
    const n = vmUnreadCount();
    const dot = $('phone-vm-dot');
    if(dot) dot.hidden = n === 0;
    const badge = $('badge-phone');
    if(!badge) return;
    if(n > 0){ badge.textContent = String(n); badge.hidden = false; }
    else { badge.hidden = true; }
  }

  // ===== 播放控制 =====
  function toggleVmPlay(vmId){
    if(vmPlay && vmPlay.id === vmId){
      if(vmPlay.paused) resumeVmPlayback();
      else pauseVmPlayback();
      return;
    }
    startVmPlayback(vmId);
  }
  function startVmPlayback(vmId){
    const vm = vmById(vmId);
    if(!vm) return;
    stopVmPlayback();
    const total = engine.voicemailMeta(vm.text).durationSec;
    // 起播即标记已听：与旧版一致（点过播放就算听过），并触发「留言录音」收集品
    engine.playVoicemail(vmId);
    AudioSys.play('vmStart');
    AudioSys.startVoicemail(vm.from);
    vmPlay = {id: vmId, total, elapsed: 0, paused: false, stopTick: null};
    vmPlay.stopTick = setUiInterval(vmTick, 100);
    renderVoicemails();                          // 未听 → 已听
    if(vmOpenId === vmId) openVmDetail(vmId);    // 详情内的按钮/已听态同步重绘
    updateVmPlayUi();
  }
  function pauseVmPlayback(){
    if(!vmPlay || vmPlay.paused) return;
    vmPlay.paused = true;
    AudioSys.stopVoicemail();
    updateVmPlayUi();
  }
  function resumeVmPlayback(){
    if(!vmPlay || !vmPlay.paused) return;
    const vm = vmById(vmPlay.id);
    vmPlay.paused = false;
    AudioSys.startVoicemail(vm ? vm.from : null);
    updateVmPlayUi();
  }
  function stopVmPlayback(){
    if(!vmPlay) return;
    if(vmPlay.stopTick) vmPlay.stopTick();
    vmPlay = null;
    AudioSys.stopVoicemail();
    updateVmPlayUi();
  }
  function finishVmPlayback(){
    if(!vmPlay) return;
    const id = vmPlay.id;
    stopVmPlayback();
    AudioSys.play('vmEnd');
    renderVoicemails();
    if(vmOpenId === id) openVmDetail(id);
  }
  function vmTick(){
    if(!vmPlay || vmPlay.paused) return;
    vmPlay.elapsed = Math.min(vmPlay.total, vmPlay.elapsed + 0.1);
    if(vmPlay.elapsed >= vmPlay.total){ finishVmPlayback(); return; }
    updateVmPlayUi();
  }
  // 拖动进度条跳转：保持当前播放/暂停态，暂停时拖动不自动续播
  function seekVmByEvent(e){
    if(!vmPlay) return;
    const bar = $('vm-progress');
    if(!bar) return;
    const rect = bar.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
    vmPlay.elapsed = vmPlay.total * ratio;
    updateVmPlayUi();
  }

  // 只更新 DOM 上的播放态（不整体重渲染，避免把正在播放的节点换掉）
  function updateVmPlayUi(){
    const playing = !!(vmPlay && !vmPlay.paused);
    const toggle = document.querySelector('.vm-play-toggle');
    if(toggle){
      toggle.textContent = playing ? '❙❙' : '▶';
      // v0.9.171：按钮文字是符号，读屏名称需随播放/暂停态同步切换
      toggle.setAttribute('aria-label', VMT(playing ? '暂停留言' : '播放留言'));
    }
    const elapsedEl = $('vm-elapsed');
    if(elapsedEl) elapsedEl.textContent = vmPlay ? fmtVmTime(vmPlay.elapsed) : '0:00';
    renderVmProgress();
    document.querySelectorAll('.voicemail-item').forEach(el=>{
      const isPlaying = !!(vmPlay && vmPlay.id === el.dataset.vmItem && !vmPlay.paused);
      el.classList.toggle('playing', isPlaying);
      const btn = el.querySelector('.vm-play-btn');
      if(btn){
        btn.textContent = isPlaying ? '❙❙' : '▶';
        btn.setAttribute('aria-label', VMT(isPlaying ? '暂停留言' : '播放留言'));
      }
    });
  }
  function renderVmProgress(){
    const fill = $('vm-progress-fill'), knob = $('vm-progress-knob');
    const ratio = (vmPlay && vmPlay.total > 0) ? Math.min(1, vmPlay.elapsed / vmPlay.total) : 0;
    if(fill) fill.style.width = (ratio * 100) + '%';
    if(knob) knob.style.left = (ratio * 100) + '%';
    // v0.9.171：同步 slider 的 aria-valuenow / aria-valuetext，读屏可读出已播秒数与总长
    const progress = $('vm-progress');
    if(progress && vmPlay){
      progress.setAttribute('aria-valuenow', String(Math.round(vmPlay.elapsed)));
      progress.setAttribute('aria-valuetext', fmtVmTime(vmPlay.elapsed) + ' / ' + fmtVmTime(vmPlay.total));
    }
    const bars = document.querySelectorAll('#vm-wave .vm-wave-bar');
    const lit = Math.round(ratio * bars.length);
    const playing = !!(vmPlay && !vmPlay.paused);
    bars.forEach((b, i)=>{
      b.classList.toggle('played', i < lit);
      b.classList.toggle('head', playing && i === lit - 1);
    });
  }
  function buildVmWave(vmId){
    const wave = $('vm-wave');
    if(!wave) return;
    wave.innerHTML = '';
    vmWaveHeights(vmId, 34).forEach(h=>{
      const bar = document.createElement('span');
      bar.className = 'vm-wave-bar';
      bar.style.height = h + '%';
      wave.appendChild(bar);
    });
  }

  // ===== 详情抽屉（v0.9.171：模态无障碍）=====
  // 可聚焦控件列表：抽屉内的按钮与进度条（跳过隐藏/禁用项）
  function vmFocusables(overlay){
    return [...overlay.querySelectorAll('button:not([disabled]), [href], [tabindex]:not([tabindex="-1"])')]
      .filter(el => el.offsetParent !== null);
  }
  // 打开抽屉模态：dialog 语义 + 背景 inert + Tab 循环 + 焦点首入 + 外部焦点兜底
  function openVmModal(overlay){
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-labelledby', 'vm-sheet-title');
    const inerted = [];
    if(overlay.parentElement){
      for(const sib of overlay.parentElement.children){
        if(sib === overlay || sib.inert) continue;
        sib.inert = true;
        inerted.push(sib);
      }
    }
    const onKeydown = (e)=>{
      if(e.key !== 'Tab') return;
      const list = vmFocusables(overlay);
      if(!list.length) return;
      const first = list[0], last = list[list.length - 1];
      const active = document.activeElement;
      if(e.shiftKey){
        if(active === first || !overlay.contains(active)){ e.preventDefault(); last.focus(); }
      } else if(active === last || !overlay.contains(active)){
        e.preventDefault(); first.focus();
      }
    };
    const onFocusIn = (e)=>{
      if(!overlay.isConnected || overlay.hidden || overlay.contains(e.target)) return;
      const list = vmFocusables(overlay);
      if(list.length) list[0].focus();
    };
    overlay.addEventListener('keydown', onKeydown);
    document.addEventListener('focusin', onFocusIn);
    vmModalState = { inerted, onKeydown, onFocusIn };
  }
  function closeVmModal(overlay){
    if(!vmModalState) return;
    overlay.removeEventListener('keydown', vmModalState.onKeydown);
    document.removeEventListener('focusin', vmModalState.onFocusIn);
    for(const sib of vmModalState.inerted){
      try { sib.inert = false; } catch(_) {}
    }
    vmModalState = null;
  }
  // 重绘前记录当前焦点控件的标识，重绘后尽量把焦点留在同一个操作上
  function vmActiveControlKey(overlay){
    const active = document.activeElement;
    if(!active || !overlay.contains(active)) return null;
    if(active.id === 'vm-progress') return '#vm-progress';
    for(const attr of ['data-vm-close', 'data-vm-toggle', 'data-vm-read', 'data-vm-del', 'data-vm-callback']){
      if(active.hasAttribute(attr)) return '[' + attr + ']';
    }
    return null;
  }
  function openVmDetail(vmId){
    const vm = vmById(vmId);
    if(!vm) return;
    const overlay = $('vm-overlay');
    if(!overlay) return;
    const wasOpen = !overlay.hidden && !!vmModalState;
    const focusKey = wasOpen ? vmActiveControlKey(overlay) : null;
    vmOpenId = vmId;
    // 首次打开记录来源留言 id，供关闭后把焦点还给对应列表按钮；重绘不覆盖
    if(!wasOpen) vmReturnFocusId = vmId;
    const char = STORY.characters[vm.from] || {name:'未知', avatar:'?'};
    const meta = vmDisplay(vm);
    overlay.innerHTML = `
      <div class="vm-sheet">
        <div class="vm-sheet-head">
          <div class="vm-sheet-avatar">${avatarImg(char)}</div>
          <div>
            <div class="vm-sheet-title" id="vm-sheet-title">${escapeHtml(VMT(char.name))}</div>
            <div class="vm-sheet-sub">${escapeHtml(VMT('第 {day} 天', {day: vm.day}))} ${escapeHtml(vm.time)} · ${escapeHtml(fmtVmTime(meta.durationSec))}</div>
          </div>
          <button type="button" class="vm-sheet-close" data-vm-close aria-label="${escapeHtml(VMT('关闭'))}">×</button>
        </div>
        <div class="vm-player">
          <div class="vm-wave" id="vm-wave"></div>
          <div class="vm-progress" id="vm-progress" role="slider" tabindex="0" aria-label="${escapeHtml(VMT('播放进度'))}" aria-valuemin="0" aria-valuemax="${meta.durationSec}" aria-valuenow="0" aria-valuetext="${escapeHtml(fmtVmTime(0))} / ${escapeHtml(fmtVmTime(meta.durationSec))}">
            <div class="vm-progress-track"></div>
            <div class="vm-progress-fill" id="vm-progress-fill"></div>
            <div class="vm-progress-knob" id="vm-progress-knob"></div>
          </div>
          <div class="vm-player-row">
            <button type="button" class="vm-play-toggle" data-vm-toggle="${escapeHtml(vm.id)}" aria-label="${escapeHtml(VMT('播放留言'))}">▶</button>
            <span class="vm-time" id="vm-elapsed">0:00</span>
            <span class="vm-time total" id="vm-total">${escapeHtml(fmtVmTime(meta.durationSec))}</span>
          </div>
        </div>
        <div class="vm-body">${escapeHtml(meta.body)}</div>
        <div class="vm-sheet-actions">
          ${vm.callbackEvent ? `<button type="button" class="vm-sheet-btn primary" data-vm-callback="${escapeHtml(vm.id)}">${escapeHtml(VMT('回拨'))}</button>` : ''}
          <button type="button" class="vm-sheet-btn" data-vm-read="${escapeHtml(vm.id)}"${vm.heard ? ' disabled' : ''}>${escapeHtml(VMT(vm.heard ? '已听完' : '标记已听'))}</button>
          <button type="button" class="vm-sheet-btn danger" data-vm-del="${escapeHtml(vm.id)}">${escapeHtml(VMT('删除'))}</button>
        </div>
      </div>
    `;
    overlay.hidden = false;
    buildVmWave(vm.id);
    const progress = $('vm-progress');
    if(progress){
      progress.addEventListener('click', seekVmByEvent);
      // v0.9.171：slider 键盘支持（方向键 5% 步进，Home/End 首尾；仅已有播放/暂停态时生效）
      progress.addEventListener('keydown', e=>{
        if(!vmPlay) return;
        const step = Math.max(1, vmPlay.total * 0.05);
        if(e.key === 'ArrowRight' || e.key === 'ArrowUp'){
          vmPlay.elapsed = Math.min(vmPlay.total, vmPlay.elapsed + step);
        } else if(e.key === 'ArrowLeft' || e.key === 'ArrowDown'){
          vmPlay.elapsed = Math.max(0, vmPlay.elapsed - step);
        } else if(e.key === 'Home'){
          vmPlay.elapsed = 0;
        } else if(e.key === 'End'){
          vmPlay.elapsed = vmPlay.total;
        } else {
          return;
        }
        updateVmPlayUi();
        e.preventDefault();
      });
    }
    updateVmPlayUi();
    if(!wasOpen){
      openVmModal(overlay);
      const list = vmFocusables(overlay);
      if(list.length) list[0].focus();
    } else {
      // 重绘后恢复原操作控件焦点（已禁用/消失时落回第一个可聚焦控件，避免焦点掉回 body）
      const target = focusKey ? overlay.querySelector(focusKey) : null;
      const list = vmFocusables(overlay);
      if(target && !target.disabled) target.focus();
      else if(list.length) list[0].focus();
    }
  }
  function closeVmDetail(restoreFocus = true){
    stopVmPlayback();      // 关抽屉即停，避免合上面板后声音还在走
    vmOpenId = null;
    const overlay = $('vm-overlay');
    if(!overlay) return;
    closeVmModal(overlay);
    overlay.hidden = true;
    overlay.innerHTML = '';
    overlay.removeAttribute('role');
    overlay.removeAttribute('aria-modal');
    overlay.removeAttribute('aria-labelledby');
    const returnId = vmReturnFocusId;
    vmReturnFocusId = null;
    // v0.9.171：关闭后焦点归还打开它的列表按钮（清屏 resetTransientUi 传 false 不抢焦点）
    if(restoreFocus && returnId){
      const buttons = document.querySelectorAll('#voicemail-list [data-vm-open]');
      for(const btn of buttons){
        if(btn.dataset.vmOpen === returnId){
          try { btn.focus(); } catch(_) {}
          break;
        }
      }
    }
  }
  // 删除走二次确认（留言不可恢复）：首次点击转为待确认，3.5s 无操作自动复原
  function confirmDeleteVm(vmId, btn){
    if(btn.dataset.vmPending === '1'){
      stopVmPlayback();
      engine.deleteVoicemail(vmId);
      closeVmDetail(false);
      renderVoicemails();
      // v0.9.171：被删条目已移除，焦点落到剩余第一条留言，没有则回语音信箱 tab
      const next = document.querySelector('#voicemail-list [data-vm-open]');
      if(next) next.focus();
      else {
        const tab = document.querySelector('[data-phone-tab="voicemail"]');
        if(tab) tab.focus();
      }
      toast('留言已删除');
      return;
    }
    btn.dataset.vmPending = '1';
    btn.classList.add('pending');
    btn.textContent = VMT('确认删除？');
    setUiTimeout(()=>{
      if(!btn.isConnected) return;
      delete btn.dataset.vmPending;
      btn.classList.remove('pending');
      btn.textContent = VMT('删除');
    }, 3500);
  }

  // 电话 tabs 切换
  document.addEventListener('click', e=>{
    const tab = e.target.closest('[data-phone-tab]');
    if(tab){
      stopVmPlayback();   // v0.7.3：切走语音信箱面板时停播
      const tabName = tab.dataset.phoneTab;
      document.querySelectorAll('.phone-tab').forEach(t=>t.classList.remove('active'));
      tab.classList.add('active');
      document.querySelectorAll('[data-phone-panel]').forEach(p=>{
        p.hidden = p.dataset.phonePanel !== tabName;
      });
      return;
    }
    const filterBtn = e.target.closest('[data-vm-filter]');
    if(filterBtn){
      vmFilter = filterBtn.dataset.vmFilter;
      document.querySelectorAll('[data-vm-filter]').forEach(b=> b.classList.toggle('active', b === filterBtn));
      renderVoicemails();
      return;
    }
    if(e.target.closest('#vm-read-all')){
      const n = engine.markAllVoicemailsRead ? engine.markAllVoicemailsRead() : 0;
      renderVoicemails();
      // v0.9.175：「全部标为已听」点完自身变 disabled 会把焦点甩回 body，转交给当前筛选按钮
      const readAll = $('vm-read-all');
      if(readAll && readAll.disabled && (!document.activeElement || document.activeElement === document.body || document.activeElement === readAll)){
        const activeFilter = document.querySelector('[data-vm-filter].active');
        if(activeFilter) activeFilter.focus();
      }
      toast(n > 0 ? VMT('已标记 {n} 条为听完', {n}) : VMT('没有未听的留言'));
      return;
    }
    if(e.target.closest('[data-vm-close]')){ closeVmDetail(); return; }
    const toggleBtn = e.target.closest('[data-vm-toggle]');
    if(toggleBtn){ toggleVmPlay(toggleBtn.dataset.vmToggle); return; }
    const readBtn = e.target.closest('[data-vm-read]');
    if(readBtn){
      engine.markVoicemailRead(readBtn.dataset.vmRead);
      renderVoicemails();
      if(vmOpenId) openVmDetail(vmOpenId);
      toast('已标记为听完');
      return;
    }
    const delBtn = e.target.closest('[data-vm-del]');
    if(delBtn){ confirmDeleteVm(delBtn.dataset.vmDel, delBtn); return; }
    const cbBtn = e.target.closest('[data-vm-callback]');
    if(cbBtn){
      stopVmPlayback();
      engine.callbackVoicemail(cbBtn.dataset.vmCallback);
      closeVmDetail();
      toast('正在回拨…');
      return;
    }
    const openBtn = e.target.closest('[data-vm-open]');
    if(openBtn){ openVmDetail(openBtn.dataset.vmOpen); return; }
    const overlay = e.target.closest('#vm-overlay');
    if(overlay){ closeVmDetail(); return; }
  });

  // 新留言到达 / 状态变化时刷新计数（玩家此时可能不在电话 App 内）
  engine.on('voicemailReceived', ()=>{ updateVmBadges(); });
  engine.on('voicemailUpdate', ()=>{ updateVmBadges(); });
  engine.on('voicemailDeleted', ()=>{ updateVmBadges(); });

  // ===== 多人聊天群 =====
  // v0.9.172：从群聊页返回群列表时把焦点还给刚打开的群聊按钮
  let groupReturnFocusId = null;
  function restoreGroupFocus(){
    const id = groupReturnFocusId;
    groupReturnFocusId = null;
    if(!id) return;
    const buttons = document.querySelectorAll('#group-list [data-group]');
    for(const btn of buttons){
      if(btn.dataset.group === id){
        try { btn.focus(); } catch(_) {}
        break;
      }
    }
  }
  function renderGroupList(){
    const list = $('group-list');
    // v0.9.172：重绘前记住列表内焦点群聊，重绘后恢复
    const active = document.activeElement;
    const focusedGroup = active && list.contains(active) && active.closest('[data-group]')
      ? active.closest('[data-group]').dataset.group : null;
    list.innerHTML = '';
    const groups = engine.state.groups;
    const entries = Object.entries(groups);
    if(entries.length === 0){
      list.innerHTML = '<div style="padding:40px 20px;text-align:center;color:var(--ink-mute);font-size:13px;">' + window.t('还没有群聊') + '</div>';
      return;
    }
    entries.forEach(([id, g])=>{
      const last = g.messages[g.messages.length-1];
      // v0.9.172：群聊项改用原生按钮，键盘/读屏可进入群聊
      const item = document.createElement('button');
      item.type = 'button';
      // v0.9.237：群聊同样存在「已读但还挂着待答选择」的不可见状态（单聊在 0.9.236 已修）
      const groupWaiting = !!(g.pendingChoice || (Array.isArray(g.choiceQueue) && g.choiceQueue.length));
      item.className = 'conv-item' + (g.unread>0?' unread':'') + (groupWaiting?' has-pending-choice':'');
      item.dataset.group = id;
      const preview = last ? VMT(STORY.characters[last.from]?.name || '') + ': ' + last.text : VMT('暂无消息');
      item.innerHTML = `
        <span class="group-avatar">${VMT('群')}</span>
        <span class="group-info">
          <span class="conv-top">
            <span class="conv-name">${escapeHtml(VMT(g.name))}</span>
            <span class="conv-time">${last?.time || ''}</span>
          </span>
          <span class="group-preview">${g.typing?`<span style="color:var(--accent)">${VMT('正在输入…')}</span>`:escapeHtml(preview)}</span>
        </span>
        ${g.unread>0?`<span class="conv-unread">${g.unread}</span>`:''}
        ${groupWaiting && !(g.unread>0)?`<span class="conv-pending" title="${escapeHtml(VMT('有一个选择还没回答'))}" aria-label="${escapeHtml(VMT('有一个选择还没回答'))}">?</span>`:''}
      `;
      list.appendChild(item);
    });
    updateGroupBadge();
    if(focusedGroup){
      const buttons = list.querySelectorAll('[data-group]');
      for(const btn of buttons){
        if(btn.dataset.group === focusedGroup){
          try { btn.focus(); } catch(_) {}
          break;
        }
      }
    }
  }
  function updateGroupBadge(){
    let total = 0;
    Object.values(engine.state.groups).forEach(g=>{
      const waiting = g.pendingChoice || (Array.isArray(g.choiceQueue) && g.choiceQueue.length);
      total += Math.max(Number(g.unread) || 0, waiting ? 1 : 0);
    });
    const badge = $('badge-groups');
    if(total > 0){ badge.textContent = total; badge.hidden = false; }
    else { badge.hidden = true; }
  }
  function openGroupChat(groupId){
    currentGroupId = groupId;
    const g = engine.state.groups[groupId];
    if(!g) return;
    $('group-chat-name').textContent = VMT(g.name);
    $('group-chat-members').textContent = window.t('{n} 位成员', {n: g.members.length});   // v0.9.12：走翻译模板
    renderGroupChatBody(groupId);
    engine.markGroupRead(groupId);
    updateGroupBadge();
    $('group-chat-input-bar').hidden = true;
    const groupChoiceSr = $('group-chat-choice-sr'); if(groupChoiceSr) groupChoiceSr.textContent = '';   // v0.9.167：清掉上一个群残留的读屏播报
    groupReturnFocusId = groupId;
    showScreen('groupChat');
    // v0.9.172：打开群聊后焦点移入群聊页返回键
    const groupBack = document.querySelector('#group-chat-screen .back-btn');
    if(groupBack) groupBack.focus();
    // v0.9.317：延时弹出前校验仍停在该群并读取最新 pendingChoice，
    // 防止 400ms 内返回并打开另一群聊时，上一群的投票/选项串到新群屏幕上。
    if(g.pendingChoice){
      setUiTimeout(()=>{
        if(currentGroupId !== groupId || !screens.groupChat.classList.contains('active')) return;
        const cur = engine.state.groups[groupId] && engine.state.groups[groupId].pendingChoice;
        if(cur) showGroupChoice(groupId, cur);
      }, 400);
    }
    setUiTimeout(()=>{
      const body = $('group-chat-body');
      body.scrollTop = body.scrollHeight;
      nmBottom('group', groupId);   // v0.9.281：打开群聊即视为看到最新
    }, 50);
  }
  function renderGroupChatBody(groupId){
    const g = engine.state.groups[groupId];
    const body = $('group-chat-body');
    /* v0.9.280：同单聊——重绘不得把正在翻旧消息的玩家拽回底部。
     * 群聊这条路径尤其频繁：一条 batch 会连发 3~4 条，每条都触发 groupUpdate → 全量重绘，
     * 实测玩家用真实手势翻到顶部后，一条新群消息就把 scrollTop 从 0 拽到 3606（到底）。 */
    const wasAtBottom = body.scrollHeight - body.scrollTop - body.clientHeight < 40;
    const prevTop = body.scrollTop;
    body.innerHTML = '';
    let prevDay = 0;   // v0.9.209：群聊同样按天插分隔
    g.messages.forEach(m=>{
      const mDay = (typeof m.day === 'number' && m.day >= 1) ? m.day : prevDay;
      if(prevDay >= 1 && mDay > prevDay){   // 只在日期前进时插，补发来的更早日期不画
        const sep = document.createElement('div');
        sep.className = 'msg-day-sep';
        sep.textContent = window.t('第 {day} 天', {day: mDay});
        body.appendChild(sep);
      }
      prevDay = mDay;
      const div = document.createElement('div');
      if(m.from === 'me'){
        div.className = 'msg send';
        div.textContent = optTranslate(m.text);
      } else {
        div.className = 'msg recv';
        const char = STORY.characters[m.from];
        const tag = document.createElement('span');
        tag.className = 'speaker-tag ' + m.from;
        tag.textContent = VMT(char?.name || m.from);
        div.appendChild(tag);
        div.appendChild(document.createTextNode(m.text));
      }
      const time = document.createElement('span');
      time.className = 'time';
      time.textContent = m.time || '';
      div.appendChild(time);
      body.appendChild(div);
    });
    if(g.typing){
      const t = document.createElement('div');
      t.className = 'typing-indicator';
      t.innerHTML = '<span></span><span></span><span></span>';
      body.appendChild(t);
    }
    if(wasAtBottom){
      body.scrollTop = body.scrollHeight;
    } else {
      body.scrollTop = Math.min(Math.max(prevTop, 0), Math.max(0, body.scrollHeight - body.clientHeight));
    }
    nmSync('group', groupId, wasAtBottom);   // v0.9.281：群聊同款「有新消息 ↓」提示
  }
  function showGroupChoice(groupId, choice){
    installChatBarInset('group-chat-input-bar', 'group-chat-body');   // v0.9.163：群聊输入条同样吸底
    const bar = $('group-chat-input-bar');
    if(!choice || !Array.isArray(choice.options) || choice.options.length === 0){
      if(bar) bar.hidden = true;
      return;
    }
    bar.hidden = false;
    const promptText = optTranslate(choice.prompt);
    $('group-chat-prompt').textContent = promptText;
    // v0.9.167：读屏播报——群聊新选项出现时把提示语写进常驻的 sr-only 状态区
    const srStatus = $('group-chat-choice-sr');
    if(srStatus) srStatus.textContent = promptText;
    const opts = $('group-chat-options');
    opts.innerHTML = '';
    choice.options.forEach((opt, i)=>{
      const btn = document.createElement('button');
      btn.className = 'chat-opt';
      // v0.9.167：读屏无障碍——显式按钮类型 + 用提示语作为可访问描述
      btn.type = 'button';
      btn.setAttribute('aria-describedby', 'group-chat-prompt');
        btn.innerHTML = escapeHtml(optText(opt)) + (opt.hint?` <span style="color:var(--ink-mute);font-size:11px">(${escapeHtml(optHint(opt))})</span>`:'');
      btn.dataset.groupOpt = i;
      opts.appendChild(btn);
    });
  }

  // 群聊事件绑定
  engine.on('groupCreated', ()=>{ updateGroupBadge(); });
  engine.on('groupUpdate', ({id, group})=>{
    updateGroupBadge();
    if(screens.groups.classList.contains('active')) renderGroupList();
    if(currentGroupId === id && screens.groupChat.classList.contains('active')){
      renderGroupChatBody(id);
      $('group-chat-members').textContent = window.t('{n} 位成员', {n: group.members.length});
      /* v0.9.279：玩家正停在这个群里时，新挂起的选项要立刻亮出。
       * 此前选项只在 openGroupChat 时延迟 400ms 亮一次，停留期间到达的投票/选择题完全不显示——
       * 实测 day6 聚餐投票：消息已进群、pendingChoice 已挂上，但 #group-chat-input-bar 仍 hidden、
       * #group-chat-options 里 0 个按钮，玩家必须退出再进才能作答。
       * 这里延迟读一次真实状态（groupUpdate 早于 _setPendingChoice 触发，当场读会读不到）。 */
      const bar0 = $('group-chat-input-bar');
      if(bar0 && bar0.hidden){
        setUiTimeout(()=>{
          const g = engine.state.groups[id];
          if(!g || !g.pendingChoice) return;
          if(currentGroupId !== id || !screens.groupChat.classList.contains('active')) return;
          if(!$('group-chat-input-bar').hidden) return;   // 已经亮了（例如玩家点了别的选项后队列推进）
          showGroupChoice(id, g.pendingChoice);
        }, 400);
      }
    }
  });
  engine.on('groupMessageReceived', ({groupId, from})=>{
    const char = STORY.characters[from];
    const g = engine.state.groups[groupId];
    if(char && g) showNotif(from, VMT('在「{group}」发了消息', {group: VMT(g.name)}), ()=> openGroupChat(groupId));
  });

  // 群聊点击委托
  document.body.addEventListener('click', e=>{
    const gBtn = e.target.closest('[data-group]');
    if(gBtn){ openGroupChat(gBtn.dataset.group); return; }
    const gOpt = e.target.closest('[data-group-opt]');
    if(gOpt && currentGroupId){
      const idx = parseInt(gOpt.dataset.groupOpt);
      const g = engine.state.groups[currentGroupId];
      if(g && g.pendingChoice){
        const opt = g.pendingChoice.options[idx];
        if(opt){
          engine.sendGroupMessage(currentGroupId, opt.text, mergeOptionEffects(opt));
          // v0.9.11：这里不能再写 g.pendingChoice = null。
          // sendGroupMessage 内部已经清掉了本次作答的选择，并可能把队列里的下一个亮出来；
          // 事后再清一次会把刚亮出的下一个选择抹掉（它的后续事件就永远不会触发）。
          $('group-chat-input-bar').hidden = true;
          const groupChoiceSr = $('group-chat-choice-sr'); if(groupChoiceSr) groupChoiceSr.textContent = '';   // v0.9.167：作答后清掉播报文本
        }
      }
      return;
    }
    const contactBtn = e.target.closest('[data-contact]');
    if(contactBtn){ openCharProfile(contactBtn.dataset.contact); return; }
  });

  // v0.9.281：群聊胶囊接线
  installNewMsgPill('group', ()=> (typeof currentGroupId === 'string' && currentGroupId ? currentGroupId : null));
