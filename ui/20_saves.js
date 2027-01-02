/* ===== 霓虹心事 · UI：存档 App =====
 * 本文件由 app.js 拆分而来（v0.1.7），代码逐字搬移；原 IIFE 顶层作用域改为全局脚本共享。
 */

  // ===== v0.1.0 存档 App =====
  // v0.9.159：上次渲染生成的 HTML 签名。内容没变就跳过 innerHTML 重写，避免打断玩家点击。
  // 用 var 而不是 let：脚本万一被重复注入，let 会因重复声明整页报错，var 不会。
  var savesLastHtml = '';
  function formatSaveTime(iso){
    if(!iso) return '—';
    try {
      const d = new Date(iso);
      if(Number.isNaN(d.getTime())) return '—';
      const pad = n => String(n).padStart(2,'0');
      return `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
    } catch(_){
      return '—';
    }
  }
  function slotDisplayName(slot, data=null){
    if(slot === 'auto') return window.t('自动存档');
    // v0.9.49：slot1-3 现在同时承担自动轮转；有 auto 标记时显示“自动存档 N”，手动档仍显示“手动槽位 N”。
    if(data?.auto){
      const idx = PhoneEngine.SAVE_RING.indexOf(slot);
      if(idx >= 0) return window.t('自动存档 {n}', {n: idx + 1});
    }
    if(slot === 'slot1') return window.t('手动槽位 1');
    if(slot === 'slot2') return window.t('手动槽位 2');
    if(slot === 'slot3') return window.t('手动槽位 3');
    return slot;
  }
  function updateSavesBadge(){
    const b = $('badge-saves');
    const counter = $('saves-counter');
    const slots = engine.listSaveSlots ? engine.listSaveSlots() : [];
    const used = slots.filter(s => !s.empty).length;
    if(b){
      if(used > 0){ b.textContent = used; b.hidden = false; }
      else b.hidden = true;
    }
    if(counter) counter.textContent = `${used}/${slots.length || 4}`;
  }
  function updateLockContinueBtn(){
    const btn = $('lock-continue-btn');
    if(!btn) return;
    const has = engine.hasAnySave ? engine.hasAnySave() : false;
    btn.hidden = !has;
  }
  function afterLoadRefresh(){
    resetTransientUi();
    updateTimeDisplay();
    updateBadges();
    updateSavesBadge();
    updateLockContinueBtn();
    applyThemeToBody();
    applyAmbienceToBody(engine.getCurrentAmbience ? engine.getCurrentAmbience() : null);
    // v0.9.348：读档/开局/导入后把存档里的 music.playing 强制同步给音频侧（同曲不切换、无曲目会停主题外的点播曲）；
    // dist 首屏是 AudioSys 桩时 syncTrack 不存在，由懒加载到位的 audio.js 自行从 engine.state 补同步。
    try {
      const playingTrack = engine.state && engine.state.music ? engine.state.music.playing : null;
      if(window.AudioSys && typeof window.AudioSys.syncTrack === 'function') window.AudioSys.syncTrack(playingTrack || null);
    } catch(_) {}
    // 关闭可能残留的覆盖层，再按存档中的进行中状态恢复。
    currentDateScene = null;
    if(screens.dateScene) screens.dateScene.classList.remove('active');
    if(screens.nightmare) screens.nightmare.classList.remove('active');
    // v0.9.21：读回「已经落过结局」的存档时直接回到结局屏。
    // 旧版本这里是个死局：ended=true、没有事件、也没有任何入口，玩家只能干看着手机界面。
    if(engine.state && engine.state.ended && engine.state.lastEndingId){
      const e = (STORY.endings || {})[engine.state.lastEndingId] || {};
      engine.emit('ending', {...e, id: engine.state.lastEndingId, day14: !!engine.state.day14Done, day15: !!engine.state.day15Done});
      // v0.9.36：这里已经恢复到结局屏，返回 true 阻止调用方再 showScreen('home')
      // 把结局屏顶掉（读档/继续游戏同一条路径，移动端 E2E 实测）。
      return true;
    }
    return restorePendingUi();
  }
  // v0.9.45：存档健康提示。坏档回退、配额写满都走这里，保证玩家能看见原因。
  let saveHealthTimer = null;
  function showSaveHealthNotice(message, opts={}){
    const box = $('save-health-notice');
    const text = $('save-health-text');
    if(!box || !text) return;
    text.textContent = message || '';
    box.hidden = false;
    const action = $('save-health-action');
    if(action){
      if(opts.exportBackup){
        action.hidden = false;
        action.textContent = window.t('导出备份');
        action.onclick = ()=>{
          const text = engine.exportCurrentSave ? engine.exportCurrentSave() : null;
          if(!text){ toast(t('导出失败')); return; }
          downloadText(`neon-heart-backup-${Date.now()}.json`, text);
          toast(t('已导出备份'));
        };
      } else {
        action.hidden = true;
        action.onclick = null;
      }
    }
    clearTimeout(saveHealthTimer);
    saveHealthTimer = setUiTimeout(()=>{ box.hidden = true; }, opts.duration || 12000);
  }

  function setImportStatus(kind, html){
    const box = $('save-import-status');
    if(!box) return;
    box.hidden = false;
    box.className = 'save-import-status ' + (kind || 'info');
    box.innerHTML = html || '';
  }
  function importErrorHtml(res){
    const errors = Array.isArray(res?.errors) ? res.errors : [];
    if(!errors.length){
      return `<div class="save-import-error">${escapeHtml(window.t(res?.reason || '未知错误'))}</div>`;
    }
    const rows = errors.map(e => `<li><code>${escapeHtml(e.field || '?')}</code>：${escapeHtml(window.t(e.message || '无效存档文件'))}</li>`).join('');
    return `<div class="save-import-error">${escapeHtml(window.t('导入失败'))}</div><ul class="save-import-errors">${rows}</ul>`;
  }
  function renderSaves(){
    const content = $('saves-content');
    if(!content || !engine.listSaveSlots) return;
    const slots = engine.listSaveSlots();
    let html = `<div class="saves-intro">${escapeHtml(window.t('自动存档按槽位 1→2→3 轮转，保留最近 3 份；手动槽位可长期保留。支持导出/导入 JSON。'))}</div>`;
    // v0.9.34：当前进度可以直接导出，不必先覆盖某个槽位；导入入口固定在顶部，空档期也能用。
    html += `<div class="save-transfer">
      <div class="save-transfer-title">${escapeHtml(window.t('当前进度'))}</div>
      <div class="save-transfer-actions">
        <button class="save-btn primary" data-save-action="export-current">${escapeHtml(window.t('导出当前存档'))}</button>
        <button class="save-btn" data-save-action="import" data-slot="slot1">${escapeHtml(window.t('导入存档'))}</button>
      </div>
      <div class="save-transfer-note">${escapeHtml(window.t('导出为 JSON；导入会先校验字段，旧版 v1/v3 存档自动迁移。'))}</div>
    </div>`;
    slots.forEach(s => {
      const summary = s.summary || {};
      const title = slotDisplayName(s.slot, s);
      const tag = (s.isAuto || s.auto) ? 'AUTO' : 'MANUAL';
      const meta = s.empty
        ? window.t('空槽位 · 可写入当前进度')
        : `${escapeHtml(s.label || '')}<br>${escapeHtml(window.t(summary.playerName || '林夏'))} · ${escapeHtml(window.t(summary.routeLabel || '未选线'))}<br>${escapeHtml(formatSaveTime(s.time))}${s.note ? ' · ' + escapeHtml(window.t(s.note)) : ''}`;
      html += `<div class="save-slot ${s.empty?'empty':''}">
        <div class="save-slot-top">
          <div class="save-slot-title">${escapeHtml(title)}</div>
          <div class="save-slot-tag">${tag}</div>
        </div>
        <div class="save-slot-meta">${meta}</div>
        <div class="save-slot-actions">
          <button class="save-btn primary" data-save-action="write" data-slot="${escapeHtml(s.slot)}">${s.empty?window.t('写入'):window.t('覆盖写入')}</button>
          ${s.empty ? '' : `<button class="save-btn primary" data-save-action="load" data-slot="${escapeHtml(s.slot)}">${window.t('读取')}</button>
          <button class="save-btn" data-save-action="export" data-slot="${escapeHtml(s.slot)}">${window.t('导出')}</button>
          <button class="save-btn danger" data-save-action="delete" data-slot="${escapeHtml(s.slot)}">${window.t('删除')}</button>`}
          <button class="save-btn" data-save-action="import" data-slot="${escapeHtml(s.slot)}">${window.t('导入到此')}</button>
        </div>
      </div>`;
    });
    html += `<div class="saves-intro" style="margin-top:8px;">${escapeHtml(window.t('提示：删除仅影响本地浏览器存档，不会回滚剧情文件。'))}</div>`;
    // v0.9.159：内容一字未变就不重建 DOM。自动存档每轮都会发 gameSaved，旧实现无条件 innerHTML 重写，
    // 玩家指尖下的「读取」按钮被换成新节点，点击会落空（0.9.158 全量回归里读档按钮「先可见后不可见」的可疑源头）。
    // 只在真的变了（写入/删除/切换语言等）时才重排，保留正在交互的节点与焦点。
    // 用上次生成的字符串做签名，不拿 innerHTML 回读比较——浏览器会把 style 等属性重新序列化，回读必然不相等。
    if(!content.dataset.savesRendered || savesLastHtml !== html){
      content.innerHTML = html;
      content.dataset.savesRendered = '1';
      savesLastHtml = html;
    }
    updateSavesBadge();
  }
  function downloadText(filename, text){
    const blob = new Blob([text], {type:'application/json'});
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = filename; a.click();
    setUiTimeout(()=> URL.revokeObjectURL(url), 1000);
  }
  function handleSaveAction(action, slot){
    if(!action) return;
    if(action === 'write'){
      const ok = engine.save(slot || 'slot1', {note: '手动存档', manual: true});
      toast(ok ? t('已保存到 {slot}', {slot: slotDisplayName(slot)}) : '保存失败');
      renderSaves();
      updateLockContinueBtn();
      return;
    }
    if(action === 'load'){
      const ok = engine.load(slot);
      if(ok){
        const restored = afterLoadRefresh();
        // 坏档回滚时 saveRollback 监听器已经给出更具体的提示，这里不再覆盖。
        if(!engine.lastLoadInfo?.rolledBack){
          toast(t('已读取 {slot}', {slot: slotDisplayName(slot)}));
        }
        if(!restored) showScreen('home');
      } else toast('读取失败');
      return;
    }
    if(action === 'delete'){
      if(!confirm(window.t('确认删除 {slot}？', {slot: slotDisplayName(slot)}))) return;   // v0.9.12：确认框文字不在页面里，显示层兜底管不到
      const ok = engine.deleteSave(slot);
      toast(ok ? '已删除' : '删除失败');
      renderSaves();
      updateLockContinueBtn();
      return;
    }
    if(action === 'export'){
      const text = engine.exportSave(slot);
      if(!text){ toast('导出失败'); return; }
      downloadText(`neon-heart-${slot}.json`, text);
      toast('已导出');
      return;
    }
    if(action === 'export-current'){
      const text = engine.exportCurrentSave ? engine.exportCurrentSave() : null;
      if(!text){ toast('导出失败'); return; }
      downloadText('neon-heart-current.json', text);
      toast('已导出');
      return;
    }
    if(action === 'import'){
      const input = $('save-import-input');
      if(!input){ toast('导入控件缺失'); return; }
      input.value = '';
      input.onchange = ()=>{
        const file = input.files && input.files[0];
        if(!file) return;
        const maxBytes = engine.constructor && engine.constructor.MAX_SAVE_BYTES ? engine.constructor.MAX_SAVE_BYTES : 1500000;
        if(file.size > maxBytes){
          setImportStatus('error', importErrorHtml({reason:'存档文件过大', errors:[{field:'file', message:'存档文件过大'}]}));
          toast(t('导入失败：{reason}', {reason: t('存档文件过大')}));
          return;
        }
        const reader = new FileReader();
        reader.onerror = ()=>{
          setImportStatus('error', importErrorHtml({reason:'解析失败', errors:[{field:'file', message:'解析失败'}]}));
          toast(t('导入失败：{reason}', {reason: t('解析失败')}));
        };
        reader.onload = ()=>{
          const res = engine.importSave(String(reader.result || ''), slot || 'slot1');
          if(res && res.ok){
            const migrated = res.migrated
              ? ' · ' + t('已从 v{v} 迁移后导入', {v: res.migratedFrom})
              : '';
            setImportStatus('success', escapeHtml(t('已导入到 {slot}', {slot: slotDisplayName(res.slot || slot)}) + migrated));
            toast(t('已导入到 {slot}', {slot: slotDisplayName(res.slot || slot)}));
            renderSaves();
            updateLockContinueBtn();
          } else {
            setImportStatus('error', importErrorHtml(res));
            toast(t('导入失败：{reason}', {reason: t(res?.reason || '未知错误')}));
          }
        };
        reader.readAsText(file);
      };
      input.click();
    }
  }

  // 氛围层应用到 body
  function applyAmbienceToBody(amb){
    const overlay = amb?.wallpaperOverlay || 'transparent';
    document.body.style.setProperty('--ambience-overlay', overlay);
    // 应用到 #phone-frame::before
    const phoneFrame = document.getElementById('phone-frame');
    if(phoneFrame){
      phoneFrame.style.setProperty('--ambience-overlay', overlay);
    }
    // v0.2.7 (M1.3): 同步把氛围纹理合成进壁纸层
    if(typeof composeWallpaper === 'function') composeWallpaper();
  }

  function handleMomentReply(replyData){
    // replyData 格式: `${momentId}|${charId}|${commentIdx}|${replyIdx}`
    const parts = replyData.split('|');
    if(parts.length !== 4) return;
    const [momentId, charId, commentIdx, replyIdx] = parts;
    engine.replyMomentComment(momentId, charId, parseInt(commentIdx), parseInt(replyIdx));
  }

  engine.on('gameSaved', ()=>{
    updateSavesBadge();
    updateLockContinueBtn();
    if(screens.saves && screens.saves.classList.contains('active')) renderSaves();
  });
  engine.on('gameLoaded', ()=>{
    // v0.9.289：读档也是换档。原来只清队列，屏上那几条旧档横幅照样挂着，
    // 点开落到新档里对不上的会话（和 v0.9.288 重开那条是同一个洞，漏在另一条换档路径上）。
    if(typeof clearAllNotifs === 'function') clearAllNotifs();
    else if(typeof clearNotifQueue === 'function') clearNotifQueue();
    afterLoadRefresh();
  });
  // v0.9.288：重开一局（新游戏/二周目）时上一局的横幅与排队通知一起清，否则玩家在新档里点开旧会话是空的
  // 只清通知，不调 afterLoadRefresh（那边会重播结局屏/关浮层，重开的刷新由调用方自己负责）
  engine.on('newGame', ()=>{
    if(typeof clearAllNotifs === 'function') clearAllNotifs();
  });
  engine.on('gameDeleted', ()=>{
    updateSavesBadge();
    updateLockContinueBtn();
  });
  engine.on('gameImported', ()=>{
    updateSavesBadge();
    updateLockContinueBtn();
  });
  engine.on('saveRecovery', ({kind, reason, detail})=>{
    const suffix = detail ? `（${detail}）` : '';
    let msg;
    if(kind === 'backup'){
      msg = t('存档主文件损坏，已从上一份备份恢复') + (detail ? `（${t(detail)}）` : '');
    } else if(kind === 'partial'){
      msg = t('部分存档损坏，已隔离坏档并保留好档：{detail}', {detail: detail || '—'});
    } else {
      msg = t('存档损坏，已回退默认档：{reason}', {reason: t(reason || '未知错误')});
    }
    msg += suffix && kind !== 'partial' ? suffix : '';
    showSaveHealthNotice(msg);
    toast(msg);
  });
  engine.on('saveRollback', ({loadedSlot})=>{
    const msg = t('当前存档损坏，已回滚到上一档：{slot}', {slot: slotDisplayName(loadedSlot)});
    showSaveHealthNotice(msg, {duration: 20000});
    toast(msg);
  });
  engine.on('saveFailed', ({error, quota})=>{
    const msg = quota
      ? t('浏览器存储已满，当前进度仍在内存中；请导出备份后清理空间')
      : t('存档失败：{reason}', {reason: t(error || '未知错误')});
    showSaveHealthNotice(msg, {exportBackup: !!quota, duration: quota ? 30000 : 12000});
    toast(msg);
  });
