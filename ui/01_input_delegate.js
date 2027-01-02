/* ===== 霓虹心事 · UI：全局点击委托（按钮/选项/导航的统一事件分发） =====
 * 本文件由 app.js 拆分而来（v0.1.7），代码逐字搬移；原 IIFE 顶层作用域改为全局脚本共享。
 */

  // ===== 全局点击委托 =====
  document.body.addEventListener('click', e=>{
    if(e.target.closest('button')) AudioSys.play('tap');  // v0.1.7: 按键点击音
    const appBtn = e.target.closest('[data-app]');
    if(appBtn){ openApp(appBtn.dataset.app); return; }
    const backBtn = e.target.closest('[data-back]');
    if(backBtn){ showScreen(backBtn.dataset.back); return; }
    const convBtn = e.target.closest('[data-conv]');
    if(convBtn){ openConversation(convBtn.dataset.conv); return; }
    const photoBtn = e.target.closest('[data-photo]');
    if(photoBtn){ viewPhoto(photoBtn.dataset.photo); return; }
    const musicBtn = e.target.closest('[data-music]');
    // v0.9.213：改走 onMusicItemClick——锁定的歌给提示且不起播、界面同步刷新、同一首再点=停止。
    // 修复前这里直接 engine.playMusic + AudioSys.playTrack：引擎拒绝时声音照样响，界面却不动。
    if(musicBtn){ onMusicItemClick(musicBtn.dataset.music); return; }
    // v0.1.7: 音乐 App 内的音效/环境音开关
    if(e.target.closest('#ss-sound')){ toggleSoundSetting(); return; }
    if(e.target.closest('#ss-bgm')){ toggleBgmSetting(); return; }
    // v0.5.0（E3 周目）：二周目——携带收集/成就/图鉴重开
    const ngBtn = e.target.closest('#btn-ngplus');
    if(ngBtn){
      engine.newGame({ngPlus: true});
      afterLoadRefresh();
      toast('二周目开始——收集与图鉴已继承');
      showScreen('lock');
      return;
    }
    // v0.9.21：第 14 天——从结局屏回到游戏，再过一天
    const day14Btn = e.target.closest('#btn-day14');
    if(day14Btn){
      // v0.9.25：同一个按钮先给第 14 天、过完再给第 15 天
      const toDay15 = !!(engine.canEnterDay15 && engine.canEnterDay15());
      const entered = toDay15 ? engine.enterDay15() : engine.enterDay14();
      if(entered){
        afterLoadRefresh();
        toast(toDay15 ? '第 15 天' : '第 14 天');
        showScreen('home');
        return;
      }
      toast('这一条线没有第 14 天');
      return;
    }
    const restartBtn = e.target.closest('[data-action="restart"]');
    if(restartBtn){
      engine.newGame();
      afterLoadRefresh();
      showScreen('lock');
      return;
    }
    // v0.1.0 存档操作
    const continueBtn = e.target.closest('[data-action="continue-game"]');
    if(continueBtn){
      const ok = engine.continueGame();
      if(ok){
        const restored = afterLoadRefresh();
        // 坏档回滚时 saveRollback 已给出“已回滚到上一档”的提示，不覆盖它。
        if(!engine.lastLoadInfo?.rolledBack) toast('已继续游戏');
        if(!restored) showScreen('home');
      } else {
        toast('没有可继续的存档');
      }
      return;
    }
    const openSavesBtn = e.target.closest('[data-action="open-saves"]');
    if(openSavesBtn){ openApp('saves'); return; }
    const saveSlotBtn = e.target.closest('[data-save-action]');
    if(saveSlotBtn){
      handleSaveAction(saveSlotBtn.dataset.saveAction, saveSlotBtn.dataset.slot || '');
      return;
    }
    const callBtn = e.target.closest('[data-call]');
    if(callBtn){ handleCallAction(callBtn.dataset.call); return; }
    const routeBtn = e.target.closest('[data-route]');
    if(routeBtn){ handleRouteChoice(routeBtn.dataset.route); return; }
    // 朋友圈
    const postBtn = e.target.closest('[data-action="post-moment"]');
    if(postBtn){ openPostMoment(); return; }
    const publishBtn = e.target.closest('[data-action="publish-moment"]');
    if(publishBtn){ publishMoment(); return; }
    const artBtn = e.target.closest('[data-moment-art]');
    if(artBtn){ selectMomentArt(artBtn); return; }
    const likeBtn = e.target.closest('[data-moment-like]');
    if(likeBtn){ engine.likeMoment(likeBtn.dataset.momentLike); return; }
    const commentBtn = e.target.closest('[data-moment-comment]');
    if(commentBtn){ toggleCommentOptions(commentBtn.dataset.momentComment); return; }
    const commentOpt = e.target.closest('[data-moment-comment-opt]');
    if(commentOpt){ engine.commentMoment(commentOpt.dataset.momentCommentOpt, parseInt(commentOpt.dataset.optIdx)); return; }
    // 梦境
    const dreamOpt = e.target.closest('[data-dream-opt]');
    if(dreamOpt){ engine.resolveDream(dreamOpt.dataset.dreamOpt, parseInt(dreamOpt.dataset.optIdx)); return; }
    // 自由输入
    const freeSendBtn = e.target.closest('[data-action="free-send"]');
    if(freeSendBtn){ handleFreeSend(); return; }
    // 出行/地点
    const locBtn = e.target.closest('[data-loc]');
    if(locBtn){ goToLocation(locBtn.dataset.loc); return; }
    // 偶遇选项
    const encOpt = e.target.closest('[data-enc-opt]');
    if(encOpt){
      const idx = parseInt(encOpt.dataset.encOpt);
      if(currentEncounter){
        const isMemory = !!currentEncounter.isMemory;
        const resolved = isMemory
          ? engine.resolveMemory(currentEncounter.id, idx)
          : engine.resolveEncounter(currentEncounter, idx);
        if(resolved && !isMemory){
          // v0.9.329：200ms 延时期间可能被定时来电等抢占前台；旧回调无条件 closeEncounter() → showScreen('map')
          // 会把来电屏盖回地图，来电仍在 _currentCall 却点不到，最终只能漏接。只在偶遇屏仍 active 时才回地图；
          // 已被抢占则只清掉已结算的 currentEncounter 引用，不抢屏（也不重复取消已移除的待处理交互）。
          const resolvedEnc = currentEncounter;
          setUiTimeout(()=>{
            if(currentEncounter !== resolvedEnc) return;
            if(screens.encounter && screens.encounter.classList.contains('active')){ closeEncounter(); return; }
            currentEncounter = null;
          }, 200);
        }
      }
      return;
    }
    // 关闭偶遇屏
    const closeEncBtn = e.target.closest('[data-action="close-encounter"]');
    if(closeEncBtn){ closeEncounter(); return; }
    // 回忆杀（相册触发）
    const memBtn = e.target.closest('[data-memory]');
    if(memBtn){
      const memId = engine.getMemoriesByPhoto(memBtn.dataset.memory);
      if(memId){
        const ok = engine.triggerMemory(memId);
        if(!ok) toast('这段回忆已经回味过了');
      }
      return;
    }
    // v0.0.9 新玩法
    const shopTab = e.target.closest('[data-shop-tab]');
    if(shopTab){ renderShop(shopTab.dataset.shopTab); return; }
    const buyBtn = e.target.closest('[data-buy]');
    if(buyBtn){ handleBuyGift(buyBtn.dataset.buy); return; }
    const sendGiftBtn = e.target.closest('[data-send-gift]');
    if(sendGiftBtn){ openGiftSendModal(sendGiftBtn.dataset.sendGift); return; }
    const giftCharBtn = e.target.closest('[data-gift-char]');
    if(giftCharBtn){ selectGiftChar(giftCharBtn.dataset.giftChar); return; }
    const giftConfirmBtn = e.target.closest('[data-action="confirm-gift"]');
    if(giftConfirmBtn){ handleConfirmGift(); return; }
    const giftCancelBtn = e.target.closest('[data-action="cancel-gift"]');
    if(giftCancelBtn){ closeGiftSendModal(); return; }
    const moodOpt = e.target.closest('[data-mood-opt]');
    if(moodOpt){ engine.setMood(moodOpt.dataset.moodOpt); renderMood(); return; }
    const diarySubmit = e.target.closest('[data-action="submit-diary"]');
    if(diarySubmit){ handleDiarySubmit(); return; }
    const tarotDraw = e.target.closest('[data-action="draw-tarot"]');
    if(tarotDraw){ handleDrawTarot(); return; }
    // v0.0.10 新玩法
    const collTab = e.target.closest('[data-coll-cat]');
    if(collTab){ renderCollection(collTab.dataset.collCat); return; }
    const puzzleCardBtn = e.target.closest('[data-puzzle]');
    if(puzzleCardBtn){ openPuzzleDetail(puzzleCardBtn.dataset.puzzle); return; }
    const puzzleSubmit = e.target.closest('[data-action="submit-puzzle"]');
    if(puzzleSubmit){ handlePuzzleSubmit(); return; }
    const clueDiscover = e.target.closest('[data-clue]');
    if(clueDiscover){ engine.discoverClue(clueDiscover.dataset.clue); renderPuzzleDetail(currentPuzzleId); return; }
    const perspSceneBtn = e.target.closest('[data-pscene]');
    if(perspSceneBtn){ openPerspectiveScene(perspSceneBtn.dataset.pscene); return; }
    const psceneOpt = e.target.closest('[data-pscene-opt]');
    if(psceneOpt){ handlePsceneOption(parseInt(psceneOpt.dataset.psceneOpt)); return; }
    const truthBtn = e.target.closest('[data-action="show-truth"]');
    if(truthBtn){ showTruthEnding(truthBtn.dataset.charId); return; }
    // v0.0.13 主角档案编辑
    const editPlayerBtn = e.target.closest('[data-action="edit-player"]');
    if(editPlayerBtn){ openPlayerEdit(); return; }
    const cancelEditBtn = e.target.closest('[data-action="cancel-player-edit"]');
    if(cancelEditBtn){
      playerEditState = null;
      showScreen('player');
      // v0.9.174：关闭编辑弹窗时撤销背景 inert、移除焦点监听并把焦点还给档案页的编辑按钮
      if(typeof closePlayerEditModal === 'function') closePlayerEditModal(true);
      return;
    }
    const savePlayerBtn = e.target.closest('[data-action="save-player"]');
    if(savePlayerBtn){ savePlayer(); return; }
    if(typeof handlePlayerEditClick === 'function' && handlePlayerEditClick(e.target)){ return; }
    // v0.0.13 每日任务连胜奖励
    const claimStreakBtn = e.target.closest('[data-action="claim-streak"]');
    if(claimStreakBtn){ claimStreakReward(parseInt(claimStreakBtn.dataset.days)); return; }
    // v0.0.13 观赏模式
    const watchToggleBtn = e.target.closest('[data-action="toggle-watch"]');
    if(watchToggleBtn){ toggleWatchMode(); return; }
    const watchStrategyBtn = e.target.closest('[data-watch-strategy]');
    if(watchStrategyBtn){ setWatchStrategy(watchStrategyBtn.dataset.watchStrategy); return; }
    // v0.0.15 主题/约会
    const themeBtn = e.target.closest('[data-theme]');
    if(themeBtn){ handleThemeClick(themeBtn.dataset.theme); return; }
    const iconThemeBtn = e.target.closest('[data-icon-theme]');
    if(iconThemeBtn){ handleIconThemeClick(iconThemeBtn.dataset.iconTheme); return; }
    const dateBtn = e.target.closest('[data-date]');
    if(dateBtn){ handleDateClick(dateBtn.dataset.date); return; }
    const closeDateBtn = e.target.closest('[data-action="close-date"]');
    if(closeDateBtn){ closeDateScene(); return; }
    const finishDateBtn = e.target.closest('[data-action="finish-date"]');
    if(finishDateBtn){ handleFinishDate(finishDateBtn.dataset.finishDate); return; }
    // v0.0.16 梦魇/提示
    const nightmareOptBtn = e.target.closest('[data-nightmare-opt]');
    if(nightmareOptBtn){ handleNightmareOpt(parseInt(nightmareOptBtn.dataset.nightmareOpt)); return; }
    const closeNightmareBtn = e.target.closest('[data-action="close-nightmare"]');
    if(closeNightmareBtn){ closeNightmareScreen(); return; }
    const toggleHintsBtn = e.target.closest('[data-action="toggle-hints"]');
    if(toggleHintsBtn){ toggleOptionHints(); return; }
    const momentReplyBtn = e.target.closest('[data-moment-reply]');
    if(momentReplyBtn){ handleMomentReply(momentReplyBtn.dataset.momentReply); return; }
  });

  // v0.9.341：每次点击 App 的请求序号，连续打开多个 App 时让旧的 chunk 回调失效。
  let openAppRequestSeq = 0;
  function openApp(app){
    // v0.9.57：dist 把 App UI 拆成路由 chunk。打开前先确保该 App 的 chunk 已执行，
    // 否则 renderXxx 还不存在；chunk 已就绪时这里零开销，直接走原 switch。
    if(window.__neonEnsureApp && window.__neonIsAppChunkReady && !window.__neonIsAppChunkReady(app)){
      // v0.9.341：chunk 首次加载可能耗时数百毫秒到数秒。期间若来了定时来电（showScreen('incomingCall')）、
      // 弹出阻塞决策弹窗或玩家又点了别的 App，旧实现 .then(()=>openApp(app)) 仍会强行 showScreen(app)：
      // 来电屏被切走，来电却仍在后台 25 秒计时，最终变未接来电并留语音。
      // 用「请求序号 + 切屏代际」双重校验：只有本次仍是最新请求、加载期间没有发生任何切屏、
      // 且没有阻塞决策弹窗/赠礼弹窗时，chunk 到达后才真正打开 App。
      const requestSeq = ++openAppRequestSeq;
      const navEpoch = screenNavEpoch;
      const stale = ()=> requestSeq !== openAppRequestSeq
        || navEpoch !== screenNavEpoch
        || !!document.querySelector('#narrator-choice-modal, #route-choice-modal, #gift-send-modal');
      window.__neonEnsureApp(app).then(()=>{
        if(stale()) return;
        openApp(app);
      }).catch(error=>{
        if(requestSeq !== openAppRequestSeq) return;
        console.error('[chunk] 路由加载失败，无法打开 App:', app, error);
        if(typeof toast === 'function') toast('页面资源加载失败，请检查网络后重试');
      });
      return;
    }
    switch(app){
      case 'messages': renderConvList(); showScreen('messages'); break;
      case 'phone': renderCallLog(); renderVoicemails(); showScreen('phone'); break;
      case 'moments': renderMoments(); showScreen('moments'); break;
      case 'album': renderAlbum(); showScreen('album'); break;
      case 'calendar': renderCalendar(); showScreen('calendar'); break;
      case 'music': renderMusic(); showScreen('music'); break;
      case 'notes': renderNotes(); showScreen('notes'); break;
      case 'profile': renderProfile(); showScreen('profile'); break;
      case 'map': renderMap(); showScreen('map'); break;
      case 'groups': renderGroupList(); showScreen('groups'); break;
      case 'contacts': renderContacts(); showScreen('contacts'); break;
      case 'shop': renderShop('store'); showScreen('shop'); break;
      case 'mood': renderMood(); showScreen('mood'); break;
      case 'tarot': renderTarot(); showScreen('tarot'); break;
      case 'achievements': renderAchievements(); showScreen('achievements'); break;
      case 'collection': renderCollection('all'); showScreen('collection'); break;
      case 'puzzles': renderPuzzles(); showScreen('puzzles'); break;
      case 'calendar2': renderCalendar2(); showScreen('calendar2'); break;
      case 'perspective': renderPerspective(); showScreen('perspective'); break;
      // v0.0.13 新玩法
      case 'player': renderPlayer(); showScreen('player'); break;
      case 'relations': renderRelations(); showScreen('relations'); break;
      case 'tasks': renderTasks(); showScreen('tasks'); break;
      case 'watch': renderWatch(); showScreen('watch'); break;
      // v0.0.15 新玩法
      case 'affection': renderAffection(); showScreen('affection'); break;
      case 'themes': renderThemes(); showScreen('themes'); break;
      case 'endings': renderEndings(); showScreen('endings'); break;
      case 'stats': renderStats(); showScreen('stats'); break;
      case 'dates': renderDates(); showScreen('dates'); break;
      // v0.0.16 新玩法
      case 'dreams': renderDreams(); showScreen('dreams'); break;
      case 'hints': renderHints(); showScreen('hints'); break;
    // v0.1.0 存档
      case 'saves': renderSaves(); showScreen('saves'); break;
      case 'settings': renderSettings(); showScreen('settings'); break;
    }
  }

  // ===== v0.4.0 (D1.1 无障碍): 键盘可玩基础 =====
  // 原生 <button> 自带 Enter/Space 触发 click；此处补：锁屏回车解锁、非按钮可点元素回车触发、Esc 返回。
  document.addEventListener('keydown', e=>{
    const tag = (e.target && e.target.tagName) || '';
    if(tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;  // 表单内不拦截
    if(e.key === 'Escape'){
      /* v0.9.312：Esc 与硬件返回键/返回手势统一走返回守卫的同一套出口（弹窗 → 语音抽屉 → 覆盖屏取消/关闭 →
       * [data-back] → 回首页）。旧实现只认当前屏的 [data-back]，旁白选择弹窗开着时 Esc 会把弹窗底下的屏
       * 从 chat-screen 偷偷切到 messages-app（弹窗却还盖着）；语音抽屉/赠礼弹窗/覆盖屏也各写各的。
       * escapeOne() 对阻塞层（决策弹窗、来电/闪回/梦境/带选项梦魇）返回 true 但不做任何切换：既不切屏也不透传。 */
      const guard = window.__neonHistoryGuard;
      if(guard && typeof guard.escapeOne === 'function'){
        if(guard.escapeOne()) e.preventDefault();
        return;
      }
      return;
    }
    if(e.key === 'Enter' || e.key === ' '){
      const lock = document.getElementById('lock-screen');
      if(lock && lock.classList.contains('active')){ lock.click(); e.preventDefault(); return; }
      const el = document.activeElement;
      if(el && el !== document.body && !/^(BUTTON|A|INPUT|TEXTAREA|SELECT)$/.test(el.tagName)){
        el.click();
        e.preventDefault();
      }
    }
  });
