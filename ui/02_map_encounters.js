/* ===== 霓虹心事 · UI：出行地图与偶遇/回忆剧情屏 =====
 * 本文件由 app.js 拆分而来（v0.1.7），代码逐字搬移；原 IIFE 顶层作用域改为全局脚本共享。
 */

  // ===== 出行/地图 =====
  function renderMap(){
    const cur = engine.state.currentLocation || 'home';
    const curLoc = STORY.locations[cur];
    $('map-current-name').textContent = curLoc ? (curLoc.icon + ' ' + window.t(curLoc.name)) : window.t('未知');
    $('map-current-hint').textContent = curLoc ? window.t(curLoc.hint) : '';
    const list = $('map-list');
    list.innerHTML = '';
    // v0.8.4：等到明天——一键推进到次日早上，解决空窗期反复点同地点的枯燥
    const skipBtn = document.createElement('button');
    skipBtn.className = 'map-skip-day';
    skipBtn.innerHTML = '⏩ ' + window.t('等到明天') + ' <span class="map-skip-hint">' + window.t('推进到次日早上 8:00') + '</span>';
    skipBtn.onclick = ()=>{
      skipBtn.disabled = true;
      showTimeAdvanceOverlay(window.t('一夜过去…'));
      engine.advanceToNextDay(8);
      setUiTimeout(()=>{
        skipBtn.disabled = false;
        renderMap();
        // v0.9.331：点按钮时铺的「一夜过去…」遮罩必须在 800ms 后收掉；
        // 旧代码从未隐藏它，而 advanceToNextDay 多数日期不会排队时间推进事件，
        // 全屏遮罩会把地图永久挡住，玩家连返回都点不了。
        // 若跨夜真的排队了 pendingTimeAdvances，遮罩交给该事件的 timeAdvanceEnd 收，
        // 避免引擎还在后台推进时间时玩家提前操作地图。
        const pendingAdv = engine.state.pendingTimeAdvances;
        if((!pendingAdv || pendingAdv.length === 0) && $('time-adv')){
          $('time-adv').hidden = true;
        }
      }, 800);
    };
    list.appendChild(skipBtn);
    Object.entries(STORY.locations).forEach(([id, loc])=>{
      const item = document.createElement('button');
      item.className = 'map-item' + (id===cur ? ' current' : '');
      // v0.6.7：未解锁地点显示为暗色「尚未到达」卡（保留位置感，不剧透内容）
      const unlocked = engine.isLocationUnlocked ? engine.isLocationUnlocked(id) : true;
      item.dataset.loc = id;
      if(!unlocked){
        item.classList.add('locked');
        item.disabled = true;
        item.innerHTML = `
          <div class="map-item-icon">🔒</div>
          <div class="map-item-info">
            <div class="map-item-name">？？？</div>
            <div class="map-item-hint">${escapeHtml(window.t('还没来过这里——继续剧情，路会自己出现'))}</div>
          </div>
        `;
      } else {
        item.innerHTML = `
          <div class="map-item-icon">${loc.icon}</div>
          <div class="map-item-info">
            <div class="map-item-name">${escapeHtml(window.t(loc.name))}</div>
            <div class="map-item-hint">${escapeHtml(window.t(loc.hint))}</div>
          </div>
          ${id===cur ? '<div class="map-item-tag">' + window.t('当前') + '</div>' : '<div class="map-item-go">' + window.t('出发') + '</div>'}
        `;
      }
      list.appendChild(item);
    });
  }
  function goToLocation(locId){
    // v0.9.203：结局之后不再出行。旧实现里结局屏退回主屏后还能点「出发」，
    // 时间与天数照样涨（实测 day13→day28），但一条事件都不会再发生，玩家会以为游戏还能继续。
    if(engine.state && engine.state.ended && !engine.state.afterEnding){
      toast(t('故事已经走到结局了——去「结局图鉴」看看你走出的路，想换一条就重开一局'));
      return;
    }
    if(locId === engine.state.currentLocation){
      // 已在当前地点，仍尝试触发偶遇
      const ok = engine.tryEncounter(locId);
      if(!ok) toast('这里暂时没有新发现…');
      return;
    }
    const hadEncounter = engine.goToLocation(locId);
    renderMap();
    if(!hadEncounter) toast(t('到了{loc}，没什么特别的', {loc: t(STORY.locations[locId]?.name || '')}));
  }

  // ===== 偶遇/回忆剧情屏 =====
  let currentEncounter = null;
  function showEncounter(enc){
    currentEncounter = enc;
    const _t = window.t;  // v0.5.3（E4）
    $('encounter-title').textContent = _t(enc.title);
    $('encounter-desc').textContent = _t(enc.desc);
    const opts = $('encounter-options');
    opts.innerHTML = '';
    if(enc.choice){
      enc.choice.options.forEach((opt, i)=>{
        const btn = document.createElement('button');
        btn.className = 'dream-opt';
        btn.innerHTML = escapeHtml(window.t(opt.text)) + (opt.hint?` <span style="color:var(--ink-mute);font-size:11px">(${escapeHtml(window.t(opt.hint))})</span>`:'');
        btn.dataset.encOpt = i;
        opts.appendChild(btn);
      });
    } else {
      // 无选择，加一个"继续"按钮
      const btn = document.createElement('button');
      btn.className = 'dream-opt';
      btn.textContent = '继续';
      btn.dataset.encOpt = '0';
      opts.appendChild(btn);
    }
    showScreen('encounter');
  }
  function closeEncounter(){
    const wasMemory = !!(currentEncounter && currentEncounter.isMemory);
    if(currentEncounter && !currentEncounter.isMemory){
      engine.cancelPendingInteraction(currentEncounter);
    }
    currentEncounter = null;
    // v0.9.322：回忆杀从相册照片进入（isMemory），关闭/返回/Esc 应回相册。
    // 旧实现一律 showScreen('map')，第 1 天出行还没解锁时会直接落到没渲染过的空白 map-app，绕过解锁。
    if(wasMemory){ showScreen('album'); return; }
    showScreen('map');
  }
