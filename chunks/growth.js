let shopCurrentTab="store";function renderShop(tab){shopCurrentTab=tab||shopCurrentTab,document.querySelectorAll(".shop-tab").forEach(t2=>{t2.classList.toggle("active",t2.dataset.shopTab===shopCurrentTab)}),$("shop-coins").textContent="💰 "+engine.state.coins;const content=$("shop-content");if(shopCurrentTab==="store"){const items=Object.values(STORY.shop.items);content.innerHTML=items.map(item=>{const quote=engine.giftPrice(item.id)||{price:item.price,basePrice:item.price,discounted:!1},canAfford=engine.state.coins>=quote.price,priceHtml=quote.discounted?`<span class="shop-price-luck" title="${escapeHtml(window.t("好运价"))}">💰 ${quote.price}</span> <s class="shop-price-was">${quote.basePrice}</s>`:`💰 ${quote.price}`;return`<div class="shop-item">
          <div class="shop-item-icon">${item.icon}</div>
          <div class="shop-item-info">
            <div class="shop-item-name">${escapeHtml(window.t(item.name))} <span style="font-size:10px;color:var(--ink-mute)">·${window.t(item.cat)}</span></div>
            <div class="shop-item-desc">${escapeHtml(window.t(item.desc))}</div>
            <div class="shop-item-price" data-price="${quote.price}">${priceHtml}</div>
          </div>
          <button class="shop-buy-btn" data-buy="${item.id}" ${canAfford?"":"disabled"}>${canAfford?"购买":"金币不足"}</button>
        </div>`}).join("")}else if(shopCurrentTab==="inventory"){const inv=engine.state.inventory;if(inv.length===0)content.innerHTML='<div class="shop-empty">背包空空如也<br>去商店买点礼物送给他吧</div>';else{const grouped={};inv.forEach(g=>{grouped[g.id]=(grouped[g.id]||0)+1}),content.innerHTML=Object.entries(grouped).map(([itemId,count])=>{const item=STORY.shop.items[itemId];return item?`<div class="shop-item">
            <div class="shop-item-icon">${item.icon}</div>
            <div class="shop-item-info">
              <div class="shop-item-name">${tEsc(item.name)} ×${count}</div>
              <div class="shop-item-desc">${escapeHtml(window.t(item.desc))}</div>
            </div>
            <button class="shop-buy-btn" data-send-gift="${itemId}" style="background:var(--accent2)">送出</button>
          </div>`:""}).join("")}}else if(shopCurrentTab==="gifts"){const gifts=engine.state.gifts;gifts.length===0?content.innerHTML='<div class="shop-empty">还没送出过礼物</div>':content.innerHTML=gifts.slice().reverse().map(g=>{const item=STORY.shop.items[g.itemId],char=STORY.characters[g.to]||{},multLabel=g.mult>=2?"最爱 ⭐⭐":g.mult>=1.5?"喜欢 ⭐":g.mult>=1?"一般":"不喜欢";return`<div class="shop-item">
            <div class="shop-item-icon">${(item==null?void 0:item.icon)||"🎁"}</div>
            <div class="shop-item-info">
              <div class="shop-item-name">${char.avatar||""} ${escapeHtml(window.t(char.name||g.to))} · ${escapeHtml((item==null?void 0:item.name)||"")}</div>
              <div class="shop-item-desc">第${g.day}天送出 · ${multLabel} · 好感 +${g.gain}</div>
            </div>
          </div>`}).join("")}}function handleBuyGift(itemId){const r=engine.buyGift(itemId);if(!r.ok){toast(r.reason);return}toast(t("已购买：{name}",{name:t(r.item.name)})),renderShop(shopCurrentTab)}let giftSendItemId=null,giftSendCharId=null;function openGiftSendModal(itemId){giftSendItemId=itemId,giftSendCharId=null;const item=STORY.shop.items[itemId];if(!item)return;const modal=document.createElement("div");modal.className="gift-send-modal",modal.id="gift-send-modal",modal.innerHTML=`<div class="gift-send-content">
      <div class="gift-send-title" id="gift-send-title">${window.t("把「{item}」送给谁？",{item:optTranslate(item.name)})}</div>
      <div class="gift-send-char">
        ${["shenyan","luci","jiangyu"].map(cid=>{const c=STORY.characters[cid];return`<button type="button" class="gift-send-char-btn" data-gift-char="${cid}" aria-label="${escapeHtml(window.t(c.name))}" aria-pressed="false" style="background:${c.bg}" title="${escapeHtml(window.t(c.name))}">${avatarImg(c)}</button>`}).join("")}
      </div>
      <div class="gift-pref-hint" id="gift-pref-hint" aria-live="polite">${escapeHtml(window.t("点击头像查看他对此礼物的喜好"))}</div>
      <div style="display:flex;gap:10px;justify-content:center;margin-top:10px;">
        <button type="button" data-action="cancel-gift" style="padding:8px 20px;min-height:44px;min-width:44px;background:rgba(255,255,255,0.08);color:var(--ink);border:none;border-radius:10px;font-size:13px;cursor:pointer;">${escapeHtml(window.t("取消"))}</button>
        <button type="button" data-action="confirm-gift" id="gift-confirm-btn" disabled style="padding:8px 20px;background:var(--accent);color:#fff;border:none;border-radius:10px;font-size:13px;cursor:pointer;opacity:0.4;">${escapeHtml(window.t("确认送出"))}</button>
      </div>
    </div>`,document.body.appendChild(modal),modal.addEventListener("click",e=>{e.target===modal&&closeGiftSendModal()}),openDecisionModal(modal,"gift-send-title"),modal.addEventListener("keydown",e=>{e.key==="Escape"&&(e.preventDefault(),e.stopPropagation(),closeGiftSendModal())})}function selectGiftChar(charId){giftSendCharId=charId;const modal=$("gift-send-modal");(modal?modal.querySelectorAll(".gift-send-char-btn"):document.querySelectorAll(".gift-send-char-btn")).forEach(b=>{const on=b.dataset.giftChar===charId;b.classList.toggle("selected",on),b.setAttribute("aria-pressed",on?"true":"false")});const mult=(STORY.shop.preferences[charId]||{})[giftSendItemId],hintEl=$("gift-pref-hint"),confirmBtn=$("gift-confirm-btn"),prefPrefix=escapeHtml(window.t("他对此礼物的喜好："));mult?mult>=2?hintEl.innerHTML=`${prefPrefix}<span class="star">${escapeHtml(window.t("最爱（×2）⭐⭐"))}</span>`:mult>=1.5?hintEl.innerHTML=`${prefPrefix}<span class="star">${escapeHtml(window.t("喜欢（×1.5）⭐"))}</span>`:mult>=1?hintEl.innerHTML=`${prefPrefix}<span class="star">${escapeHtml(window.t("一般（×1）"))}</span>`:hintEl.innerHTML=escapeHtml(window.t("他不太喜欢这类东西（×0.5）")):hintEl.innerHTML=`${prefPrefix}<span class="star">${escapeHtml(window.t("一般（×1）"))}</span>`,confirmBtn&&(confirmBtn.disabled=!1,confirmBtn.style.opacity="1")}function handleConfirmGift(){var _a;if(!giftSendItemId||!giftSendCharId){toast("请选择赠送对象");return}const r=engine.giveGift(giftSendCharId,giftSendItemId);if(closeGiftSendModal(),!r.ok){toast(r.reason);return}const charName=((_a=STORY.characters[giftSendCharId])==null?void 0:_a.name)||"";toast(t("已送出 · {char} 好感 +{gain}",{char:window.t(charName),gain:r.gain})),renderShop(shopCurrentTab)}function closeGiftSendModal(){const m=$("gift-send-modal");m&&closeDecisionModal(m),giftSendItemId=null,giftSendCharId=null}engine.on("giftGiven",({to,itemId,mult,gain,reaction})=>{STORY.characters[to]&&showNotif(to,`收到礼物 · 好感 +${gain}`,()=>{window.openApp&&window.openApp("shop")})});function renderMood(){const content=$("mood-content"),activeEl=document.activeElement,focusedMood=activeEl&&content.contains(activeEl)&&activeEl.closest("[data-mood-opt]")?activeEl.closest("[data-mood-opt]").dataset.moodOpt:null,cur=STORY.moods[engine.state.mood]||STORY.moods.calm;let html=`<div class="mood-current">
      <div class="mood-current-icon">${cur.icon}</div>
      <div class="mood-current-label">${escapeHtml(window.t(cur.label))}</div>
      <div class="mood-current-hint">"${escapeHtml(window.t(cur.hint))}"</div>
    </div>`;if(html+='<div class="mood-section-title">'+window.t("切换心情")+"</div>",html+='<div class="mood-grid">',Object.values(STORY.moods).forEach(m=>{html+=`<button type="button" class="mood-opt ${m.id===engine.state.mood?"selected":""}" data-mood-opt="${m.id}" aria-pressed="${m.id===engine.state.mood}">
        <span class="mood-opt-icon">${m.icon}</span>
        <span class="mood-opt-label">${escapeHtml(window.t(m.label))}</span>
      </button>`}),html+="</div>",html+='<div class="mood-diary-section">',html+='<div class="mood-section-title">'+window.t("内心独白")+"</div>",html+=`<textarea class="mood-diary-input" id="mood-diary-text" maxlength="500" enterkeyhint="enter" placeholder="${escapeHtml(window.t("今天发生了什么？把心里的话写下来…"))}"></textarea>`,html+='<button class="mood-diary-submit" data-action="submit-diary">'+window.t("记下这一刻")+"</button>",engine.state.diary.length>0&&(html+='<div class="mood-diary-list">',engine.state.diary.slice().reverse().slice(0,5).forEach(d=>{const m=STORY.moods[d.mood]||{icon:"·"};html+=`<div class="mood-diary-item">
          <div class="mood-diary-item-text">${m.icon} ${tEsc(d.text)}</div>
          <div class="mood-diary-item-meta">第${d.day}天 ${d.time}</div>
        </div>`}),html+="</div>"),html+="</div>",content.innerHTML=html,focusedMood){for(const btn of content.querySelectorAll("[data-mood-opt]"))if(btn.dataset.moodOpt===focusedMood){try{btn.focus()}catch{}break}}}function handleDiarySubmit(){const field=$("mood-diary-text");if(!field)return;const text=field.value.trim();if(!text){toast("先写点什么吧");return}engine.addDiary(text),toast("已记下"),renderMood()}engine.on("moodChanged",({mood,moodInfo})=>{toast(t("心情：{mood}",{mood:t(moodInfo.label)}))});function renderTarot(){const content=$("tarot-content"),fortune=engine.state.todayFortune;let html="";fortune?(html+=`<div class="tarot-today">
        <div class="tarot-card-display ${fortune.reversed?"reversed":""}">
          ${fortune.reversed?'<div class="tarot-card-reversed-tag">逆位</div>':""}
          <div class="tarot-card-roman">${fortune.roman}</div>
          <div class="tarot-card-name">${tEsc(fortune.name)}</div>
        </div>
        <div class="tarot-text">${tBr(fortune.text)}</div>
        <div class="tarot-hint">第${fortune.day}天的牌阵 · ${fortune.reversed?"逆位":"正位"}</div>
      </div>`,html+=`<button class="tarot-draw-btn" disabled>${escapeHtml(window.t("今日已抽过"))}</button>`):(html+=`<div class="tarot-empty">
        <div class="tarot-empty-icon">🔮</div>
        <div>${escapeHtml(window.t("今日尚未抽牌"))}</div>
        <div style="font-size:11px;margin-top:6px;">${escapeHtml(window.t("每日一抽，揭示霓城的运势"))}</div>
      </div>`,html+=`<button class="tarot-draw-btn" data-action="draw-tarot">${escapeHtml(window.t("抽取今日塔罗"))}</button>`),engine.state.tarotHistory.length>0&&(html+='<div class="tarot-history">',html+='<div class="tarot-history-title">历史牌阵</div>',engine.state.tarotHistory.slice().reverse().slice(0,6).forEach(h=>{const card=STORY.tarot.cards[h.cardId];card&&(html+=`<div class="tarot-history-item">
          <span class="tarot-history-card">${escapeHtml(card.roman)} ${tEsc(card.name)}</span>
          <span style="color:${h.reversed?"#ff5fa8":"#4ade80"}">${h.reversed?"逆":"正"}</span>
          <span style="margin-left:auto;color:var(--ink-mute)">第${h.day}天</span>
        </div>`)}),html+="</div>"),content.innerHTML=html}function handleDrawTarot(){const r=engine.drawTarot();if(!r.ok){toast(r.reason||"抽牌失败");return}renderTarot()}function renderAchievements(){const content=$("achievements-content"),unlocked=engine.getUnlockedAchievements(),locked=engine.getLockedAchievements(),total=unlocked.length+locked.length,pct=total>0?unlocked.length/total*100:0,trueUnlocked=engine.isTrueEndingUnlocked();let html=`<div class="ach-progress">
      <div class="ach-progress-num">${unlocked.length} / ${total}</div>
      <div class="ach-progress-total">${window.t("已解锁成就")}</div>
      <div class="ach-progress-bar"><div class="ach-progress-fill" style="width:${pct}%"></div></div>
      <div class="ach-true-ending-hint ${trueUnlocked?"unlocked":""}">${trueUnlocked?window.t("✨ 真结局已解锁"):window.t("达成 60% 成就 + 选择独行路线 → 解锁真结局")}</div>
    </div>`;unlocked.length>0&&(html+='<div class="ach-section-title">已解锁</div>',unlocked.forEach(a=>{html+=`<div class="ach-item unlocked">
          <div class="ach-item-icon">${a.icon}</div>
          <div class="ach-item-info">
            <div class="ach-item-name">${tEsc(a.name)}</div>
            <div class="ach-item-desc">${tEsc(a.desc)}</div>
          </div>
        </div>`})),locked.length>0&&(html+='<div class="ach-section-title">'+window.t("未解锁")+"</div>",locked.forEach(a=>{html+=`<div class="ach-item locked">
          <div class="ach-item-icon">${a.icon}</div>
          <div class="ach-item-info">
            <div class="ach-item-name">${tEsc(a.name)}</div>
            <div class="ach-item-desc">${tEsc(a.desc)}</div>
          </div>
        </div>`})),content.innerHTML=html}engine.on("achievementsUnlocked",achs=>{AudioSys.play("achieve"),achs.forEach(a=>{showMilestoneNotif(window.t("🏆 成就解锁：{name}",{name:window.t(a.name)}),"ach",3e3)}),screens.achievements&&screens.achievements.classList.contains("active")&&renderAchievements()});let collectionCurrentCat="all";function renderCollection(cat){collectionCurrentCat=cat||collectionCurrentCat,document.querySelectorAll(".collection-tab").forEach(t2=>{t2.classList.toggle("active",t2.dataset.collCat===collectionCurrentCat)});const allItems=Object.values(STORY.collectibles||{}),total=allItems.length,collected=engine.state.collected.length;$("collection-count").textContent=`${collected}/${total}`;const content=$("collection-content");let items=allItems;collectionCurrentCat!=="all"&&(items=items.filter(i=>i.cat===collectionCurrentCat)),content.innerHTML=items.map(item=>{const isCollected=engine.state.collected.includes(item.id);return`<div class="coll-card ${isCollected?"":"locked"}">
        <div class="coll-card-icon">${isCollected?item.icon:"❓"}</div>
        <div class="coll-card-name">${isCollected?tEsc(item.name):"未收集"}</div>
        <div class="coll-card-desc">${isCollected?tEsc(item.desc):"等待霓城的某一个瞬间…"}</div>
        ${isCollected?`<div class="coll-card-how">${tEsc(item.how)}</div>`:""}
      </div>`}).join("");const eggsEl=$("collection-eggs"),allEggs=Object.values(STORY.easterEggs||{});eggsEl.innerHTML=allEggs.map(egg=>{const seen=engine.state.easterEggsSeen[egg.id];return`<div class="coll-egg ${seen?"":"locked"}">
        <div class="coll-egg-icon">${seen?egg.icon:"🔒"}</div>
        <div class="coll-egg-info">
          <div class="coll-egg-name">${seen?tEsc(egg.name):"???"}</div>
          <div class="coll-egg-desc">${seen?tEsc(egg.desc):"尚未触发"}</div>
        </div>
      </div>`}).join("")}engine.on("itemCollected",({item,itemId})=>{AudioSys.play("achieve"),showNotif("susu",window.t("✦ 新收集：{name}",{name:window.t(item.name)}),()=>{window.openApp&&window.openApp("collection")}),screens.collection&&screens.collection.classList.contains("active")&&renderCollection(collectionCurrentCat)}),engine.on("easterEggUnlocked",eggs=>{eggs.forEach(egg=>{showMilestoneNotif(window.t("✦ 彩蛋：{name}",{name:window.t(egg.name)}),"egg",3e3)})});let currentPuzzleId=null,puzzleReturnFocusId=null;function restorePuzzleFocus(){const id=puzzleReturnFocusId;if(puzzleReturnFocusId=null,!id)return;const buttons=document.querySelectorAll("#puzzles-content [data-puzzle]");for(const btn of buttons)if(btn.dataset.puzzle===id){try{btn.focus()}catch{}break}}function renderPuzzles(){const content=$("puzzles-content"),puzzles=engine.getAllPuzzles();if(puzzles.length===0){content.innerHTML='<div class="shop-empty">'+window.t("暂无线索")+"</div>";return}content.innerHTML=puzzles.map(p=>{const statusCls=p.solved?"solved":"",statusText=p.solved?window.t("已解开"):p.attemptCount>0?window.t("已尝试 {n} 次",{n:p.attemptCount}):window.t("未尝试"),discoveredClues=p.clues.filter(c=>c.discovered).length;return`<button type="button" class="puzzle-card ${statusCls}" data-puzzle="${p.id}">
        <span class="puzzle-card-title">
          <span>${tEsc(p.title)}</span>
          <span class="puzzle-card-status ${p.solved?"solved":""}">${statusText}</span>
        </span>
        <span class="puzzle-card-desc">${tEsc(p.desc)}</span>
        <span class="puzzle-card-meta">${window.t("线索 {a}/{b} · 点击进入",{a:discoveredClues,b:p.clues.length})}</span>
      </button>`}).join("")}function openPuzzleDetail(puzzleId){currentPuzzleId=puzzleId,puzzleReturnFocusId=puzzleId,renderPuzzleDetail(puzzleId),showScreen("puzzleDetail");const back=document.querySelector("#puzzle-detail-screen .back-btn");back&&back.focus()}function renderPuzzleDetail(puzzleId){var _a;const puzzle=(_a=STORY.puzzles)==null?void 0:_a[puzzleId];if(!puzzle)return;const progress=engine.state.puzzleProgress[puzzleId]||{};$("puzzle-detail-title").textContent=optTranslate(puzzle.title);const content=$("puzzle-detail-content");let html=`<div class="pd-desc">${tEsc(puzzle.desc)}</div>`;if(html+='<div class="pd-section-title">线索</div>',puzzle.clues.forEach(c=>{const discovered=engine.state.discoveredClues[c.id];html+=`<div class="pd-clue">
        <div class="pd-clue-text">
          ${discovered?tEsc(c.text):'<span style="color:var(--ink-mute)">未发现线索 · 点击发现</span>'}
          ${discovered?`<span class="pd-clue-digit">${c.digit}</span>`:""}
        </div>
        ${discovered?"":`<button data-clue="${c.id}" style="margin-top:6px;padding:4px 10px;font-size:11px;background:rgba(255,255,255,0.05);color:var(--ink-mute);border:0.5px solid rgba(255,255,255,0.1);border-radius:6px;cursor:pointer;">翻开这条线索</button>`}
      </div>`}),progress.solved)html+=`<div class="pd-result success">✓ ${escapeHtml(puzzle.onSuccess)}</div>`;else{html+='<div class="pd-section-title" style="margin-top:18px;">输入答案</div>',html+=`<div class="pd-input-row">
        <input type="text" class="pd-input" id="puzzle-answer-input" maxlength="4" placeholder="____" inputmode="numeric" enterkeyhint="send">
        <button class="pd-submit" data-action="submit-puzzle">提交</button>
      </div>`;const hintList=puzzle.hints||(puzzle.hint?[puzzle.hint]:[]);if(hintList.length){const showN=Math.min(hintList.length,Math.max(1,(progress.attemptCount||0)+1));html+=`<div class="pd-hint">${hintList.slice(0,showN).map(h=>escapeHtml(h)).join("<br>")}</div>`}progress.attemptCount>0&&(html+=`<div class="pd-result fail">✗ ${escapeHtml(puzzle.onFail)}（已尝试 ${progress.attemptCount} 次）</div>`)}content.innerHTML=html;const pdInput=$("puzzle-answer-input");pdInput&&pdInput.addEventListener("keydown",ev=>{ev.key==="Enter"&&(ev.preventDefault(),handlePuzzleSubmit())})}function handlePuzzleSubmit(){const input=$("puzzle-answer-input");if(!input||!currentPuzzleId)return;const answer=input.value.trim();if(!answer){toast("请输入答案");return}const r=engine.attemptPuzzle(currentPuzzleId,answer);r.solved?toast("谜题已解开"):toast(r.message||"答案不对"),renderPuzzleDetail(currentPuzzleId)}engine.on("puzzleSolved",({puzzleId,puzzle,reward})=>{showMilestoneNotif(window.t("🔍 谜题解开：{title}",{title:window.t(puzzle.title)}),"egg",3e3)});function renderCalendar2(){var _a,_b;const content=$("calendar2-content"),season=engine.getCurrentSeason(),today=engine.getDateLabel(),todayHoliday=(_a=STORY.seasons)==null?void 0:_a.holidays[`${today.month}-${today.date}`];let html=`<div class="cal2-season">
      <div class="cal2-season-icon">${season.icon}</div>
      <div class="cal2-season-name">${tEsc(season.name)} · ${window.t("{m}月{d}日",{m:today.month,d:today.date})}</div>
      <div class="cal2-season-desc">"${tEsc(season.desc)}"</div>
    </div>`;todayHoliday?html+=`<div class="cal2-today-holiday">
        <div class="cal2-today-holiday-icon">${todayHoliday.icon}</div>
        <div class="cal2-today-holiday-name">${tEsc(todayHoliday.name)}</div>
        <div class="cal2-today-holiday-text">${tEsc(todayHoliday.text)}</div>
      </div>`:(html+='<div class="cal2-section-title">'+window.t("今日")+"</div>",html+='<div style="font-size:12px;color:var(--ink-mute);padding:8px 0;">今天没有特别的日子。</div>');const upcoming=engine.getUpcomingHolidays(30);upcoming.length>0&&(html+='<div class="cal2-section-title">即将到来</div>',upcoming.forEach(u=>{html+=`<div class="cal2-upcoming-item">
          <div class="cal2-upcoming-icon">${u.holiday.icon}</div>
          <div class="cal2-upcoming-info">
            <div class="cal2-upcoming-name">${escapeHtml(u.holiday.name)}</div>
            <div class="cal2-upcoming-date">${window.t("{m}月{d}日",{m:u.date.month,d:u.date.date})}</div>
          </div>
          <div class="cal2-upcoming-in">${window.t("{n}天后",{n:u.inDays})}</div>
        </div>`})),html+='<div class="cal2-section-title">霓城节日历</div>',Object.values(((_b=STORY.seasons)==null?void 0:_b.holidays)||{}).forEach(h=>{html+=`<div class="cal2-upcoming-item">
        <div class="cal2-upcoming-icon">${h.icon}</div>
        <div class="cal2-upcoming-info">
          <div class="cal2-upcoming-name">${tEsc(h.name)}</div>
          <div class="cal2-upcoming-date">${tEsc(h.text)}</div>
        </div>
      </div>`}),content.innerHTML=html}engine.on("holidayTriggered",({holiday,date})=>{showNotif("susu",`${window.t("今日节日：{name}",{name:optTranslate(holiday.name)})}`,()=>{window.openApp&&window.openApp("calendar2")})});let currentPerspectiveCharId=null,currentPsceneId=null,perspReturnFocusId=null;function restorePerspFocus(){const id=perspReturnFocusId;if(perspReturnFocusId=null,!id)return;const buttons=document.querySelectorAll("#perspective-content [data-pscene]");for(const btn of buttons)if(btn.dataset.pscene===id){try{btn.focus()}catch{}break}}function renderPerspective(){const content=$("perspective-content"),perspectives=engine.getAllPerspectives();if(perspectives.length===0){content.innerHTML='<div class="shop-empty">'+window.t("暂无视角")+"</div>";return}content.innerHTML=perspectives.map(p=>{const char=STORY.characters[p.charId]||{},lockedCls=p.unlocked?"":"locked",statusText=p.unlocked?p.truthEndingSeen?"✓ 真相已揭示":`${p.scenesSeen}/${p.totalScenes} 场景已看`:"通关对应路线后解锁";let scenesHtml="";return p.unlocked&&(scenesHtml='<div class="persp-card-scenes">',p.scenes.forEach(s=>{scenesHtml+=`<button type="button" class="persp-scene-item ${s.seen?"seen":""}" data-pscene="${p.charId}:${s.id}">
            <span class="persp-scene-item-title">${tEsc(s.title)}</span>
            ${s.seen?'<span class="persp-scene-item-check">✓</span>':'<span style="font-size:10px;color:var(--ink-mute)">未看</span>'}
          </button>`}),scenesHtml+="</div>",p.scenesSeen===p.totalScenes&&(scenesHtml+=`<button class="persp-truth-btn ${p.truthEndingSeen?"":"unlocked"}" data-action="show-truth" data-char-id="${p.charId}">
            ${p.truthEndingSeen?"✓ 重看真相结局":"✦ 揭示真相结局"}
          </button>`)),`<div class="persp-card ${lockedCls}">
        <div class="persp-card-header">
          <div class="persp-card-avatar" style="background:${char.bg||"#333"}">${avatarImg(char)}</div>
          <div>
            <div class="persp-card-title">${tEsc(p.title)}</div>
            <div class="persp-card-status">${statusText}</div>
          </div>
        </div>
        ${scenesHtml}
      </div>`}).join("")}function openPerspectiveScene(charSceneId){var _a;const[charId,sceneId]=charSceneId.split(":");currentPerspectiveCharId=charId,currentPsceneId=sceneId;const p=(_a=STORY.malePerspectives)==null?void 0:_a[charId],scene=p==null?void 0:p.scenes.find(s=>s.id===sceneId);if(!scene)return;perspReturnFocusId=charSceneId,$("pscene-title").textContent=optTranslate(p.title);const content=$("pscene-content");let html=`<div class="pscene-time">${escapeHtml(scene.time)}</div>`;html+=`<div class="pscene-title">${tEsc(scene.title)}</div>`,html+=`<div class="pscene-narration">${escapeHtml(scene.narration)}</div>`,html+=`<div class="pscene-inner">${escapeHtml(scene.innerVoice)}</div>`,scene.choice&&(html+=`<div class="pscene-choice-prompt">${tEsc(scene.choice.prompt)}</div>`,html+='<div class="pscene-options">',scene.choice.options.forEach((opt,i)=>{html+=`<button type="button" class="pscene-opt" data-pscene-opt="${i}">
          ${escapeHtml(optText(opt))}
          <span class="pscene-opt-inner">${tEsc(opt.inner)}</span>
        </button>`}),html+="</div>"),content.innerHTML=html,showScreen("pscene");const back=document.querySelector("#perspective-scene-screen .back-btn");back&&back.focus()}function handlePsceneOption(idx){var _a;const p=(_a=STORY.malePerspectives)==null?void 0:_a[currentPerspectiveCharId],scene=p==null?void 0:p.scenes.find(s=>s.id===currentPsceneId);if(!scene||!scene.choice)return;const opt=scene.choice.options[idx];opt&&(engine.markPerspectiveSceneSeen(currentPerspectiveCharId,currentPsceneId),toast(t("心声：{inner}",{inner:opt.inner})),setUiTimeout(()=>{renderPerspective(),showScreen("perspective")},1500))}function showTruthEnding(charId){var _a;const p=(_a=STORY.malePerspectives)==null?void 0:_a[charId];!p||!p.truthEnding||($("truth-title").textContent=p.truthEnding.title,$("truth-text").textContent=p.truthEnding.text,showScreen("truthEnding"))}engine.on("truthEndingUnlocked",({charId,perspective})=>{showMilestoneNotif(window.t("✦ 真相结局解锁：{title}",{title:window.t(perspective.title)}),"egg",4e3)});const PLAYER_COLORS=["#5a2a4a","#2a2f5a","#2a5a3a","#5a3a1a","#3a1a3a","#1a3a4a","#4a1a2a","#3a3a3a"];let playerEditState=null,playerEditModalState=null;function renderPlayer(){var _a;const content=$("player-content"),p=engine.getPlayer();let html=`<div class="player-hero">
      <div class="player-hero-avatar" style="background:${p.bg||"#5a2a4a"}">${escapeHtml(p.avatar||(p.name?p.name[0]:"林"))}</div>
      <div class="player-hero-name">${escapeHtml(window.t(p.name||"林夏"))}</div>
      <div class="player-hero-nick">${escapeHtml(window.t("昵称 · {nick}",{nick:window.t(p.nickname||"夏夏")}))}</div>
      <div class="player-hero-meta">
        <span>${window.t("{n} 岁",{n:p.age||24})}</span>
        <span>${window.t("称谓 · {p}",{p:optTranslate(p.pronoun||"她")})}</span>
        ${engine.state.playerQuizDone?'<span style="color:#4ade80">✓ 性格已画像</span>':'<span style="color:var(--accent2-ink)">性格问答待完成</span>'}
      </div>
      <div class="player-hero-meta">
        ${engine.state.ngPlus?`<span style="color:#fbbf24">${window.t("周目 {n}",{n:engine.state.ngPlus+1})}</span>`:"<span>一周目</span>"}
        <span>${window.t("结局达成 {n}/{total}",{n:Object.keys(engine.state.endingSeen||{}).length,total:17})}</span>
      </div>
    </div>`;const quiz=((_a=STORY.playerCustomization)==null?void 0:_a.personalityQuiz)||[];quiz.length>0&&(html+='<div class="player-section-title">性格画像回顾</div>',html+='<div class="player-quiz-list">',quiz.forEach(q=>{var _a2;const ansIdx=(_a2=p.answers)==null?void 0:_a2[q.id],opt=ansIdx!==void 0?q.options[ansIdx]:null;html+=`<div class="player-quiz-item">
          <div class="player-quiz-q">${tEsc(q.question)}</div>
          <div class="player-quiz-a">${opt?"→ "+escapeHtml(optText(opt))+(opt.label?` (${tEsc(opt.label)})`:""):tEsc("未作答")}</div>
        </div>`}),html+="</div>");const chars=["shenyan","luci","jiangyu","susu"];html+='<div class="player-section-title">男主对你的称谓</div>',html+='<div class="player-nick-table">',chars.forEach(cid=>{const char=STORY.characters[cid];if(!char)return;const nick=engine.getCharNickname(cid),hasRelStage=!!(STORY.relationshipStages&&STORY.relationshipStages[cid]),stageNum=hasRelStage?engine.getRelationshipStageNum(cid):"—";html+=`<div class="player-nick-row">
        <div class="player-nick-char" style="background:${char.bg}">${avatarImg(char)}</div>
        <div class="player-nick-info">
          <div class="player-nick-call">${escapeHtml(window.t(nick.call))}</div>
          ${nick.inner?`<div class="player-nick-inner">"${tEsc(nick.inner)}"</div>`:""}
        </div>
        <div class="player-nick-stage">${hasRelStage?window.t("阶段 {n}",{n:stageNum}):window.t("闺蜜")}</div>
      </div>`}),html+="</div>",content.innerHTML=html}function openPlayerEditModal(prevFocus){const modal=$("player-edit-screen");if(!modal||playerEditModalState)return;const inerted=[];if(modal.parentElement)for(const sib of modal.parentElement.children)sib===modal||sib.inert||(sib.inert=!0,inerted.push(sib));const focusables=()=>[...modal.querySelectorAll('button:not([disabled]), input:not([disabled]), [href], [tabindex]:not([tabindex="-1"])')].filter(el=>el.offsetParent!==null),onKeydown=e=>{if(e.key==="Escape"){e.preventDefault(),e.stopPropagation();const cancelBtn=modal.querySelector('[data-action="cancel-player-edit"]');cancelBtn&&cancelBtn.click();return}if(e.key==="Enter"&&e.target&&e.target.tagName==="INPUT"){e.preventDefault(),e.stopPropagation();const saveBtn=modal.querySelector('[data-action="save-player"]');saveBtn&&saveBtn.click();return}if(e.key!=="Tab")return;const list=focusables();if(!list.length)return;const first2=list[0],last=list[list.length-1],activeNow=document.activeElement;e.shiftKey?(activeNow===first2||!modal.contains(activeNow))&&(e.preventDefault(),last.focus()):(activeNow===last||!modal.contains(activeNow))&&(e.preventDefault(),first2.focus())},onFocusIn=e=>{if(!modal.isConnected||!modal.classList.contains("active")||modal.contains(e.target))return;const list=focusables();list.length&&list[0].focus()};modal.addEventListener("keydown",onKeydown),document.addEventListener("focusin",onFocusIn),playerEditModalState={prevFocus,inerted,onFocusIn,onKeydown};const first=$("pe-name")||focusables()[0];first&&first.focus()}function closePlayerEditModal(restoreFocus=!0){const modal=$("player-edit-screen"),st=playerEditModalState;if(st){playerEditModalState=null,modal&&st.onKeydown&&modal.removeEventListener("keydown",st.onKeydown),document.removeEventListener("focusin",st.onFocusIn);for(const sib of st.inerted)sib.inert=!1}if(restoreFocus&&st&&st.prevFocus&&st.prevFocus.isConnected)try{st.prevFocus.focus()}catch{}}function openPlayerEdit(){const prevFocus=document.activeElement&&document.activeElement!==document.body?document.activeElement:null,p=engine.getPlayer();playerEditState={name:p.name||"林夏",nickname:p.nickname||"夏夏",avatar:p.avatar||(p.name?p.name[0]:"林"),bg:p.bg||"#5a2a4a",age:p.age||24,pronoun:p.pronoun||"她",answers:{...p.answers||{}}},renderPlayerEdit(),showScreen("playerEdit"),openPlayerEditModal(prevFocus)}function renderPlayerEdit(){var _a;const s=playerEditState;if(!s)return;const content=$("player-edit-content"),activeEl=document.activeElement,inside=activeEl&&content&&content.contains(activeEl),colorEl=inside?activeEl.closest("[data-pe-color]"):null,pronounEl=inside?activeEl.closest("[data-pe-pronoun]"):null,quizEl=inside?activeEl.closest("[data-pe-quiz]"):null,focusedColor=colorEl?colorEl.dataset.peColor:null,focusedPronoun=pronounEl?pronounEl.dataset.pePronoun:null,focusedQuiz=quizEl?{q:quizEl.dataset.peQuiz,idx:quizEl.dataset.peIdx}:null,quiz=((_a=STORY.playerCustomization)==null?void 0:_a.personalityQuiz)||[],nameMax=engine.playerNameMaxLength?engine.playerNameMaxLength():6;let html=`<div class="player-edit-title" id="player-edit-title">编辑主角档案</div>
      <div class="player-edit-sub">自定义姓名、昵称和性格画像</div>`;if(html+=`<div class="player-edit-field">
      <label class="player-edit-label" for="pe-name">姓名</label>
      <input class="player-edit-input" id="pe-name" type="text" maxlength="${nameMax}" enterkeyhint="done" value="${escapeHtml(s.name)}">
    </div>`,html+=`<div class="player-edit-field">
      <label class="player-edit-label" for="pe-nick">昵称（闺蜜/男主称呼你的小名基础）</label>
      <input class="player-edit-input" id="pe-nick" type="text" maxlength="${nameMax}" enterkeyhint="done" value="${escapeHtml(s.nickname)}">
    </div>`,html+=`<div class="player-edit-field">
      <label class="player-edit-label" for="pe-age">年龄</label>
      <input class="player-edit-input" id="pe-age" type="number" min="18" max="40" enterkeyhint="done" value="${s.age}">
    </div>`,html+=`<div class="player-edit-field">
      <div class="player-edit-label">头像底色</div>
      <div class="player-edit-color-row" id="pe-colors">
        ${PLAYER_COLORS.map((c,ci)=>`<button type="button" class="player-edit-color-opt ${c===s.bg?"selected":""}" data-pe-color="${c}" aria-label="${escapeHtml(window.t("头像底色"))} ${ci+1}" aria-pressed="${c===s.bg}" style="background:${c}"></button>`).join("")}
      </div>
    </div>`,html+=`<div class="player-edit-field">
      <div class="player-edit-label">称谓</div>
      <div class="player-edit-pronoun-row" id="pe-pronouns">
        ${["她","他","TA"].map(pn=>`<button type="button" class="player-edit-pronoun-opt ${pn===s.pronoun?"selected":""}" data-pe-pronoun="${pn}" aria-pressed="${pn===s.pronoun}">${escapeHtml(optTranslate(pn))}</button>`).join("")}
      </div>
    </div>`,html+='<div class="player-edit-label" style="margin-top:8px;">性格问答（影响初始画像）</div>',quiz.forEach(q=>{const sel=s.answers[q.id];html+=`<div class="player-edit-question">
        <div class="player-edit-question-text">${tEsc(q.question)}</div>
        <div class="player-edit-options">`,q.options.forEach((opt,i)=>{html+=`<button type="button" class="player-edit-opt ${i===sel?"selected":""}" data-pe-quiz="${q.id}" data-pe-idx="${i}" aria-pressed="${i===sel}">
          ${escapeHtml(optText(opt))}
          ${opt.label?`<span class="player-edit-opt-label">${tEsc(opt.label)}</span>`:""}
        </button>`}),html+="</div></div>"}),html+=`<div class="player-edit-actions">
      <button class="player-edit-btn secondary" data-action="cancel-player-edit">取消</button>
      <button class="player-edit-btn" data-action="save-player">保存</button>
    </div>`,content.innerHTML=html,focusedColor){for(const btn of content.querySelectorAll("[data-pe-color]"))if(btn.dataset.peColor===focusedColor){try{btn.focus()}catch{}break}}else if(focusedPronoun){for(const btn of content.querySelectorAll("[data-pe-pronoun]"))if(btn.dataset.pePronoun===focusedPronoun){try{btn.focus()}catch{}break}}else if(focusedQuiz){for(const btn of content.querySelectorAll("[data-pe-quiz]"))if(btn.dataset.peQuiz===focusedQuiz.q&&btn.dataset.peIdx===focusedQuiz.idx){try{btn.focus()}catch{}break}}}function capturePlayerEditInputs(){if(!playerEditState)return;const name=$("pe-name"),nickname=$("pe-nick"),age=$("pe-age"),nameMax=engine.playerNameMaxLength?engine.playerNameMaxLength():6;name&&(playerEditState.name=name.value.slice(0,nameMax)),nickname&&(playerEditState.nickname=nickname.value.slice(0,nameMax)),age&&(playerEditState.age=Math.max(18,Math.min(40,parseInt(age.value)||24)))}function handlePlayerEditClick(target){const colorOpt=target.closest("[data-pe-color]");if(colorOpt)return capturePlayerEditInputs(),playerEditState.bg=colorOpt.dataset.peColor,renderPlayerEdit(),!0;const pronounOpt=target.closest("[data-pe-pronoun]");if(pronounOpt)return capturePlayerEditInputs(),playerEditState.pronoun=pronounOpt.dataset.pePronoun,renderPlayerEdit(),!0;const quizOpt=target.closest("[data-pe-quiz]");return quizOpt?(capturePlayerEditInputs(),playerEditState.answers[quizOpt.dataset.peQuiz]=parseInt(quizOpt.dataset.peIdx),renderPlayerEdit(),!0):!1}function savePlayer(){var _a;if(!playerEditState)return;capturePlayerEditInputs();const nameInput=$("pe-name"),nickInput=$("pe-nick"),ageInput=$("pe-age"),name=((nameInput==null?void 0:nameInput.value)||"").trim()||"林夏",nickname=((nickInput==null?void 0:nickInput.value)||"").trim()||"夏夏",age=Math.max(18,Math.min(40,parseInt(ageInput==null?void 0:ageInput.value)||24)),avatar=name[0],newAnswers=playerEditState.answers,quiz=((_a=STORY.playerCustomization)==null?void 0:_a.personalityQuiz)||[];engine.updatePlayerProfile({name,nickname,avatar,age,bg:playerEditState.bg,pronoun:playerEditState.pronoun,answers:newAnswers}),Object.keys(newAnswers).length>=quiz.length&&(engine.state.playerQuizDone=!0,engine.emit("stateChange",engine.state)),playerEditState=null,toast("档案已保存"),renderPlayer(),showScreen("player"),closePlayerEditModal(!0)}engine.on("playerChanged",()=>{screens.player&&screens.player.classList.contains("active")&&renderPlayer()});
