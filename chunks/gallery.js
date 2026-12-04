function renderAffection(){const content=$("affection-content");if(!content)return;const list=engine.getAllAffectionDetail(),dims=STORY.affectionDimensions||{};let html="";list.forEach(item=>{const char=STORY.characters[item.charId];if(!char)return;const total=item.detail.closeness+item.detail.trust+item.detail.tension,aff=engine.state.affection[item.charId]||0;html+=`<div class="aff-dim-card">
        <div class="aff-dim-header">
          <div class="aff-dim-avatar" style="background:${char.bg}">${avatarImg(char)}</div>
          <div class="aff-dim-info">
            <div class="aff-dim-name">${escapeHtml(window.t(char.name))}</div>
            <div class="aff-dim-total">综合好感 <strong>${aff}</strong> · 三轴合计 ${total}</div>
          </div>
        </div>`,["closeness","trust","tension"].forEach(dimId=>{const dim=dims[dimId]||{},v=item.detail[dimId]||0,stage=item.stages[dimId]||{name:"-"},pct=Math.min(100,v/40*100);html+=`<div class="aff-dim-row">
          <div class="aff-dim-row-header">
            <div class="aff-dim-label">${dim.icon||""} ${escapeHtml(dim.name||dimId)}<span class="aff-dim-stage">${escapeHtml(stage.name||"-")}</span></div>
            <div class="aff-dim-value"><strong>${v}</strong></div>
          </div>
          <div class="aff-dim-bar"><div class="aff-dim-bar-fill ${dimId}" style="width:${pct}%"></div></div>
        </div>`}),html+="</div>"}),html+=`<div class="watch-info" style="margin-top:6px;">
      💡 三轴说明：<br>
      · 🤝 亲密度：一起经历的事越多越亲密<br>
      · 🔐 信任度：他愿意对你敞开心扉的程度<br>
      · 💫 暧昧度：心跳加速的瞬间累积<br>
      新剧情选项会精细驱动三轴，旧选项按 50%/30%/20% 自动折算。
    </div>`,content.innerHTML=html}function renderThemes(){var _a,_b;const content=$("themes-content");if(!content)return;const themes=STORY.themes||{},iconThemes=STORY.iconThemes||{},curTheme=engine.state.currentTheme||"default",curIcon=engine.state.currentIconTheme||"default";let html='<div class="themes-section-title">壁纸主题</div><div class="themes-grid">';Object.values(themes).forEach(t2=>{const unlocked=!!engine.state.unlockedThemes[t2.id],selected=t2.id===curTheme,bg=t2.wallpaperImage?`background:url('${t2.wallpaperImage}') center/cover no-repeat, ${t2.wallpaperVar||"none"};`:t2.wallpaperVar?`background:${t2.wallpaperVar};`:"";html+=`<div class="theme-card ${unlocked?"":"locked"} ${selected?"selected":""}" data-theme="${escapeHtml(t2.id)}">
        <div class="theme-card-bg" style="${bg}"></div>
        <div class="theme-card-overlay">
          <div class="theme-card-name">${tEsc(t2.name)}</div>
          <div class="theme-card-unlock">${unlocked?"已解锁":escapeHtml(t2.unlockDesc||"未解锁")}</div>
        </div>
        ${selected?'<div class="theme-card-check">✓</div>':""}
      </div>`}),html+="</div>",html+='<div class="themes-section-title">图标主题</div><div class="icon-theme-list">',Object.values(iconThemes).forEach(t2=>{const unlocked=!!engine.state.unlockedIconThemes[t2.id],selected=t2.id===curIcon;html+=`<div class="icon-theme-item ${unlocked?"":"locked"} ${selected?"selected":""}" data-icon-theme="${escapeHtml(t2.id)}">
        <div class="icon-theme-preview">${selected?"✓":"🎨"}</div>
        <div class="icon-theme-info">
          <div class="icon-theme-name">${tEsc(t2.name)}</div>
          <div class="icon-theme-unlock">${unlocked?"已解锁":escapeHtml(t2.unlockDesc||"未解锁")}</div>
        </div>
      </div>`}),html+="</div>",html+=`<div class="watch-info" style="margin-top:14px;">
      💡 主题通过剧情、任务、成就解锁。壁纸与图标独立切换，互不影响。<br>
      当前壁纸：<strong>${tEsc(((_a=themes[curTheme])==null?void 0:_a.name)||"默认")}</strong> · 当前图标：<strong>${tEsc(((_b=iconThemes[curIcon])==null?void 0:_b.name)||"默认")}</strong>
    </div>`,content.innerHTML=html}function handleThemeClick(themeId){if(!engine.state.unlockedThemes[themeId]){toast("该主题尚未解锁");return}engine.setTheme(themeId)&&(applyThemeToBody(),toast("壁纸已切换"),renderThemes())}function handleIconThemeClick(themeId){if(!engine.state.unlockedIconThemes[themeId]){toast("该图标主题尚未解锁");return}engine.setIconTheme(themeId)&&(toast("图标主题已切换"),renderThemes())}const ENDING_UNLOCK_CONDITIONS={shenyan_good:"沈砚之线 · 终章最终抉择",shenyan_normal:"沈砚之线 · 终章最终抉择",shenyan_bad:"沈砚之线 · 终章最终抉择",shenyan_hidden:"沈砚之线 · 终章最终抉择 · 隐藏信物或好感达标",luci_good:"陆辞线 · 终章最终抉择",luci_normal:"陆辞线 · 终章最终抉择",luci_bad:"陆辞线 · 终章最终抉择",luci_hidden:"陆辞线 · 终章最终抉择 · 隐藏信物或好感达标",jiangyu_good:"江屿线 · 终章最终抉择",jiangyu_normal:"江屿线 · 终章最终抉择",jiangyu_bad:"江屿线 · 终章最终抉择",jiangyu_hidden:"江屿线 · 终章最终抉择 · 隐藏信物或好感达标",solo_good:"独行线 · 终章最终抉择",solo_normal:"独行线 · 终章最终抉择",solo_bad:"独行线 · 终章最终抉择",solo_hidden:"独行线 · 终章最终抉择 · 10 件收藏或独立 ≥12",true_ending:"独行线 · 终章最终抉择 · 成就 ≥60%"},SILHOUETTE_SVG='<svg viewBox="0 0 48 48" aria-hidden="true" focusable="false"><circle cx="24" cy="14" r="7.5" fill="currentColor"/><path d="M8.5 42c0-8.56 6.94-15.5 15.5-15.5S39.5 33.44 39.5 42" fill="currentColor"/></svg>';function formatUnlockTime(iso){const d=new Date(iso);if(isNaN(d.getTime()))return"";const pad=n=>String(n).padStart(2,"0");return`${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`}function setupCompactCards(content,options){const opts=options||{},selector=opts.selector||".ending-card";content.querySelectorAll(selector).forEach(card=>{if(opts.seenOnly&&!card.classList.contains("seen")||card.querySelector(":scope > .card-toggle"))return;if(content.id==="stats-content"){const detail=document.createElement("div");detail.className="stat-detail",[...card.children].forEach(child=>{!child.classList.contains("aff-dim-name")&&!child.classList.contains("aff-dim-total")&&detail.appendChild(child)}),detail.children.length&&card.appendChild(detail)}const btn=document.createElement("button");btn.type="button",btn.className="card-toggle",btn.setAttribute("aria-expanded","false"),btn.textContent=window.t("查看详情"),btn.addEventListener("click",ev=>{ev.preventDefault(),ev.stopPropagation();const expanded=card.classList.toggle("is-expanded");btn.setAttribute("aria-expanded",expanded?"true":"false"),btn.textContent=window.t(expanded?"收起":"查看详情")}),card.appendChild(btn)})}function renderEndings(){var _a,_b;const content=$("endings-content");if(!content)return;const all=engine.getEndingGallery(),tiers=[{id:"GOOD",label:"Good Ending · 完美结局"},{id:"NORMAL",label:"Normal Ending · 普通结局"},{id:"BAD",label:"Bad Ending · 遗憾结局"},{id:"HIDDEN",label:"Hidden Ending · 隐藏结局"}],curEndingId=engine.computeCurrentEnding?engine.computeCurrentEnding():null,curEnding=curEndingId?(STORY.endingGallery||{})[curEndingId]:null;let html="";curEnding?html+=`<div class="aff-dim-card" style="border-color:rgba(255,95,168,0.4);">
        <div class="aff-dim-name" style="margin-bottom:6px;">🔮 当前走向预测</div>
        <div class="ending-card-char">${escapeHtml(window.t(curEnding.charId?((_a=STORY.characters[curEnding.charId])==null?void 0:_a.name)||curEnding.charId:"独行线"))}</div>
        <div class="ending-card-name">${tEsc(curEnding.name)}</div>
        <div class="ending-card-desc">${escapeHtml(curEnding.desc)}</div>
      </div>`:engine.state.route?html+=`<div class="watch-info" style="margin-bottom:12px;">当前路线：<strong>${escapeHtml(window.t(((_b=STORY.characters[engine.state.route])==null?void 0:_b.name)||engine.state.route))}</strong>，结局尚未达成。</div>`:html+='<div class="watch-info" style="margin-bottom:12px;">尚未进入任何路线。完成剧情后这里会预测你的结局走向。</div>';const regularAll=all.filter(e=>e.id!=="true_ending"),trueEnding=all.find(e=>e.id==="true_ending");function endingCardHtml(e){var _a2;const when=e.unlockedAt?formatUnlockTime(e.unlockedAt):"",routeLabel=e.routeId?((_a2=STORY.characters[e.routeId])==null?void 0:_a2.name)||(e.routeId==="solo"?window.t("独行线"):window.t("未知路线")):window.t("旧存档未记录"),metaHtml=e.seen?`<div class="ending-card-meta">${when?`${escapeHtml(window.t("解锁于"))} ${escapeHtml(when)}`:escapeHtml(window.t("旧存档未记录"))} · ${escapeHtml(window.t("路线"))}：${escapeHtml(routeLabel)}</div>`:"",unlockText=ENDING_UNLOCK_CONDITIONS[e.id]||"完成本线终章最终抉择",silhouette=e.seen?"":`<div class="ending-card-silhouette" aria-hidden="true">${SILHOUETTE_SVG}</div>`,body=e.seen?`<div class="ending-card-desc">${tEsc(e.desc)}</div>`:`<div class="ending-card-unlock"><span class="ending-card-unlock-label">${escapeHtml(window.t("解锁条件"))}</span>${tEsc(unlockText)}</div>`;return`<div class="ending-card ${e.seen?"seen":"unseen"}">
        ${silhouette}
        <div class="ending-card-tier ${e.tier}">${e.tier}</div>
        <div class="ending-card-char">${escapeHtml(window.t(e.charName))}</div>
        <div class="ending-card-name">${e.seen?tEsc(e.name):"???"}</div>
        ${body}
        ${metaHtml}
      </div>`}tiers.forEach(tier=>{const items=regularAll.filter(e=>e.tier===tier.id);items.length!==0&&(html+=`<div class="endings-tier-title ${tier.id.toLowerCase()}">${tEsc(tier.label)} · ${items.filter(e=>e.seen).length}/${items.length}</div>`,html+='<div class="endings-grid">',items.forEach(e=>{html+=endingCardHtml(e)}),html+="</div>")}),trueEnding&&(html+=`<div class="endings-tier-title hidden">${escapeHtml(window.t("真结局"))} · ${trueEnding.seen?escapeHtml(window.t("已解锁")):escapeHtml(window.t("未解锁"))}</div>`,html+='<div class="endings-grid">'+endingCardHtml(trueEnding)+"</div>"),content.innerHTML=html,updateEndingsBadge(),setupCompactCards(content,{selector:".ending-card.seen"})}const CSV_ROUTE_NAMES={shenyan:"沈砚之线",luci:"陆辞线",jiangyu:"江屿线",solo:"独行线"},CSV_ROUTE_ORDER=["shenyan","luci","jiangyu","solo"],CSV_TIER_ORDER={GOOD:0,NORMAL:1,BAD:2,HIDDEN:3};function endingRouteId(e){return CSV_ROUTE_NAMES[e.routeId]?e.routeId:e.id&&e.id.indexOf("shenyan")===0?"shenyan":e.id&&e.id.indexOf("luci")===0?"luci":e.id&&e.id.indexOf("jiangyu")===0?"jiangyu":"solo"}function csvEscape(value){const text=value==null?"":String(value);return/[",\r\n]/.test(text)?'"'+text.replace(/"/g,'""')+'"':text}function buildEndingCsv(){const rows=(engine.getEndingGallery?engine.getEndingGallery():[]).slice().sort((a,b)=>{const ra=CSV_ROUTE_ORDER.indexOf(endingRouteId(a)),rb=CSV_ROUTE_ORDER.indexOf(endingRouteId(b));if(ra!==rb)return ra-rb;const ta=CSV_TIER_ORDER[a.tier]==null?9:CSV_TIER_ORDER[a.tier],tb=CSV_TIER_ORDER[b.tier]==null?9:CSV_TIER_ORDER[b.tier];return ta!==tb?ta-tb:String(a.id||"").localeCompare(String(b.id||""))}),lines=[["结局","时间","选择路径","次数"]];return rows.forEach(e=>{const routeId=endingRouteId(e);lines.push([e.seen?e.name:"???",e.seen?formatUnlockTime(e.unlockedAt):"",`${CSV_ROUTE_NAMES[routeId]} · ${e.tier||""}`,e.seen?e.count||1:0])}),"\uFEFF"+lines.map(line=>line.map(csvEscape).join(",")).join(`\r
`)+`\r
`}function downloadEndingCsv(){const csv=buildEndingCsv(),blob=new Blob([csv],{type:"text/csv;charset=utf-8"}),url=URL.createObjectURL(blob),now=new Date,pad=n=>String(n).padStart(2,"0"),name=`neon-heart-endings-${now.getFullYear()}${pad(now.getMonth()+1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}.csv`,a=document.createElement("a");a.href=url,a.download=name,a.style.display="none",document.body.appendChild(a),a.click(),a.remove(),setTimeout(()=>URL.revokeObjectURL(url),1e3)}function formatGameDuration(minutes){const h=Math.floor(minutes/60),m=Math.round(minutes%60);return h>0?window.t("{h}小时 {m}分钟",{h,m}):window.t("{m}分钟",{m})}function renderStats(){const content=$("stats-content");if(!content)return;const s=engine.getGameStats?engine.getGameStats():null;if(!s){content.innerHTML=`<div class="watch-info">${escapeHtml(window.t("统计暂不可用"))}</div>`;return}const routeNames={shenyan:"沈砚之",luci:"陆辞",jiangyu:"江屿",solo:"独行线"};let html=`<div class="stats-head">
      <div class="watch-info">
        ${escapeHtml(window.t("统计口径来自事件日志，不新增埋点；时长为游戏内时间。"))}
      </div>
      <button id="stats-export-csv" class="stats-export-btn" type="button">${escapeHtml(window.t("导出 CSV"))}</button>
    </div>`;html+=`<div class="aff-dim-card">
      <div class="aff-dim-name">⏱️ ${escapeHtml(window.t("游戏内游玩时长"))}</div>
      <div class="aff-dim-total"><strong>${escapeHtml(formatGameDuration(s.totalMinutes))}</strong></div>
      <div class="ending-card-desc">${escapeHtml(window.t("从第 1 天 22:30 起累计"))} · ${escapeHtml(window.t("第 {day} 天 {time}",{day:engine.state.day,time:engine.getTime().time}))}</div>
    </div>`,html+=`<div class="aff-dim-card">
      <div class="aff-dim-name">📨 ${escapeHtml(window.t("事件日志"))}</div>
      <div class="aff-dim-total"><strong>${s.firedTotal}/${s.eventTotal}</strong> ${escapeHtml(window.t("已触发事件"))}</div>
      <div class="aff-dim-bar"><div class="aff-dim-bar-fill trust" style="width:${s.eventTotal?Math.min(100,s.firedTotal*100/s.eventTotal):0}%"></div></div>
    </div>`,html+=`<div class="aff-dim-card">
      <div class="aff-dim-name">🔀 ${escapeHtml(window.t("选择次数"))}</div>
      <div class="aff-dim-total"><strong>${s.choiceCount}</strong> ${escapeHtml(window.t("次"))}</div>
      <div class="ending-card-desc">${escapeHtml(window.t("统计已触发事件里实际出现过的选择"))}</div>
    </div>`,html+=`<div class="aff-dim-card">
      <div class="aff-dim-name">📖 ${escapeHtml(window.t("结局收集率"))}</div>
      <div class="aff-dim-total"><strong>${s.endingSeen}/${s.endingTotal}</strong> · ${s.endingRate}%</div>
      <div class="ending-card-desc">${escapeHtml(window.t("常规结局（不含真结局）"))} · ${escapeHtml(window.t("真结局"))}：${s.trueEndingSeen?escapeHtml(window.t("已解锁")):escapeHtml(window.t("未解锁"))}</div>
    </div>`,html+=`<div class="aff-dim-card"><div class="aff-dim-name">🧭 ${escapeHtml(window.t("角色线完成度"))}</div>`,s.routeStats.forEach(r=>{const label=routeNames[r.routeId]?window.t(routeNames[r.routeId]):r.routeId;html+=`<div class="aff-dim-row">
        <div class="aff-dim-row-header"><div class="aff-dim-label">${escapeHtml(label)}</div><div class="aff-dim-value">${r.done}/${r.total} · ${r.rate}%</div></div>
        <div class="aff-dim-bar"><div class="aff-dim-bar-fill closeness" style="width:${Math.min(100,r.rate)}%"></div></div>
      </div>`}),html+="</div>",content.innerHTML=html;const exportBtn=content.querySelector("#stats-export-csv");exportBtn&&exportBtn.addEventListener("click",downloadEndingCsv),setupCompactCards(content,{selector:".aff-dim-card"})}function renderDates(){const content=$("dates-content");if(!content)return;const stats=engine.getDateStats();let html="";stats.forEach(s=>{const char=STORY.characters[s.charId];if(!char)return;const statusText=s.canDate?s.availableScenes.length>0?window.t("可约会"):window.t("本周场景已体验完"):window.t("冷却中")+" · "+s.remainingDays+window.t("天"),statusClass=s.canDate&&s.availableScenes.length>0?"available":"cooldown";html+=`<div class="date-char-card">
        <div class="date-char-header">
          <div class="date-char-avatar" style="background:${char.bg}">${avatarImg(char)}</div>
          <div class="date-char-info">
            <div class="date-char-name">${escapeHtml(window.t(char.name))}</div>
            <div class="date-char-status ${statusClass}">${statusText}</div>
            <div class="date-char-progress">${escapeHtml(window.t("已体验 {done}/{total}",{done:s.doneScenes,total:s.totalScenes}))}</div>
          </div>
        </div>
        <div class="date-scenes-list">`;const allScenes=STORY.dateScenes&&STORY.dateScenes[s.charId]||[];allScenes.forEach(sc=>{const isDone=!!engine.state.firedEvents[sc.id],canPick=!isDone&&s.canDate,cls=isDone?"done":canPick?"":"locked";let statusHtml;isDone?statusHtml='<span class="date-scene-status done">'+window.t("已体验")+"</span>":canPick?statusHtml='<span class="date-scene-status available">'+window.t("可约会")+"</span>":s.canDate?statusHtml='<span class="date-scene-status locked">'+window.t("本周已约过")+"</span>":statusHtml='<span class="date-scene-status locked">'+window.t("冷却中")+" · "+s.remainingDays+window.t("天")+"</span>",html+=`<div class="date-scene-item ${cls}" ${canPick?`data-date="${escapeHtml(sc.id)}"`:""}>
          <div class="date-scene-name">${escapeHtml(window.t(sc.name))}${statusHtml}</div>
          <div class="date-scene-desc">${escapeHtml(window.t(sc.desc))}</div>
        </div>`}),allScenes.length===0&&(html+='<div class="date-scene-desc">暂无场景</div>'),html+="</div></div>"}),html+=`<div class="watch-info" style="margin-top:6px;">
      💡 ${escapeHtml(window.t("每位男主每周（游戏内7天）可约会1次。完成约会会提升三轴好感，部分场景会解锁独家照片。"))}
    </div>`,content.innerHTML=html,updateDatesBadge()}let currentDateScene=null;function openDateScene(sceneId){let charId=null,scene=null;for(const cid in STORY.dateScenes||{}){const found=(STORY.dateScenes[cid]||[]).find(s=>s.id===sceneId);if(found){charId=cid,scene=found;break}}if(!scene||!charId)return;currentDateScene={charId,sceneId,scene};const char=STORY.characters[charId],content=$("date-scene-content");let html=`<div class="date-scene-title">${tEsc(scene.name)}</div>
      <div class="date-scene-bg-char" style="background:${char.bg}">${avatarImg(char)}</div>
      <div class="date-dialogue-list">`;(scene.dialogue||[]).forEach(d=>{const who=d.who==="me"?"me":"him";html+=`<div class="date-dialogue-item ${who}">${escapeHtml(d.text||"")}</div>`}),html+=`</div>
      <div class="date-scene-actions">
        <button class="date-scene-btn secondary" data-action="close-date">先离开</button>
        <button class="date-scene-btn" data-action="finish-date" data-finish-date="${escapeHtml(sceneId)}">完成约会</button>
      </div>`,content.innerHTML=html,showScreen("dateScene")}function closeDateScene(){engine.cancelDate&&engine.cancelDate(),currentDateScene=null,showScreen("dates")}function handleDateClick(sceneId){if(!sceneId)return;const res=engine.startDate(sceneId);if(!res.ok){toast(res.reason||"无法发起约会");return}openDateScene(sceneId)}function handleFinishDate(sceneId){if(!engine.finishDate(sceneId)){toast("约会结算失败");return}const scene=currentDateScene&&currentDateScene.scene;currentDateScene=null,toast(scene?t("完成「{scene}」",{scene:scene.name}):"约会完成"),renderDates(),showScreen("dates")}
