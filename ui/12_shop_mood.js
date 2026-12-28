/* ===== 霓虹心事 · UI：礼物商城与心情状态 =====
 * 本文件由 app.js 拆分而来（v0.1.7），代码逐字搬移；原 IIFE 顶层作用域改为全局脚本共享。
 */

  // ===== v0.0.9 礼物商城 =====
  let shopCurrentTab = 'store';
  function renderShop(tab){
    shopCurrentTab = tab || shopCurrentTab;
    document.querySelectorAll('.shop-tab').forEach(t=>{
      t.classList.toggle('active', t.dataset.shopTab === shopCurrentTab);
    });
    $('shop-coins').textContent = '💰 ' + engine.state.coins;
    const content = $('shop-content');
    if(shopCurrentTab === 'store'){
      const items = Object.values(STORY.shop.items);
      content.innerHTML = items.map(item=>{
        // v0.9.278：标价与 canAfford 都取 engine.giftPrice()（今日实际价，含塔罗「好运」折扣），
        // 与 buyGift 的结算同源。修前这里用 item.price 原价：好运日金币落在原价与折后价之间时
        // 按钮显示「金币不足」且 disabled，玩家明明买得起却买不了；能买时又出现「标价 350、实扣 245」。
        const quote = engine.giftPrice(item.id) || { price: item.price, basePrice: item.price, discounted: false };
        const canAfford = engine.state.coins >= quote.price;
        const priceHtml = quote.discounted
          ? `<span class="shop-price-luck" title="${escapeHtml(window.t('好运价'))}">💰 ${quote.price}</span> <s class="shop-price-was">${quote.basePrice}</s>`
          : `💰 ${quote.price}`;
        return `<div class="shop-item">
          <div class="shop-item-icon">${item.icon}</div>
          <div class="shop-item-info">
            <div class="shop-item-name">${escapeHtml(window.t(item.name))} <span style="font-size:10px;color:var(--ink-mute)">·${window.t(item.cat)}</span></div>
            <div class="shop-item-desc">${escapeHtml(window.t(item.desc))}</div>
            <div class="shop-item-price" data-price="${quote.price}">${priceHtml}</div>
          </div>
          <button class="shop-buy-btn" data-buy="${item.id}" ${canAfford?'':'disabled'}>${canAfford?'购买':'金币不足'}</button>
        </div>`;
      }).join('');
    } else if(shopCurrentTab === 'inventory'){
      const inv = engine.state.inventory;
      if(inv.length === 0){
        content.innerHTML = '<div class="shop-empty">背包空空如也<br>去商店买点礼物送给他吧</div>';
      } else {
        // 按物品id分组
        const grouped = {};
        inv.forEach(g=>{ grouped[g.id] = (grouped[g.id]||0) + 1; });
        content.innerHTML = Object.entries(grouped).map(([itemId, count])=>{
          const item = STORY.shop.items[itemId];
          if(!item) return '';
          return `<div class="shop-item">
            <div class="shop-item-icon">${item.icon}</div>
            <div class="shop-item-info">
              <div class="shop-item-name">${tEsc(item.name)} ×${count}</div>
              <div class="shop-item-desc">${escapeHtml(window.t(item.desc))}</div>
            </div>
            <button class="shop-buy-btn" data-send-gift="${itemId}" style="background:var(--accent2)">送出</button>
          </div>`;
        }).join('');
      }
    } else if(shopCurrentTab === 'gifts'){
      const gifts = engine.state.gifts;
      if(gifts.length === 0){
        content.innerHTML = '<div class="shop-empty">还没送出过礼物</div>';
      } else {
        content.innerHTML = gifts.slice().reverse().map(g=>{
          const item = STORY.shop.items[g.itemId];
          const char = STORY.characters[g.to] || {};
          const multLabel = g.mult >= 2 ? '最爱 ⭐⭐' : (g.mult >= 1.5 ? '喜欢 ⭐' : (g.mult >= 1 ? '一般' : '不喜欢'));
          return `<div class="shop-item">
            <div class="shop-item-icon">${item?.icon || '🎁'}</div>
            <div class="shop-item-info">
              <div class="shop-item-name">${char.avatar||''} ${escapeHtml(window.t(char.name||g.to))} · ${escapeHtml(item?.name||'')}</div>
              <div class="shop-item-desc">第${g.day}天送出 · ${multLabel} · 好感 +${g.gain}</div>
            </div>
          </div>`;
        }).join('');
      }
    }
  }
  function handleBuyGift(itemId){
    const r = engine.buyGift(itemId);
    if(!r.ok){ toast(r.reason); return; }
    toast(t('已购买：{name}', {name: t(r.item.name)}));   // v0.9.12：商品名也走翻译
    renderShop(shopCurrentTab);
  }
  let giftSendItemId = null;
  let giftSendCharId = null;
  function openGiftSendModal(itemId){
    giftSendItemId = itemId;
    giftSendCharId = null;
    const item = STORY.shop.items[itemId];
    if(!item) return;
    const modal = document.createElement('div');
    modal.className = 'gift-send-modal';
    modal.id = 'gift-send-modal';
    modal.innerHTML = `<div class="gift-send-content">
      <div class="gift-send-title" id="gift-send-title">${window.t('把「{item}」送给谁？', {item: optTranslate(item.name)})}</div>
      <div class="gift-send-char">
        ${['shenyan','luci','jiangyu'].map(cid=>{
          const c = STORY.characters[cid];
          // v0.9.180：头像按钮补可访问名称与 aria-pressed（读屏可听出当前选中谁）
          return `<button type="button" class="gift-send-char-btn" data-gift-char="${cid}" aria-label="${escapeHtml(window.t(c.name))}" aria-pressed="false" style="background:${c.bg}" title="${escapeHtml(window.t(c.name))}">${avatarImg(c)}</button>`;
        }).join('')}
      </div>
      <div class="gift-pref-hint" id="gift-pref-hint" aria-live="polite">${escapeHtml(window.t('点击头像查看他对此礼物的喜好'))}</div>
      <div style="display:flex;gap:10px;justify-content:center;margin-top:10px;">
        <button type="button" data-action="cancel-gift" style="padding:8px 20px;min-height:44px;min-width:44px;background:rgba(255,255,255,0.08);color:var(--ink);border:none;border-radius:10px;font-size:13px;cursor:pointer;">${escapeHtml(window.t('取消'))}</button>
        <button type="button" data-action="confirm-gift" id="gift-confirm-btn" disabled style="padding:8px 20px;background:var(--accent);color:#fff;border:none;border-radius:10px;font-size:13px;cursor:pointer;opacity:0.4;">${escapeHtml(window.t('确认送出'))}</button>
      </div>
    </div>`;
    document.body.appendChild(modal);
    // 点击背景关闭
    modal.addEventListener('click', e=>{ if(e.target === modal) closeGiftSendModal(); });
    /* v0.9.180：赠礼弹窗此前无 dialog 语义、焦点留在背后的「送出」按钮、Tab 可穿到背景、Esc 关不掉。
     * 复用决策弹窗的模态控制器：role=dialog + aria-modal + aria-labelledby（标题）、背景 inert、
     * 焦点移入第一个头像按钮、Tab 圈定；关闭时撤销 inert 并把焦点还给打开前的按钮。 */
    openDecisionModal(modal, 'gift-send-title');
    modal.addEventListener('keydown', e=>{
      if(e.key === 'Escape'){ e.preventDefault(); e.stopPropagation(); closeGiftSendModal(); }
    });
  }
  function selectGiftChar(charId){
    giftSendCharId = charId;
    const modal = $('gift-send-modal');
    const charBtns = modal ? modal.querySelectorAll('.gift-send-char-btn') : document.querySelectorAll('.gift-send-char-btn');
    charBtns.forEach(b=>{
      const on = b.dataset.giftChar === charId;
      b.classList.toggle('selected', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    const prefs = STORY.shop.preferences[charId] || {};
    const mult = prefs[giftSendItemId];
    const hintEl = $('gift-pref-hint');
    const confirmBtn = $('gift-confirm-btn');
    // v0.9.180：提示文案显式走 window.t（不再只靠 DOM 变更自动翻译），英文切换时读屏名称立即一致
    const prefPrefix = escapeHtml(window.t('他对此礼物的喜好：'));
    if(!mult){
      hintEl.innerHTML = `${prefPrefix}<span class="star">${escapeHtml(window.t('一般（×1）'))}</span>`;
    } else if(mult >= 2){
      hintEl.innerHTML = `${prefPrefix}<span class="star">${escapeHtml(window.t('最爱（×2）⭐⭐'))}</span>`;
    } else if(mult >= 1.5){
      hintEl.innerHTML = `${prefPrefix}<span class="star">${escapeHtml(window.t('喜欢（×1.5）⭐'))}</span>`;
    } else if(mult >= 1){
      hintEl.innerHTML = `${prefPrefix}<span class="star">${escapeHtml(window.t('一般（×1）'))}</span>`;
    } else {
      hintEl.innerHTML = escapeHtml(window.t('他不太喜欢这类东西（×0.5）'));
    }
    if(confirmBtn){ confirmBtn.disabled = false; confirmBtn.style.opacity = '1'; }
  }
  function handleConfirmGift(){
    if(!giftSendItemId || !giftSendCharId){ toast('请选择赠送对象'); return; }
    const r = engine.giveGift(giftSendCharId, giftSendItemId);
    closeGiftSendModal();
    if(!r.ok){ toast(r.reason); return; }
    const charName = STORY.characters[giftSendCharId]?.name || '';
    toast(t('已送出 · {char} 好感 +{gain}', {char: window.t(charName), gain: r.gain}));
    renderShop(shopCurrentTab);
  }
  function closeGiftSendModal(){
    const m = $('gift-send-modal');
    // v0.9.180：必须走 closeDecisionModal 才能撤销背景 inert 并把焦点还给打开前的「送出」按钮
    if(m) closeDecisionModal(m);
    giftSendItemId = null;
    giftSendCharId = null;
  }
  engine.on('giftGiven', ({to, itemId, mult, gain, reaction})=>{
    const char = STORY.characters[to];
    // v0.9.275：点「收到礼物」回礼店（好感/礼物入口）。此前默认打开该角色的聊天，看起来像是角色发的
    if(char) showNotif(to, `收到礼物 · 好感 +${gain}`, ()=>{ if(window.openApp) window.openApp('shop'); });
  });

  // ===== v0.0.9 心情状态+内心独白 =====
  function renderMood(){
    const content = $('mood-content');
    // v0.9.173：重绘前记住当前焦点心情按钮，重绘后恢复，键盘选定后不丢焦点
    const activeEl = document.activeElement;
    const focusedMood = activeEl && content.contains(activeEl) && activeEl.closest('[data-mood-opt]')
      ? activeEl.closest('[data-mood-opt]').dataset.moodOpt : null;
    const cur = STORY.moods[engine.state.mood] || STORY.moods.calm;
    let html = `<div class="mood-current">
      <div class="mood-current-icon">${cur.icon}</div>
      <div class="mood-current-label">${escapeHtml(window.t(cur.label))}</div>
      <div class="mood-current-hint">"${escapeHtml(window.t(cur.hint))}"</div>
    </div>`;
    html += '<div class="mood-section-title">' + window.t('切换心情') + '</div>';
    html += '<div class="mood-grid">';
    Object.values(STORY.moods).forEach(m=>{
      // v0.9.173：心情选项改原生按钮并带 aria-pressed，键盘可选且读屏能感知选中态
      html += `<button type="button" class="mood-opt ${m.id===engine.state.mood?'selected':''}" data-mood-opt="${m.id}" aria-pressed="${m.id===engine.state.mood}">
        <span class="mood-opt-icon">${m.icon}</span>
        <span class="mood-opt-label">${escapeHtml(window.t(m.label))}</span>
      </button>`;
    });
    html += '</div>';
    // 内心独白
    html += '<div class="mood-diary-section">';
    html += '<div class="mood-section-title">' + window.t('内心独白') + '</div>';
    html += `<textarea class="mood-diary-input" id="mood-diary-text" maxlength="500" enterkeyhint="enter" placeholder="${escapeHtml(window.t('今天发生了什么？把心里的话写下来…'))}"></textarea>`;
    html += '<button class="mood-diary-submit" data-action="submit-diary">' + window.t('记下这一刻') + '</button>';
    // 历史日记
    if(engine.state.diary.length > 0){
      html += '<div class="mood-diary-list">';
      engine.state.diary.slice().reverse().slice(0, 5).forEach(d=>{
        const m = STORY.moods[d.mood] || {icon:'·'};
        html += `<div class="mood-diary-item">
          <div class="mood-diary-item-text">${m.icon} ${tEsc(d.text)}</div>
          <div class="mood-diary-item-meta">第${d.day}天 ${d.time}</div>
        </div>`;
      });
      html += '</div>';
    }
    html += '</div>';
    content.innerHTML = html;
    if(focusedMood){
      for(const btn of content.querySelectorAll('[data-mood-opt]')){
        if(btn.dataset.moodOpt === focusedMood){ try { btn.focus(); } catch(_) {} break; }
      }
    }
  }
  function handleDiarySubmit(){
    const field = $('mood-diary-text');
    if(!field) return;
    const text = field.value.trim();
    if(!text){ toast('先写点什么吧'); return; }
    engine.addDiary(text);
    toast('已记下');
    renderMood();
  }
  engine.on('moodChanged', ({mood, moodInfo})=>{
    toast(t('心情：{mood}', {mood: t(moodInfo.label)}));   // v0.9.12：心情名也走翻译
  });
