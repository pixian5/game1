function renderMoments(){const list=$("moments-list");if(list.innerHTML="",engine.state.moments.length===0){list.innerHTML='<div class="moments-empty">'+window.t("还没有动态")+"<br>"+window.t("点击右上角")+" 📷 "+window.t("发一条")+"</div>";return}engine.state.moments.forEach(m=>{const inter=engine.state.momentInteractions[m.id]||{},item=document.createElement("div");item.className="moment-item",item.dataset.momentId=m.id;const safeMomentId=escapeHtml(m.id),likeNames=m.likes.map(l=>{if(l==="me")return window.t("我");const c=STORY.characters[l];return c?window.t(c.name):window.t(l)}).join("、"),commentsHtml=m.comments.map(c=>{const char=STORY.characters[c.from],name=c.from==="me"?window.t("我"):char?window.t(char.name):window.t(c.from);return`<div class="moment-comment ${c.from==="me"?"me":""} ${c.isReply?"reply":""}">
          <span class="mc-name">${escapeHtml(name)}</span>${tEsc(c.text)}
        </div>`}).join("");let commentOptsHtml="";m.commentOptions&&!inter.commented&&(commentOptsHtml=`<div class="moment-comment-options" id="opts-${safeMomentId}" hidden>
          ${m.commentOptions.map((opt,i)=>`<button class="moment-comment-opt" data-moment-comment-opt="${safeMomentId}" data-opt-idx="${i}">${escapeHtml(optText(opt))}</button>`).join("")}
        </div>`);const charCommentsHtml=(m.charComments||[]).map(cc=>{var _a,_b;const char=STORY.characters[cc.charId],charName=char?window.t(char.name):window.t(cc.charId),replyKey=`${m.id}_${cc.charId}`,sentReply=(_a=engine.state.momentReplies)==null?void 0:_a[replyKey],comment=cc.comment;let replyOptsHtml="";if(comment.replyOptions&&!sentReply)replyOptsHtml='<div class="moment-reply-options">',comment.replyOptions.forEach((rp,ri)=>{replyOptsHtml+=`<button class="moment-reply-opt" data-moment-reply="${safeMomentId}|${escapeHtml(cc.charId)}|${cc.commentIdx}|${ri}">${escapeHtml(optText(rp))}</button>`}),replyOptsHtml+="</div>";else if(sentReply){const sent=(_b=comment.replyOptions)==null?void 0:_b[sentReply.replyIdx];replyOptsHtml=`<div class="moment-reply-options"><span class="moment-reply-opt sent">已回复：${escapeHtml((sent==null?void 0:sent.text)||"")}</span></div>`}return`<div class="moment-char-comment">
          <span class="moment-char-comment-name">${escapeHtml(charName)}：</span>
          <span class="moment-char-comment-text">${tEsc(comment.text)}</span>
          ${replyOptsHtml}
        </div>`}).join(""),charCommentsBlock=charCommentsHtml?`<div class="moment-char-comments">${charCommentsHtml}</div>`:"";item.innerHTML=`
        <div class="moment-top">
          <div class="moment-avatar" style="background:${escapeHtml(m.bg)}">${avatarImg(m)}</div>
          <div class="moment-body">
            <div class="moment-name">${escapeHtml(window.t(m.name))}</div>
            <div class="moment-text">${nl2brEscaped(m.text)}</div>
            ${m.art?`<div class="moment-art">${getMomentArt(m.art)}</div>`:""}
            <div class="moment-meta">
              <span>${escapeHtml(window.localizeDateLabel(m.dateLabel))} ${escapeHtml(m.time)}</span>
              <div class="moment-actions">
                <button class="moment-act-btn ${inter.liked?"liked":""}" data-moment-like="${safeMomentId}" ${inter.liked?"disabled":""}>
                  ${inter.liked?"♥":"♡"} ${m.likes.length}
                </button>
                ${m.commentOptions&&!inter.commented?`<button class="moment-act-btn" data-moment-comment="${safeMomentId}">💬 评论</button>`:""}
              </div>
            </div>
            ${likeNames?`<div class="moment-likes">♥ ${escapeHtml(likeNames)}</div>`:""}
            ${commentsHtml?`<div class="moment-comments">${commentsHtml}</div>`:""}
            ${charCommentsBlock}
            ${commentOptsHtml}
          </div>
        </div>
      `,list.appendChild(item)}),updateMomentsBadge()}function getMomentArt(type){return{city:`<svg viewBox="0 0 200 150" xmlns="http://www.w3.org/2000/svg">
        <rect width="200" height="150" fill="#0a0712"/>
        <rect x="10" y="60" width="20" height="90" fill="#1a1f3a"/>
        <rect x="35" y="40" width="25" height="110" fill="#2a1f4a"/>
        <rect x="65" y="25" width="30" height="125" fill="#1a2f4a"/>
        <rect x="100" y="50" width="22" height="100" fill="#2a1f3a"/>
        <rect x="125" y="30" width="28" height="120" fill="#1a1f4a"/>
        <rect x="158" y="55" width="18" height="95" fill="#2a2f4a"/>
        <g fill="#ff5fa8"><rect x="15" y="70" width="2" height="2"/><rect x="22" y="80" width="2" height="2"/></g>
        <g fill="#7a5cff"><rect x="40" y="50" width="2" height="2"/><rect x="48" y="65" width="2" height="2"/></g>
        <g fill="#39d6ff"><rect x="70" y="35" width="2" height="2"/><rect x="80" y="50" width="2" height="2"/></g>
      </svg>`,gallery:`<svg viewBox="0 0 200 150" xmlns="http://www.w3.org/2000/svg">
        <rect width="200" height="150" fill="#1a0a2e"/>
        <rect x="20" y="20" width="160" height="100" fill="#2a1f3a" rx="2"/>
        <rect x="30" y="30" width="60" height="80" fill="#0a0712"/>
        <rect x="100" y="30" width="70" height="50" fill="#1a1420"/>
        <rect x="100" y="85" width="70" height="25" fill="#15101f"/>
        <g fill="#ff5fa8"><rect x="35" y="35" width="3" height="3"/><rect x="45" y="50" width="3" height="3"/></g>
        <g fill="#7a5cff"><rect x="105" y="35" width="3" height="3"/><rect x="115" y="50" width="3" height="3"/></g>
      </svg>`}[type]||""}function updateMomentsBadge(){const uninteracted=engine.state.moments.filter(m=>{if(m.isMine)return!1;const inter=engine.state.momentInteractions[m.id]||{};return!inter.liked&&!inter.commented}).length,badge=$("badge-moments");uninteracted>0?(badge.textContent=uninteracted,badge.hidden=!1):badge.hidden=!0}function toggleCommentOptions(momentId){const opts=document.getElementById("opts-"+momentId);opts&&(opts.hidden=!opts.hidden)}function openPostMoment(){$("post-moment-text").value="",selectedMomentArt="",document.querySelectorAll(".pm-art-opt").forEach(b=>b.classList.remove("selected")),showScreen("postMoment")}function selectMomentArt(btn){document.querySelectorAll(".pm-art-opt").forEach(b=>b.classList.remove("selected")),btn.classList.add("selected"),selectedMomentArt=btn.dataset.momentArt}function publishMoment(){const text=$("post-moment-text").value.trim();if(!text){toast("写点什么吧");return}const id=engine.createMyMoment(text,selectedMomentArt||null),moment=engine.state.moments.find(m=>m.id===id);moment&&engine.generateMomentComments(moment),toast("已发表"),renderMoments(),showScreen("moments")}engine.on("momentPosted",payload=>{const moment=payload&&payload.moment?payload.moment:payload;if(moment){if(moment.author!=="me"){const brief=optTranslate(String(moment.text||"")).replace(/\s+/g," ").slice(0,i18nEnglish()?48:20);showNotif(moment.author,window.t("发了新动态：{text}…",{text:brief}),()=>{window.openApp&&window.openApp("moments")})}updateMomentsBadge()}}),engine.on("momentUpdate",()=>{screens.moments.classList.contains("active")&&renderMoments()});let contactReturnFocusId=null;function restoreContactFocus(){const id=contactReturnFocusId;if(contactReturnFocusId=null,!id)return;const buttons=document.querySelectorAll("#contacts-list [data-contact]");for(const btn of buttons)if(btn.dataset.contact===id){try{btn.focus()}catch{}break}}function renderContacts(){const list=$("contacts-list"),active=document.activeElement,focusedContact=active&&list.contains(active)&&active.closest("[data-contact]")?active.closest("[data-contact]").dataset.contact:null;if(list.innerHTML="",Object.entries(STORY.characters).forEach(([id,char])=>{var _a;if(id==="linxia")return;const profile=(_a=STORY.profiles)==null?void 0:_a[id],item=document.createElement("button");item.type="button",item.className="contact-item",item.dataset.contact=id,item.innerHTML=`
        <span class="contact-avatar" style="background:${char.bg}">${avatarImg(char)}</span>
        <span class="contact-info">
          <span class="contact-name">${escapeHtml(window.t(char.name))}</span>
          <span class="contact-desc">${escapeHtml(window.t((profile==null?void 0:profile.bio)||char.desc||""))}</span>
        </span>
      `,list.appendChild(item)}),focusedContact){const buttons=list.querySelectorAll("[data-contact]");for(const btn of buttons)if(btn.dataset.contact===focusedContact){try{btn.focus()}catch{}break}}}function openCharProfile(charId){var _a;const char=STORY.characters[charId],profile=(_a=STORY.profiles)==null?void 0:_a[charId];if(!char||!profile)return;const body=$("char-profile-body");let html=`
      <div class="char-profile-header">
        <div class="char-profile-avatar" style="background:${char.bg}">${avatarImg(char)}</div>
        <div class="char-profile-name">${escapeHtml(window.t(char.name))}</div>
        <div class="char-profile-bio">${escapeHtml(window.t(profile.bio))}</div>
        <div class="char-profile-tags">
          ${profile.tags.map(t2=>`<span class="char-profile-tag">${t2}</span>`).join("")}
        </div>
      </div>
    `;profile.relations&&profile.relations.length>0&&(html+='<div class="char-profile-section-title">关系网</div><div class="char-profile-relations">',profile.relations.forEach(r=>{const relChar=STORY.characters[r.to];html+=`
          <div class="char-profile-relation">
            <div class="char-profile-relation-name">${escapeHtml(window.t((relChar==null?void 0:relChar.name)||r.to))}</div>
            <div class="char-profile-relation-hint">${r.hint}</div>
          </div>
        `}),html+="</div>"),html+='<div class="char-profile-section-title">好感度</div>',html+=`<div class="char-profile-relation"><div class="char-profile-relation-hint">当前好感度：${engine.state.affection[charId]||0}</div></div>`,body.innerHTML=html,contactReturnFocusId=charId,showScreen("charProfile");const profileBack=document.querySelector("#char-profile-screen .back-btn");profileBack&&profileBack.focus()}let currentFlashback=null;function restoreInterruptedFlashback(){if(!currentFlashback){const activeFbId=engine.state&&engine.state.activeFlashback,activeFb=activeFbId&&STORY.flashbacks&&STORY.flashbacks[activeFbId];return activeFb?(showFlashback(activeFbId,activeFb),!0):!1}return screens.flashback&&screens.flashback.classList.contains("active")||showScreen("flashback"),!0}function showFlashback(fbId,fb){currentFlashback={fbId,fb,choices:[]};const flashbackLabel=$("flashback-label");flashbackLabel&&(flashbackLabel.textContent=fb.time||"闪回"),$("flashback-title").textContent=optTranslate(fb.title);const scenesEl=$("flashback-scenes");scenesEl.innerHTML="",fb.scenes.forEach((sc,i)=>{const div=document.createElement("div");div.className="flashback-scene",div.textContent=optTranslate(sc.text),scenesEl.appendChild(div)});const lastScene=fb.scenes[fb.scenes.length-1],optsEl=$("flashback-options");if(optsEl.innerHTML="",lastScene.choice)lastScene.choice.options.forEach((opt,i)=>{const btn=document.createElement("button");btn.className="dream-opt",btn.innerHTML=escapeHtml(optText(opt))+(opt.shard?` <span style="color:#c8a84a;font-size:11px">✦ ${tEsc(opt.shard)}</span>`:""),btn.dataset.fbOpt=i,optsEl.appendChild(btn)});else{const btn=document.createElement("button");btn.className="dream-opt",btn.textContent="继续",btn.dataset.fbOpt="0",optsEl.appendChild(btn)}showScreen("flashback")}engine.on("flashbackStart",({fbId,fb})=>{showFlashback(fbId,fb)}),document.body.addEventListener("click",e=>{var _a,_b;const fbOpt=e.target.closest("[data-fb-opt]");if(fbOpt&&currentFlashback){const optIdx=parseInt(fbOpt.dataset.fbOpt),opt=(_b=(_a=currentFlashback.fb.scenes[currentFlashback.fb.scenes.length-1].choice)==null?void 0:_a.options)==null?void 0:_b[optIdx];currentFlashback.choices.push({sceneIdx:currentFlashback.fb.scenes.length-1,optIdx}),engine.resolveFlashback(currentFlashback.fbId,currentFlashback.choices),toast(opt!=null&&opt.shard?t("收集碎片：{shard}",{shard:opt.shard}):"回忆结束"),currentFlashback=null,setUiTimeout(()=>{screens.flashback&&screens.flashback.classList.contains("active")&&(typeof restorePendingUi=="function"&&restorePendingUi()||showScreen("home"))},1800);return}}),engine.on("invitationReceived",({id,inv})=>{const char=STORY.characters[inv.from];char&&showNotif(inv.from,window.t("{char}发来邀约",{char:window.t(char.name)}))}),engine.on("invitationResolved",({id,decision})=>{decision==="accepted"?toast("已赴约"):decision==="declined"?toast("已拒绝邀约"):decision==="missed"&&toast("邀约已错过")}),engine.on("callMissed",eventId=>{var _a,_b;((_a=window._currentCall)==null?void 0:_a.eventId)===eventId&&(window._currentCall=null,(_b=screens.incomingCall)!=null&&_b.classList.contains("active")&&(typeof restorePendingUi=="function"&&restorePendingUi()||showScreen("home"))),toast("未接来电")});function renderRelations(){const content=$("relations-content"),all=engine.getAllRelationshipStages();let html="";all.forEach(r=>{var _a,_b;const char=STORY.characters[r.charId];if(!char)return;const stages=((_a=STORY.relationshipStages)==null?void 0:_a[r.charId])||[],curStageNum=r.stageNum,aff=r.affection,maxAff=((_b=stages[stages.length-1])==null?void 0:_b.maxAff)||99,pct=Math.min(100,aff/maxAff*100);html+=`<div class="rel-card">
        <div class="rel-card-header">
          <div class="rel-card-avatar" style="background:${char.bg}">${avatarImg(char)}</div>
          <div class="rel-card-info">
            <div class="rel-card-name">${escapeHtml(window.t(char.name))}</div>
            <div class="rel-card-stage">${window.t("阶段 {n}",{n:curStageNum})} · ${tEsc(r.stage.name)} · ${tEsc(r.stage.title)}</div>
            <div class="rel-card-aff">${window.t("好感度 {n}",{n:aff})}</div>
          </div>
        </div>
        <div class="rel-card-bar">
          <div class="rel-card-bar-fill" style="width:${pct}%"></div>
          <div class="rel-card-bar-marks">
            ${stages.map(()=>'<div class="rel-card-bar-mark"></div>').join("")}
          </div>
        </div>
        <div class="rel-stages">`,stages.forEach(s=>{const isCurrent=s.stage===curStageNum,isPassed=s.stage<curStageNum,isLocked=s.stage>curStageNum;html+=`<div class="rel-stage-item ${isCurrent?"current":isPassed?"passed":"locked"}">
          <div class="rel-stage-dot"></div>
          <div class="rel-stage-info">
            <div class="rel-stage-name">${window.t("阶段 {n}",{n:s.stage})} · ${tEsc(s.name)}</div>
            <div class="rel-stage-title">${tEsc(s.title)}</div>
            <div class="rel-stage-desc">${tEsc(s.desc)}</div>
            ${isCurrent&&s.unlockMsg?`<div class="rel-stage-unlock">"${tEsc(s.unlockMsg)}"</div>`:""}
            ${s.criticalEvent&&!isLocked?`<div class="rel-stage-unlock" style="color:#ffd566">${window.t("★ 临界事件已配置")}</div>`:""}
          </div>
        </div>`}),html+="</div></div>"}),content.innerHTML=html}engine.on("relationshipStageUp",({charId,stage,prevStage})=>{const char=STORY.characters[charId];char&&(showMilestoneNotif(window.t("★ {char} 关系阶段提升：{stage} · {title}",{char:window.t(char.name),stage:window.t(stage.name),title:window.t(stage.title)}),"egg",4e3),stage.unlockMsg&&toast(stage.unlockMsg),screens.relations&&screens.relations.classList.contains("active")&&renderRelations())});function renderTasks(){var _a;$("tasks-streak").textContent="🔥 "+(engine.state.taskStreak||0);const content=$("tasks-content"),tasks=engine.getDailyTasks();let html=`<div class="tasks-streak-banner">
      <div class="tasks-streak-num">${engine.state.taskStreak||0}</div>
      <div class="tasks-streak-label">连续完成天数</div>
      <div class="tasks-streak-hint">${tasks.every(t2=>t2.completed)&&tasks.length>0?window.t("今日已全部完成 ✓"):window.t("今日完成 {done}/{total}",{done:tasks.filter(t2=>t2.completed).length,total:tasks.length})}</div>
    </div>`;html+='<div class="tasks-section-title">'+window.t("今日任务")+"</div>",tasks.length===0?html+='<div style="font-size:12px;color:var(--ink-mute);padding:8px 0;">暂无任务</div>':tasks.forEach(t2=>{var _a2;html+=`<div class="task-item ${t2.completed?"done":""}">
          <div class="task-check">${t2.completed?"✓":""}</div>
          <div class="task-info">
            <div class="task-name">${tEsc(t2.name)}</div>
            <div class="task-desc">${escapeHtml(t2.desc)}</div>
          </div>
          <div class="task-reward">+${((_a2=t2.reward)==null?void 0:_a2.coins)||0} 💰</div>
        </div>`});const rewards=((_a=STORY.dailyTasks)==null?void 0:_a.streakRewards)||[];rewards.length>0&&(html+='<div class="tasks-section-title">'+window.t("连胜奖励")+"</div>",html+='<div class="tasks-streak-rewards">',rewards.forEach(r=>{var _a2,_b;const claimed=engine.state.taskStreakClaimed[r.days],unlocked=(engine.state.taskStreak||0)>=r.days;html+=`<div class="streak-reward-item ${claimed?"claimed":unlocked?"unlocked":""}">
          <div class="streak-reward-days">${window.t("{n}天",{n:r.days})}</div>
          <div class="streak-reward-info">
            <div class="streak-reward-name">${tEsc(r.name)}</div>
            <div class="streak-reward-desc">${tEsc(r.desc)} · ${window.t("奖励 {n}💰",{n:((_a2=r.reward)==null?void 0:_a2.coins)||0})}${(_b=r.reward)!=null&&_b.collectible?window.t(" +纪念品"):""}</div>
          </div>
          ${claimed?'<div class="streak-reward-claimed">已领取 ✓</div>':unlocked?`<button class="streak-reward-claim" data-action="claim-streak" data-days="${r.days}">领取</button>`:`<div style="font-size:10px;color:var(--ink-mute)">${window.t("还差 {n} 天",{n:r.days-(engine.state.taskStreak||0)})}</div>`}
        </div>`}),html+="</div>"),content.innerHTML=html}engine.on("dailyTaskCompleted",tasks=>{tasks.forEach(t2=>{var _a;showMilestoneNotif(window.t("✅ 任务完成：{name} +{coins}💰",{name:window.t(t2.name),coins:((_a=t2.reward)==null?void 0:_a.coins)||0}),"egg",3e3)}),screens.tasks&&screens.tasks.classList.contains("active")&&renderTasks()}),engine.on("streakRewardClaimed",r=>{var _a;toast(t("连胜奖励：{name} +{coins}💰",{name:optTranslate(r.name),coins:((_a=r.reward)==null?void 0:_a.coins)||0})),screens.tasks&&screens.tasks.classList.contains("active")&&renderTasks()}),engine.on("streakRewardAvailable",rewards=>{rewards.forEach(r=>{showMilestoneNotif(window.t("🎁 连胜 {n} 天达成！可领取：{name}",{n:r.days,name:optTranslate(r.name)}),"egg",4500)}),screens.tasks&&screens.tasks.classList.contains("active")&&renderTasks()});function claimStreakReward(days){engine.claimStreakReward(days)||toast("暂不可领取"),renderTasks()}function renderWatch(){var _a,_b;const content=$("watch-content"),activeEl=document.activeElement,focusedStrategy=activeEl&&content.contains(activeEl)&&activeEl.closest("[data-watch-strategy]")?activeEl.closest("[data-watch-strategy]").dataset.watchStrategy:null,isOn=engine.state.watchMode,curStrategy=engine.state.watchStrategy||"balanced",strategies=((_a=STORY.watchMode)==null?void 0:_a.strategies)||{};let html=`<div class="watch-status-card">
      <div class="watch-status-icon">${isOn?"🎬":"⏸"}</div>
      <div class="watch-status-title">${isOn?"观赏模式 · 运行中":"观赏模式 · 未开启"}</div>
      <div class="watch-status-sub">${isOn?`策略：${escapeHtml(((_b=strategies[curStrategy])==null?void 0:_b.name)||"平衡")}`:"开启后剧情将自动推进"}</div>
      <button class="watch-toggle-btn ${isOn?"off":""}" data-action="toggle-watch">${isOn?"停止观赏":"开启观赏模式"}</button>
    </div>`;if((engine.state.ngPlus||0)>=2){const aff=engine.state.affection,ad=engine.state.affectionDetail,rows=["shenyan","luci","jiangyu"].map(cid=>{const c=STORY.characters[cid],d=ad[cid]||{closeness:0,trust:0,tension:0};return`<div class="director-row"><span style="background:${c.bg}">${escapeHtml(optTranslate(c.avatar))}</span> ${escapeHtml(window.t(c.name))}
          好感 ${aff[cid]||0} · 密 ${d.closeness} / 信 ${d.trust} / 暧 ${d.tension}</div>`}).join(""),flags=["shenyan_resist","luci_confess","jiangyu_hold","solo_independent","group_dinner_hotpot","rain_event_done"].filter(f=>engine.state.flags[f]).join("、")||"（关键 flag 未触发）";html+=`<div class="watch-status-card" style="margin-top:12px">
        <div class="watch-status-icon">🎬</div>
        <div class="watch-status-title">导演视角 · 三周目</div>
        <div class="director-rows">${rows}</div>
        <div class="director-flags">关键走向：${flags}</div>
        <div class="watch-status-sub" style="font-size:11px">周目 ${engine.state.ngPlus+1} · 结局达成 ${Object.keys(engine.state.endingSeen||{}).length}/17</div>
      </div>`}if(html+='<div class="watch-section-title">选择自动策略</div>',html+='<div class="watch-strategy-list">',Object.values(strategies).forEach(s=>{html+=`<button type="button" class="watch-strategy-item ${s.id===curStrategy?"selected":""}" data-watch-strategy="${s.id}" aria-pressed="${s.id===curStrategy}">
        <span class="watch-strategy-icon">${WATCH_ICONS[s.id]||"🎯"}</span>
        <span class="watch-strategy-info">
          <span class="watch-strategy-name">${tEsc(s.name)}</span>
          <span class="watch-strategy-desc">${tEsc(s.desc)}</span>
        </span>
        ${s.id===curStrategy?'<span class="watch-strategy-check">✓</span>':""}
      </button>`}),html+="</div>",html+=`<div class="watch-info">
      💡 观赏模式下，遇到选项时引擎会按所选策略自动选择，剧情自动推进。适合反复体验不同路线与结局。<br>
      · 平衡：折中选择，体验完整剧情<br>
      · 好感优先：优先好感度+最高的选项<br>
      · 理性/感性：按性格偏好选择<br>
      · 随机：完全随机，可能触发不同结局
    </div>`,content.innerHTML=html,focusedStrategy){for(const btn of content.querySelectorAll("[data-watch-strategy]"))if(btn.dataset.watchStrategy===focusedStrategy){try{btn.focus()}catch{}break}}}const WATCH_ICONS={balanced:"🎯",affection:"💖",rational:"🧠",emotional:"💫",random:"🎲"};function toggleWatchMode(){const newOn=!engine.state.watchMode;engine.setWatchMode(newOn),toast(newOn?"观赏模式已开启":"观赏模式已停止"),renderWatch()}function setWatchStrategy(strategyId){engine.setWatchMode(engine.state.watchMode,strategyId),toast("策略已切换"),renderWatch()}
