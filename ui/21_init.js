/* ===== 霓虹心事 · UI：初始化与测试钩子 =====
 * 本文件由 app.js 拆分而来（v0.1.7），代码逐字搬移；原 IIFE 顶层作用域改为全局脚本共享。
 */

  // ===== 初始化 =====
  // v0.9.287：设置屏（ui/22_settings.js）已在 account chunk 里，但下面两件事必须**启动即生效**，因此留在 core。
  // 上一版把它们跟着文件一起挪进 chunk，实测冷启回归：①减弱动效失效（body 上没有 reduce-motion，动画照放）；
  // ②`neon_lang=en-US` 不恢复，英文玩家重开游戏回到中文首屏（锁屏日期仍「7月15日」）。
  (function applyPersistedSettings(){
    try{
      if(localStorage.getItem('neon_reduce_motion') === '1') document.body.classList.add('reduce-motion');
      const lang = localStorage.getItem('neon_lang');
      if(!lang || typeof I18N === 'undefined' || !I18N.setLang) return;
      // v0.9.39：英文回归玩家先在中文首屏里正常进入游戏，空闲时预取译包；默认中文玩家不加载英文包。
      if(lang === 'en-US' && I18N.hasPack && !I18N.hasPack('en-US') && I18N.prefetchEnglish){
        I18N.prefetchEnglish().then(ok => { if(ok && localStorage.getItem('neon_lang') === 'en-US') I18N.setLang('en-US'); });
      } else {
        I18N.setLang(lang);
      }
    }catch(_){}
  })();

  // v0.5.4（E4）：语言切换后重渲染已渲染的 DOM（已渲染的中文不会自动重译）。
  // v0.9.287：留在 core；设置屏在 chunk 里，用 typeof 守卫（玩家还没开过设置就不需要重渲染它）。
  window.addEventListener('i18nchange', ()=>{
    try{
      updateTimeDisplay();   // v0.7.7：主屏日期走 i18n 模板，语言切换后需重算
      if(screens.chat && screens.chat.classList.contains('active') && typeof currentConvId === 'string'){
        renderChatBody(currentConvId);
        const conv = engine.state.conversations[currentConvId];
        $('chat-status').textContent = conv && conv.typing ? t('正在输入…') : t('在线');
      }
      if(screens.messages && screens.messages.classList.contains('active')) renderConvList();
      if(screens.settings && screens.settings.classList.contains('active') && typeof renderSettings === 'function') renderSettings();
    }catch(_){}
  });

  function init(){
    updateTimeDisplay();
    engine.startAutoSave();
    // 有存档则恢复进度，否则新开一局
    if(engine.hasAnySave()){
      const ok = engine.continueGame();
      if(!ok) engine.newGame();
    } else {
      engine.newGame();
    }
    afterLoadRefresh();
    muteNotifs(4000);   // v0.6.3：开局/续玩 4 秒内不弹通知，先让玩家看清界面
    AudioSys.applyTheme(engine.state.currentTheme);  // v0.1.7: 启动时按当前主题配置环境音
    // 启动后再强制写一次自动存档，保证下次能继续
    engine.autoSave(true);
    updateLockContinueBtn();
    showScreen('lock');
    // v0.9.96：首屏稳定后再探测云端维护状态，不占首屏关键路径。
    setUiTimeout(checkMaintenanceNotice, 2500);
  }
  if(typeof window !== 'undefined' && (window.location.hostname === '127.0.0.1' || window.location.hostname === 'localhost')){
    // v0.9.281：新消息胶囊的锚点/总数也暴露给用例，断言「计数 = 离开底部后到达的条数」时不用猜
    window.__neonTest = {engine, restorePendingUi, showEncounter, closeEncounter,
      newMsgState: (scope, key)=> ({ anchor: nmAnchor[scope][key], total: nmTotal(scope, key) })};
  }
  init();
