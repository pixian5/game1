/* ===== 霓虹心事 · UI：相册、日历、音乐 App =====
 * 本文件由 app.js 拆分而来（v0.1.7），代码逐字搬移；原 IIFE 顶层作用域改为全局脚本共享。
 */

  // ===== 相册 =====
  function renderAlbum(){
    const grid = $('album-grid');
    grid.innerHTML = '';
    const allPhotos = Object.keys(STORY.photos);
    allPhotos.forEach(pid=>{
      const unlocked = engine.state.photos.find(p=>p.id===pid);
      // v0.9.170：已解锁照片用原生按钮，键盘（Enter/Space）与读屏也能进入大图
      // v0.9.181：未解锁占位也改原生按钮（aria-disabled 但保留点击提示），消掉最后一个「指针手势的可点击 div」
      const item = document.createElement('button');
      item.type = 'button';
      item.className = 'album-item' + (unlocked?'':' locked');
      item.dataset.photo = pid;
      if(unlocked){
        const p = STORY.photos[pid];
        item.innerHTML = `<img src="${photoSrc(p.art)}" alt="${tEsc(p.title)}" loading="lazy">`;
      } else {
        // 不用原生 disabled：原生 disabled 会把按钮移出 Tab 顺序也不触发 click，这里要可聚焦且点击/回车弹「照片未解锁」
        item.setAttribute('aria-disabled', 'true');
        item.setAttribute('aria-label', window.t('照片未解锁'));
        item.innerHTML = '?';
      }
      grid.appendChild(item);
    });
    const unlockedCount = allPhotos.filter(pid=>engine.state.photos.find(p=>p.id===pid)).length;
    if(allPhotos.length > 0 && unlockedCount === 0){
      const tip = document.createElement('div');
      tip.className = 'album-empty-hint';
      tip.style.cssText = 'grid-column:1/-1;color:var(--ink-mute);text-align:center;padding:4px 16px 20px;font-size:12px;line-height:1.8;';
      tip.textContent = window.t('还没有解锁照片——继续剧情、赴约或拍照后会出现。');
      grid.appendChild(tip);
    }
    if(allPhotos.length === 0){
      grid.innerHTML = '<div style="color:var(--ink-mute);text-align:center;padding:40px;grid-column:1/-1;">' + window.t('暂无照片') + '</div>';
    }
  }
  // v0.9.170：照片查看器返回焦点用的照片 id
  let photoViewReturnPhotoId = null;
  // v0.9.170：大图查看器对话框内 Tab 循环，避免按 Tab 跑到页面外丢掉焦点
  (function installPhotoViewFocusLoop(){
    const pv = $('photo-view');
    if(!pv) return;
    pv.addEventListener('keydown', e=>{
      if(e.key !== 'Tab') return;
      const focusables = [...pv.querySelectorAll('button:not([disabled]), [href], [tabindex]:not([tabindex="-1"])')]
        .filter(el => el.offsetParent !== null);
      if(focusables.length === 0) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const active = document.activeElement;
      const leaveForward = !e.shiftKey && (active === last || !pv.contains(active));
      const leaveBackward = e.shiftKey && (active === first || !pv.contains(active));
      if(leaveForward || leaveBackward){
        e.preventDefault();
        (e.shiftKey ? last : first).focus();
      }
    });
  })();
  function viewPhoto(pid){
    const p = STORY.photos[pid];
    if(!p) return;
    const unlocked = engine.state.photos.find(x=>x.id===pid);
    if(!unlocked){ toast('照片未解锁'); return; }
    $('photo-bg').style.background = `linear-gradient(135deg, #1a0a2e, #0a0712)`;
    $('photo-art').innerHTML = `<img src="${photoSrc(p.art)}" alt="${tEsc(p.title)}">`;
    // 检查是否有回忆可触发
    const memId = engine.getMemoriesByPhoto(pid);
    const hasMemory = memId && !engine.state.resolvedMemories[memId];
    const memBtn = hasMemory
      ? `<button class="photo-memory-btn" data-memory="${escapeHtml(pid)}">✦ 回味这段回忆</button>`
      : (memId ? '<div class="photo-memory-done">回忆已回味</div>' : '');
    $('photo-caption').innerHTML = `<strong id="photo-title">${tEsc(p.title)}</strong><br>${tBr(p.caption)}${memBtn}`;
    // v0.9.170：记录来源照片，关闭大图返回相册时把焦点还给对应缩略图按钮
    photoViewReturnPhotoId = pid;
    showScreen('photoView');
    // v0.9.170：打开即把焦点移入关闭按钮，读屏会播报对话框与照片标题
    const closeBtn = document.querySelector('#photo-view .photo-close');
    if(closeBtn) closeBtn.focus();
  }
  // v0.9.170：离开大图回到相册后恢复焦点到刚才查看的照片按钮（只由 showScreen 切换时调用）
  function restorePhotoViewFocus(){
    const pid = photoViewReturnPhotoId;
    photoViewReturnPhotoId = null;
    if(!pid) return;
    const items = document.querySelectorAll('#album-grid [data-photo]');
    for(const el of items){
      if(el.dataset.photo === pid){
        try { el.focus(); } catch(_) {}
        break;
      }
    }
  }
  function photoSrc(type){
    return `assets/photos/${type}.jpg`;
  }

  // ===== 日历 =====
  function renderCalendar(){
    const t = engine.getTime();
    const d = engine.getDateLabel();
    $('cal-current').innerHTML = `
      <div class="cc-day">${d.date}</div>
      <div class="cc-month">${monthLabel(d.month)}</div>
      <div class="cc-weekday">${escapeHtml(window.t(d.weekday))}</div>
    `;
    const events = $('cal-events');
    events.innerHTML = '';
    const defaultEvents = [
      {time:'09:00', title:'美术馆报到', loc:'砚美术馆', day:2},
      {time:'10:00', title:'开幕式筹备', loc:'美术馆会议室', day:3},
      {time:'19:00', title:'开幕式', loc:'砚美术馆展厅', day:5},
      {time:'22:00', title:'雾港酒吧', loc:'巷子深处', day:2}
    ];
    const visible = defaultEvents.filter(e=>e.day <= t.day);
    if(visible.length === 0){
      events.innerHTML = '<div style="color:var(--ink-mute);text-align:center;padding:40px;">' + window.t('今日暂无日程') + '</div>';
      return;
    }
    visible.forEach(e=>{
      const div = document.createElement('div');
      div.className = 'cal-event' + (e.day < t.day ? ' past':'');
      div.innerHTML = `
        <div class="ce-time">${escapeHtml(e.time)}</div>
        <div class="ce-title">${escapeHtml(window.t(e.title))}</div>
        <div class="ce-loc">${escapeHtml(window.t(e.loc))}</div>
      `;
      events.appendChild(div);
    });
  }

  // ===== 音乐 =====
  // v0.1.7: 音效/环境音开关（设置持久化在 localStorage，由 audio.js 管理）
  function refreshSoundSettings(){
    const soundBtn = $('ss-sound'), bgmBtn = $('ss-bgm');
    if(soundBtn) soundBtn.textContent = AudioSys.isEnabled() ? window.t('🔊 音效：开') : window.t('🔇 音效：关');
    if(bgmBtn) bgmBtn.textContent = AudioSys.isBgmEnabled() ? window.t('🎵 环境音：开') : window.t('🎵 环境音：关');
  }
  function toggleSoundSetting(){
    AudioSys.setSound(!AudioSys.isEnabled());
    refreshSoundSettings();
  }
  function toggleBgmSetting(){
    AudioSys.setBgm(!AudioSys.isBgmEnabled());
    refreshSoundSettings();
  }
  function renderMusic(){
    const playlist = $('music-playlist');
    // v0.9.303：控制键绑定改为 renderMusic 内幂等初始化（随 growth chunk 懒加载后首次渲染生效），
    // 不再依赖 DOMContentLoaded once——chunk 异步加载时该 once 可能永远不会触发。
    initMusicControls();
    // v0.9.213：列表会整体重建，先把「键盘焦点在哪首」记下来，重建后还给它——
    // 否则 Enter 点播后重建 DOM，焦点掉回 body，键盘/读屏用户丢失当前位置（v0.9.173 用例会红）。
    const active = document.activeElement;
    const focusTrack = (active && active.dataset && active.classList && active.classList.contains('music-item'))
      ? active.dataset.music : null;
    playlist.innerHTML = '';
    refreshSoundSettings();
    const unlocked = engine.state.music.unlocked;
    const playing = engine.state.music.playing;
    Object.entries(STORY.music).forEach(([id, m])=>{
      const isUnlocked = unlocked.includes(id);
      const isPlaying = playing === id;
      // v0.9.173：歌曲条目改原生按钮，键盘 Tab/Enter 可点播（未解锁仍可点，由引擎提示）
      const item = document.createElement('button');
      item.type = 'button';
      item.className = 'music-item' + (isPlaying?' playing':'') + (isUnlocked?'':' locked');
      item.dataset.music = id;
      item.innerHTML = `
        <span class="mi-num">${isPlaying?'▶':(Object.keys(STORY.music).indexOf(id)+1)}</span>
        <span class="mi-title">${tEsc(m.title)}</span>
        <span class="mi-dur">${escapeHtml(m.duration)}</span>
      `;
      playlist.appendChild(item);
    });
    if(playing){
      const m = STORY.music[playing];
      $('np-title').textContent = optTranslate(m.title);
      $('np-artist').textContent = m.artist;
      $('np-art').classList.add('playing');
      $('np-art').textContent = '♪';
    } else {
      $('np-title').textContent = window.t('未播放');
      $('np-artist').textContent = '—';
      $('np-art').classList.remove('playing');
    }
    // v0.9.213：播放键图标/读屏名称随播放态同步（此前三个控制键是死按钮，图标从不变化）
    const playBtn = $('mc-play');
    if(playBtn){
      playBtn.textContent = playing ? '❙❙' : '▶';
      playBtn.setAttribute('aria-label', window.t(playing ? '暂停' : '播放'));
      playBtn.setAttribute('aria-pressed', playing ? 'true' : 'false');
    }
    const prevBtn = $('mc-prev'), nextBtn = $('mc-next');
    if(prevBtn) prevBtn.setAttribute('aria-label', window.t('上一首'));
    if(nextBtn) nextBtn.setAttribute('aria-label', window.t('下一首'));
    // 把焦点还给同一首歌的新节点（只有焦点原本就在列表里才还，避免打开 App 时抢焦点）
    if(focusTrack){
      const again = playlist.querySelector(`.music-item[data-music="${focusTrack}"]`);
      if(again && document.activeElement !== again){ try { again.focus(); } catch(_) {} }
    }
  }

  /* ===== 音乐 App 播放控制（v0.9.213）=====
   * 修复前的真实用户可见问题（三个叠加）：
   *   1. index.html 里 ⏮ / ▶ / ⏭ 三个按钮没有任何事件处理器——点了完全没反应；
   *   2. 点歌只改了引擎状态，界面不重渲染：正在播放区仍是「未播放」、列表也不出 ▶ 标记；
   *   3. 点未解锁的歌：引擎拒绝但 AudioSys 照样起播，声音在响、界面却什么都没变。
   * 现在统一走下面的三个入口：锁定曲目一律 toast 提示、界面与声音同步、同一首再点一次=停止。
   */
  function musicUnlockedList(){
    return (engine.musicPlaylist ? engine.musicPlaylist() : [])
      .filter(id => !!STORY.music[id]);
  }
  // v0.9.214：audio.js 是「首帧后再懒加载」的，在它到位之前 window.AudioSys 是一个空实现桩。
  // 桩在线时点歌 → 引擎与界面都显示在播，但一点声音都没有，而且补载完成后也不会自动补起播
  //（线上实测：加载后 2.5 秒内点「夏」，playingTrack 仍为 null；等到补载完成再点就正常）。
  // 这里统一等真实音频模块到位再起播；补载期间玩家若已切歌/暂停则不补播。
  function audioModuleReady(){
    // 显式走 window.AudioSys：audio.js 里是 `const AudioSys = ...`（词法绑定），
    // 直接写 AudioSys 会绕过 window 上的桩/覆盖，测试与懒加载替换都观察不到。
    return !!(window.AudioSys && !window.AudioSys.__stub);
  }
  function startAudioTrack(id){
    if(!id) return;
    const fire = () => {
      if(!audioModuleReady()) return;
      const a = window.AudioSys;
      if(!a || typeof a.playTrack !== 'function') return;
      if(typeof a.playingTrack === 'function' && a.playingTrack() === id) return;
      a.playTrack(id);
    };
    if(audioModuleReady()){ fire(); return; }
    if(typeof window.__neonLoadLazy === 'function'){
      Promise.resolve(window.__neonLoadLazy('audio')).then(()=>{
        if(engine.state.music.playing === id) fire();
      }).catch(()=>{});
    }
  }
  function playMusicTrack(id){
    if(!id) return false;
    const ok = engine.playMusic(id);
    if(!ok){ toast(window.t('这首歌还没解锁')); return false; }
    // 同一首在 AudioSys 里再调一次会切换成「停」，所以先比对再起播；音频未就绪时等它到位
    startAudioTrack(id);
    // 起播成功时顺手收掉上一条「还没解锁」提示：否则会出现「提示说没解锁、歌却在放」
    const tst = $('toast');
    if(tst && !tst.hidden) tst.hidden = true;
    renderMusic();
    return true;
  }
  function stopMusicTrack(){
    const was = engine.state.music.playing;
    if(!was) return false;
    engine.stopMusic();
    // playTrack(null)：把当前曲目清空（传曲目 id 会误起播，这里必须传 null）
    if(audioModuleReady() && typeof window.AudioSys.playTrack === 'function') window.AudioSys.playTrack(null);
    renderMusic();
    return true;
  }
  function toggleMusicPlayback(){
    if(engine.state.music.playing) return stopMusicTrack();
    const list = musicUnlockedList();
    if(!list.length){ toast(window.t('还没有可播放的曲子')); return false; }
    return playMusicTrack(list[0]);
  }
  function stepMusicPlayback(delta){
    const list = musicUnlockedList();
    if(!list.length){ toast(window.t('还没有可播放的曲子')); return false; }
    const id = engine.nextMusic(delta);
    if(!id) return false;
    startAudioTrack(id);
    renderMusic();
    return true;
  }
  // 点击列表条目：点正在播放的那首=停止；点锁定的=提示；其余=切换
  function onMusicItemClick(id){
    if(!id) return;
    if(engine.state.music.playing === id) return void stopMusicTrack();
    playMusicTrack(id);
  }
  // 控制键幂等绑定：dataset.bound 防止重复挂监听；由 renderMusic() 在每次渲染时兜底调用
  function initMusicControls(){
    const prev = $('mc-prev'), play = $('mc-play'), next = $('mc-next');
    if(play && !play.dataset.bound){
      play.dataset.bound = '1';
      play.addEventListener('click', ()=> toggleMusicPlayback());
    }
    if(prev && !prev.dataset.bound){
      prev.dataset.bound = '1';
      prev.addEventListener('click', ()=> stepMusicPlayback(-1));
    }
    if(next && !next.dataset.bound){
      next.dataset.bound = '1';
      next.addEventListener('click', ()=> stepMusicPlayback(1));
    }
  }
