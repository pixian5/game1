/* ===== 霓虹心事 · UI：设置 App（v0.4.8 阶段 E1）=====
 * 语言（zh-CN/en-US）/ 音量三分级（master/music/sfx）/ 减弱动效 / 选项提示 / 观赏模式。
 * 持久化：neon_vol（audio.js）、neon_reduce_motion（本文件）、neon_lang（i18n 侧）。
 */
  // ===== 设置 App =====
  function renderSettings(){
    const body = $('settings-body');
    if(!body) return;
    const lang = (typeof I18N !== 'undefined' && I18N.getLang) ? I18N.getLang() : 'zh-CN';
    const vols = AudioSys.getVolumes();
    // v0.9.308：浏览器禁用站点数据时 `localStorage.getItem` 会抛 SecurityError。
    // 本函数在设置入口里排在 `showScreen('settings')` **之前**，一抛错整条分支中断——
    // 玩家点「设置」没任何反应、页面还冒一条未捕获错误。这里吞掉异常按「未开启减弱动效」渲染。
    let reduce = false;
    try { reduce = localStorage.getItem('neon_reduce_motion') === '1'; } catch(_) {}
    const hints = engine.state.showOptionHints !== false;
    // v0.9.293：引擎里 `watchMode` 是**布尔值**（`setWatchMode` 里 `= !!enabled`），
    // 这里原来写 `!!engine.state.watchMode?.enabled`——对布尔值取 `.enabled` 恒为 undefined，
    // 于是观赏模式开着时设置屏永远显示「未勾选」，玩家点一下也只会再「开启」一次，
    // 从设置屏**根本关不掉**观赏模式（观赏 App 里显示「运行中」，两处状态互相打架）。
    // 兼容旧存档里可能存在的对象形态 {enabled:true}。
    const wm = engine.state.watchMode;
    const watch = (wm && typeof wm === 'object') ? !!wm.enabled : !!wm;
    body.innerHTML = `
      <div class="set-group">
        <div class="set-title">${window.t('语言 Language')}</div>
        <div class="set-row">
          <label><input type="radio" name="set-lang" value="zh-CN" ${lang==='zh-CN'?'checked':''}> ${window.t('中文')}</label>
          <label><input type="radio" name="set-lang" value="en-US" ${lang==='en-US'?'checked':''}> English</label>
        </div>
        <div class="set-note">${window.t('切换语言立即生效，无需刷新。')}</div>
      </div>
      <div class="set-group">
        <div class="set-title">${window.t('声音')}</div>
        <div class="set-row set-slider"><label for="set-vol-master">${window.t('总音量')}</label><input id="set-vol-master" type="range" min="0" max="100" value="${Math.round(vols.master*100)}" data-vol="master"></div>
        <div class="set-row set-slider"><label for="set-vol-music">${window.t('音乐')}</label><input id="set-vol-music" type="range" min="0" max="100" value="${Math.round(vols.music*100)}" data-vol="music"></div>
        <div class="set-row set-slider"><label for="set-vol-sfx">${window.t('音效')}</label><input id="set-vol-sfx" type="range" min="0" max="100" value="${Math.round(vols.sfx*100)}" data-vol="sfx"></div>
        <div class="set-row">
          <label><input type="checkbox" id="set-sound" ${AudioSys.isEnabled()?'checked':''}> ${window.t('提示音效')}</label>
          <label><input type="checkbox" id="set-bgm" ${AudioSys.isBgmEnabled()?'checked':''}> ${window.t('环境音乐')}</label>
        </div>
      </div>
      <div class="set-group">
        <div class="set-title">${window.t('画面与辅助')}</div>
        <div class="set-row">
          <label><input type="checkbox" id="set-reduce" ${reduce?'checked':''}> ${window.t('减弱动效')}</label>
        </div>
        <div class="set-row">
          <label><input type="checkbox" id="set-hints" ${hints?'checked':''}> ${window.t('选项提示')}</label>
          <label><input type="checkbox" id="set-watch" ${watch?'checked':''}> ${window.t('观赏模式')}</label>
        </div>
      </div>
      <div class="set-note">${window.t('设置即时生效并自动保存。')}</div>
    `;
    bindSettings();
    // v0.9.8：账号与云存档（独立模块，服务不可用时不阻断设置页）
    if(window.AccountUI) window.AccountUI.mount(body);
  }

  function bindSettings(){
    const body = $('settings-body');
    // 语言
    body.querySelectorAll('input[name="set-lang"]').forEach(r => {
      r.addEventListener('change', async () => {
        const target = r.value;
        // v0.9.39：英文包按需加载；切换期间先给用户一个明确提示，不出现半英文界面。
        const note = body.querySelector('.set-note');
        if(target === 'en-US' && typeof I18N !== 'undefined' && I18N.hasPack && !I18N.hasPack('en-US')){
          if(note) note.textContent = 'Loading English…';
        }
        try {
          if(typeof I18N !== 'undefined' && I18N.setLang){
            await I18N.setLang(target);
            try { localStorage.setItem('neon_lang', target); } catch(_) {}
          }
        } catch(error) {
          try { console.warn('[settings] 英文包加载失败', error); } catch(_) {}
          if(typeof toast === 'function') toast('英文包加载失败，已保留中文');
          try { if(typeof I18N !== 'undefined' && I18N.setLang) await I18N.setLang('zh-CN'); } catch(_) {}
        }
        // i18nchange 监听器已经重渲染设置页；这里不再重复整页重建，减少切换等待。
      });
    });
    // 音量滑杆
    body.querySelectorAll('input[data-vol]').forEach(sl => {
      sl.addEventListener('input', () => AudioSys.setVolume(sl.dataset.vol, sl.value / 100));
    });
    // 声音开关
    const snd = $('set-sound'), bgm = $('set-bgm');
    if(snd) snd.addEventListener('change', () => { AudioSys.setSound(snd.checked); });
    if(bgm) bgm.addEventListener('change', () => { AudioSys.setBgm(bgm.checked); });
    // 减弱动效
    const red = $('set-reduce');
    if(red) red.addEventListener('change', () => {
      document.body.classList.toggle('reduce-motion', red.checked);
      try { localStorage.setItem('neon_reduce_motion', red.checked ? '1' : '0'); } catch(_) {}
    });
    // 选项提示 / 观赏模式（复用引擎既有开关）
    const hints = $('set-hints');
    if(hints) hints.addEventListener('change', () => { engine.setShowOptionHints(hints.checked); });
    const watch = $('set-watch');
    if(watch) watch.addEventListener('change', () => { engine.setWatchMode(watch.checked); renderSettings(); });
  }

  // 启动时应用持久化的减弱动效与语言
  // v0.9.287：`applyPersistedSettings()` 与 `i18nchange` 重渲染监听已挪回 core（ui/21_init.js）——
  // 本文件在 account chunk 里，这两件事必须在启动就生效，跟着文件走会让玩家偏好丢失。
