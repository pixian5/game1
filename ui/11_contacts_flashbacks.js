/* ===== 霓虹心事 · UI：通讯录/社交主页、闪回前传、邀约事件、未接提醒 =====
 * 本文件由 app.js 拆分而来（v0.1.7），代码逐字搬移；原 IIFE 顶层作用域改为全局脚本共享。
 */

  // ===== 通讯录/社交主页 =====
  // v0.9.172：从角色主页返回通讯录时把焦点还给刚打开的联系人按钮
  let contactReturnFocusId = null;
  function restoreContactFocus(){
    const id = contactReturnFocusId;
    contactReturnFocusId = null;
    if(!id) return;
    const buttons = document.querySelectorAll('#contacts-list [data-contact]');
    for(const btn of buttons){
      if(btn.dataset.contact === id){
        try { btn.focus(); } catch(_) {}
        break;
      }
    }
  }
  function renderContacts(){
    const list = $('contacts-list');
    // v0.9.172：重绘前记住列表内焦点联系人，重绘后恢复
    const active = document.activeElement;
    const focusedContact = active && list.contains(active) && active.closest('[data-contact]')
      ? active.closest('[data-contact]').dataset.contact : null;
    list.innerHTML = '';
    Object.entries(STORY.characters).forEach(([id, char])=>{
      if(id === 'linxia') return;
      const profile = STORY.profiles?.[id];
      // v0.9.172：联系人项改用原生按钮，键盘/读屏可打开角色主页
      const item = document.createElement('button');
      item.type = 'button';
      item.className = 'contact-item';
      item.dataset.contact = id;
      item.innerHTML = `
        <span class="contact-avatar" style="background:${char.bg}">${avatarImg(char)}</span>
        <span class="contact-info">
          <span class="contact-name">${escapeHtml(window.t(char.name))}</span>
          <span class="contact-desc">${escapeHtml(window.t(profile?.bio || char.desc || ''))}</span>
        </span>
      `;
      list.appendChild(item);
    });
    if(focusedContact){
      const buttons = list.querySelectorAll('[data-contact]');
      for(const btn of buttons){
        if(btn.dataset.contact === focusedContact){
          try { btn.focus(); } catch(_) {}
          break;
        }
      }
    }
  }
  function openCharProfile(charId){
    const char = STORY.characters[charId];
    const profile = STORY.profiles?.[charId];
    if(!char || !profile) return;
    const body = $('char-profile-body');
    let html = `
      <div class="char-profile-header">
        <div class="char-profile-avatar" style="background:${char.bg}">${avatarImg(char)}</div>
        <div class="char-profile-name">${escapeHtml(window.t(char.name))}</div>
        <div class="char-profile-bio">${escapeHtml(window.t(profile.bio))}</div>
        <div class="char-profile-tags">
          ${profile.tags.map(t=>`<span class="char-profile-tag">${t}</span>`).join('')}
        </div>
      </div>
    `;
    if(profile.relations && profile.relations.length > 0){
      html += `<div class="char-profile-section-title">关系网</div><div class="char-profile-relations">`;
      profile.relations.forEach(r=>{
        const relChar = STORY.characters[r.to];
        html += `
          <div class="char-profile-relation">
            <div class="char-profile-relation-name">${escapeHtml(window.t(relChar?.name || r.to))}</div>
            <div class="char-profile-relation-hint">${r.hint}</div>
          </div>
        `;
      });
      html += '</div>';
    }
    html += `<div class="char-profile-section-title">好感度</div>`;
    html += `<div class="char-profile-relation"><div class="char-profile-relation-hint">当前好感度：${engine.state.affection[charId] || 0}</div></div>`;
    body.innerHTML = html;
    contactReturnFocusId = charId;
    showScreen('charProfile');
    // v0.9.172：打开角色主页后焦点移入返回键
    const profileBack = document.querySelector('#char-profile-screen .back-btn');
    if(profileBack) profileBack.focus();
  }

  // ===== 闪回/前传章节 =====
  let currentFlashback = null;
  // v0.9.328：来电打断未结算的闪回屏后（拒接/接完/漏接），等通话结束再恢复闪回，避免直接回首页导致闪回永久丢失
  function restoreInterruptedFlashback(){
    // v0.9.332：刷新/重开后 UI 闭包已丢，按存档里的 activeFlashback 重挂闪回屏；
    // 同页面内被来电等打断时仍保留 currentFlashback，避免丢掉已选的进度。
    if(!currentFlashback){
      const activeFbId = engine.state && engine.state.activeFlashback;
      const activeFb = activeFbId && STORY.flashbacks && STORY.flashbacks[activeFbId];
      if(!activeFb) return false;
      showFlashback(activeFbId, activeFb);
      return true;
    }
    if(screens.flashback && screens.flashback.classList.contains('active')) return true;
    showScreen('flashback');
    return true;
  }
  function showFlashback(fbId, fb){
    currentFlashback = {fbId, fb, choices:[]};
    // v0.1.6: 闪回时间标签改为按数据读取（原先固定显示"五年前"，与九年/八年前内容矛盾）
    const flashbackLabel = $('flashback-label');
    if(flashbackLabel) flashbackLabel.textContent = fb.time || '闪回';
    $('flashback-title').textContent = optTranslate(fb.title);
    const scenesEl = $('flashback-scenes');
    scenesEl.innerHTML = '';
    fb.scenes.forEach((sc, i)=>{
      const div = document.createElement('div');
      div.className = 'flashback-scene';
      div.textContent = optTranslate(sc.text);
      scenesEl.appendChild(div);
    });
    // 最后一个场景有 choice
    const lastScene = fb.scenes[fb.scenes.length-1];
    const optsEl = $('flashback-options');
    optsEl.innerHTML = '';
    if(lastScene.choice){
      lastScene.choice.options.forEach((opt, i)=>{
        const btn = document.createElement('button');
        btn.className = 'dream-opt';
        btn.innerHTML = escapeHtml(optText(opt)) + (opt.shard?` <span style="color:#c8a84a;font-size:11px">✦ ${tEsc(opt.shard)}</span>`:'');
        btn.dataset.fbOpt = i;
        optsEl.appendChild(btn);
      });
    } else {
      const btn = document.createElement('button');
      btn.className = 'dream-opt';
      btn.textContent = '继续';
      btn.dataset.fbOpt = '0';
      optsEl.appendChild(btn);
    }
    showScreen('flashback');
  }
  engine.on('flashbackStart', ({fbId, fb})=>{
    showFlashback(fbId, fb);
  });
  document.body.addEventListener('click', e=>{
    const fbOpt = e.target.closest('[data-fb-opt]');
    if(fbOpt && currentFlashback){
      const optIdx = parseInt(fbOpt.dataset.fbOpt);
      const lastScene = currentFlashback.fb.scenes[currentFlashback.fb.scenes.length-1];
      const opt = lastScene.choice?.options?.[optIdx];
      currentFlashback.choices.push({sceneIdx: currentFlashback.fb.scenes.length-1, optIdx});
      engine.resolveFlashback(currentFlashback.fbId, currentFlashback.choices);
      toast(opt?.shard ? t('收集碎片：{shard}', {shard: opt.shard}) : '回忆结束');
      currentFlashback = null;
      // v0.9.328：仅当仍停留在闪回屏时才延时收尾；期间若来电抢占，不能把来电屏盖回首页
      // v0.9.335：闪回可能压住未结算偶遇（后台时间推进触发 checkFlashbacks）；旧实现直接 showScreen('home')
      // 会把偶遇留在 pendingInteractions 且 visitedEncounters 已标记，界面再无入口恢复；先走统一恢复。
      setUiTimeout(()=>{
        if(!(screens.flashback && screens.flashback.classList.contains('active'))) return;
        if(typeof restorePendingUi === 'function' && restorePendingUi()) return;
        showScreen('home');
      }, 1800);
      return;
    }
  });

  // ===== 邀约事件 =====
  engine.on('invitationReceived', ({id, inv})=>{
    const char = STORY.characters[inv.from];
    if(char) showNotif(inv.from, window.t('{char}发来邀约', {char: window.t(char.name)}));
  });
  engine.on('invitationResolved', ({id, decision})=>{
    if(decision === 'accepted') toast('已赴约');
    else if(decision === 'declined') toast('已拒绝邀约');
    else if(decision === 'missed') toast('邀约已错过');
  });

  // ===== 通话未接提醒 =====
  engine.on('callMissed', (eventId)=>{
    if(window._currentCall?.eventId === eventId){
      window._currentCall = null;
      if(screens.incomingCall?.classList.contains('active')){
        // v0.9.328：漏接后也要恢复被来电打断的剧情屏（闪回/梦魇/偶遇等），不能一律丢回首页
        if(!(typeof restorePendingUi === 'function' && restorePendingUi())) showScreen('home');
      }
    }
    toast('未接来电');
  });
