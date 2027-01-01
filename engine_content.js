/* ===== 霓虹心事 · 引擎：内容玩法：照片/音乐/备忘/日历/朋友圈/梦境/性格/地点偶遇/回忆/情报/邀约/闪回/结局触发/礼物/心情/日记/塔罗 =====
 * 本文件由 engine.js 拆分而来（v0.1.7），方法逐字搬移，经 Object.assign 混入 PhoneEngine.prototype。
 */

Object.assign(PhoneEngine.prototype, {
  unlockPhoto(photoId){
    if(this.state.photos.find(p=>p.id===photoId)) return;
    const photo = this.story.photos[photoId];
    if(photo){
      this.state.photos.push({id:photoId, ...photo, unlocked:true});
      this.emit('photoUnlocked', photo);
      this.emit('stateChange', this.state);
    }
  },

  unlockMusic(musicId){
    if(this.state.music.unlocked.includes(musicId)) return;
    const m = this.story.music[musicId];
    if(m){
      this.state.music.unlocked.push(musicId);
      this.emit('musicUnlocked', m);
      this.emit('stateChange', this.state);
    }
  },

  playMusic(musicId){
    if(!this.state.music.unlocked.includes(musicId)) return false;
    this.state.music.playing = musicId;
    this.emit('musicChange', this.story.music[musicId]);
    return true;
  },

  // v0.9.213：音乐 App 的 ⏮ / ▶ / ⏭ 三个按钮此前根本没有处理器（点了完全没反应）。
  // 这里补齐引擎侧的「停」与「上一首/下一首」，UI 只负责调用与渲染。
  stopMusic(){
    if(!this.state.music.playing) return false;
    this.state.music.playing = null;
    this.emit('musicChange', null);
    return true;
  },

  // 已解锁曲目，按剧情表原始顺序（与音乐 App 列表顺序一致）
  musicPlaylist(){
    const unlocked = this.state.music.unlocked || [];
    return Object.keys(this.story.music || {}).filter(id => unlocked.includes(id));
  },

  // delta=+1 下一首 / -1 上一首；未在播放时 +1 从第一首开始、-1 从最后一首开始；首尾循环
  nextMusic(delta = 1){
    const list = this.musicPlaylist();
    if(!list.length) return null;
    const cur = this.state.music.playing;
    const idx = list.indexOf(cur);
    const step = delta < 0 ? -1 : 1;
    const target = idx < 0
      ? (step > 0 ? list[0] : list[list.length - 1])
      : list[(idx + step + list.length) % list.length];
    if(!target) return null;
    return this.playMusic(target) ? target : null;
  },

  addNote(note){
    this.state.notes.unshift({...note, time:this.getDateLabel().full});
    this.emit('stateChange', this.state);
  },

  addCalendar(event){
    this.state.calendar.push(event);
    this.emit('stateChange', this.state);
  },

  postMoment(momentId){
    const tmpl = this.story.moments[momentId];
    if(!tmpl) return;
    if(this.state.moments.find(m=>m.id===momentId)) return; // 已发布
    const char = this.story.characters[tmpl.author];
    const moment = {
      id: momentId,
      author: tmpl.author,
      name: char?.name || tmpl.author,
      avatar: char?.avatar || '?',
      avatarImg: char?.avatarImg || '',
      avatarThumb: char?.avatarThumb || '',
      bg: char?.bg || '#2a2f5a',
      text: tmpl.text,
      art: tmpl.art || null,
      time: this.getTime().time,
      day: this.state.day,
      dateLabel: this.getDateLabel().full,
      likes: [...(tmpl.likes||[])],
      comments: [...(tmpl.comments||[])],
      // 玩家互动后的追加评论（角色回复）
      replyOnLike: tmpl.replyOnLike || null,
      commentOptions: tmpl.commentOptions || null,
      replyOnComment: tmpl.replyOnComment || null
    };
    this.state.moments.unshift(moment);
    this.emit('momentPosted', moment);
    this.emit('stateChange', this.state);
    // 若有 onLike 的自动回复，不在此触发——等玩家点赞时再触发
  },

  likeMoment(momentId){
    const moment = this.state.moments.find(m=>m.id===momentId);
    if(!moment) return false;
    const inter = this.state.momentInteractions[momentId] || {};
    if(inter.liked) return false; // 已点赞
    inter.liked = true;
    this.state.momentInteractions[momentId] = inter;
    moment.likes.push('me');
    // 若有回复触发
    if(moment.replyOnLike){
      this._setTimeout(()=>{
        moment.comments.push({from: moment.author, text: moment.replyOnLike, isReply:true});
        this.emit('momentUpdate', moment);
        this.emit('stateChange', this.state);
      }, 1500);
    }
    // 好感度变化
    const tmpl = this.story.moments[momentId];
    if(tmpl?.onLike?.affection){
      this._applyEffects({affection: tmpl.onLike.affection});
    }
    this.emit('momentUpdate', moment);
    this.emit('stateChange', this.state);
    return true;
  },

  commentMoment(momentId, optIdx){
    const moment = this.state.moments.find(m=>m.id===momentId);
    if(!moment || !moment.commentOptions) return false;
    const inter = this.state.momentInteractions[momentId] || {};
    if(inter.commented) return false;
    const opt = moment.commentOptions[optIdx];
    if(!opt) return false;
    inter.commented = true;
    inter.commentIdx = optIdx;
    this.state.momentInteractions[momentId] = inter;
    // 玩家评论
    moment.comments.push({from:'me', text: opt.text});
    // 好感度
    this._applyEffects({affection: opt.affection});
    // 角色回复
    if(opt.reply){
      this._setTimeout(()=>{
        moment.comments.push({from: moment.author, text: opt.reply, isReply:true});
        this.emit('momentUpdate', moment);
        this.emit('stateChange', this.state);
      }, 1800);
    }
    this.emit('momentUpdate', moment);
    this.emit('stateChange', this.state);
    return true;
  },

  createMyMoment(text, art){
    const normalizedText = typeof text === 'string' ? text.trim().slice(0, 280) : '';
    if(!normalizedText) return null;
    if(this.state.moments.filter(m=>m.isMine).length >= 200) return null;
    const id = 'my_moment_' + Date.now();
    const moment = {
      id, author:'me', name:'林夏', avatar:'林', bg:'#5a2a4a',
      text: normalizedText, art: art||null,
      time: this.getTime().time, day: this.state.day,
      dateLabel: this.getDateLabel().full,
      likes: [], comments: [],
      isMine: true
    };
    this.state.moments.unshift(moment);
    this.emit('momentPosted', moment);
    this.emit('stateChange', this.state);
    // 好感度高的角色可能来点赞评论
    this._maybeReactToMyMoment(moment);
    return id;
  },

  _maybeReactToMyMoment(moment){
    // 根据好感度，随机角色来互动
    const affs = Object.entries(this.state.affection).filter(([k,v])=>v > 0);
    if(affs.length === 0) return;
    affs.sort((a,b)=>b[1]-a[1]);
    const topChar = affs[0][0];
    this._setTimeout(()=>{
      moment.likes.push(topChar);
      // 高好感度时偶尔评论
      const aff = this.state.affection[topChar];
      if(aff >= 3 && moment.text){
        const replies = ['.', '我知道了', '嗯'];
        const reply = replies[Math.floor(Math.random() * replies.length)];
        moment.comments.push({from: topChar, text: reply, isReply:true});
      }
      this.emit('momentUpdate', moment);
      this.emit('stateChange', this.state);
    }, 2000 + Math.random()*3000);
  },

  triggerDream(dreamId){
    const dream = this.story.dreams[dreamId];
    if(!dream || this.state.activeDream || this.state.resolvedDreams[dreamId]) return false;
    this.state.activeDream = dreamId;
    this.emit('dreamStart', {dreamId, dream});
    this.emit('stateChange', this.state);
    return true;
  },

  resolveDream(dreamId, choiceIdx){
    const dream = this.story.dreams[dreamId];
    if(!dream || this.state.activeDream !== dreamId || this.state.resolvedDreams[dreamId]) return false;
    const opt = dream.options[choiceIdx];
    if(!opt) return false;
    // 收集碎片
    this.state.dreamShards.push({
      dreamId,
      title: dream.title,
      choice: opt.text,
      shard: opt.shard || null,
      meaning: opt.meaning || null
    });
    // 性格画像
    this._applyEffects({personality: opt.personality});
    this.state.resolvedDreams[dreamId] = true;
    this.state.activeDream = null;
    this.emit('dreamResolved', {dreamId, choice: opt});
    this.emit('stateChange', this.state);
    // 触发后续
    if(dream.then) this._queueEventDispatch(dream.then, 800);
    return true;
  },

  getPersonalityProfile(){
    const p = this.state.personality;
    const traits = [];
    // 主动 vs 被动
    if(p.active > p.passive) traits.push({dim:'行动力', value:'主动型', score: p.active});
    else if(p.passive > p.active) traits.push({dim:'行动力', value:'被动型', score: p.passive});
    else traits.push({dim:'行动力', value:'平衡型', score: p.active});
    // 感性 vs 理性
    if(p.emotional > p.rational) traits.push({dim:'决策方式', value:'感性主导', score: p.emotional});
    else if(p.rational > p.emotional) traits.push({dim:'决策方式', value:'理性主导', score: p.rational});
    else traits.push({dim:'决策方式', value:'平衡型', score: p.rational});
    // 独立 vs 依赖
    if(p.independent > p.dependent) traits.push({dim:'依赖度', value:'独立型', score: p.independent});
    else if(p.dependent > p.independent) traits.push({dim:'依赖度', value:'依赖型', score: p.dependent});
    else traits.push({dim:'依赖度', value:'平衡型', score: p.independent});
    return {
      traits,
      shards: this.state.dreamShards.length,
      shardDetails: this.state.dreamShards,
      memoryShards: this.state.memoryShards,
      memoryCount: this.state.memoryShards.length
    };
  },

  trackPersonality(dim, value){
    if(this.state.personality[dim] !== undefined){
      this.state.personality[dim] += value;
    }
  },

  // v0.6.7：地点渐进解锁（story.locations[].unlock：{day} / {event, dayFallback}）
  isLocationUnlocked(locId){
    const loc = this.story.locations?.[locId];
    if(!loc) return false;
    const u = loc.unlock;
    if(!u) return true;   // 无条件（如：家）
    if(u.day && this.state.day >= u.day) return true;
    if(u.event){
      if(this.state.firedEvents?.[u.event]) return true;
      if(u.dayFallback && this.state.day >= u.dayFallback) return true;
    }
    return false;
  },
  goToLocation(locId){
    const loc = this.story.locations[locId];
    if(!loc) return false;
    if(!this.isLocationUnlocked(locId)){
      this.emit('locationLocked', {locId});
      return false;
    }
    this.state.currentLocation = locId;
    this.state.locationVisits.push({locId, day:this.state.day, ts:Date.now()});
    if(this.state.locationVisits.length > 200) this.state.locationVisits.splice(0, this.state.locationVisits.length - 200);
    this.emit('locationChange', {locId, loc});
    this.emit('stateChange', this.state);
    // 推进时间30分钟
    this.advanceTime(30);
    if(!this.state.flags._visited_set) this.state.flags._visited_set = {};
    this.state.flags._visited_set[locId] = true;
    const allLocs = Object.keys(this.story.locations || {});
    if(allLocs.length > 0 && allLocs.every(l => this.state.flags._visited_set[l])){
      this.state.flags.visited_all_locations = true;
    }
    // 尝试触发偶遇
    return this.tryEncounter(locId);
  },

  tryEncounter(locId){
    const loc = this.story.locations[locId];
    if(!loc || !loc.encounters) return false;
    // 找满足条件且未触发过的偶遇
    const available = loc.encounters.filter(e=>{
      if(e.once && this.state.visitedEncounters[e.id]) return false;
      try { return !e.condition || e.condition(this.state); }
      catch(_) { return false; }
    });
    if(available.length === 0){
      // v0.2.0: 塔罗「遇见」hint 落地——此地无事但今日运势高时，50% 概率「转角撞见」：
      // 从全城已满足条件且未触发过的偶遇里随机补一场（每局一次）
      const enc2 = this._fortuneValue('encounter') && !this.state.flags.encounter_fortune_used
        ? Object.values(this.story.locations).flatMap(loc => (loc.encounters||[]).filter(e => {
            if(e.once && this.state.visitedEncounters[e.id]) return false;
            try { return !e.condition || e.condition(this.state); } catch(_) { return false; }
          }))
        : [];
      if(enc2.length > 0 && Math.random() < 0.5){
        this.state.flags.encounter_fortune_used = true;
        const pick = enc2[Math.floor(Math.random() * enc2.length)];
        this.state.visitedEncounters[pick.id] = true;
        this._addInteraction({id:`encounter:fortune:${pick.id}`, type:'encounter', locId:null, encounterId:pick.id});
        this.emit('encounterTriggered', {locId:null, enc:pick, isFortune:true});
        this.emit('stateChange', this.state);
        return true;
      }
      this.emit('encounterEmpty', {locId});
      return false;
    }
    // 随机选一个
    const enc = available[Math.floor(Math.random() * available.length)];
    this.state.visitedEncounters[enc.id] = true;
    this._addInteraction({id:`encounter:location:${locId}:${enc.id}`, type:'encounter', locId, encounterId:enc.id});
    this.emit('encounterTriggered', {locId, enc});
    this.emit('stateChange', this.state);
    return true;
  },

  resolveEncounter(enc, optIdx){
    const opt = enc.choice?.options?.[optIdx];
    if(!opt) return false;
    // v0.9.306：防重复派发——同一偶遇在被解析/关闭后，再快速点同一选项（双击、200ms 关闭
    // 窗口内重复点、超时/手动同时命中）不再重复叠加好感/分项/回复/后续事件。与 resolveDream/
    // resolveMemory 口径一致：以仍挂起的 encounter 交互为准，挂起已被移除即视为已处理，直接忽略。
    const pending = this._findInteraction(item=>item.type === 'encounter' &&
      (item.encounterId === enc.id || item.eventId === enc.id));
    if(!pending) return false;
    const pendingEventId = pending.eventId;
    // 应用 effects
    this._applyEffects({affection: opt.affection, personality: opt.personality, flags: opt.flags});
    // v0.1.10: 亲密度分项——偶遇是"一起经历过的事"，完成一次偶遇该角色 closeness +1
    // （closeness+1 经三轴反向同步对综合好感的影响为 round(1/3)=0，只动分项）
    if(enc.char && this.state.affectionDetail?.[enc.char]){
      this._applyEffects({affectionDetail: {[enc.char]: {closeness: 1}}});
    }
    // 角色回复（若有）
    if(opt.reply){
      const conv = this.state.conversations[enc.char];
      if(conv){
        this._setTimeout(()=>{
          conv.messages.push({
            from: enc.char,
            text: opt.reply,
            time: this.getTime().time,
            day: this.state.day,
            ts: Date.now()
          });
          conv.unread++;
          this.emit('conversationUpdate', {id:enc.char, conv});
          this.emit('messageReceived', {from:enc.char, text:opt.reply, conv});
        }, 1200);
      } else if(enc.char === 'narrator'){
        this._setTimeout(()=> this.emit('messageReceived', {from:'narrator', text:opt.reply}), 1200);
      }
    }
    this.emit('encounterResolved', {enc, opt});
    this._removeInteraction(item=>item.id === pending.id);
    this.emit('stateChange', this.state);
    // 触发 then（赴约场景的后续事件）
    const thenEvt = enc.then || this._pendingEncounterThen || this.story.events?.[pendingEventId]?.then;
    this._pendingEncounterThen = null;
    if(thenEvt) this._queueEventDispatch(thenEvt, 1000);
    return true;
  },

  getPendingEncounter(){
    const pending = this._findInteraction(item=>item.type === 'encounter');
    if(!pending || pending.type !== 'encounter') return null;
    const eventEncounter = pending.eventId && this.story.events?.[pending.eventId]?.encounter;
    if(eventEncounter) return eventEncounter;
    const list = this.story.locations?.[pending.locId]?.encounters || [];
    return list.find(enc=>enc.id === pending.encounterId) || null;
  },

  cancelPendingInteraction(idOrType='encounter'){
    const pending = typeof idOrType === 'string'
      ? this._findInteraction(item=>item.id === idOrType || item.type === idOrType)
      : this._findInteraction(item=>item.id === idOrType?.id ||
        (item.type === 'encounter' && item.encounterId === idOrType?.id));
    if(!pending) return false;
    if(pending.type === 'encounter'){
      this._pendingEncounterThen = null;
      if(pending.locId){
        const encounter = this.story.locations?.[pending.locId]?.encounters?.find(enc=>enc.id === pending.encounterId);
        if(encounter?.once) delete this.state.visitedEncounters[pending.encounterId];
      }
      if(pending.eventId) this.state.flags[`interaction_cancelled_${pending.eventId}`] = true;
    }
    this._removeInteraction(item=>item.id === pending.id);
    this.emit('stateChange', this.state);
    return true;
  },

  triggerMemory(memId){
    const mem = this.story.memories[memId];
    if(!mem) return false;
    if(this.state.resolvedMemories[memId]) return false;
    this.emit('memoryStart', {memId, mem});
    return true;
  },

  resolveMemory(memId, optIdx){
    const mem = this.story.memories[memId];
    if(!mem || this.state.resolvedMemories[memId]) return false;
    const opt = mem.options[optIdx];
    if(!opt) return false;
    this.state.resolvedMemories[memId] = true;
    this.state.memoryShards.push({
      memId,
      title: mem.title,
      choice: opt.text,
      shard: opt.shard || null,
      meaning: opt.meaning || null
    });
    this._applyEffects({personality: opt.personality});
    this.emit('memoryResolved', {memId, opt});
    this.emit('stateChange', this.state);
    // 触发后续（与其他 resolve 方法保持一致）
    if(mem.then) this._queueEventDispatch(mem.then, 800);
    return true;
  },

  getMemoriesByPhoto(photoId){
    // 找到触发该照片的回忆
    const memId = Object.keys(this.story.memories).find(k=> this.story.memories[k].triggerPhoto === photoId);
    return memId || null;
  },

  checkIntel(){
    if(!this.story.intel) return;
    for(const [id, intel] of Object.entries(this.story.intel)){
      if(this.state.firedIntel[id]) continue;
      try {
        if(!intel.condition || intel.condition(this.state)){
          this.state.firedIntel[id] = true;
          this.state.flags[id] = true;
          // 苏苏发情报消息
          this.queueMessage({
            from:'susu',
            text: intel.text,
            then: intel.then || null
          }, 1);
          this.emit('intelReceived', {id, intel});
        }
      } catch(_) {}
    }
  },

  // v0.9.270：页面在后台的这段时间不该算进邀约的"响应窗口"。
  // 本来邀约超时按真实时间（Date.now - ts）判 missed，可玩家切出去回微信、锁屏过夜时根本
  // 看不到屏幕——回来第一次推进时间，所有 pending 邀约被一起判 missed，一次掉 N×3 好感，
  // 还连弹多条"错过"通知（通知栈上限 3，多的直接丢）。玩家体验不是"我错过了"，是"游戏冤枉我"。
  // 修法：UI 侧在 visibilitychange 记前后台时间差，回前台调用本方法把 pending 邀约的 ts 往后推。
  compensateHiddenTime(ms){
    const delta = Math.max(0, Number(ms) || 0);
    if(!delta || !this.state || !Array.isArray(this.state.invitations)) return 0;
    let n = 0;
    for(const p of this.state.invitations){
      if(p && p.status === 'pending' && typeof p.ts === 'number'){ p.ts += delta; n++; }
    }
    return n;
  },

  checkInvitations(){
    if(!this.story.invitations) return;
    for(const [id, inv] of Object.entries(this.story.invitations)){
      if(this.state.firedInvitations[id]) continue;
      try {
        if(!inv.condition || inv.condition(this.state)){
          this.state.firedInvitations[id] = true;
          this.state.invitations.push({id, status:'pending', ts:Date.now()});
          // 邀约以特殊消息形式送达对应男主会话，附 choice
          this.queueMessage({
            from: inv.from,
            text: inv.text + `\n（${inv.schedule}）`,
            choice: {
              prompt: `${this.story.characters[inv.from]?.name||''}在等你回复：`,
              isInvitation: true, invitationId: id,
              options:[
                {text:'好，我去', effects:{thenEvent:'__inv_accept_'+id}, hint:'赴约'},
                {text:'抱歉，去不了', effects:{thenEvent:'__inv_decline_'+id}, hint:'拒绝'}
              ]
            }
          }, 1);
          this.emit('invitationReceived', {id, inv});
        }
      } catch(_) {}
    }
    // 检查超时的 pending 邀约（按真实时间判定）
    this.state.invitations.forEach(p=>{
      if(p.status !== 'pending') return;
      const inv = this.story.invitations[p.id];
      if(!inv) return;
      const elapsed = (Date.now() - p.ts)/1000;
      if(elapsed > (inv.timeoutSec || 120)){
        this.resolveInvitation(p.id, 'missed');
      }
    });
  },

  resolveInvitation(invId, decision){
    if(this.state.resolvedInvitations[invId]) return false;
    const inv = this.story.invitations[invId];
    if(!inv) return false;
    this.state.resolvedInvitations[invId] = decision;
    // 标记 pending 项已完成
    const p = this.state.invitations.find(x=>x.id===invId);
    if(p) p.status = decision;
    // v0.9.11：邀约已有结果（赴约/拒绝/超时错过）后，清掉会话里它的残留选择。
    // 旧实现里残留的邀约选择会被后到的选择顶掉（相当于自愈）；v0.9.11 改成排队后，
    // 残留的「僵尸邀约」会把后面排队的主线选择一直堵住，所以必须在这里显式清理。
    this._purgeInvitationChoice(invId);
    if(decision === 'accepted'){
      this.scheduleEvent(inv.acceptEvent);
    } else if(decision === 'declined'){
      this._applyEffects({affection: inv.affectionOnDecline});
      this.scheduleEvent(inv.declineEvent);
    } else if(decision === 'missed'){
      this._applyEffects({affection: inv.affectionOnMiss});
      this.scheduleEvent(inv.missEvent);
    }
    this.emit('invitationResolved', {id:invId, decision});
    this.emit('stateChange', this.state);
    return true;
  },

  // v0.9.11：清理某个邀约在所有会话/群聊里的残留选择（正在亮出的 + 排队中的）
  _purgeInvitationChoice(invId){
    const isMine = ch => !!(ch && ch.isInvitation && ch.invitationId === invId);
    let purged = 0;
    const cleared = [];       // 「正在亮出的那个」被清掉的会话，界面据此收起选项条
    const purge = (key, target) => {
      if(!target) return;
      if(Array.isArray(target.choiceQueue) && target.choiceQueue.some(isMine)){
        target.choiceQueue = target.choiceQueue.filter(ch => !isMine(ch));
        purged++;
      }
      if(isMine(target.pendingChoice)){
        target.pendingChoice = null;
        purged++;
        cleared.push(key);
        // 邀约超时发生在界面点击流程之外，不存在与点击处理的竞态，可以立即亮出下一个
        this._promoteNextChoice(key, target, true);
      }
    };
    Object.entries(this.state.conversations || {}).forEach(([cid, conv]) => purge(cid, conv));
    Object.entries(this.state.groups || {}).forEach(([gid, g]) => purge('group:' + gid, g));
    if(purged) this.emit('choicePurged', {invitationId:invId, count:purged, convIds:cleared});
    return purged;
  },

  missPendingInvitations(){
    const missed = [];
    this.state.invitations.forEach(p=>{
      if(p.status === 'pending'){
        const inv = this.story.invitations[p.id];
        let condMet = true;
        try {
          condMet = inv ? inv.condition(this.state) : false;
        } catch(_) { condMet = false; }
        if(inv && !condMet){
          // 条件不再满足（如已进入路线），自动 miss
          this.resolveInvitation(p.id, 'missed');
          missed.push(p.id);
        }
      }
    });
    return missed;
  },

  checkFlashbacks(){
    if(!this.story.flashbacks) return;
    // v0.9.332：一次只挂起一段未结算闪回；同拍满足多个条件时其余留给后续检查，
    // 避免后触发的把前一段盖掉（flashbacksSeen 已记、界面却只剩最后一段）。
    if(this.state.activeFlashback) return;
    for(const [id, fb] of Object.entries(this.story.flashbacks)){
      if(this.state.flashbacksSeen[id]) continue;
      try {
        if(!fb.trigger || fb.trigger(this.state)){
          this.state.flashbacksSeen[id] = true;
          this.triggerFlashback(id);
          break;
        }
      } catch(_) {}
    }
  },

  triggerFlashback(fbId){
    const fb = this.story.flashbacks[fbId];
    if(!fb) return false;
    // v0.9.332：把未结算闪回写入可存档状态；刷新/关闭页面后靠它恢复到闪回选择屏，
    // 不能只留在 UI 闭包 currentFlashback 里（flashbacksSeen 已置 true，丢了就永久跳过奖励与后续事件）。
    this.state.activeFlashback = fbId;
    this.emit('flashbackStart', {fbId, fb});
    this.emit('stateChange', this.state);
    return true;
  },

  resolveFlashback(fbId, sceneChoices){
    const fb = this.story.flashbacks[fbId];
    if(!fb) return;
    // sceneChoices: [{sceneIdx, optIdx}]
    if(sceneChoices){
      sceneChoices.forEach(sc=>{
        const scene = fb.scenes[sc.sceneIdx];
        const opt = scene.choice?.options?.[sc.optIdx];
        if(opt){
          this._applyEffects({personality: opt.personality});
          if(opt.shard){
            this.state.flashbackShards.push({fbId, shard:opt.shard, meaning:opt.meaning||null});
          }
        }
      });
    }
    if(fb.reward){
      if(fb.reward.photo) this.unlockPhoto(fb.reward.photo);
      if(fb.reward.flag) this.state.flags[fb.reward.flag] = true;
    }
    // v0.9.332：结算后清掉未结算标记，避免读档再次弹出同一段闪回
    if(this.state.activeFlashback === fbId) this.state.activeFlashback = null;
    this.emit('flashbackResolved', {fbId, fb});
    this.emit('stateChange', this.state);
    if(fb.then) this._queueEventDispatch(fb.then, 800);
  },

  showTimeAdvance(text, callback){
    this.emit('timeAdvance', {text});
    this._setTimeout(()=>{ callback && callback(); this.emit('timeAdvanceEnd'); }, 1800);
  },

  triggerEnding(endingId){
    const ending = this.story.endings?.[endingId];
    if(this.state.ended || !ending) return false;
    // v0.9.21：第 14 天进行中不再落结局（否则第 14 天里任何一次结局判定都会把人踢回结局屏）
    if(this.state.afterEnding) return false;
    this.state.lastEndingId = endingId;   // v0.9.21：记住是哪一个结局，第 14 天收尾时要原样再落一次
    this.state.ended = true;
    this.state.endingSeen[endingId] = true;
    // v0.5.0（E3）：结局时快照跨周目资产（持久化在 state，读档后点二周目依然可用）
    this.state.ngCarry = {
      collected: [...this.state.collected], achievements: {...this.state.achievements},
      endingSeen: {...this.state.endingSeen}, endingGallery: {...this.state.endingGallery},
      endingGalleryMeta: {...(this.state.endingGalleryMeta || {})},
      endingGalleryCounts: {...(this.state.endingGalleryCounts || {})},
      easterEggsSeen: {...this.state.easterEggsSeen}, tarotHistory: [...this.state.tarotHistory],
      unlockedThemes: {...this.state.unlockedThemes}, unlockedIconThemes: {...this.state.unlockedIconThemes},
      ngPlus: this.state.ngPlus || 0,
    };
    // v0.0.15: 同步记录结局图鉴
    this.recordEndingGallery(endingId);
    // 结局后清理所有定时器，避免幽灵消息
    this._clearAllTimers();
    // v0.9.36：结局落屏时同步收掉时间推进遮罩。advance_day 的 1.8s 回调可能被
    // _clearAllTimers 清掉，只剩遮罩挡住结局屏的按钮（移动端 E2E 实测）。
    this.emit('timeAdvanceEnd');
    this.emit('stateChange', this.state);
    // 结局是最不能丢失的状态，绕过节流立即落盘。
    this.autoSave(true);
    this.emit('ending', {...ending, id: endingId});  // v0.5.2: 补 id 供 UI 挂 CG 映射
    return true;
  },

  /* ===== v0.9.21：第 14 天（结局之后的第二天）=====
   * 设计取舍：不去动 ended 那 10 处闸门（tick / 路线推进 / day 推进 / 群聊 / 消息投递 / 存档白名单……），
   * 而是把「结束」和「正在过第 14 天」拆成两个状态：
   *   ended=true   → 不能推进（原有语义，一字未改）
   *   afterEnding  → 第 14 天进行中，引擎照常调度，但 triggerEnding 被挡
   * 好处：17 个结局的可达性与分布不受影响，回滚只需删掉本方法链与两个 state 字段。
   */
  canEnterDay14(){
    if(!this.state.ended) return false;
    // v0.9.25：过完第 15 天以后，第 14 天也不许再进（否则「再过一天」可以无限刷）
    if(this.state.afterEnding || this.state.day14Done || this.state.day15Done) return false;
    const id = this.state.lastEndingId;
    if(!id || !this.story.endings?.[id]) return false;
    if(id === 'true_ending') return false;          // 真结局的尾声本身就是收束，不再加一天
    if(!this.state.route) return false;
    return !!this.story.events?.[this._day14StartEventId()];
  },

  // v0.9.22：第 14 天的开场事件。默认是 day14_<route>；
  // 某些线的坏结局需要另一场早晨（目前只有沈砚 BAD），存在专属事件时优先用专属。
  _day14StartEventId(){
    const route = this.state.route;
    const id = this.state.lastEndingId || '';
    if(/_bad$/.test(id)){
      const bad = `day14_${route}_bad`;
      if(this.story.events?.[bad]) return bad;
    }
    return `day14_${route}`;
  },

  enterDay14(){
    if(!this.canEnterDay14()) return false;
    this.state.ended = false;
    this.state.afterEnding = true;
    this.state.afterEndingDay = 14;                 // v0.9.25：收尾时据此决定落哪一天
    this.state.day = 14;
    this.state.minute = 9 * 60;                     // 第 14 天 09:00
    this.state.flags.day14_started = 1;
    this._scheduledEvents.clear();
    /* v0.9.239：尾声日也要走「新的一天」的日常收尾。
     * 旧实现直接改 state.day，不结算也不重抽每日任务，于是：
     *   ① 第 13 天的胜负永远不结算 → 连胜停在 13，14 日连胜奖励（半月连胜）实际拿不到；
     *   ② lastTaskDay 还停在 13，任务页显示的仍是前一天那 3 件，而 check 拿 s.lastTaskDay 比对，
     *      玩家在第 14 天怎么做都不亮——「今日任务永远做不完」；
     *   ③ 天气没重算，第 14 天沿用前一天的天气。
     * 这里只补「天气重算 + 每日任务跨天结算」，不跑整条 _runPostTimeAdvanceChecks()：
     * 那条链会触发时间事件/群聊/通知，而紧接着要 clear 掉定时器并只排开场事件。
     */
    this._updateWeather();
    this.checkDailyTasks();
    this.emit('timeChange', this.getTime());
    this.emit('stateChange', this.state);
    this.scheduleEvent(this._day14StartEventId());
    this.autoSave(true);
    return true;
  },

  finishDay14(){
    if(!this.state.afterEnding) return false;
    this.state.afterEnding = false;
    this.state.afterEndingDay = 0;
    this.state.day14Done = true;
    this.state.ended = true;
    this.state.flags.day14_done = 1;
    this._clearAllTimers();
    this.emit('stateChange', this.state);
    this.autoSave(true);
    // 原样再落一次结局屏，多带一个 day14 标记让 UI 补一行「第 14 天也已经过去」
    const id = this.state.lastEndingId;
    const ending = (id && this.story.endings?.[id]) || {};
    this.emit('ending', {...ending, id, day14: true});
    return true;
  },

  /* ===== v0.9.25：第 15 天（结局之后的第三天）=====
   * 和 v0.9.22 的 day14 选路同一套思路：只按「结局 id 后缀 + 专属事件存在」决定开场，
   * 不改 ended 的十处闸门，也不碰 computeEnding。
   * 与第 14 天的关系：必须先过完第 14 天（day14Done），过完第 15 天（day15Done）之后按钮不再出现。
   */
  canEnterDay15(){
    if(!this.state.ended) return false;
    if(this.state.afterEnding || this.state.day15Done) return false;
    if(!this.state.day14Done) return false;         // 第 15 天必须接在第 14 天后面
    const id = this.state.lastEndingId;
    if(!id || !this.story.endings?.[id]) return false;
    if(id === 'true_ending') return false;          // 真结局不给第三天
    if(!this.state.route) return false;
    return !!this.story.events?.[this._day15StartEventId()];
  },

  // UI 只有一个按钮：先给第 14 天，过完再给第 15 天
  canEnterNextDay(){
    return this.canEnterDay14() || this.canEnterDay15();
  },

  _day15StartEventId(){
    const route = this.state.route;
    const id = this.state.lastEndingId || '';
    if(/_bad$/.test(id)){
      const bad = `day15_${route}_bad`;
      if(this.story.events?.[bad]) return bad;
    }
    return `day15_${route}`;
  },

  enterDay15(){
    if(!this.canEnterDay15()) return false;
    this.state.ended = false;
    this.state.afterEnding = true;
    this.state.afterEndingDay = 15;
    this.state.day = 15;
    this.state.minute = 9 * 60;                     // 第 15 天 09:00
    this.state.flags.day15_started = 1;
    this._scheduledEvents.clear();
    // v0.9.239：同 enterDay14——天气重算 + 每日任务跨天结算，否则第 14 天的胜负丢失、任务页永远做不完
    this._updateWeather();
    this.checkDailyTasks();
    this.emit('timeChange', this.getTime());
    this.emit('stateChange', this.state);
    this.scheduleEvent(this._day15StartEventId());
    this.autoSave(true);
    return true;
  },

  finishDay15(){
    if(!this.state.afterEnding) return false;
    this.state.afterEnding = false;
    this.state.afterEndingDay = 0;
    this.state.day15Done = true;
    this.state.ended = true;
    this.state.flags.day15_done = 1;
    this._clearAllTimers();
    this.emit('stateChange', this.state);
    this.autoSave(true);
    const id = this.state.lastEndingId;
    const ending = (id && this.story.endings?.[id]) || {};
    this.emit('ending', {...ending, id, day15: true});
    return true;
  },

  // v0.9.278：商品「今日实际价」的唯一出口——商店 UI 的可买判定、标价与结算必须同源。
  // 修前 ui/12_shop_mood.js 用原价 item.price 判 canAfford 并直接显示原价，
  // 而 buyGift 按塔罗「好运」折后价结算：好运日玩家金币落在两者之间时，
  // 按钮显示「金币不足」且 disabled —— 明明买得起却买不了（功能损失），
  // 能买时又出现「标价 350、实扣 245」的账目错位。
  giftPrice(itemId){
    const item = this.story.shop?.items?.[itemId];
    if(!item) return null;
    const luck = this._fortuneValue('luck');
    const base = item.price;
    const price = luck ? Math.max(1, Math.round(base * Math.max(0.1, 1 - luck * 0.1))) : base;
    return { itemId, basePrice: base, price, discounted: price !== base, luck };
  },
  buyGift(itemId){
    const item = this.story.shop.items[itemId];
    if(!item) return {ok:false, reason:'物品不存在'};
    // v0.2.0: 塔罗「好运」hint 落地——今日每件立减 hint 值×10%（下限 10% 折）
    // v0.9.278：折扣计算收进 giftPrice()，UI 与结算共用一份，避免两边各算一遍走偏。
    const quote = this.giftPrice(itemId);
    const price = quote ? quote.price : item.price;
    if(this.state.coins < price) return {ok:false, reason:'金币不足'};
    this.state.coins -= price;
    this.state.inventory.push({id:itemId, ts:Date.now()});
    this.emit('stateChange', this.state);
    this.checkAchievements();
    return {ok:true, item, paidPrice: price};
  },

  giveGift(toCharId, itemId){
    const item = this.story.shop.items[itemId];
    if(!item) return {ok:false, reason:'物品不存在'};
    // 从背包中移除一件
    const invIdx = this.state.inventory.findIndex(g=>g.id===itemId);
    if(invIdx < 0) return {ok:false, reason:'背包里没有这件礼物'};
    this.state.inventory.splice(invIdx, 1);
    const prefs = this.story.shop.preferences[toCharId] || {};
    const mult = prefs[itemId] !== undefined ? prefs[itemId] : 1;
    // 基础好感 = 物品价格/50，乘以喜好倍率
    const baseAff = Math.max(1, Math.round(item.price / 50));
    const gain = Math.round(baseAff * mult);
    this._applyEffects({affection:{[toCharId]:gain}});
    // v0.1.10: 信任度分项——投其所好（喜好倍率>1）信任 +1；普通礼物只是多相处，亲密 +1
    // （+1 经三轴反向同步对综合好感影响为 0，只动分项）
    if(this.state.affectionDetail?.[toCharId]){
      if(mult > 1) this._applyEffects({affectionDetail:{[toCharId]:{trust:1}}});
      else this._applyEffects({affectionDetail:{[toCharId]:{closeness:1}}});
    }
    const giftRec = {to:toCharId, itemId, mult, gain, ts:Date.now(), day:this.state.day};
    this.state.gifts.push(giftRec);
    // 触发男主反应消息
    const reactions = (this.story.shop.reactions || {})[toCharId] || {};
    let reactionText = reactions[mult] || reactions[1] || '……谢谢。';
    // 江屿 1.5 的两种情况（黑胶 vs 调酒器具）
    if(toCharId === 'jiangyu' && mult === 1.5){
      reactionText = itemId === 'cocktail_set' ? (reactions['1.5b'] || reactions['1.5']) : reactions['1.5'];
    }
    const conv = this.state.conversations[toCharId];
    if(conv){
      this._setTimeout(()=>{
        conv.messages.push({
          from: toCharId,
          text: reactionText,
          time: this.getTime().time,
          day: this.state.day,
          ts: Date.now(),
          isGiftReaction: true,
          giftItem: itemId,
          giftMult: mult
        });
        conv.unread++;
        this.emit('conversationUpdate', {id:toCharId, conv});
        this.emit('messageReceived', {from:toCharId, text:reactionText, conv, isGiftReaction:true});
      }, 800);
    }
    this.emit('giftGiven', {to:toCharId, itemId, mult, gain, reaction:reactionText});
    this.emit('stateChange', this.state);
    this.checkAchievements();
    return {ok:true, mult, gain, reaction:reactionText};
  },

  setMood(moodId){
    if(!this.story.moods[moodId]) return false;
    // v0.9.307：已处于该心情时不再重复响应——重复点按同一心情按钮不应重复记心情历史、
    // 也不应重复叠加 bonusPersonality（否则可连点刷性格分）。切换到不同心情仍照常生效。
    if(this.state.mood === moodId) return false;
    this.state.mood = moodId;
    this.state.moodHistory.push({mood:moodId, day:this.state.day, ts:Date.now()});
    // 应用心情效果：写入对应 flag
    const eff = this.story.moodEffects[moodId];
    if(eff){
      if(eff.flag) this.state.flags[eff.flag] = true;
      if(eff.bonusPersonality){
        this.state.personality[eff.bonusPersonality] = (this.state.personality[eff.bonusPersonality]||0) + 1;
      }
    }
    this.emit('moodChanged', {mood:moodId, moodInfo:this.story.moods[moodId]});
    this.emit('stateChange', this.state);
    this.checkAchievements();
    return true;
  },

  addDiary(text){
    if(!text || !text.trim()) return false;
    const normalizedText = text.trim().slice(0, 500);
    this.state.diary.push({
      text: normalizedText,
      mood: this.state.mood,
      day: this.state.day,
      time: this.getTime().time,
      ts: Date.now()
    });
    if(this.state.diary.length > 200) this.state.diary.splice(0, this.state.diary.length - 200);
    // 内心独白影响性格画像（写下来 = 自省 = 理性+1）
    this.state.personality.rational = (this.state.personality.rational||0) + 1;
    this.emit('diaryAdded', this.state.diary[this.state.diary.length-1]);
    this.emit('stateChange', this.state);
    return true;
  },

  drawTarot(){
    // 每天只能抽一次
    if(this.state.lastTarotDay === this.state.day && this.state.todayFortune){
      return {ok:false, reason:'今日已抽过', fortune:this.state.todayFortune};
    }
    const cards = Object.values(this.story.tarot.cards);
    if(cards.length === 0) return {ok:false, reason:'无牌组'};
    const card = cards[Math.floor(Math.random() * cards.length)];
    const reversed = Math.random() < 0.35;  // 35% 概率逆位
    const text = reversed ? card.reversed : card.upright;
    const fortune = {cardId:card.id, name:card.name, roman:card.roman, reversed, text, hint:card.hint, day:this.state.day};
    this.state.todayFortune = fortune;
    this.state.lastTarotDay = this.state.day;
    this.state.tarotHistory.push({day:this.state.day, cardId:card.id, reversed, ts:Date.now()});
    // 写入运势 flag
    if(card.hint){
      this.state.flags['tarot_' + card.hint.type] = card.hint.value;
    }
    // v0.2.4: 抽牌即时反馈——按当日牌面 hint 类型派发苏苏评论（当日新牌面联动）
    if(card.hint && this.story.events?.['tarot_draw_reaction_' + card.hint.type]){
      this._queueEventDispatch('tarot_draw_reaction_' + card.hint.type, 800);
    }
    this.emit('tarotDrawn', fortune);
    this.emit('stateChange', this.state);
    this.emit('ambienceChange', this.getCurrentAmbience());  // v0.1.8: 抽牌立即叠加幸运/沉重氛围
    this.checkAchievements();
    return {ok:true, fortune};
  },

  _resetDailyFortune(){
    const f = this.state.todayFortune;
    if(f && f.day !== this.state.day){
      // v0.1.12: 昨日运势早报——换日时按牌面 hint 类型派发一条晨间指引（每张牌至多一次）
      const evtId = 'tarot_morning_' + (f.hint?.type || 'luck');
      if(this.story.events?.[evtId] && !this.state.flags['tarot_morning_day' + f.day]){
        this.state.flags['tarot_morning_day' + f.day] = true;
        this._queueEventDispatch(evtId, 2500);
      }
      this.state.todayFortune = null;
    }
  },
});
