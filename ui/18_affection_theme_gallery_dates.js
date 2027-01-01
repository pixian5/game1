/* ===== 霓虹心事 · UI：好感度深度、主题壁纸、结局图鉴、约会 =====
 * 本文件由 app.js 拆分而来（v0.1.7），代码逐字搬移；原 IIFE 顶层作用域改为全局脚本共享。
 */

  // ===== v0.0.15 好感度深度 App =====
  function renderAffection(){
    const content = $('affection-content');
    if(!content) return;
    const list = engine.getAllAffectionDetail();
    const dims = STORY.affectionDimensions || {};
    let html = '';
    list.forEach(item => {
      const char = STORY.characters[item.charId];
      if(!char) return;
      const total = item.detail.closeness + item.detail.trust + item.detail.tension;
      const aff = engine.state.affection[item.charId] || 0;
      html += `<div class="aff-dim-card">
        <div class="aff-dim-header">
          <div class="aff-dim-avatar" style="background:${char.bg}">${avatarImg(char)}</div>
          <div class="aff-dim-info">
            <div class="aff-dim-name">${escapeHtml(window.t(char.name))}</div>
            <div class="aff-dim-total">综合好感 <strong>${aff}</strong> · 三轴合计 ${total}</div>
          </div>
        </div>`;
      ['closeness','trust','tension'].forEach(dimId => {
        const dim = dims[dimId] || {};
        const v = item.detail[dimId] || 0;
        const stage = item.stages[dimId] || {name:'-'};
        const pct = Math.min(100, (v/40)*100); // 40 为满格刻度
        html += `<div class="aff-dim-row">
          <div class="aff-dim-row-header">
            <div class="aff-dim-label">${dim.icon||''} ${escapeHtml(dim.name||dimId)}<span class="aff-dim-stage">${escapeHtml(stage.name||'-')}</span></div>
            <div class="aff-dim-value"><strong>${v}</strong></div>
          </div>
          <div class="aff-dim-bar"><div class="aff-dim-bar-fill ${dimId}" style="width:${pct}%"></div></div>
        </div>`;
      });
      html += `</div>`;
    });
    html += `<div class="watch-info" style="margin-top:6px;">
      💡 三轴说明：<br>
      · 🤝 亲密度：一起经历的事越多越亲密<br>
      · 🔐 信任度：他愿意对你敞开心扉的程度<br>
      · 💫 暧昧度：心跳加速的瞬间累积<br>
      新剧情选项会精细驱动三轴，旧选项按 50%/30%/20% 自动折算。
    </div>`;
    content.innerHTML = html;
  }

  // ===== v0.0.15 主题壁纸 App =====
  function renderThemes(){
    const content = $('themes-content');
    if(!content) return;
    // v0.9.173：重绘前记住当前焦点主题按钮（壁纸/图标二选一），重绘后恢复
    const activeEl = document.activeElement;
    const themeEl = activeEl && content.contains(activeEl) ? activeEl.closest('[data-theme]') : null;
    const iconEl = activeEl && content.contains(activeEl) ? activeEl.closest('[data-icon-theme]') : null;
    const focusedTheme = themeEl ? themeEl.dataset.theme : null;
    const focusedIconTheme = iconEl ? iconEl.dataset.iconTheme : null;
    const themes = STORY.themes || {};
    const iconThemes = STORY.iconThemes || {};
    const curTheme = engine.state.currentTheme || 'default';
    const curIcon = engine.state.currentIconTheme || 'default';
    let html = '<div class="themes-section-title">壁纸主题</div><div class="themes-grid">';
    Object.values(themes).forEach(t => {
      const unlocked = !!engine.state.unlockedThemes[t.id];
      const selected = t.id === curTheme;
      // v0.1.11: 预览与实际效果一致——壁纸图叠在渐变上层（与 applyThemeToBody 同规则）
      const bg = t.wallpaperImage
        ? `background:url('${t.wallpaperImage}') center/cover no-repeat, ${t.wallpaperVar || 'none'};`
        : (t.wallpaperVar ? `background:${t.wallpaperVar};` : '');
      // v0.9.173：主题卡改原生按钮并带 aria-pressed（未解锁仍可点，点击后 toast 提示）
      html += `<button type="button" class="theme-card ${unlocked?'':'locked'} ${selected?'selected':''}" data-theme="${escapeHtml(t.id)}" aria-pressed="${selected}">
        <span class="theme-card-bg" style="${bg}"></span>
        <span class="theme-card-overlay">
          <span class="theme-card-name">${tEsc(t.name)}</span>
          <span class="theme-card-unlock">${unlocked ? '已解锁' : escapeHtml(t.unlockDesc||'未解锁')}</span>
        </span>
        ${selected ? '<span class="theme-card-check">✓</span>' : ''}
      </button>`;
    });
    html += '</div>';
    html += '<div class="themes-section-title">图标主题</div><div class="icon-theme-list">';
    Object.values(iconThemes).forEach(t => {
      const unlocked = !!engine.state.unlockedIconThemes[t.id];
      const selected = t.id === curIcon;
      // v0.9.173：图标主题项改原生按钮并带 aria-pressed
      html += `<button type="button" class="icon-theme-item ${unlocked?'':'locked'} ${selected?'selected':''}" data-icon-theme="${escapeHtml(t.id)}" aria-pressed="${selected}">
        <span class="icon-theme-preview">${selected?'✓':'🎨'}</span>
        <span class="icon-theme-info">
          <span class="icon-theme-name">${tEsc(t.name)}</span>
          <span class="icon-theme-unlock">${unlocked ? '已解锁' : escapeHtml(t.unlockDesc||'未解锁')}</span>
        </span>
      </button>`;
    });
    html += '</div>';
    html += `<div class="watch-info" style="margin-top:14px;">
      💡 主题通过剧情、任务、成就解锁。壁纸与图标独立切换，互不影响。<br>
      当前壁纸：<strong>${tEsc(themes[curTheme]?.name||'默认')}</strong> · 当前图标：<strong>${tEsc(iconThemes[curIcon]?.name||'默认')}</strong>
    </div>`;
    content.innerHTML = html;
    if(focusedTheme){
      for(const btn of content.querySelectorAll('[data-theme]')){
        if(btn.dataset.theme === focusedTheme){ try { btn.focus(); } catch(_) {} break; }
      }
    } else if(focusedIconTheme){
      for(const btn of content.querySelectorAll('[data-icon-theme]')){
        if(btn.dataset.iconTheme === focusedIconTheme){ try { btn.focus(); } catch(_) {} break; }
      }
    }
  }
  function handleThemeClick(themeId){
    if(!engine.state.unlockedThemes[themeId]){
      toast('该主题尚未解锁');
      return;
    }
    const ok = engine.setTheme(themeId);
    if(ok){
      applyThemeToBody();
      toast('壁纸已切换');
      renderThemes();
    }
  }
  function handleIconThemeClick(themeId){
    if(!engine.state.unlockedIconThemes[themeId]){
      toast('该图标主题尚未解锁');
      return;
    }
    const ok = engine.setIconTheme(themeId);
    if(ok){
      toast('图标主题已切换');
      renderThemes();
    }
  }
  // 合成壁纸：氛围纹理(可选) + 主题图 + 主题渐变，写入 --wallpaper-1 与 --wallpaper-blend
  // v0.2.7 (M1.3): 氛围随 ambience 切换（雨天雾感/夜晚灯海/不安暗流），叠加在主题壁纸之上
  // ===== v0.0.15 结局图鉴 App =====
  // v0.9.55：未解锁卡片只给「章节 + 条件」，不写结局名/结局描述/关键剧情画面。
  // 同一路线的 GOOD/NORMAL/BAD 共用条件，避免把最终抉择的正负分支直接告诉玩家；
  // HIDDEN/真结局额外标出隐藏条件或成就门槛，仍然不剧透结局内容。
  const ENDING_UNLOCK_CONDITIONS = {
    shenyan_good: '沈砚之线 · 终章最终抉择',
    shenyan_normal: '沈砚之线 · 终章最终抉择',
    shenyan_bad: '沈砚之线 · 终章最终抉择',
    shenyan_hidden: '沈砚之线 · 终章最终抉择 · 隐藏信物或好感达标',
    luci_good: '陆辞线 · 终章最终抉择',
    luci_normal: '陆辞线 · 终章最终抉择',
    luci_bad: '陆辞线 · 终章最终抉择',
    luci_hidden: '陆辞线 · 终章最终抉择 · 隐藏信物或好感达标',
    jiangyu_good: '江屿线 · 终章最终抉择',
    jiangyu_normal: '江屿线 · 终章最终抉择',
    jiangyu_bad: '江屿线 · 终章最终抉择',
    jiangyu_hidden: '江屿线 · 终章最终抉择 · 隐藏信物或好感达标',
    solo_good: '独行线 · 终章最终抉择',
    solo_normal: '独行线 · 终章最终抉择',
    solo_bad: '独行线 · 终章最终抉择',
    solo_hidden: '独行线 · 终章最终抉择 · 10 件收藏或独立 ≥12',
    true_ending: '独行线 · 终章最终抉择 · 成就 ≥60%',
  };
  const SILHOUETTE_SVG = '<svg viewBox="0 0 48 48" aria-hidden="true" focusable="false"><circle cx="24" cy="14" r="7.5" fill="currentColor"/><path d="M8.5 42c0-8.56 6.94-15.5 15.5-15.5S39.5 33.44 39.5 42" fill="currentColor"/></svg>';
  // v0.9.50：存档里是 ISO（UTC），图鉴展示按玩家本地时区；避免北京时间显示成凌晨。
  function formatUnlockTime(iso){
    const d = new Date(iso);
    if(isNaN(d.getTime())) return '';
    const pad = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  // ===== v0.9.53：320 宽紧凑卡片 =====
  // 窄屏下卡片默认折叠：图鉴描述 2 行、解锁元数据隐藏；统计卡只留标题与主数值。
  // “查看详情”只在小屏显示（CSS 控制），展开/收起不改变数据，也不写存档。
  function setupCompactCards(content, options){
    const opts = options || {};
    const selector = opts.selector || '.ending-card';
    content.querySelectorAll(selector).forEach(card => {
      if(opts.seenOnly && !card.classList.contains('seen')) return;
      if(card.querySelector(':scope > .card-toggle')) return;
      if(content.id === 'stats-content'){
        const detail = document.createElement('div');
        detail.className = 'stat-detail';
        [...card.children].forEach(child => {
          if(!child.classList.contains('aff-dim-name') && !child.classList.contains('aff-dim-total')){
            detail.appendChild(child);
          }
        });
        if(detail.children.length) card.appendChild(detail);
      }
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'card-toggle';
      btn.setAttribute('aria-expanded', 'false');
      btn.textContent = window.t('查看详情');
      btn.addEventListener('click', ev => {
        ev.preventDefault();
        ev.stopPropagation();
        const expanded = card.classList.toggle('is-expanded');
        btn.setAttribute('aria-expanded', expanded ? 'true' : 'false');
        btn.textContent = window.t(expanded ? '收起' : '查看详情');
      });
      card.appendChild(btn);
    });
  }

  function renderEndings(){
    const content = $('endings-content');
    if(!content) return;
    const all = engine.getEndingGallery();
    const tiers = [
      {id:'GOOD',   label:'Good Ending · 完美结局'},
      {id:'NORMAL', label:'Normal Ending · 普通结局'},
      {id:'BAD',    label:'Bad Ending · 遗憾结局'},
      {id:'HIDDEN', label:'Hidden Ending · 隐藏结局'}
    ];
    // 预测当前结局走向
    const curEndingId = engine.computeCurrentEnding ? engine.computeCurrentEnding() : null;
    const curEnding = curEndingId ? (STORY.endingGallery||{})[curEndingId] : null;
    let html = '';
    if(curEnding){
      html += `<div class="aff-dim-card" style="border-color:rgba(255,95,168,0.4);">
        <div class="aff-dim-name" style="margin-bottom:6px;">🔮 当前走向预测</div>
        <div class="ending-card-char">${escapeHtml(window.t(curEnding.charId ? (STORY.characters[curEnding.charId]?.name||curEnding.charId) : '独行线'))}</div>
        <div class="ending-card-name">${tEsc(curEnding.name)}</div>
        <div class="ending-card-desc">${escapeHtml(curEnding.desc)}</div>
      </div>`;
    } else if(engine.state.route){
      html += `<div class="watch-info" style="margin-bottom:12px;">当前路线：<strong>${escapeHtml(window.t(STORY.characters[engine.state.route]?.name || engine.state.route))}</strong>，结局尚未达成。</div>`;
    } else {
      html += `<div class="watch-info" style="margin-bottom:12px;">尚未进入任何路线。完成剧情后这里会预测你的结局走向。</div>`;
    }
    // v0.9.50：16 个常规结局进四档网格；真结局单列，不混进 16 宫格与档位分母。
    const regularAll = all.filter(e => e.id !== 'true_ending');
    const trueEnding = all.find(e => e.id === 'true_ending');
    function endingCardHtml(e){
      const when = e.unlockedAt ? formatUnlockTime(e.unlockedAt) : '';
      const routeLabel = e.routeId
        ? (STORY.characters[e.routeId]?.name || (e.routeId === 'solo' ? window.t('独行线') : window.t('未知路线')))
        : window.t('旧存档未记录');
      const metaHtml = e.seen
        ? `<div class="ending-card-meta">${when ? `${escapeHtml(window.t('解锁于'))} ${escapeHtml(when)}` : escapeHtml(window.t('旧存档未记录'))} · ${escapeHtml(window.t('路线'))}：${escapeHtml(routeLabel)}</div>`
        : '';
      const unlockText = ENDING_UNLOCK_CONDITIONS[e.id] || '完成本线终章最终抉择';
      const silhouette = e.seen ? '' : `<div class="ending-card-silhouette" aria-hidden="true">${SILHOUETTE_SVG}</div>`;
      const body = e.seen
        ? `<div class="ending-card-desc">${tEsc(e.desc)}</div>`
        : `<div class="ending-card-unlock"><span class="ending-card-unlock-label">${escapeHtml(window.t('解锁条件'))}</span>${tEsc(unlockText)}</div>`;
      return `<div class="ending-card ${e.seen?'seen':'unseen'}">
        ${silhouette}
        <div class="ending-card-tier ${e.tier}">${e.tier}</div>
        <div class="ending-card-char">${escapeHtml(window.t(e.charName))}</div>
        <div class="ending-card-name">${e.seen ? tEsc(e.name) : '???'}</div>
        ${body}
        ${metaHtml}
      </div>`;
    }
    tiers.forEach(tier => {
      const items = regularAll.filter(e => e.tier === tier.id);
      if(items.length === 0) return;
      html += `<div class="endings-tier-title ${tier.id.toLowerCase()}">${tEsc(tier.label)} · ${items.filter(e=>e.seen).length}/${items.length}</div>`;
      html += '<div class="endings-grid">';
      items.forEach(e => { html += endingCardHtml(e); });
      html += '</div>';
    });
    if(trueEnding){
      html += `<div class="endings-tier-title hidden">${escapeHtml(window.t('真结局'))} · ${trueEnding.seen ? escapeHtml(window.t('已解锁')) : escapeHtml(window.t('未解锁'))}</div>`;
      html += '<div class="endings-grid">' + endingCardHtml(trueEnding) + '</div>';
    }
    content.innerHTML = html;
    updateEndingsBadge();
    setupCompactCards(content, { selector: '.ending-card.seen' });
  }

  // ===== v0.9.56：统计 CSV 导出 =====
  // 列名固定为「结局/时间/选择路径/次数」，UTF-8 BOM + CRLF，Excel 打开中文不乱码。
  // 不用第三方库；只导出已有图鉴与结局次数，不新增埋点。
  const CSV_ROUTE_NAMES = {
    shenyan: '沈砚之线',
    luci: '陆辞线',
    jiangyu: '江屿线',
    solo: '独行线',
  };
  const CSV_ROUTE_ORDER = ['shenyan', 'luci', 'jiangyu', 'solo'];
  const CSV_TIER_ORDER = {GOOD: 0, NORMAL: 1, BAD: 2, HIDDEN: 3};
  function endingRouteId(e){
    if(CSV_ROUTE_NAMES[e.routeId]) return e.routeId;
    if(e.id && e.id.indexOf('shenyan') === 0) return 'shenyan';
    if(e.id && e.id.indexOf('luci') === 0) return 'luci';
    if(e.id && e.id.indexOf('jiangyu') === 0) return 'jiangyu';
    return 'solo';
  }
  function csvEscape(value){
    const text = value == null ? '' : String(value);
    return /[",\r\n]/.test(text) ? '"' + text.replace(/"/g, '""') + '"' : text;
  }
  function buildEndingCsv(){
    const rows = (engine.getEndingGallery ? engine.getEndingGallery() : []).slice().sort((a, b) => {
      const ra = CSV_ROUTE_ORDER.indexOf(endingRouteId(a));
      const rb = CSV_ROUTE_ORDER.indexOf(endingRouteId(b));
      if(ra !== rb) return ra - rb;
      const ta = CSV_TIER_ORDER[a.tier] == null ? 9 : CSV_TIER_ORDER[a.tier];
      const tb = CSV_TIER_ORDER[b.tier] == null ? 9 : CSV_TIER_ORDER[b.tier];
      if(ta !== tb) return ta - tb;
      return String(a.id || '').localeCompare(String(b.id || ''));
    });
    const lines = [['结局', '时间', '选择路径', '次数']];
    rows.forEach(e => {
      const routeId = endingRouteId(e);
      lines.push([
        e.seen ? e.name : '???',
        e.seen ? formatUnlockTime(e.unlockedAt) : '',
        `${CSV_ROUTE_NAMES[routeId]} · ${e.tier || ''}`,
        e.seen ? (e.count || 1) : 0,
      ]);
    });
    return '\uFEFF' + lines.map(line => line.map(csvEscape).join(',')).join('\r\n') + '\r\n';
  }
  function downloadEndingCsv(){
    const csv = buildEndingCsv();
    const blob = new Blob([csv], {type: 'text/csv;charset=utf-8'});
    const url = URL.createObjectURL(blob);
    const now = new Date();
    const pad = n => String(n).padStart(2, '0');
    const name = `neon-heart-endings-${now.getFullYear()}${pad(now.getMonth()+1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}.csv`;
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  // ===== v0.9.50 统计 App =====
  // 口径全部来自 state / firedEvents，不新增埋点；显示时明确标注“游戏内”避免与真实时长混淆。
  function formatGameDuration(minutes){
    const h = Math.floor(minutes / 60);
    const m = Math.round(minutes % 60);
    return h > 0 ? window.t('{h}小时 {m}分钟', {h, m}) : window.t('{m}分钟', {m});
  }
  function renderStats(){
    const content = $('stats-content');
    if(!content) return;
    const s = engine.getGameStats ? engine.getGameStats() : null;
    if(!s){
      content.innerHTML = `<div class="watch-info">${escapeHtml(window.t('统计暂不可用'))}</div>`;
      return;
    }
    const routeNames = {shenyan:'沈砚之', luci:'陆辞', jiangyu:'江屿', solo:'独行线'};
    let html = `<div class="stats-head">
      <div class="watch-info">
        ${escapeHtml(window.t('统计口径来自事件日志，不新增埋点；时长为游戏内时间。'))}
      </div>
      <button id="stats-export-csv" class="stats-export-btn" type="button">${escapeHtml(window.t('导出 CSV'))}</button>
    </div>`;
    html += `<div class="aff-dim-card">
      <div class="aff-dim-name">⏱️ ${escapeHtml(window.t('游戏内游玩时长'))}</div>
      <div class="aff-dim-total"><strong>${escapeHtml(formatGameDuration(s.totalMinutes))}</strong></div>
      <div class="ending-card-desc">${escapeHtml(window.t('从第 1 天 22:30 起累计'))} · ${escapeHtml(window.t('第 {day} 天 {time}', {day: engine.state.day, time: engine.getTime().time}))}</div>
    </div>`;
    html += `<div class="aff-dim-card">
      <div class="aff-dim-name">📨 ${escapeHtml(window.t('事件日志'))}</div>
      <div class="aff-dim-total"><strong>${s.firedTotal}/${s.eventTotal}</strong> ${escapeHtml(window.t('已触发事件'))}</div>
      <div class="aff-dim-bar"><div class="aff-dim-bar-fill trust" style="width:${s.eventTotal ? Math.min(100, s.firedTotal*100/s.eventTotal) : 0}%"></div></div>
    </div>`;
    html += `<div class="aff-dim-card">
      <div class="aff-dim-name">🔀 ${escapeHtml(window.t('选择次数'))}</div>
      <div class="aff-dim-total"><strong>${s.choiceCount}</strong> ${escapeHtml(window.t('次'))}</div>
      <div class="ending-card-desc">${escapeHtml(window.t('统计已触发事件里实际出现过的选择'))}</div>
    </div>`;
    html += `<div class="aff-dim-card">
      <div class="aff-dim-name">📖 ${escapeHtml(window.t('结局收集率'))}</div>
      <div class="aff-dim-total"><strong>${s.endingSeen}/${s.endingTotal}</strong> · ${s.endingRate}%</div>
      <div class="ending-card-desc">${escapeHtml(window.t('常规结局（不含真结局）'))} · ${escapeHtml(window.t('真结局'))}：${s.trueEndingSeen ? escapeHtml(window.t('已解锁')) : escapeHtml(window.t('未解锁'))}</div>
    </div>`;
    html += `<div class="aff-dim-card"><div class="aff-dim-name">🧭 ${escapeHtml(window.t('角色线完成度'))}</div>`;
    s.routeStats.forEach(r=>{
      const label = routeNames[r.routeId] ? window.t(routeNames[r.routeId]) : r.routeId;
      html += `<div class="aff-dim-row">
        <div class="aff-dim-row-header"><div class="aff-dim-label">${escapeHtml(label)}</div><div class="aff-dim-value">${r.done}/${r.total} · ${r.rate}%</div></div>
        <div class="aff-dim-bar"><div class="aff-dim-bar-fill closeness" style="width:${Math.min(100,r.rate)}%"></div></div>
      </div>`;
    });
    html += `</div>`;
    content.innerHTML = html;
    const exportBtn = content.querySelector('#stats-export-csv');
    if(exportBtn) exportBtn.addEventListener('click', downloadEndingCsv);
    setupCompactCards(content, { selector: '.aff-dim-card' });
  }

  // ===== v0.0.15 约会 App =====
  // v0.9.173：从约会场景返回日期列表时把焦点还给刚打开的场景按钮；已完成则落回首个可用场景/返回键
  let dateReturnFocusId = null;
  function restoreDateFocus(){
    const id = dateReturnFocusId;
    dateReturnFocusId = null;
    if(!id) return;
    const buttons = document.querySelectorAll('#dates-content [data-date]');
    let target = null;
    for(const btn of buttons){
      if(btn.dataset.date === id){ target = btn; break; }
    }
    if(!target) target = buttons[0] || document.querySelector('#dates-app .back-btn');
    if(target){ try { target.focus(); } catch(_) {} }
  }
  function renderDates(){
    const content = $('dates-content');
    if(!content) return;
    const stats = engine.getDateStats();
    let html = '';
    stats.forEach(s => {
      const char = STORY.characters[s.charId];
      if(!char) return;
      const statusText = s.canDate ? (s.availableScenes.length > 0 ? window.t('可约会') : window.t('本周场景已体验完')) : window.t('冷却中') + ' · ' + s.remainingDays + window.t('天');
      const statusClass = s.canDate && s.availableScenes.length > 0 ? 'available' : 'cooldown';
      html += `<div class="date-char-card">
        <div class="date-char-header">
          <div class="date-char-avatar" style="background:${char.bg}">${avatarImg(char)}</div>
          <div class="date-char-info">
            <div class="date-char-name">${escapeHtml(window.t(char.name))}</div>
            <div class="date-char-status ${statusClass}">${statusText}</div>
            <div class="date-char-progress">${escapeHtml(window.t('已体验 {done}/{total}', {done: s.doneScenes, total: s.totalScenes}))}</div>
          </div>
        </div>
        <div class="date-scenes-list">`;
      const allScenes = (STORY.dateScenes && STORY.dateScenes[s.charId]) || [];
      allScenes.forEach(sc => {
        const isDone = !!engine.state.firedEvents[sc.id];
        const canPick = !isDone && s.canDate;
        const cls = isDone ? 'done' : (canPick ? '' : 'locked');
        // v0.6.6（P2-5）：未就绪时说明原因而非空白（此前只在角色级显示冷却，场景级一片空白）
        let statusHtml;
        if(isDone) statusHtml = '<span class="date-scene-status done">' + window.t('已体验') + '</span>';
        else if(canPick) statusHtml = '<span class="date-scene-status available">' + window.t('可约会') + '</span>';
        else if(!s.canDate) statusHtml = '<span class="date-scene-status locked">' + window.t('冷却中') + ' · ' + s.remainingDays + window.t('天') + '</span>';
        else statusHtml = '<span class="date-scene-status locked">' + window.t('本周已约过') + '</span>';
        // v0.9.173：可约会场景改原生按钮（键盘 Enter 可进入），已完成/冷却中仍为不可聚焦 div
        const sceneTag = canPick ? 'button' : 'div';
        const sceneAttrs = canPick ? ` type="button" data-date="${escapeHtml(sc.id)}"` : '';
        html += `<${sceneTag} class="date-scene-item ${cls}"${sceneAttrs}>
          <span class="date-scene-name">${escapeHtml(window.t(sc.name))}${statusHtml}</span>
          <span class="date-scene-desc">${escapeHtml(window.t(sc.desc))}</span>
        </${sceneTag}>`;
      });
      if(allScenes.length === 0){
        html += '<div class="date-scene-desc">暂无场景</div>';
      }
      html += `</div></div>`;
    });
    html += `<div class="watch-info" style="margin-top:6px;">
      💡 ${escapeHtml(window.t('每位男主每周（游戏内7天）可约会1次。完成约会会提升三轴好感，部分场景会解锁独家照片。'))}
    </div>`;
    content.innerHTML = html;
    updateDatesBadge();
  }

  // 约会模态：展示对话并允许完成
  let currentDateScene = null;
  function openDateScene(sceneId){
    let charId = null, scene = null;
    for(const cid in STORY.dateScenes || {}){
      const found = (STORY.dateScenes[cid]||[]).find(s=>s.id===sceneId);
      if(found){ charId = cid; scene = found; break; }
    }
    if(!scene || !charId) return;
    currentDateScene = {charId, sceneId, scene};
    dateReturnFocusId = sceneId;
    const char = STORY.characters[charId];
    const content = $('date-scene-content');
    let html = `<div class="date-scene-title">${tEsc(scene.name)}</div>
      <div class="date-scene-bg-char" style="background:${char.bg}">${avatarImg(char)}</div>
      <div class="date-dialogue-list">`;
    (scene.dialogue||[]).forEach(d => {
      const who = d.who === 'me' ? 'me' : 'him';
      html += `<div class="date-dialogue-item ${who}">${escapeHtml(d.text||'')}</div>`;
    });
    html += `</div>
      <div class="date-scene-actions">
        <button class="date-scene-btn secondary" data-action="close-date">先离开</button>
        <button class="date-scene-btn" data-action="finish-date" data-finish-date="${escapeHtml(sceneId)}">完成约会</button>
      </div>`;
    content.innerHTML = html;
    showScreen('dateScene');
    // v0.9.173：打开约会场景后焦点移入「先离开」按钮，键盘用户不会停在已隐藏的场景卡上
    const closeBtn = document.querySelector('#date-scene-screen [data-action="close-date"]');
    if(closeBtn) closeBtn.focus();
  }
  function closeDateScene(){
    // 玩家点"先离开"时取消约会，不消耗本周名额
    if(engine.cancelDate) engine.cancelDate();
    currentDateScene = null;
    showScreen('dates');
  }
  // v0.9.324：约会屏被其它全屏场景（如来电）顶掉时，必须同步取消这场未结算的约会。
  // 引擎的 _pendingDate 只在点「先离开」/「完成约会」/读档时清空；定时来电直接切屏，
  // 原实现留着 _pendingDate 又再也回不到约会屏，之后点任何约会都会提示「已有进行中的约会」。
  function cancelInterruptedDate(){
    if(engine.cancelDate) engine.cancelDate();
    currentDateScene = null;
  }
  function handleDateClick(sceneId){
    if(!sceneId) return;
    const res = engine.startDate(sceneId);
    if(!res.ok){
      toast(res.reason || '无法发起约会');
      return;
    }
    openDateScene(sceneId);
  }
  function handleFinishDate(sceneId){
    const ok = engine.finishDate(sceneId);
    if(!ok){
      toast('约会结算失败');
      return;
    }
    const scene = currentDateScene && currentDateScene.scene;
    currentDateScene = null;
    toast(scene ? t('完成「{scene}」', {scene: scene.name}) : '约会完成');
    renderDates();
    showScreen('dates');
  }
