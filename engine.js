/* ===== 霓虹心事 · 手机模拟引擎 =====
 * 核心创新：不再是线性对话框，而是模拟一部手机
 * - 时间系统：游戏内时间随互动推进
 * - 事件队列：消息/电话/照片按时间触发，玩家自由选择何时处理
 * - 并发会话：多个男主同时发消息，已读不回会有后果
 * - 玩家自主：不强制顺序，何时回消息、接不接电话都由玩家决定
 */
// v0.9.7：选线后补发路线事件的间隔（避免 23:00 一次性涌入多条）
const ROUTE_BACKFILL_GAP_MS = 1500;

class PhoneEngine {
  constructor(story){
    this.story = story;
    // v0.5.8（F2.3）：职责域组合——调度器与存档管理独立成对象（方法经转发保持调用面不变）
    this.scheduler = new EventScheduler(this);
    this.saveManager = new SaveManager(this);
    this.state = this.defaultState();
    this.listeners = {};
    this._pendingCallEventId = null;
    this._pendingEncounterThen = null;
    this._pendingDate = null;  // v0.0.16: 进行中的约会（不持久化）
    this._disableAutoSave = false;
    this._lastAutoSaveAt = 0;
    // v0.9.49：本轮读到的坏槽位（供 load 回滚上一档）与坏档隔离记录
    this._corruptedSlots = new Set();
    this._corruptedKeys = [];
    this._lastLoadInfo = null;
    this._ringMeta = null;
    this._autoSaveStarted = false;
    this._autoSaveInterval = null;
    this._autoSaveStateListener = null;
    // v0.5.7（F2.2）：可注入时钟（测试用虚拟钟提速；默认 Date）
    // 默认走宿主全局 setTimeout/clearTimeout；测试注入 FakeClock（含 now/setTimeout/clearTimeout）
    this._clock = (typeof Clock !== 'undefined' && Clock.setTimeout) ? Clock : { now: () => Date.now(), setTimeout: (fn, d) => setTimeout(fn, d), clearTimeout: (id) => clearTimeout(id) };
    // v0.1.7: 存档内存缓存（getAllSaves 高频调用，避免每次重读 localStorage + 全量规范化）
    this._savesCache = null;
    // v0.1.7: 其他标签页改动 localStorage 时使缓存失效
    if(typeof window !== 'undefined' && typeof window.addEventListener === 'function'){
      this._storageListener = () => { this._savesCache = null; };
      window.addEventListener('storage', this._storageListener);
    }
    this._startDay1NightGuard();
  }
  // v0.9.233：第一天夜间兜底定时器（每 10 秒自检一次，见 _ensureDay1NightFallback）
  _startDay1NightGuard(){
    if(this._day1GuardTimer || typeof setInterval !== 'function') return;
    this._day1GuardTimer = setInterval(()=>{ try { this._ensureDay1NightFallback(); } catch(_){} }, 10000);
    // Node 测试环境里不让这个定时器把进程吊住（浏览器侧没有 unref，忽略即可）
    if(this._day1GuardTimer && typeof this._day1GuardTimer.unref === 'function') this._day1GuardTimer.unref();
  }
  // v0.9.233：第一天夜里「卡死」兜底。
  // 现象：序章回复链（intro_reply_* → dream_day1_evt → day2_morning）只要丢一环，
  // 玩家就会永久停在 day1 22:30——地图（map）解锁要求 day>=2，而时间推进只能靠出行，
  // 于是既走不掉也等不到明天，整局作废。tools/full_play.mjs 实测复现过 60+ 轮空窗期卡死。
  // 兜底：第一天入夜（>=22:30）且主线链完全空闲、不在梦境里时补派一次，保证一定能进第二天。
  // 用 flags.day1_night_fallback 记一次性，避免反复补派。
  _ensureDay1NightFallback(){
    const st = this.state;
    if(!st || st.ended) return false;
    if(st.day !== 1 || st.minute < 22 * 60 + 30) return false;
    if(st.activeDream) return false;
    st.flags = st.flags || {};
    if(st.flags.day1_night_fallback) return false;
    // 主线还有 then 链/待处理消息/待处理选择时不插手，避免把正常剧情顶掉
    if(this._mainChainBusy()) return false;
    st.flags.day1_night_fallback = 1;
    if(!(st.resolvedDreams || {}).dream_day1) this.scheduleEvent('dream_day1_evt');
    else this.scheduleEvent('day2_morning');
    this.emit('stateChange', this.state);
    return true;
  }
  // v0.5.8（F2.3）：转发 EventScheduler（实现见 engine_domains.js）
  _setTimeout(fn, delay){ return this.scheduler.setTimeout(fn, delay); }
  _clearTimeout(handle){ this.scheduler.clearTimeout(handle); }
  _clearAllTimers(){
    // v0.5.8（F2.3）：集合清理转发 scheduler（引擎自身的挂起态字段仍在此处理）
    this.scheduler.clearAll();
    this._pendingCallEventId = null;
    this._pendingEncounterThen = null;
    this._pendingDate = null;
  }
  _addInteraction(item){
    return InteractionQueue.upsert(this.state, item);
  }
  _findInteraction(predicate){
    return InteractionQueue.find(this.state, predicate);
  }
  _removeInteraction(predicate){
    const removed = InteractionQueue.remove(this.state, predicate);
    this._retryDeferredEvents();
    return removed;
  }
  // v0.9.5：主线链（then 链/待处理选择/交互）是否仍在进行
  _mainChainBusy(){
    const st = this.state;
    if((st.pendingEventDispatches || []).length) return true;
    if((st.pendingMessages || []).length) return true;
    if((st.pendingInteractions || []).length) return true;
    if(Object.values(st.conversations || {}).some(c=>c && c.pendingChoice)) return true;
    if(Object.values(st.groups || {}).some(g=>g && g.pendingChoice)) return true;
    return false;
  }
  // v0.9.5：主线链空闲后，按原时间顺序派发被延后的日常事件
  _retryDeferredEvents(){
    const list = this.state.deferredEventIds;
    if(!list || !list.length){ this._deferredSince = 0; return; }
    if(!this._deferredSince) this._deferredSince = Date.now();
    const overdue = Date.now() - this._deferredSince > 15000;
    if(this._mainChainBusy() && !overdue){
      if(!this._deferredRetryTimer && this._setTimeout){
        this._deferredRetryTimer = this._setTimeout(()=>{ this._deferredRetryTimer = null; this._retryDeferredEvents(); }, 2000);
      }
      return;
    }
    this._deferredSince = 0;
    const ids = list.splice(0, list.length);
    ids.forEach(id=>{ if(id && !this.state.firedEvents[id]) this.scheduleEvent(id); });
  }
  // v0.9.13：finaleGate 语义改为「路线主线照常开始，只把最终抉择压到指定游戏日」。
  // 旧语义（v0.9.7 原型）是把路线起点整段挂起，导致玩家在门槛日之前看不到主线；
  // 新语义下主线一路走到链尾，只有「你的最后抉择」被压后，前面全部内容照常可见。
  // 识别方式不写死事件 id：四线最终抉择统一用 prompt「你的最后抉择：」，任何新增路线自动纳入。
  _isFinaleChoice(eventId){
    const evt = this.story.events[eventId] || (this.story.criticalEvents && this.story.criticalEvents[eventId]);
    if(!evt || !Array.isArray(evt.messages)) return false;
    return evt.messages.some(m => m && m.choice && m.choice.prompt === '你的最后抉择：');
  }
  // 到日子后放行被压后的最终抉择。默认 gate=null 时不会产生 pendingFinale，行为与 v0.9.6 一致。
  _releasePendingFinale(){
    const p = this.state.pendingFinale;
    if(!p || !p.eventId) return false;
    if(this.state.ended) return false;
    if(this.state.day < (p.day || 0)) return false;
    this.state.pendingFinale = null;
    this.scheduleEvent(p.eventId);
    this.emit('stateChange', this.state);
    return true;
  }
  // v0.9.7：选线前命中的路线事件先入队，chooseRoute 后补发——否则按玩家节奏（选线夜 day6/day7）
  // 会静默丢掉整条线的当日事件（实测沈线 6 条全压在 day7 白天，慢节奏玩家 0/6）。
  _queuePendingRouteEvent(id, evt){
    if(this.state.ended || this.state.route) return;
    const trg = evt && evt.trigger;
    if(!trg || typeof trg.day !== 'number' || typeof trg.hour !== 'number') return;
    const now = this.getTime();
    // 只挂起已经过去/正在进行的窗口；未来窗口交给正常调度，避免提前触发
    if(trg.day > now.day || (trg.day === now.day && trg.hour > now.hour)) return;
    const list = this.state.pendingRouteEvents || (this.state.pendingRouteEvents = []);
    if(this.state.firedEvents[id] || list.some(x => x && x.id === id)) return;
    list.push({id, day:trg.day, hour:trg.hour});
  }
  // v0.9.7：选线后补发当前路线已过窗口的事件（错峰、去重、未来窗口不补）
  _flushPendingRouteEvents(){
    const list = this.state.pendingRouteEvents || [];
    if(!list.length) return 0;
    this.state.pendingRouteEvents = [];
    if(!this.state.route || this.state.ended) return 0;
    const now = this.getTime();
    const due = [];
    for(const item of list){
      if(!item || !item.id) continue;
      const evt = this.story.events[item.id] || (this.story.criticalEvents && this.story.criticalEvents[item.id]);
      if(!evt || !evt.trigger) continue;
      if(evt.trigger.route !== this.state.route) continue;   // 别的线：静默丢弃
      if(this.state.firedEvents[item.id] || this._scheduledEvents.has(item.id)) continue;   // 去重
      if(item.day > now.day || (item.day === now.day && item.hour > now.hour)) continue;    // 未来窗口不补
      due.push(item);
    }
    due.sort((a, b) => (a.day - b.day) || (a.hour - b.hour));
    due.forEach((item, i) => {
      this._setTimeout(() => this.scheduleEvent(item.id), i * ROUTE_BACKFILL_GAP_MS);
    });
    if(due.length) this.emit('stateChange', this.state);
    return due.length;
  }
  getPendingInteractions(){
    return InteractionQueue.all(this.state);
  }
  defaultState(){
    return {
      // 时间：第N天 + 当天分钟数(0-1440)
      day: 1, minute: 22*60+30, // 第一天 22:30
      // 会话状态：每个角色一条会话
      conversations: {
        shenyan: {messages:[], unread:0, typing:false, finished:false},
        luci:    {messages:[], unread:0, typing:false, finished:false},
        jiangyu: {messages:[], unread:0, typing:false, finished:false},
        susu:    {messages:[], unread:0, typing:false, finished:false}, // 苏苏(闺蜜)
      },
      // 通话记录
      callLog: [],
      // 相册
      photos: [],
      // 音乐
      music: {unlocked:[], playing:null},
      // 备忘录
      notes: [],
      // 日程
      calendar: [],
      // 通知(已读)
      notifs: [],
      // 好感度
      affection: {shenyan:0, luci:0, jiangyu:0},
      // 标记
      flags: {},
      // 已触发事件id
      firedEvents: {},
      // 结局
      endingSeen: {},
      // 当前路线
      route: null,
      // 游戏是否结束
      ended: false,
      // v0.9.21：第 14 天（结局之后的第二天）
      // ended 只表示「现在不能推进」，afterEnding 才表示「正在过第 14 天」，
      // 两者分开是为了不在 10 处 ended 闸门里各加一个 && 条件。
      lastEndingId: null,
      afterEnding: false,
      afterEndingDay: 0,        // v0.9.25：0=不在额外日；14 / 15=正在过哪一天
      day14Done: false,
      day15Done: false,
      // 朋友圈动态
      moments: [],
      // 朋友圈互动记录 {momentId: {liked, commented, commentIdx}}
      momentInteractions: {},
      // 梦境碎片
      dreamShards: [],
      resolvedDreams: {},
      activeDream: null,
      // 可恢复的异步剧情工作。存档时不能只记录 firedEvents，否则刷新会吞剧情。
      pendingMessages: [],
      pendingEventDispatches: [],
      pendingCalls: [],
      // v0.9.5：主线链忙碌时被延后的时间事件
      deferredEventIds: [],
      // v0.9.7：选线前命中的路线事件暂存，选线后按序补发（避免按玩家节奏随机丢内容）
      pendingRouteEvents: [],
      // v0.9.7（D2-A′，默认关闭）：被日期门槛拦下的最终抉择
      pendingFinale: null,
      // 已显示但尚未完成的交互，读档后由 UI 按该状态重建。
      pendingInteractions: [],
      pendingInteraction: null,
      // 消息送达后的延迟后果与时间推进动画同样需要跨读档恢复。
      pendingFollowups: [],
      pendingTimeAdvances: [],
      // 性格画像维度
      personality: {active:0, passive:0, rational:0, emotional:0, independent:0, dependent:0},
      // 当前地点
      currentLocation: 'home',
      locationVisits: [],
      // 已触发的偶遇（避免重复）
      visitedEncounters: {},
      // 回忆碎片（通过照片触发）
      memoryShards: [],
      // 已触发的回忆
      resolvedMemories: {},
      // 已触发的情报
      firedIntel: {},
      // 共同邀约/赴约系统
      invitations: [],          // pending 列表 {id, status, ts}
      firedInvitations: {},     // 已触发过邀请的 id
      resolvedInvitations: {},  // {invId: 'accepted'|'declined'|'missed'}
      // 多人聊天群
      groups: {},               // {groupId: {name, members, messages, unread, typing}}
      // 语音信箱
      voicemails: [],           // {id, from, text, time, eventId, heard, callbackEvent}
      // 闪回/前传章节
      flashbacksSeen: {},       // {fbId: true}
      activeFlashback: null,    // v0.9.332：当前未结算的闪回 id（随存档持久化，刷新后可恢复）
      flashbackShards: [],      // 闪回收集的碎片
      // 礼物商城+喜好系统
      coins: 500,               // 玩家金钱
      inventory: [],            // 已购未送出礼物 [{id, ts}]
      gifts: [],                // 已送出礼物 [{to, itemId, mult, ts, day}]
      // 心情状态+内心独白
      mood: 'calm',             // 当前心情 id
      moodHistory: [],          // 历史心情 [{mood, day, ts}]
      diary: [],                // 内心独白 [{text, mood, day, ts}]
      // 塔罗占卜+每日运势
      tarotHistory: [],         // [{day, cardId, reversed}]
      lastTarotDay: 0,          // 上次抽塔罗的游戏内日期
      todayFortune: null,       // {cardId, reversed, text}
      // 成就系统
      achievements: {},          // {achId: true}
      // v0.0.10 收集柜+隐藏彩蛋
      collected: [],             // 已收集的道具 id 列表
      easterEggsSeen: {},        // {eggId: true}
      // v0.0.10 解谜玩法
      puzzleProgress: {},        // {puzzleId: {attemptCount, solved, lastAttempt}}
      discoveredClues: {},       // {clueId: true}
      // v0.0.10 男主视角
      perspectivesSeen: {},      // {charId: {sceneId: true}}
      truthEndingsSeen: {},      // {charId: true}
      // v0.0.13 主角自定义
      player: null,              // {name, nickname, avatar, bg, age, pronoun, answers}
      playerQuizDone: false,     // 是否完成性格问答
      // v0.0.13 关系阶段
      relationshipStages: {},    // {charId: currentStage}
      // v0.0.13 每日任务
      dailyTasks: [],            // [{id, name, desc, reward, completed}]
      lastTaskDay: 0,            // 上次生成任务的游戏日
      taskStreak: 0,             // 连续完成天数
      taskStreakClaimed: {},     // 已领取的连胜奖励 {days: true}
      // v0.0.13 观赏模式
      watchMode: false,          // 是否开启观赏模式
      watchStrategy: 'balanced',  // 观赏策略
      // v0.0.15 好感度深度系统（三轴）
      affectionDetail: {         // {charId: {closeness, trust, tension}}
        shenyan: {closeness:0, trust:0, tension:0},
        luci:    {closeness:0, trust:0, tension:0},
        jiangyu: {closeness:0, trust:0, tension:0}
      },
      // v0.0.15 主题系统
      currentTheme: 'default',   // 当前壁纸主题 id
      currentIconTheme: 'default', // 当前图标主题 id
      unlockedThemes: {default:true},  // 已解锁主题
      unlockedIconThemes: {default:true},
      // v0.0.15 结局图鉴
      endingGallerySeen: {},     // {endingId: true}
      // v0.9.50：解锁元数据，用于图鉴显示时间与路线；旧档没有时按旧图鉴兼容
      endingGalleryMeta: {},     // {endingId: {unlockedAt, routeId}}
      // v0.9.56：结局实际落屏次数，用于统计 CSV 的「次数」列；旧档仅 seen 时按 1 次显示
      endingGalleryCounts: {},   // {endingId: number}
      // v0.0.15 每日约会小剧场
      dateLastDone: {},          // {charId: day}
      dateHistory: [],           // [{charId, sceneId, day, ts}]
      // v0.0.16 梦魇系统
      nightmaresSeen: {},        // {nightmareId: true}
      lastNightmareDay: 0,       // 上次梦魇的游戏日
      activeNightmare: null,     // 等待玩家选择的梦魇 id
      // v0.0.16 智能提示开关
      showOptionHints: true,     // v0.6.6（P1-3）：一周目默认开提示（新玩家理解选择后果；老存档的显式 false 会被保留）
      // v0.0.16 男主朋友圈互动
      momentReplies: {}          // {momentId: {charId, commentIdx, replyIdx}}
    };
  }
  on(event, fn){ (this.listeners[event] ||= []).push(fn); return fn; }
  off(event, fn){
    if(!this.listeners[event]) return;
    const i = this.listeners[event].indexOf(fn);
    if(i >= 0) this.listeners[event].splice(i, 1);
  }
  once(event, fn){
    const wrapper = (payload)=>{
      this.off(event, wrapper);
      try { fn(payload); } catch(e){ console.error('[emit once]', event, e); }
    };
    return this.on(event, wrapper);
  }
  emit(event, payload){
    const list = this.listeners[event] || [];
    for(const fn of list){
      try { fn(payload); } catch(e){ console.error('[emit]', event, e); }
    }
    // stateChange 时统一检查成就（避免 30+ 处重复调用）
    if(event === 'stateChange' && this.story && this.story.achievements){
      try { this.checkAchievements(); } catch(_) {}
      // v0.0.15: 主题解锁检查
      if(this.story.themes || this.story.iconThemes){
        try { this.checkThemeUnlocks(); } catch(_) {}
      }
    }
  }
  // 统一应用 effects：避免 30+ 处复制粘贴
  _applyEffects(effects){
    if(!effects) return;
    const affChanged = [];
    if(effects.affection){
      for(const k in effects.affection){
        if(this.state.affection[k] !== undefined){
          const delta = Number(effects.affection[k]);
          if(!Number.isFinite(delta)) continue;
          this.state.affection[k] += delta;
          affChanged.push(k);
          // v0.0.15: 旧 effects.affection 按比例自动折算到三轴（50%/30%/20%），正负都折算
          if(this.state.affectionDetail && this.state.affectionDetail[k]){
            const ad = this.state.affectionDetail[k];
            if(delta !== 0){
              ad.closeness += Math.round(delta * 0.5);
              ad.trust += Math.round(delta * 0.3);
              ad.tension += Math.round(delta * 0.2);
              // 三轴下限为 0，避免负数
              if(ad.closeness < 0) ad.closeness = 0;
              if(ad.trust < 0) ad.trust = 0;
              if(ad.tension < 0) ad.tension = 0;
            }
          }
        }
      }
    }
    // v0.0.15: 精细驱动三轴，并反向同步综合 affection（用于关系阶段/称谓）
    if(effects.affectionDetail){
      for(const k in effects.affectionDetail){
          const delta = effects.affectionDetail[k];
          if(!delta || typeof delta !== 'object') continue;
        if(this.state.affectionDetail && this.state.affectionDetail[k]){
          const ad = this.state.affectionDetail[k];
          let dimSum = 0;
          if(Number.isFinite(delta.closeness)){ ad.closeness += delta.closeness; dimSum += delta.closeness; }
          if(Number.isFinite(delta.trust)){ ad.trust += delta.trust; dimSum += delta.trust; }
          if(Number.isFinite(delta.tension)){ ad.tension += delta.tension; dimSum += delta.tension; }
          // 三轴下限为 0
          if(ad.closeness < 0) ad.closeness = 0;
          if(ad.trust < 0) ad.trust = 0;
          if(ad.tension < 0) ad.tension = 0;
          // 反向同步综合分（取三轴合计的 1/3，避免重复加成过度膨胀）
          if(this.state.affection[k] !== undefined && dimSum !== 0){
            this.state.affection[k] += Math.round(dimSum / 3);
            if(this.state.affection[k] < 0) this.state.affection[k] = 0;
          }
          if(!affChanged.includes(k)) affChanged.push(k);
        }
      }
    }
    if(effects.flags){
      for(const k in effects.flags) this.state.flags[k] = effects.flags[k];
    }
    if(effects.personality){
      for(const k in effects.personality){
        if(this.state.personality[k] !== undefined && Number.isFinite(effects.personality[k])) this.state.personality[k] += effects.personality[k];
      }
    }
    // v0.0.13 关系阶段检查
    affChanged.forEach(cid => this.checkRelationshipStageUp(cid));
  }
  // 公开接口：供 UI 层调用，避免直接改 state
  applyEffects(effects){ this._applyEffects(effects); this.emit('stateChange', this.state); }

  newGame(opts = {}){
    const prev = this.state;   // v0.5.0: 旧局引用（二周目从 prev.ngCarry 取携带快照）
    this._clearAllTimers();
    this.state = this.defaultState();
    // v0.5.0（E3 周目系统）：二周目携带跨周目资产（收集/成就/结局图鉴/塔罗图鉴/彩蛋/主题解锁）
    if(opts.ngPlus && prev && prev.ngCarry){
      const c = prev.ngCarry;
      Object.assign(this.state, {
        collected: c.collected || [], achievements: c.achievements || {},
        endingSeen: c.endingSeen || {}, endingGallery: c.endingGallery || {},
        easterEggsSeen: c.easterEggsSeen || {}, tarotHistory: c.tarotHistory || [],
        unlockedThemes: c.unlockedThemes || {}, unlockedIconThemes: c.unlockedIconThemes || {},
        ngPlus: (c.ngPlus || 0) + 1,
      });
    }
    // 初始金币和心情从 story 配置读取
    if(this.story.shop) this.state.coins = this.story.shop.initialCoins || 500;
    if(this.story.moods) this.state.mood = 'calm';
    // v0.0.13 初始化每日任务
    this.generateDailyTasks();
    // v0.1.7: 初始化第 1 天天气
    this._updateWeather();
    // v0.9.321：先广播换局，让 UI 清掉上一局残留的通知横幅/排队通知，再调度初始事件。
    // 若顺序反过来，intro_susu 发放首件收集品触发的「新收集」通知会在同一拍被 newGame 监听清掉。
    // v0.9.288：重开一局也要广播（没有走 gameLoaded），UI 靠它清掉上一局残留的通知横幅与排队通知
    this.emit('newGame', { ngPlus: !!opts.ngPlus });
    // 初始：苏苏发来欢迎消息
    this.scheduleEvent('intro_susu');
    this.emit('stateChange', this.state);
    this.emit('timeChange', this.getTime());
    this.emit('ambienceChange', this.getCurrentAmbience());
  }

  // ===== 时间系统 =====
  getTime(){
    const d = this.state.day;
    const m = this.state.minute;
    const hh = String(Math.floor(m/60)).padStart(2,'0');
    const mm = String(m%60).padStart(2,'0');
    return {day:d, time:`${hh}:${mm}`, hour:Math.floor(m/60), minute:mm};
  }
  getDateLabel(){
    // v0.9.12：星期用完整词（界面拿去整词查字典：星期二 → Tue），拼出的 full 与以前完全相同
    const dayMap = ['星期日','星期一','星期二','星期三','星期四','星期五','星期六'];
    // 起始 2025 年 7 月 15 日，按真实日历是星期二（首页锁屏的占位文字与此一致）
    const startDate = new Date(2025, 6, 15);
    startDate.setDate(startDate.getDate() + this.state.day - 1);
    const weekday = dayMap[startDate.getDay()];
    return {
      month: startDate.getMonth()+1,
      date: startDate.getDate(),
      weekday,
      full: `${startDate.getMonth()+1}月${startDate.getDate()}日 ${weekday}`
    };
  }
  // 时间推进前先派发待处理事件链，避免日常事件插到主线（路线选择等）前面
  _flushPendingEventDispatches(){
    const queue = this.state?.pendingEventDispatches;
    if(!queue || !queue.length) return;
    const items = queue.splice(0, queue.length);
    for(const item of items){
      if(this.state.firedEvents[item.eventId]) continue;
      if(this._scheduledEvents.has(item.eventId)) continue;
      this.scheduleEvent(item.eventId);
    }
  }
  advanceTime(minutes){
    // v0.9.203：结局之后不再推进时间。
    // 旧实现的注释一直写着「ended=true → 不能推进」，但 advanceTime 没有任何 ended 闸门：
    // 结局后仍能出行/睡觉，小时与天数无限涨，而所有事件调度又被 `if(this.state.ended) return` 拦住，
    // 玩家看到的是「时间在走、什么都不会发生」的死界面。
    // 实测证据（tools/full_play.mjs 20 分钟）：shenyan_hidden 在 day13 结算，之后一路涨到 day28，
    // 消息数从 day13 起冻在 165。
    // 第 14/15 天尾声走 afterEnding 状态，那条链需要照常推进，所以放行。
    if(this.state.ended && !this.state.afterEnding) return false;
    this._flushPendingEventDispatches();
    const startHour = Math.floor(this.state.minute / 60);
    const startDay = this.state.day;
    this.state.minute += minutes;
    while(this.state.minute >= 1440){
      this.state.minute -= 1440;
      this.state.day++;
    }
    this.emit('timeChange', this.getTime());
    // 跨小时跳越：枚举经过的所有 (day,hour) 组合，避免漏触发事件
    this._runPostTimeAdvanceChecks();
    // 若跨越了多个小时，补查中间小时
    const endHour = Math.floor(this.state.minute / 60);
    if(startDay !== this.state.day || endHour !== startHour){
      // 已通过 _runPostTimeAdvanceChecks 处理当前终态；中间小时的历史事件由 firedEvents 去重保证不重复
      // 但为防止漏触发中间小时事件，额外枚举
      this._checkTimeEventsForRange(startDay, startHour, this.state.day, endHour);
    }
    return true;
  }
  // 跳到次日某个时间
  advanceToNextDay(hour=9){
    // v0.9.203：同 advanceTime，结局后（且不在第 14/15 天尾声）不再跳日。
    if(this.state.ended && !this.state.afterEnding) return false;
    this._flushPendingEventDispatches();
    const prevDay = this.state.day;
    const prevHour = Math.floor(this.state.minute / 60);
    this.state.day++;
    this.state.minute = hour*60;
    this._resetDailyFortune();
    this._updateWeather();
    this.emit('timeChange', this.getTime());
    // v0.1.7: 补查睡眠跨过的中间小时（凌晨 2 点彩蛋等时间触发事件不再漏触发）
    this._checkTimeEventsForRange(prevDay, prevHour, this.state.day, hour);
    this._runPostTimeAdvanceChecks();
    this.checkAchievements();
    // v0.0.16: 跳到夜晚时间时检查梦魇
    if(hour >= 20 || hour < 6){
      this.checkNightmare();
    }
    // v0.0.16: 时间变化后重新应用氛围
    this.emit('ambienceChange', this.getCurrentAmbience());
  }
  // v0.1.7: 每日天气（确定性伪随机）。修复「雨天氛围」从未生效的问题：
  // 每 5 天中第 3 天为雨天（day 3/8/13……），其余晴天；氛围层 rainy 依据 flags._weather
  _updateWeather(){
    const day = this.state.day || 1;
    this.state.flags._weather = (day % 5 === 3) ? 'rainy' : 'clear';
  }
  _runPostTimeAdvanceChecks(){
    this.checkTimeEvents();
    this.checkIntel();
    this.checkInvitations();
    this.checkGroups();
    this.checkFlashbacks();
    this.checkHoliday();
    this.checkEasterEggs();
    this.checkDailyTasks();
    this.checkTensionWhispers();
    this.checkAutoMoments();       // v0.8.4: 朋友圈日常动态  // v0.1.10: 暧昧度深夜独白
    this.checkGroupDinner();      // v0.2.0: 群聊聚餐后续（按投票 flag 分歧）
    this.checkRainEvents();       // v0.2.0: 雨天限定剧情
    this.checkTrueEndingEpilogue();  // v0.5.0: 真结局二周目尾声
  }
  // v0.2.0: 读取「今日抽中的塔罗牌 hint 值」（hint.type 匹配且是今天抽的）；
  // 返回 0 表示无该运势。塔罗数值从"只写 flag"变为真实影响玩法。
  _fortuneValue(type){
    const f = this.state.todayFortune;
    return f && f.day === this.state.day && f.hint?.type === type ? (f.hint.value || 1) : 0;
  }
  // v0.2.2: 今日塔罗 hint 类型（无牌面或非当日返回 null），供文案变体等读取
  _fortuneType(){
    const f = this.state.todayFortune;
    return f && f.day === this.state.day && f.hint?.type ? f.hint.type : null;
  }
  // v0.2.0: 群聊聚餐后续——day7 晚按投票 flag 派发对应现场（每局一次）
  checkGroupDinner(){
    if(this.state.ended || this.state.flags.group_dinner_done) return;
    const hour = Math.floor(this.state.minute / 60);
    if(this.state.day < 7 || hour < 19) return;
    const sceneId = this.state.flags.group_dinner_hotpot ? 'group_dinner_scene_hotpot'
      : this.state.flags.group_dinner_izakaya ? 'group_dinner_scene_izakaya'
      : this.state.flags.group_dinner_gallery ? 'group_dinner_scene_gallery' : null;
    if(!sceneId || !this.story.events?.[sceneId]) return;
    this.state.flags.group_dinner_done = true;
    this._queueEventDispatch(sceneId, 1500);
  }
  // v0.2.0: 雨天限定剧情——首个雨天晚 20 点后派发（每局一次），呼应每日天气系统
  checkRainEvents(){
    if(this.state.ended || this.state.flags.rain_event_done) return;
    // v0.2.1: 雨天闺蜜日常同样只服务未进男主线玩家，避免结局段插入 choice 阻塞主线
    if(this.state.route && this.state.route !== 'solo') return;
    if(this.state.flags._weather !== 'rainy') return;
    const hour = Math.floor(this.state.minute / 60);
    if(hour < 20 && hour >= 6) return;
    if(!this.story.events?.['rain_ambush_msg']) return;
    this.state.flags.rain_event_done = true;
    this._queueEventDispatch('rain_ambush_msg', 1200);
  }
  // v0.5.0（E3 周目）：真结局二周目尾声——day≥8 白天派发「霓城无事」后续（每局一次）
  checkTrueEndingEpilogue(){
    if(this.state.ended || this.state.flags.epilogue_done) return;
    if(!this.state.ngPlus || !this.state.endingSeen.true_ending) return;
    if(this.state.day < 8) return;
    const hour = Math.floor(this.state.minute / 60);
    if(hour < 10 || hour >= 22) return;
    if(!this.story.events?.['true_ending_epilogue']) return;
    this.state.flags.epilogue_done = true;
    this._queueEventDispatch('true_ending_epilogue', 1500);
  }
  _checkTimeEventsForRange(fromDay, fromHour, toDay, toHour){
    // 枚举 (day, hour) 范围内可能被跳过的时间触发事件
    const events = this.story.events;
    // v0.2.1: 与 checkTimeEvents 同口径——已进男主线时跳过 soloOnly 通用日常
    const inRoute = !!this.state.route && this.state.route !== 'solo';
    for(const [id, evt] of Object.entries(events)){
      if(this.state.firedEvents[id]) continue;
      if(evt.legacy) continue;   // v0.9.7（D2）：同上
      if(!evt.trigger) continue;
      if(evt.trigger.soloOnly && inRoute) continue;
      if(evt.trigger.inRoute && !inRoute) continue;   // v0.3.1: 男主线专属中后期日常（仅已进男主线时触发）
      if(evt.trigger.route && evt.trigger.route !== this.state.route){   // v0.9.2: 按具体路线过滤
        // v0.9.7：跨小时补扫时同样先挂起，避免选线前的窗口被永久丢弃
        if(!this.state.route) this._queuePendingRouteEvent(id, evt);
        continue;
      }
      // 简化：仅检查从起点到终点之间的所有 hour
      let d = fromDay, h = fromHour;
      while(d < toDay || (d === toDay && h <= toHour)){
        if(evt.trigger.day === d && evt.trigger.hour === h){
          if(evt.deferWhenBusy && this._mainChainBusy() && !['ending','route_choice'].includes(evt.type)){
            if(!this.state.deferredEventIds.includes(id)){
              this.state.deferredEventIds.push(id);
              if(!this._deferredSince) this._deferredSince = Date.now();
            }
            break;
          }
          this.scheduleEvent(id);
          break;
        }
        h++;
        if(h >= 24){ h = 0; d++; }
      }
    }
  }

  // ===== 事件调度 =====
  scheduleEvent(eventId){
    if(this.state.ended) return;   // 结局后不再调度
    // v0.5.0（E3 周目）：二周目时若存在 <id>_ng2 变体事件则调度变体（数据层零侵入的差异内容）
    if(this.state.ngPlus){
      const v = eventId + '_ng2';
      if((this.story.events[v] || this.story.criticalEvents?.[v]) && !this.state.firedEvents[v] && !this._scheduledEvents.has(v)){
        return this.scheduleEvent(v);
      }
    }
    // 优先查 events，fallback 查 criticalEvents（v0.0.13 临界事件单独定义在 STORY.criticalEvents）
    const evt = this.story.events[eventId] || this.story.criticalEvents?.[eventId];
    if(!evt) return;
    if(evt.legacy) return;   // v0.9.7（D2）：legacy 内容永不调度
    // v0.9.13：最终抉择未到保底日就挂起，等 checkTimeEvents 到日子再放行。
    // 必须在「标记已触发」之前判断，否则放行时会被 firedEvents 去重拦住。
    const gate = Number(this.story.finaleGate);
    if(Number.isFinite(gate) && gate > this.state.day && this._isFinaleChoice(eventId)){
      const prev = this.state.pendingFinale;
      if(!prev || prev.eventId !== eventId){
        this.state.pendingFinale = {eventId, day: gate};
        // 叙事衔接：主线走到链尾却迟迟不揭晓，给玩家一句旁白，避免「剧情突然没了」的错觉
        this.queueMessage({from:'narrator', text:'（有些话，还要再等几天才说得出口。）'});
        this.emit('stateChange', this.state);
      }
      return;
    }
    // 标记已触发（避免重复）
    if(this.state.firedEvents[eventId] || this._scheduledEvents.has(eventId)) return;
    this._scheduledEvents.add(eventId);
    this.state.firedEvents[eventId] = true;
    if(evt.collectible) this.collectItem(evt.collectible);
    // v0.1.6: 事件级 effects（可选）：让数据层可以直接设置 flag / 好感 / 性格，无需依赖玩家选项
    if(evt.effects) this._applyEffects(evt.effects);
    // 立即触发的消息事件
    if(evt.type === 'message_batch'){
      const n = evt.messages.length;
      evt.messages.forEach((m, i) => this.queueMessage(m, (evt.delay || 0) + i*0.3));
      // 若整个 batch 有 then，等所有消息发送完再触发
      if(evt.then){
        const lastDelay = (evt.delay || 0) + (n-1)*0.3;
        const totalDelay = (lastDelay + 2.8) * 1000; // 留足打字时间
        this._queueEventDispatch(evt.then, totalDelay);
      }
      return; // 不走 afterEvent
    } else if(evt.type === 'call'){
      // 电话事件：稍后触发
      this._queueCall(eventId, (evt.delay||0)*1000);
      return; // 电话的后续在通话结束后处理
    } else if(evt.type === 'photo_unlock'){
      this.unlockPhoto(evt.photo);
    } else if(evt.type === 'music_unlock'){
      this.unlockMusic(evt.music);
    } else if(evt.type === 'note_add'){
      this.addNote(evt.note);
    } else if(evt.type === 'calendar_add'){
      this.addCalendar(evt.event);
    } else if(evt.type === 'moment_post'){
      this.postMoment(evt.moment);
    } else if(evt.type === 'dream'){
      this.triggerDream(evt.dream);
      return; // 梦境后续在玩家完成后处理
    } else if(evt.type === 'advance_time'){
      this._queueTimeAdvance(eventId);
      return;
    } else if(evt.type === 'advance_day'){
      this._queueTimeAdvance(eventId);
      return;
    } else if(evt.type === 'route_choice'){
      // 路线选择：发出提示消息后等待玩家选择
      this._addInteraction({id:`route:${eventId}`, type:'route_choice', eventId});
      this.state.flags.route_choice_offered = 1;   // v0.9.205：用于选线兜底只递一次
      this.emit('routeChoiceReady', this.story.routeChoice);
      this.emit('stateChange', this.state);
      return;
    } else if(evt.type === 'after_ending'){
      // v0.9.21：第 14 天的链尾——重新落结局（不走 triggerEnding，它已被 ended 挡住）
      // v0.9.25：第 15 天共用同一个 after_ending 类型，按 afterEndingDay 决定落哪一天
      if(this.state.afterEndingDay === 15) this.finishDay15();
      else this.finishDay14();
      return;
    } else if(evt.type === 'ending'){
      // 支持动态结局判定：若事件带 _compute，根据 state 计算实际 endingId
      const endingId = (typeof evt._compute === 'function') ? evt._compute(this.state) : evt.ending;
      this.triggerEnding(endingId);
      return;
    } else if(evt.type === 'encounter'){
      // 赴约/剧情场景：复用偶遇屏，then 在 resolveEncounter 后触发
      this._pendingEncounterThen = evt.then || null;
      this._addInteraction({id:`encounter:event:${eventId}`, type:'encounter', eventId, encounterId:evt.encounter?.id || ''});
      this.emit('encounterTriggered', {locId:null, enc:evt.encounter});
      this.emit('stateChange', this.state);
      return;
    } else if(evt.type === 'group_message_batch'){
      // 多人群聊消息
      const n = evt.messages.length;
      evt.messages.forEach((m, i) => this.queueGroupMessage(evt.groupId, m, (evt.delay || 0) + i*0.3));
      if(evt.then){
        const lastDelay = (evt.delay || 0) + (n-1)*0.3;
        const totalDelay = (lastDelay + 2.8) * 1000;
        this._queueEventDispatch(evt.then, totalDelay);
      }
      return;
    }
    this.afterEvent(evt);
  }
  afterEvent(evt){
    if(evt.then) this._queueEventDispatch(evt.then, 400);
  }

  // v0.9.205：到了 finaleGate 还没选线 → 重新把选线递给玩家（不自动选择）
  _ensureRouteChoiceOffered(){
    if(this.state.route || this.state.ended) return false;
    if(this.state.flags && this.state.flags.route_choice_offered) return false;
    const gate = Number(this.story.finaleGate || 13);
    if(!Number.isFinite(gate) || this.state.day < gate) return false;
    if(this._findInteraction(it => it && it.type === 'route_choice')) return false;
    this.state.flags.route_choice_offered = 1;
    this._addInteraction({id:'route:fallback', type:'route_choice', eventId:'route_choice_trigger'});
    this.queueMessage({from:'narrator', text:'（夜又深了。有些事总得先做个决定——回谁的消息？）'});
    this.emit('routeChoiceReady', this.story.routeChoice);
    this.emit('stateChange', this.state);
    return true;
  }

  checkTimeEvents(){
    this._releasePendingFinale();   // v0.9.7（D2-A′）：到日子了再放行最终抉择
    // v0.9.205：选线兜底。
    // 旧实现里「路线选择」只挂在「天台 → photo_rooftop → route_choice_night」这条遭遇链尾部：
    // 玩家只要没去天台，state.route 就永远是 null，而主线/日常/最终抉择全都按路线过滤，
    // 于是 day13（finaleGate）之后既没有新事件、也没有最终抉择、更不会有结局——天数照涨、界面死掉。
    // 实测证据（tools/full_play.mjs --minutes=11）：day13、route=(未选线)、firedEvents=116、
    // 无待答选择、无 pendingFinale、endings=[]，之后 20+ 游戏日零消息。
    // 修法：到了 finaleGate 还没选线，就把选线重新递到玩家面前（只递一次，绝不替他选）。
    this._ensureRouteChoiceOffered();
    // 检查基于时间触发的事件
    const t = this.getTime();
    const d = this.state.day;
    // v0.2.1: 已进男主线（shenyan/luci/jiangyu）的玩家跳过通用日常事件
    const inRoute = !!this.state.route && this.state.route !== 'solo';
    for(const [id, evt] of Object.entries(this.story.events)){
      if(this.state.firedEvents[id]) continue;
      if(evt.legacy) continue;   // v0.9.7（D2）：结局日之后的内容，结构性不可达，不参与调度
      if(evt.trigger && evt.trigger.day === d && evt.trigger.hour === t.hour){
        // trigger.soloOnly 的通用日常事件（day7-10 中后期日常、雨天等）只在未确定男主线时派发，
        // 否则会侵入男主线结局段（曾导致 week1_review 的 choice 抢走最终抉择，测试 294→291 失败）
        if(evt.trigger.soloOnly && inRoute) continue;
        if(evt.trigger.inRoute && !inRoute) continue;   // v0.3.1: 男主线专属中后期日常
        if(evt.trigger.route && evt.trigger.route !== this.state.route){   // v0.9.2: 按具体路线过滤
          // v0.9.7：尚未选线时不要直接丢弃，先挂起，chooseRoute 后补发
          if(!this.state.route) this._queuePendingRouteEvent(id, evt);
          continue;
        }
        // v0.9.5：主线链进行中，日常时间事件延后派发，避免抢占主线 choice
        if(evt.deferWhenBusy && this._mainChainBusy() && !['ending','route_choice'].includes(evt.type)){
          if(!this.state.deferredEventIds.includes(id)){
            this.state.deferredEventIds.push(id);
            if(!this._deferredSince) this._deferredSince = Date.now();
          }
          continue;
        }
        this.scheduleEvent(id);
      }
    }
  }

  // ===== 消息系统 =====
  _newPendingId(prefix){
    return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  }
  _queueEventDispatch(eventId, delay=0){
    if(!this.story.events?.[eventId] && !this.story.criticalEvents?.[eventId]) return null;
    const item = {id:this._newPendingId('event'), eventId, dueAt:Date.now() + Math.max(0, delay)};
    this.state.pendingEventDispatches.push(item);
    this._schedulePendingEventDispatch(item);
    this.emit('stateChange', this.state);
    return item.id;
  }
  _schedulePendingEventDispatch(item){
    this._setTimeout(()=>{
      const idx = this.state.pendingEventDispatches.findIndex(p=>p.id === item.id);
      if(idx < 0) return;
      const [pending] = this.state.pendingEventDispatches.splice(idx, 1);
      this.scheduleEvent(pending.eventId);
    }, Math.max(0, item.dueAt - Date.now()));
  }
  _queueTimeAdvance(eventId, delay=1800){
    const evt = this.story.events?.[eventId];
    if(!evt || !['advance_time','advance_day'].includes(evt.type)) return null;
    const item = {id:this._newPendingId('time-advance'), eventId, dueAt:Date.now() + Math.max(0, delay)};
    this.state.pendingTimeAdvances.push(item);
    this._schedulePendingTimeAdvance(item, true);
    this.emit('stateChange', this.state);
    return item.id;
  }
  _schedulePendingTimeAdvance(item, announce=false){
    const evt = this.story.events?.[item.eventId];
    if(!evt || !['advance_time','advance_day'].includes(evt.type)) return;
    if(announce) this.emit('timeAdvance', {text:evt.text});
    this._setTimeout(()=>{
      const idx = this.state.pendingTimeAdvances.findIndex(p=>p.id === item.id);
      if(idx < 0) return;
      this.state.pendingTimeAdvances.splice(idx, 1);
      if(evt.type === 'advance_time') this.advanceTime(evt.minutes);
      else this.advanceToNextDay(evt.hour || 9);
      this.afterEvent(evt);
      this.emit('timeAdvanceEnd');
      this.emit('stateChange', this.state);
    }, Math.max(0, item.dueAt - Date.now()));
  }
  _queueCall(eventId, delay=0){
    const item = {id:this._newPendingId('call'), eventId, dueAt:Date.now() + Math.max(0, delay)};
    this.state.pendingCalls.push(item);
    this._schedulePendingCall(item);
    this.emit('stateChange', this.state);
    return item.id;
  }
  _schedulePendingCall(item){
    this._setTimeout(()=>{
      const idx = this.state.pendingCalls.findIndex(p=>p.id === item.id);
      if(idx < 0) return;
      const [pending] = this.state.pendingCalls.splice(idx, 1);
      this.triggerCall(pending.eventId);
    }, Math.max(0, item.dueAt - Date.now()));
  }
  _schedulePendingMessage(item){
    this._setTimeout(()=> this._deliverPendingMessage(item.id), Math.max(0, item.dueAt - Date.now()));
  }
  _stampChoiceDeadline(choice){
    if(!choice || typeof choice !== 'object') return choice;
    if(!choice.timeout || choice.dueAt > 0) return choice;
    return {...choice, dueAt: Date.now() + choice.timeout * 1000};
  }
  _deliverPendingMessage(id){
    const idx = this.state.pendingMessages.findIndex(p=>p.id === id);
    if(idx < 0) return;
    const [msg] = this.state.pendingMessages.splice(idx, 1);
    // v0.9.5：氛围事件自动结算，不挂起选择，避免与主线 choice 竞争
    if(msg.choice && msg.choice.auto){
      const autoOpt = msg.choice.options && msg.choice.options[0];
      msg.choice = null;
      if(autoOpt){
        this._applyEffects(autoOpt.effects || {});
        if(autoOpt.effects && autoOpt.effects.thenEvent) this._queueEventDispatch(autoOpt.effects.thenEvent, 600);
      }
    }
    if(msg.choice) msg.choice = this._stampChoiceDeadline(msg.choice);
    if(msg.groupId){
      const group = this.state.groups[msg.groupId];
      if(!group) return;
      group.typing = false;
      group.messages.push({from:msg.from, text:msg.text, time:this.getTime().time, day:this.state.day, ts:Date.now()});
      group.unread++;
      this.emit('groupUpdate', {id:msg.groupId, group});
      this.emit('groupMessageReceived', {groupId:msg.groupId, from:msg.from, text:msg.text, group});
      if(msg.choice){
        // v0.9.11：该群已挂着未回复的选择时，新选择排队而不是顶掉旧的
        if(this._setPendingChoice(group, msg.choice)){
          this.emit('choicePrompt', {convId:'group:'+msg.groupId, choice:msg.choice, conv:group});
        }
      }
      if(msg.thenEvent) this._queueEventDispatch(msg.thenEvent, 600);
      this.emit('stateChange', this.state);
      return;
    }
    if(msg.from === 'narrator'){
      this.emit('messageReceived', {from:'narrator', text:msg.text});
      if(msg.choice){
        this._addInteraction({id:`narrator:${msg.id}`, type:'narrator_choice', messageId:msg.id, choice:msg.choice});
        this.emit('choicePrompt', {convId:'narrator', choice:msg.choice, conv:null});
      }
      if(msg.thenEvent) this._queueEventDispatch(msg.thenEvent, 600);
      this.emit('stateChange', this.state);
      return;
    }
    const conv = this.state.conversations[msg.from];
    if(!conv || conv.finished) return;
    conv.typing = false;
    // v0.9.209：带上发生日，聊天页据此画日期分隔，避免跨天时时间戳看起来倒流
    const msgObj = {id:this._newPendingId('received'), from:msg.from, text:msg.text, time:this.getTime().time, day:this.state.day, ts:Date.now(), replied:false};
    conv.messages.push(msgObj);
    conv.unread++;
    this.emit('conversationUpdate', {id:msg.from, conv});
    this.emit('messageReceived', {from:msg.from, text:msg.text, conv});
    if(msg.choice){
      // v0.9.11：该会话已挂着未回复的选择时，新选择排队而不是顶掉旧的
      if(this._setPendingChoice(conv, msg.choice)){
        this.emit('choicePrompt', {convId:msg.from, choice:msg.choice, conv});
      }
    }
    if(msg.followup){
      this._queueFollowup(msg.from, msgObj, msg.followup);
    }
    if(msg.thenEvent) this._queueEventDispatch(msg.thenEvent, 600);
    this.emit('stateChange', this.state);
  }
  /* ===== v0.9.11：会话内选择排队 =====
   * 旧实现：投递带选择的消息时直接 target.pendingChoice = msg.choice。
   * 如果该会话已经挂着没回复的选择，旧选择被静默顶掉，它的 thenEvent 永远不派发。
   *
   * 实测后果（node tools/choice_override_probe.mjs 可复现）：
   *   分心玩家（隔 2 个游戏小时才回复）在江屿线会永久卡死——
   *   主线选择「他在崩溃的边缘」被「江屿邀请你听首唱」顶掉后，
   *   route_jiangyu_relic → route_jiangyu_end_check → __jiangyu_end_judge 整条链不再触发，
   *   玩家到 day21 也等不到结局。
   *
   * 新语义：一个会话同一时刻只「亮出」一个选择（界面观感不变），
   * 后到的选择进入 target.choiceQueue 排队；前一个被回复（或失效）后，下一个自动亮出。
   * 这样玩家对每一个选择都保留决定权，任何分支都不会凭空消失。
   *
   * 为什么不采用「顶掉时替玩家按默认项结算」：
   *   那样主线确实不会断，但「你的最后抉择」这类关键选择会被系统悄悄替玩家决定，
   *   对一个以选择为核心的叙事游戏来说不可接受。排队没有这个副作用。
   *
   * 邀约（isInvitation）是支线：它有 120 秒真实时限，不应该堵住主线。
   * 所以队列顺序固定为「普通选择在前（按到达顺序）、邀约在后（按到达顺序）」：
   *   - 正亮着的是邀约、来了普通选择 → 普通选择立刻亮出，邀约退回队列（仍可回复，直到超时被清理）
   *   - 正亮着的是普通选择、来了邀约 → 邀约排队
   * 这样主线永远不会被一条邀约卡住，邀约也不会丢。
   *
   * 返回 true  = 已立即亮出（调用方应接着 emit choicePrompt）
   * 返回 false = 已排队（暂不提示，等前面的被回复后由 _promoteNextChoice 亮出）
   */
  _setPendingChoice(target, choice){
    if(!target || !choice) return false;
    if(!target.pendingChoice){
      target.pendingChoice = choice;
      return true;
    }
    if(!Array.isArray(target.choiceQueue)) target.choiceQueue = [];
    const queue = target.choiceQueue;
    // 防御性封顶：单会话整局最多十几个选择，20 足够；真超了说明上游调度有问题，记日志不静默丢
    if(queue.length >= 20){
      if(typeof console !== 'undefined') console.warn('[choice] 排队已满，丢弃新选择', String(choice.prompt || '').slice(0, 30));
      return false;
    }
    const brief = ch => String(ch && ch.prompt || '').slice(0, 60);
    if(target.pendingChoice.isInvitation && !choice.isInvitation){
      // 正亮着的是邀约，来的是普通选择：普通选择优先亮出，邀约退回队列的「邀约区」队首
      const evicted = target.pendingChoice;
      target.pendingChoice = choice;
      queue.splice(this._choiceInsertIndex(queue, true), 0, evicted);
      this.emit('choiceQueued', {prompt:brief(evicted), queued:queue.length, requeued:true});
      return true;
    }
    queue.splice(this._choiceInsertIndex(queue, !!choice.isInvitation), 0, choice);
    this.emit('choiceQueued', {prompt:brief(choice), queued:queue.length});
    return false;
  }
  // 入队位置：普通选择插在第一条邀约之前；邀约追加到队尾。返回 -1 表示还没有邀约，按队尾处理
  _choiceInsertIndex(queue, isInvitation){
    if(isInvitation) return queue.length;
    const idx = queue.findIndex(ch => ch && ch.isInvitation);
    return idx === -1 ? queue.length : idx;
  }
  /* 前一个选择已被回复（或失效）→ 把队列里的下一个亮出来
   * immediate=false：玩家刚点完选项，界面的点击处理还没返回，
   *   稍后再亮出下一个，避免被点击处理末尾的「收起选项条」清掉；
   * immediate=true ：调用点不在任何点击处理里（例如邀约超时被系统清理），可以立即亮出。
   */
  _promoteNextChoice(convId, target, immediate = false){
    if(!target || this.state.ended) return false;
    const queue = target.choiceQueue;
    if(!Array.isArray(queue) || !queue.length) return false;
    if(target.pendingChoice) return false;       // 当前已有一个亮出的选择，下一个继续等
    const next = {...queue.shift()};
    delete next.dueAt;                            // 排队期间不消耗作答时间，亮出时重新起算限时
    const shown = this._stampChoiceDeadline(next);
    target.pendingChoice = shown;
    const emit = () => {
      if(this.state.ended || target.pendingChoice !== shown) return;
      this.emit('choicePrompt', {convId, choice:shown, conv:target});
      this.emit('stateChange', this.state);
    };
    if(immediate) emit();
    else this._setTimeout(emit, 700);
    this.emit('choicePromoted', {convId, prompt:String(shown.prompt || '').slice(0, 60), remaining:queue.length});
    return true;
  }
  _queueFollowup(convId, message, followup){
    if(!message?.id || !followup?.text) return null;
    const item = {
      id:this._newPendingId('followup'), convId, messageId:message.id,
      text:followup.text, affection:followup.affection || {},
      dueAt:Date.now() + Math.max(1, followup.delay || 30) * 1000
    };
    this.state.pendingFollowups.push(item);
    this._schedulePendingFollowup(item);
    return item.id;
  }
  _schedulePendingFollowup(item){
    this._setTimeout(()=>{
      const idx = this.state.pendingFollowups.findIndex(p=>p.id === item.id);
      if(idx < 0) return;
      const [pending] = this.state.pendingFollowups.splice(idx, 1);
      const conv = this.state.conversations[pending.convId];
      const message = conv?.messages.find(m=>m.id === pending.messageId);
      if(conv && message && !message.replied && conv.messages[conv.messages.length-1] === message){
        conv.messages.push({from:pending.convId, text:pending.text, time:this.getTime().time, day:this.state.day, ts:Date.now(), isFollowup:true});
        conv.unread++;
        if(pending.affection) this._applyEffects({affection:pending.affection});
        this.emit('conversationUpdate', {id:pending.convId, conv});
        this.emit('messageReceived', {from:pending.convId, text:pending.text, conv, isFollowup:true});
        this.state.flags.followup_triggered = true;
      }
      this.emit('stateChange', this.state);
    }, Math.max(0, item.dueAt - Date.now()));
  }

  // 玩家发送消息（通过选项触发）
  // 归一化选项 effects：兼容 thenEvent 写在 effects 外层

  // 处理特殊 thenEvent（邀约 accept/decline），否则按普通事件触发

  // 玩家选择路线（特殊处理：直接触发对应路线的首个事件）

  // 标记会话已读

  // ===== 电话系统 =====
  // 添加通话记录

  // ===== 相册 =====

  // ===== 音乐 =====

  // ===== 备忘录 =====

  // ===== 日历 =====

  // ===== 朋友圈 =====
  // 玩家自己发动态

  // ===== 梦境碎片 =====

  // ===== 性格画像 =====
  // 记录性格变化（由选择触发）

  // ===== 出行/地点系统 =====

  // ===== 回忆杀系统 =====

  // ===== 苏苏情报网 =====

  // ===== 共同邀约/赴约系统 =====
  // 玩家在会话选项里选了"接受/拒绝"
  // 检查所有 pending 邀约是否需要判定为 missed（路线选择后未处理的邀约自动 miss）

  // ===== 多人聊天群 =====
  // 玩家在群里选择

  // ===== 语音信箱（未接来电） =====
  // 回拨：触发 callbackEvent（如果有）

  // ===== 闪回/前传章节 =====

  // ===== 时间推进动画 =====

  // ===== 结局 =====

  // ===== 礼物商城+喜好系统 =====

  // ===== 心情状态+内心独白 =====

  // ===== 塔罗占卜+每日运势 =====
  // 跨天重置每日运势（由 advanceToNextDay 调用）

  // ===== 成就系统 =====
  // 获取已解锁成就详情列表
  // 获取未解锁成就（隐藏成就的 desc 显示为 ???）

  // ===== v0.0.10 收集柜+隐藏彩蛋 =====

  // ===== v0.0.10 解谜玩法 =====

  // ===== v0.0.10 季节系统+节日事件 =====

  // ===== v0.0.10 男主视角+反向剧情 =====
  // 是否解锁全部3个男主真相结局（解锁终极真结局）

  // ===== v0.0.13 主角自定义+动态称谓 =====
  // 获取男主对玩家的当前称谓
  // 文本替换：把 $PLAYER$ / $NICK$ 替换为玩家名/昵称

  // ===== v0.0.13 关系阶段+临界事件 =====

  // ===== v0.0.13 每日任务+连胜奖励 =====

  // ===== v0.0.13 观赏模式+自动推进 =====

  // ===== v0.0.15 好感度深度系统 =====

  // ===== v0.0.15 主题/壁纸系统 =====
  // 检查并解锁所有满足条件的主题（每次 stateChange 后调用）

  // ===== v0.0.15 结局图鉴 =====
  // triggerEnding 时自动记入 endingGallerySeen
  // 调用 STORY.computeEnding 计算实际结局

  // ===== v0.0.15 每日约会小剧场 =====
  // 判断男主本周是否可约会（从未约过/值为0视为可约）
  // 获取男主可用的约会场景列表
  // 发起约会：只做校验和触发模态，不标记 firedEvents/dateLastDone（移到 finishDate）
  // 但需要占用"本周约会名额"，用 _pendingDate 字段标记"正在进行的约会"
  // 取消约会：玩家点"先离开"时调用，清理 _pendingDate，不消耗本周名额
  // 完成约会：应用 effects + 解锁照片 + 记录历史 + 标记 firedEvents/dateLastDone

  // ===== v0.0.16 梦魇系统 =====
  // 在 advanceToNextDay 后调用：检查是否触发梦魇
  // 解梦：玩家选择后应用 effects + 更新心情

  // ===== v0.0.16 智能提示开关 =====
  // 给 UI 用：获取某个选项的提示文案

  // ===== v0.0.16 男主朋友圈互动 =====
  // 玩家发朋友圈后调用：根据配图类别生成男主评论
  // moment = {id, art, text, ...}
  // 玩家回复男主评论：应用 reply effects + 记录

  // ===== v0.0.16 动态背景氛围 =====
  // 根据当前 state 计算应用哪个氛围层

  // ===== 存档 =====
  // v0.1.0: 多槽位 + 自动存档 + 继续游戏 + 导出导入
  static SAVE_VERSION = 3;
  static SAVE_KEY = 'neon_phone_saves';
  // v0.9.49：上一份完好存档。主键被截断/写坏时用它恢复；写档时先写备份、再写主键。
  static SAVE_BACKUP_KEY = 'neon_phone_saves_backup';
  // v0.9.49：自动存档三槽位轮转。slot1→slot2→slot3→slot1，保留最近 3 份。
  static SAVE_RING = ['slot1', 'slot2', 'slot3'];
  static SAVE_RING_META_KEY = 'neon_phone_save_ring_meta';
  // 坏档隔离前缀：localStorage 键形如 neon_phone_corrupted/slot1/<时间戳>
  static SAVE_CORRUPT_PREFIX = 'neon_phone_corrupted/';
  static SLOT_AUTO = 'auto';
  static SLOT_MANUAL = ['slot1', 'slot2', 'slot3'];
  static AUTO_SAVE_MIN_INTERVAL_MS = 8000;
  static AUTO_SAVE_PERIODIC_MS = 60000;
  static MAX_SAVE_BYTES = 1500000;


}

// v0.5.8（F2.3）：旧字段名转发到组合对象（调用面/测试零改动）
Object.defineProperties(PhoneEngine.prototype, {
  _timers:          { get(){ return this.scheduler.timers; }, configurable: true },
  _callMissTimers:  { get(){ return this.scheduler.callMissTimers; }, configurable: true },
  _scheduledEvents: { get(){ return this.scheduler.scheduledEvents; }, configurable: true },
  _memorySaves:     { get(){ return this.saveManager.memorySaves; }, set(v){ this.saveManager.memorySaves = v; }, configurable: true },
  _savesCache:      { get(){ return this.saveManager.cache; }, set(v){ this.saveManager.cache = v; }, configurable: true },
});

if (typeof window !== 'undefined') window.PhoneEngine = PhoneEngine;
