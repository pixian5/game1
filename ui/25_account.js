/* ===== 霓虹心事 · 账号与云存档界面（设置 App 内嵌）=====
 * 设计原则：
 * 1) 账号是可选增强——服务不可用时游戏照常离线玩，只在设置里提示；
 * 2) 所有网络错误都落到「本地存档不受影响」的提示上，绝不阻断剧情；
 * 3) 云存档整包上传 4 个槽位，revision 冲突时给用户「云端覆盖本机 / 本机覆盖云端」两个明确选择；
 * 4) 文案全部走 t()，中英双语；敏感操作（恢复/注销）都要二次确认。
 */
(function(){
  'use strict';

  const rootMeta = document.querySelector('meta[name="neon-account-api"]');
  const API_PREFIX = rootMeta && rootMeta.content ? String(rootMeta.content).replace(/\/+$/, '') : '';
  const META_KEY = username => `neon_cloud_meta:${username}`;
  const AUTOSYNC_KEY = 'neon_account_autosync';
  // v0.9.117：失败态按用户名存本地，刷新/关页后角标仍然在（否则重开游戏就“假装没事”了）
  const SYNCFAIL_KEY = username => `neon_sync_fail:${username}`;
  const SYNCFAIL_TTL_MS = 7 * 24 * 3600 * 1000;   // 超过 7 天的旧失败不再提示
  // v0.9.119：云端冲突（revision 不一致）同样要跨刷新保留，否则重开页面就以为没事了，
  // 自动同步还会拿着旧的 baseRevision 反复撞冲突、反复弹 toast。
  const SYNCCONFLICT_KEY = username => `neon_sync_conflict:${username}`;
  const SYNCCONFLICT_TTL_MS = 7 * 24 * 3600 * 1000;

  const state = {
    root: null,
    ready: false,
    health: 'unknown',       // unknown | ok | static | down
    me: null,                // /api/auth/me 的 user
    session: null,
    cloud: null,             // 云端存档元信息 {revision, updatedAt, ...}
    localMeta: null,         // 本机记录的同步锚点 {revision, updatedAt, saveTime, syncedAt}
    sessions: [],
    view: 'login',           // login | register | recover | registered | account
    message: null,           // {type:'error'|'ok', text}
    recoveryCode: null,
    conflict: null,          // {serverRevision, serverUpdatedAt}
    confirmDownload: false,
    busy: false,
    autoSync: false,
    booted: 0,
    authRev: 0,             // 登录态变更计数：防止启动探测的迟到响应覆盖用户刚完成的登录/注册
    autoTimer: null,
    autoPaused: false,
    // v0.9.116：自动同步失败不再静默——记下失败原因/次数/下次重试时间，设置图标挂角标
    syncFail: null,         // { code, at, tries, nextAt }
    syncRetryTimer: null,
    // v0.9.119：冲突提示只弹一次；冲突期间自动同步保持暂停，等玩家选边
    conflictToastShown: false,
    conflictDismissed: false,
    // v0.9.120：冲突页要能看清「本机 vs 云端 4 个槽」差在哪，别再让玩家盲选覆盖方向
    conflictCloud: null,        // 冲突期间读到的云端 saves（只读，不落盘）
    conflictCloudTried: false,
    conflictCloudLoading: false,
    conflictCloudError: false,
    // v0.9.120：同一时刻只允许一个上传在飞。并发 PUT 会让“后到的旧结果”盖掉新状态：
    // 例如自动上传成功晚于一次失败，就会把刚亮起的失败块清掉，玩家看到的和云端实际不一致。
    uploading: false,
    pendingUpload: null,
    // v0.9.121：逐槽恢复——玩家只把云端某一槽写回本机，其余槽不动
    restoreSlotConfirm: null,   // 正在二次确认的槽位
    restoredSlots: {}           // 本次冲突里已恢复的槽，界面给「已恢复」徽章
  };

  // v0.9.116：自动同步失败后的重试梯度（1 分钟 → 3 分钟 → 10 分钟封顶）
  // 观感上先快速补一次（多半是瞬时断网），连续失败再拉长间隔，避免冷却/离线时打满请求。
  const SYNC_RETRY_STEPS_MS = [60 * 1000, 180 * 1000, 600 * 1000];

  function syncRetryDelayMs(tries){
    // 测试可在页面上覆写 window.NEON_SYNC_RETRY_STEPS_MS = [800] 把梯度缩到毫秒级
    const override = typeof window !== 'undefined' ? window.NEON_SYNC_RETRY_STEPS_MS : null;
    const steps = Array.isArray(override) && override.length ? override : SYNC_RETRY_STEPS_MS;
    const n = Math.max(1, Number(tries) || 1);
    return steps[Math.min(n - 1, steps.length - 1)];
  }

  const ERR_TEXT = {
    invalid_username: '用户名需为 3-20 位字母、数字或下划线，且不能纯数字',
    invalid_nickname: '昵称最多 24 个字符',
    weak_password: '密码需 8-72 位，且同时包含字母和数字',
    username_taken: '这个用户名已被占用',
    invalid_credentials: '用户名或密码错误',
    locked_out: '失败次数过多，请 15 分钟后再试',
    rate_limited: '操作太频繁，请稍后再试',
    invalid_recovery: '用户名或找回码不正确',
    unauthenticated: '登录已过期，请重新登录',
    save_conflict: '云端存档已被其它设备更新',
    saves_too_large: '存档超过 1.5MB 上限，无法上传',
    invalid_saves: '存档格式异常，无法上传',
    save_corrupted: '云端存档损坏，请联系管理员',
    csrf_blocked: '请求被安全策略拦截，请刷新页面重试',
    json_required: '请求格式错误',
    internal_error: '服务器开小差了，请稍后再试',
    network: '账号服务连接失败，本地存档不受影响'
  };

  function apiBase(){
    if(location.protocol === 'file:') return null;
    return API_PREFIX;
  }

  function errText(code){
    return t(ERR_TEXT[code] || ERR_TEXT.network);
  }

  async function request(path, {method = 'GET', body = null, timeout = 15000} = {}){
    const base = apiBase();
    if(base == null) throw Object.assign(new Error('offline'), { code: 'network' });
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), timeout) : null;
    const headers = { 'Accept': 'application/json', 'X-Requested-With': 'neon-account' };
    if(body != null) headers['Content-Type'] = 'application/json';
    let res;
    try {
      res = await fetch(base + path, {
        method, headers, credentials: 'same-origin',
        body: body == null ? undefined : JSON.stringify(body),
        signal: ctrl ? ctrl.signal : undefined
      });
    } catch(e){
      throw Object.assign(new Error('network'), { code: 'network' });
    } finally {
      if(timer) clearTimeout(timer);
    }
    let data = null;
    try { data = await res.json(); } catch(_) {}
    if(!res.ok){
      const err = new Error((data && data.error && data.error.code) || `http_${res.status}`);
      err.code = (data && data.error && data.error.code) || `http_${res.status}`;
      err.status = res.status;
      err.data = data && data.error && data.error.data;
      throw err;
    }
    return data;
  }

  function fmtTime(iso){
    if(!iso) return '—';
    const d = new Date(iso);
    if(Number.isNaN(d.getTime())) return '—';
    const pad = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function localSaveInfo(){
    try {
      const slots = engine.listSaveSlots ? engine.listSaveSlots() : [];
      const filled = slots.filter(s => !s.empty);
      const latest = filled.slice().sort((a, b) => String(b.time || '').localeCompare(String(a.time || '')))[0];
      return { count: filled.length, latestTime: latest ? latest.time : null };
    } catch(_){
      return { count: 0, latestTime: null };
    }
  }

  /* v0.9.120：冲突页「本机 vs 云端 4 槽对比」。
   * 只读展示：把两边 4 个槽的内容指纹比一遍，告诉玩家哪几个槽不一样、各自是什么进度，
   * 免得玩家在「云端覆盖本机 / 本机覆盖云端」之间盲选。指纹只在内存里算，不上传也不落盘。 */
  const CONFLICT_SLOTS = ['auto', 'slot1', 'slot2', 'slot3'];

  function slotTitle(slot, data){
    if(slot === 'auto') return t('自动存档');
    if(data && data.auto){
      const idx = CONFLICT_SLOTS.indexOf(slot) - 1;
      if(idx >= 0) return t('自动存档 {n}', { n: idx + 1 });
    }
    if(slot === 'slot1') return t('手动槽位 1');
    if(slot === 'slot2') return t('手动槽位 2');
    if(slot === 'slot3') return t('手动槽位 3');
    return slot;
  }

  // FNV-1a + 长度：只用于判同，碰撞概率足够低；不用于校验或安全。
  // v0.9.121：比对前先把云端槽按「恢复后会写进本机的样子」规范化一次——
  // 否则云端原始 state 缺默认字段，恢复成功也会被误判成「不同」。
  function saveFingerprint(item, slot){
    if(!item || !item.state) return '';
    let src = item.state;
    try {
      if(slot && engine._normalizeSaveData){
        const norm = engine._normalizeSaveData({ ...item, slot }, slot);
        if(norm && norm.state) src = norm.state;
      }
    } catch(_) {}
    let text = '';
    try { text = JSON.stringify(src); } catch(_){ return ''; }
    let h = 0x811c9dc5;
    for(let i = 0; i < text.length; i++){ h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193); }
    return `${(h >>> 0).toString(16)}:${text.length}`;
  }

  function saveMetaLine(item){
    if(!item) return '';
    const sm = item.summary || {};
    const day = Number.isFinite(Number(sm.day)) ? t('第 {day} 天', { day: sm.day }) : '';
    const clock = sm.clock ? String(sm.clock) : '';
    const route = sm.routeLabel ? t(sm.routeLabel) : '';
    const when = item.time ? fmtTime(item.time) : '';
    return [day, clock, route, when].filter(Boolean).join(' · ');
  }

  function localSavesMap(){
    try { return (engine.getAllSaves && engine.getAllSaves()) || {}; } catch(_){ return {}; }
  }

  function countFilled(all){
    return Object.keys(all || {}).filter(k => all[k] && all[k].state).length;
  }

  function renderConflictCompare(){
    if(!state.conflict) return '';
    if(state.conflictCloud == null){
      if(!state.conflictCloudTried) scheduleConflictCloud();
      const text = state.conflictCloudError ? t('暂时读不到云端槽位，可点「刷新云端状态」再试') : t('正在对比本机与云端存档…');
      return `<div class="acct-diff"><div class="acct-diff-empty">${text}</div></div>`;
    }
    const localAll = localSavesMap();
    const cloudAll = state.conflictCloud || {};
    let diff = 0;
    const rows = CONFLICT_SLOTS.map(slot => {
      const l = localAll[slot], c = cloudAll[slot];
      const hasL = !!(l && l.state), hasC = !!(c && c.state);
      if(!hasL && !hasC) return '';
      let mode = 'same';
      if(hasL && hasC) mode = (saveFingerprint(l, slot) === saveFingerprint(c, slot)) ? 'same' : 'diff';
      else if(hasL) mode = 'local';
      else mode = 'cloud';
      const restored = !!state.restoredSlots[slot];
      // 已恢复的槽内容已经一样，但本次冲突内保留一行「已恢复」，让玩家看到刚才动了哪个槽
      if(mode === 'same' && !restored) return '';
      if(mode !== 'same') diff += 1;
      const badge = restored ? t('已恢复')
        : (mode === 'diff' ? t('不同') : (mode === 'local' ? t('仅本机') : t('仅云端')));
      const rowState = restored ? 'restored' : mode;
      const confirming = state.restoreSlotConfirm === slot;
      const action = confirming
        ? `<div class="acct-diff-confirm">
            <span>${t('用云端这个槽覆盖本机？其它槽不动')}</span>
            <div class="acct-actions">
              <button class="save-btn danger" data-acct-action="restore-slot-confirm" data-slot="${slot}">${t('确认覆盖此槽')}</button>
              <button class="save-btn" data-acct-action="restore-slot-cancel">${t('取消')}</button>
            </div>
          </div>`
        : (hasC && !restored
          ? `<div class="acct-actions"><button class="save-btn" data-acct-action="restore-slot" data-slot="${slot}">${t('恢复此槽')}</button></div>`
          : '');
      return `<div class="acct-diff-row" data-slot="${slot}" data-state="${rowState}">
        <div class="acct-diff-slot"><span>${escapeHtml(slotTitle(slot, hasL ? l : c))}</span><em>${badge}</em></div>
        <div class="acct-diff-side"><b>${t('本机')}</b><span>${hasL ? escapeHtml(saveMetaLine(l)) : '—'}</span></div>
        <div class="acct-diff-side"><b>${t('云端')}</b><span>${hasC ? escapeHtml(saveMetaLine(c)) : '—'}</span></div>
        ${action}
      </div>`;
    }).filter(Boolean);
    const head = diff
      ? t('本机 {a} 槽 · 云端 {b} 槽，{n} 个槽位不同', { a: countFilled(localAll), b: countFilled(cloudAll), n: diff })
      : t('4 个槽位内容一致，只是云端版本号更新了');
    return `<div class="acct-diff">
      <div class="acct-diff-title">${t('槽位对比')}</div>
      <div class="acct-diff-head">${head}</div>
      ${rows.join('')}
    </div>`;
  }

  function scheduleConflictCloud(){
    if(state.conflictCloudTried) return;
    state.conflictCloudTried = true;
    setTimeout(() => { loadConflictCloud(); }, 0);
  }

  async function loadConflictCloud(){
    if(!state.me || !state.conflict || state.conflictCloudLoading) return;
    state.conflictCloudLoading = true;
    try {
      // 只读：GET 不推进 revision，也不会覆盖任何一边
      const data = await request('/api/saves', { timeout: 10000 });
      if(!state.conflict) return;
      state.conflictCloud = (data && data.saves) || {};
      state.conflictCloudError = false;
    } catch(_){
      state.conflictCloud = null;
      state.conflictCloudError = true;
    } finally {
      state.conflictCloudLoading = false;
      if(state.root && state.root.isConnected) render();
    }
  }

  function resetConflictCompare(){
    state.conflictCloud = null;
    state.conflictCloudTried = false;
    state.conflictCloudError = false;
    state.restoreSlotConfirm = null;
    state.restoredSlots = {};   // v0.9.121：换了冲突对象，旧的「已恢复」标记不能留
  }

  function loadLocalMeta(){
    const u = state.me && state.me.username;
    if(!u) return null;
    try {
      const raw = localStorage.getItem(META_KEY(u));
      return raw ? JSON.parse(raw) : null;
    } catch(_){ return null; }
  }

  function saveLocalMeta(meta){
    const u = state.me && state.me.username;
    if(!u) return;
    state.localMeta = meta;
    try { localStorage.setItem(META_KEY(u), JSON.stringify(meta)); } catch(_) {}
  }

  function autoSyncEnabled(){
    try { return localStorage.getItem(AUTOSYNC_KEY) === '1'; } catch(_){ return false; }
  }

  function setMessage(text, type = 'error'){
    state.message = text ? { type, text } : null;
    const box = state.root && state.root.querySelector('.acct-message');
    if(box){
      box.className = 'acct-message' + (text ? ` ${type}` : '');
      box.textContent = text || '';
      box.hidden = !text;
    }
    if(text && type === 'ok') toast(text);
  }

  function setBusy(busy){
    state.busy = busy;
    if(!state.root) return;
    state.root.querySelectorAll('button[data-acct-action], button[type="submit"]').forEach(btn => {
      btn.disabled = busy;
      if(busy && btn.tagName === 'BUTTON') btn.dataset.wasDisabled = '1';
    });
  }

  function userInitial(name){
    const s = String(name || '?').trim();
    return escapeHtml([...s][0] || '?');
  }

  /* ---------- v0.9.116：自动同步失败的可见化 ----------
   * 背景：自动同步失败原来只在设置页里 setMessage 一行，用户不开设置就完全看不到，
   * 会误以为云存档是好的（换设备才发现丢了）。现在三处兜底：
   * 1) 设置图标挂 “!” 角标；2) 首次失败 toast 一次（连续失败不重复刷屏）；
   * 3) 设置页云存档区显示失败原因、时间、已尝试次数和下次重试时间，并给「立即重试」。
   */
  // v0.9.119：角标改为「按当前状态重算」——失败和冲突都要亮，先清一个不能把另一个盖掉
  function refreshSyncBadge(){
    const badge = document.getElementById('badge-settings');
    if(!badge) return;
    const on = !!(state.me && (state.syncFail || state.conflict));
    badge.hidden = !on;
    if(on) badge.textContent = '!';
  }
  function setSyncBadge(){ refreshSyncBadge(); }

  // v0.9.118：把「云存档是否在失败」广播给其它界面（消息列表顶部的提示条靠它同步）
  // v0.9.119：冲突也算异常态，一起广播，否则消息页的提示条不知道该换成“去处理”
  function emitSyncState(){
    try {
      window.dispatchEvent(new CustomEvent('neonsyncstate', {
        detail: {
          failing: !!state.syncFail,
          code: state.syncFail ? state.syncFail.code : null,
          conflict: !!state.conflict,
          conflictRevision: state.conflict ? state.conflict.serverRevision : null
        }
      }));
    } catch(_) {}
  }

  function clearSyncFailure(username){
    const had = !!state.syncFail;
    if(state.syncRetryTimer){ clearTimeout(state.syncRetryTimer); state.syncRetryTimer = null; }
    state.syncFail = null;
    removeStoredSyncFailure(username);
    setSyncBadge(false);
    if(had && state.root && state.root.isConnected) render();
    if(had) emitSyncState();
    return had;
  }

  /* v0.9.117：失败态持久化。
   * 只存原因/时间/次数，不存存档内容；按用户名分开，换账号不串。
   * 恢复时机：启动或登录后拿到 me，紧接着重新上传一次——玩家关掉页面这段时间
   * 云存档可能一直是旧的，重开就应该立刻补传，而不是等 6 秒或上一轮的定时器。
   */
  function syncFailureUser(username){
    const u = username || (state.me && state.me.username);
    return u || null;
  }

  function removeStoredSyncFailure(username){
    const u = syncFailureUser(username);
    if(!u) return;
    try { localStorage.removeItem(SYNCFAIL_KEY(u)); } catch(_) {}
  }

  function persistSyncFailure(){
    const u = syncFailureUser();
    if(!u) return;
    if(!state.syncFail){ removeStoredSyncFailure(u); return; }
    try {
      localStorage.setItem(SYNCFAIL_KEY(u), JSON.stringify({
        code: state.syncFail.code, at: state.syncFail.at, tries: state.syncFail.tries
      }));
    } catch(_) {}
  }

  function restoreSyncFailure(){
    const u = syncFailureUser();
    if(!u) return null;
    let rec = null;
    try { const raw = localStorage.getItem(SYNCFAIL_KEY(u)); rec = raw ? JSON.parse(raw) : null; } catch(_){ rec = null; }
    if(!rec || !rec.code){ return null; }
    const at = Number(rec.at) || 0;
    if(!at || Date.now() - at > SYNCFAIL_TTL_MS){ removeStoredSyncFailure(u); return null; }
    // 自动同步已关时不留失败态：那是用户主动停的，不是故障
    if(!state.autoSync){ removeStoredSyncFailure(u); return null; }
    const tries = Math.max(1, Number(rec.tries) || 1);
    state.syncFail = { code: rec.code, at, tries, nextAt: Date.now() + syncRetryDelayMs(tries) };
    setSyncBadge(true);
    emitSyncState();
    return state.syncFail;
  }

  /* v0.9.119：冲突态持久化。
   * 只存云端 revision / 更新时间 / 发现时间，不存存档内容，按用户名分键。
   * 冲突期间必须暂停自动同步：继续拿旧 baseRevision 上传只会再撞一次，
   * 玩家看到的就是「每 30 秒一个冲突 toast」，而云端永远停在旧版本。
   */
  function syncConflictUser(username){
    const u = username || (state.me && state.me.username);
    return u || null;
  }

  function removeStoredSyncConflict(username){
    const u = syncConflictUser(username);
    if(!u) return;
    try { localStorage.removeItem(SYNCCONFLICT_KEY(u)); } catch(_) {}
  }

  function persistSyncConflict(){
    const u = syncConflictUser();
    if(!u) return;
    if(!state.conflict){ removeStoredSyncConflict(u); return; }
    try {
      localStorage.setItem(SYNCCONFLICT_KEY(u), JSON.stringify({
        serverRevision: state.conflict.serverRevision || 0,
        serverUpdatedAt: state.conflict.serverUpdatedAt || null,
        at: state.conflict.at || Date.now(),
        dismissed: !!state.conflictDismissed
      }));
    } catch(_) {}
  }

  function restoreSyncConflict(){
    const u = syncConflictUser();
    if(!u) return null;
    let rec = null;
    try { const raw = localStorage.getItem(SYNCCONFLICT_KEY(u)); rec = raw ? JSON.parse(raw) : null; } catch(_){ rec = null; }
    if(!rec) return null;
    const at = Number(rec.at) || 0;
    if(!at || Date.now() - at > SYNCCONFLICT_TTL_MS){ removeStoredSyncConflict(u); return null; }
    // 自动同步已经关掉、也从没手动处理过，就没必要一直挂着这条冲突
    if(!state.autoSync && !rec.dismissed){ removeStoredSyncConflict(u); return null; }
    state.conflict = {
      serverRevision: rec.serverRevision || '?',
      serverUpdatedAt: rec.serverUpdatedAt || null,
      at
    };
    state.conflictDismissed = !!rec.dismissed;
    state.autoPaused = true;
    resetConflictCompare();           // v0.9.120：重开页面也重新对比一次
    refreshSyncBadge();
    emitSyncState();
    return state.conflict;
  }

  function noteConflict(data, options = {}){
    const isAuto = !!options.auto;
    const had = !!state.conflict;
    state.conflict = {
      serverRevision: (data && data.serverRevision) || '?',
      serverUpdatedAt: (data && data.serverUpdatedAt) || null,
      at: Date.now()
    };
    state.conflictDismissed = false;
    state.autoPaused = true;          // 冲突未决，停止自动上传
    resetConflictCompare();           // v0.9.120：换了一次冲突就重新读云端槽位
    state.syncFail = null;            // 冲突不是网络故障，别两个提示同时挂
    removeStoredSyncFailure();
    persistSyncConflict();
    refreshSyncBadge();
    if(isAuto && !had && !state.conflictToastShown && typeof toast === 'function'){
      state.conflictToastShown = true;
      toast(t('云端存档已被其它设备更新，请到设置里选择保留哪一份'));
    }
    if(state.root && state.root.isConnected) render();
    emitSyncState();
  }

  function clearSyncConflict(username){
    const had = !!state.conflict;
    state.conflict = null;
    state.conflictDismissed = false;
    resetConflictCompare();
    removeStoredSyncConflict(username);
    refreshSyncBadge();
    if(had && state.root && state.root.isConnected) render();
    if(had) emitSyncState();
    return had;
  }

  function scheduleSyncRetry(){
    if(state.syncFail && state.syncFail.tries < 1) return;
    if(state.syncRetryTimer) clearTimeout(state.syncRetryTimer);
    state.syncRetryTimer = setTimeout(() => {
      state.syncRetryTimer = null;
      if(!state.me || !state.autoSync || state.autoPaused) return;
      doUpload(false, { auto: true });
    }, syncRetryDelayMs(state.syncFail && state.syncFail.tries));
  }

  function noteSyncFailure(code){
    const prevTries = state.syncFail ? Number(state.syncFail.tries || 0) : 0;
    const tries = prevTries + 1;
    state.syncFail = { code: code || 'network', at: Date.now(), tries };
    state.syncFail.nextAt = Date.now() + syncRetryDelayMs(tries);
    persistSyncFailure();
    setSyncBadge(true);
    // 只在本轮第一次失败时提示，避免冷却/离线时每 30 秒弹一次
    if(tries === 1 && typeof toast === 'function'){
      toast(t('云存档同步失败：{reason}；本机存档安全，稍后自动重试').replace('{reason}', errText(state.syncFail.code)));
    }
    if(state.root && state.root.isConnected) render();
    emitSyncState();
    scheduleSyncRetry();
  }

  function shortUa(ua){
    const s = String(ua || '');
    const browser = /Edg\//.test(s) ? 'Edge' : /Firefox\//.test(s) ? 'Firefox' : /Chrome\//.test(s) ? 'Chrome' : /Safari\//.test(s) ? 'Safari' : (s ? 'Browser' : '—');
    const os = /iPhone|iPad/.test(s) ? 'iOS' : /Android/.test(s) ? 'Android' : /Mac OS X/.test(s) ? 'macOS' : /Windows/.test(s) ? 'Windows' : /Linux/.test(s) ? 'Linux' : '';
    return os ? `${browser} · ${os}` : browser;
  }

  /* ---------- 渲染 ---------- */
  // v0.9.64：/api/health 的 service 决定账号能力。
  // neon-account=完整；neon-static=纯静态，只禁用账号入口，不把 200 误判成“服务在线”。
  function classifyHealth(data){
    const service = data && data.service;
    if(service === 'neon-static' || (data && data.mode === 'static')) return 'static';
    if(service === 'neon-account') return 'full';
    return 'unknown';
  }

  function render(){
    if(!state.root) return;
    const box = state.root;
    if(state.health === 'unknown'){
      box.innerHTML = `<div class="set-group acct-card"><div class="set-title">${t('账号与云存档')}</div>
        <div class="set-note">${t('正在连接账号服务…')}</div></div>`;
      return;
    }
    if(state.health === 'static'){
      // 纯静态部署：/api/health 是 200，但没有账号 API。必须显示禁用态，
      // 不能落入下面的“登录/注册”分支，否则用户会以为可以登录。
      box.innerHTML = `<div class="set-group acct-card">
        <div class="set-title">${t('账号与云存档')}</div>
        <div class="acct-note">${t('当前为纯静态部署，账号与云存档未启用；本地存档不受影响。')}</div>
        <div class="acct-actions"><button class="save-btn" type="button" disabled aria-disabled="true" data-acct-static="1">${t('账号服务未启用')}</button></div>
      </div>`;
      return;
    }
    if(state.health === 'down'){
      box.innerHTML = `<div class="set-group acct-card">
        <div class="set-title">${t('账号与云存档')}</div>
        <div class="acct-note">${t('账号服务暂时不可用，本地存档不受影响；稍后会自动重试。')}</div>
        <div class="acct-actions"><button class="save-btn" data-acct-action="retry-health">${t('重新连接')}</button></div>
      </div>`;
      return;
    }
    // 注册成功先展示一次性找回码，即使此时已登录也要先让用户保存
    if((state.view === 'registered' && state.recoveryCode) || !state.me){
      box.innerHTML = renderGuest();
      return;
    }
    box.innerHTML = renderAccount();
  }

  function renderGuest(){
    if(state.view === 'registered' && state.recoveryCode){
      return `<div class="set-group acct-card">
        <div class="set-title">${t('账号与云存档')}</div>
        <div class="acct-note">${t('账号已创建。下面是你的找回码，只显示这一次，请抄写或截图保存。')}</div>
        <div class="acct-recovery-code" id="acct-recovery-code">${escapeHtml(state.recoveryCode)}</div>
        <div class="acct-actions">
          <button class="save-btn primary" data-acct-action="copy-recovery">${t('复制找回码')}</button>
          <button class="save-btn" data-acct-action="finish-register">${t('我已保存，进入账号')}</button>
        </div>
        <div class="acct-note">${t('忘记密码时，凭用户名 + 找回码即可重置；找回码也可在账号内重新生成。')}</div>
        <div class="acct-message" hidden></div>
      </div>`;
    }
    if(state.view === 'recover'){
      return `<div class="set-group acct-card">
        <div class="set-title">${t('账号与云存档')}</div>
        <form data-acct-form="recover" class="acct-form" autocomplete="off">
          <label>${t('用户名')}<input name="username" maxlength="20" required autocomplete="username"></label>
          <label>${t('找回码')}<input name="recoveryCode" maxlength="20" placeholder="XXXX-XXXX-XXXX" required></label>
          <label>${t('新密码')}<input name="newPassword" type="password" minlength="8" maxlength="72" required autocomplete="new-password"></label>
          <label>${t('确认新密码')}<input name="confirm" type="password" minlength="8" maxlength="72" required autocomplete="new-password"></label>
          <button class="save-btn primary" type="submit">${t('用找回码重置密码')}</button>
          <button class="acct-link" type="button" data-acct-action="back-login">${t('返回登录')}</button>
        </form>
        <div class="acct-note">${t('重置成功后所有设备会被退出，需要重新登录。')}</div>
        <div class="acct-message" hidden></div>
      </div>`;
    }
    const isRegister = state.view === 'register';
    return `<div class="set-group acct-card">
      <div class="set-title">${t('账号与云存档')}</div>
      <div class="acct-note">${t('登录后可在不同设备同步 4 个存档槽；不登录也能正常游玩，进度只保存在本机。')}</div>
      <div class="acct-tabs">
        <button type="button" class="acct-tab ${isRegister ? '' : 'active'}" data-acct-action="tab-login">${t('登录')}</button>
        <button type="button" class="acct-tab ${isRegister ? 'active' : ''}" data-acct-action="tab-register">${t('注册')}</button>
      </div>
      ${isRegister ? `
      <form data-acct-form="register" class="acct-form" autocomplete="off">
        <label>${t('用户名')}<input name="username" maxlength="20" required autocomplete="username" placeholder="${t('3-20 位字母、数字或下划线')}"></label>
        <label>${t('昵称（可选）')}<input name="nickname" maxlength="24" autocomplete="nickname"></label>
        <label>${t('密码')}<input name="password" type="password" minlength="8" maxlength="72" required autocomplete="new-password" placeholder="${t('至少 8 位，含字母和数字')}"></label>
        <label>${t('确认密码')}<input name="confirm" type="password" minlength="8" maxlength="72" required autocomplete="new-password"></label>
        <button class="save-btn primary" type="submit">${t('创建账号')}</button>
      </form>` : `
      <form data-acct-form="login" class="acct-form" autocomplete="off">
        <label>${t('用户名')}<input name="username" maxlength="20" required autocomplete="username"></label>
        <label>${t('密码')}<input name="password" type="password" maxlength="72" required autocomplete="current-password"></label>
        <button class="save-btn primary" type="submit">${t('登录')}</button>
      </form>`}
      <button class="acct-link" type="button" data-acct-action="tab-recover">${t('忘记密码？用找回码重置')}</button>
      <div class="acct-message" hidden></div>
    </div>`;
  }

  function renderAccount(){
    const u = state.me;
    const local = localSaveInfo();
    const localMeta = state.localMeta;
    const cloudRev = state.cloud && state.cloud.revision ? state.cloud.revision : 0;
    const cloudTime = state.cloud && state.cloud.updatedAt ? fmtTime(state.cloud.updatedAt) : t('尚无云端存档');
    const lastSync = localMeta && localMeta.syncedAt ? fmtTime(localMeta.syncedAt) : t('尚未同步');
    const conflict = state.conflict;
    const confirmDownload = state.confirmDownload;
    const canSync = apiBase() != null;
    return `<div class="set-group acct-card">
      <div class="acct-head">
        <div class="acct-avatar">${userInitial(u.nickname || u.username)}</div>
        <div class="acct-id">
          <div class="acct-name">${escapeHtml(u.nickname || u.username)}</div>
          <div class="acct-sub">@${escapeHtml(u.username)} · <span>${t('注册于')}</span> ${escapeHtml(fmtTime(u.createdAt))}</div>
        </div>
        <span class="acct-pill">${t('已登录')}</span>
      </div>

      <div class="acct-block">
        <div class="acct-block-title">${t('云存档')}</div>
        <div class="acct-kv"><span>${t('云端版本')}</span><b>${cloudRev ? `rev ${cloudRev}` : '—'}</b></div>
        <div class="acct-kv"><span>${t('云端更新时间')}</span><b>${escapeHtml(cloudTime)}</b></div>
        <div class="acct-kv"><span>${t('本机存档')}</span><b>${local.count ? `${local.count} / 4 · ${escapeHtml(fmtTime(local.latestTime))}` : t('还没有存档')}</b></div>
        <div class="acct-kv"><span>${t('上次同步')}</span><b>${escapeHtml(lastSync)}</b></div>

        ${state.syncFail ? `<div class="acct-sync-fail" id="acct-sync-fail">
          <div class="acct-sync-fail-title">${state.syncFail.tries > 1 ? t('自动同步失败 · 已尝试 {n} 次').replace('{n}', String(state.syncFail.tries)) : t('自动同步失败')}</div>
          <div class="acct-sync-fail-line">${t('原因：{reason}').replace('{reason}', escapeHtml(errText(state.syncFail.code)))}</div>
          <div class="acct-sync-fail-line">${t('本机存档安全；约 {time} 自动重试。').replace('{time}', escapeHtml(fmtTime(new Date(state.syncFail.nextAt || Date.now()).toISOString())))}</div>
          <div class="acct-actions"><button class="save-btn" data-acct-action="sync-retry">${t('立即重试')}</button></div>
        </div>` : ''}

        ${conflict ? `<div class="acct-conflict">
          <div>${t('云端存档已被其它设备更新（rev {rev} · {time}）。请选择保留哪一份：') .replace('{rev}', String(conflict.serverRevision || '?')) .replace('{time}', escapeHtml(fmtTime(conflict.serverUpdatedAt)))}</div>
          ${state.conflictDismissed ? `<div class="acct-note">${t('自动同步已暂停，等你选择后才会继续')}</div>` : ''}
          ${renderConflictCompare()}
          <div class="acct-actions">
            <button class="save-btn danger" data-acct-action="download" ${state.busy ? 'disabled' : ''}>${t('用云端覆盖本机')}</button>
            <button class="save-btn" data-acct-action="upload-force" ${state.busy ? 'disabled' : ''}>${t('用本机覆盖云端')}</button>
            <button class="save-btn" data-acct-action="dismiss-conflict">${t('先暂停自动同步')}</button>
          </div>
        </div>` : ''}

        ${confirmDownload ? `<div class="acct-confirm">
          <div>${t('云端存档将覆盖本机全部 4 个存档槽；当前未保存的进度会丢失。确定继续？')}</div>
          <div class="acct-actions">
            <button class="save-btn danger" data-acct-action="download-confirm" ${state.busy ? 'disabled' : ''}>${t('确认覆盖')}</button>
            <button class="save-btn" data-acct-action="download-cancel">${t('取消')}</button>
          </div>
        </div>` : ''}

        <div class="acct-actions">
          <button class="save-btn primary" data-acct-action="upload" ${state.busy || !canSync ? 'disabled' : ''}>${t('上传到云端')}</button>
          <button class="save-btn" data-acct-action="download" ${state.busy || !canSync ? 'disabled' : ''}>${t('从云端恢复')}</button>
          <button class="save-btn" data-acct-action="refresh-cloud" ${state.busy ? 'disabled' : ''}>${t('刷新云端状态')}</button>
        </div>
        <label class="acct-check"><input type="checkbox" data-acct-auto ${state.autoSync ? 'checked' : ''} ${!canSync ? 'disabled' : ''}> ${t('自动同步（存档变化后上传）')}</label>
        <div class="acct-note">${t('云存档按整包同步（自动 / 3 个手动槽）；同一账号最多保留 10 台登录设备。')}</div>
      </div>

      <div class="acct-block">
        <div class="acct-block-title">${t('昵称')}</div>
        <form data-acct-form="nickname" class="acct-form acct-inline">
          <input name="nickname" maxlength="24" value="${escapeHtml(u.nickname || '')}" aria-label="${t('昵称')}">
          <button class="save-btn" type="submit">${t('保存昵称')}</button>
        </form>
      </div>

      <div class="acct-block">
        <div class="acct-block-title">${t('密码与找回码')}</div>
        <form data-acct-form="password" class="acct-form">
          <label>${t('当前密码')}<input name="currentPassword" type="password" required autocomplete="current-password"></label>
          <label>${t('新密码')}<input name="newPassword" type="password" minlength="8" maxlength="72" required autocomplete="new-password"></label>
          <label>${t('确认新密码')}<input name="confirm" type="password" minlength="8" maxlength="72" required autocomplete="new-password"></label>
          <button class="save-btn" type="submit">${t('修改密码（其它设备将退出）')}</button>
        </form>
        <form data-acct-form="recovery" class="acct-form">
          <label>${t('输入密码以重新生成找回码')}<input name="password" type="password" required autocomplete="current-password"></label>
          <button class="save-btn" type="submit">${t('重新生成找回码')}</button>
        </form>
        ${state.recoveryCode ? `<div class="acct-recovery-code">${escapeHtml(state.recoveryCode)}</div>
          <div class="acct-note">${t('新找回码只显示这一次，请立即保存。')}</div>` : ''}
      </div>

      <div class="acct-block">
        <div class="acct-block-title">${t('登录设备')}</div>
        <div class="acct-sessions">
          ${state.sessions.length ? state.sessions.map(s => `<div class="acct-session">
            <div class="acct-session-main"><b>${escapeHtml(shortUa(s.userAgent))}</b>${s.current ? ` <span class="acct-pill small">${t('当前设备')}</span>` : ''}</div>
            <div class="acct-session-sub"><span>${t('最近活动')}</span> ${escapeHtml(fmtTime(s.lastSeenAt))} · <span>${t('登录于')}</span> ${escapeHtml(fmtTime(s.createdAt))}</div>
            ${s.current ? '' : `<button class="save-btn danger" data-acct-action="revoke-session" data-id="${escapeHtml(s.id)}">${t('退出该设备')}</button>`}
          </div>`).join('') : `<div class="acct-note">${t('暂无设备信息')}</div>`}
        </div>
        <div class="acct-actions">
          <button class="save-btn" data-acct-action="export-data">${t('导出我的账号数据')}</button>
          <button class="save-btn" data-acct-action="logout">${t('退出登录')}</button>
        </div>
      </div>

      <div class="acct-block acct-danger">
        <div class="acct-block-title">${t('注销账号')}</div>
        <div class="acct-note">${t('注销会永久删除账号、云存档和登录设备，无法恢复。本机存档不会被删除。')}</div>
        <form data-acct-form="delete" class="acct-form">
          <label class="acct-check"><input type="checkbox" name="ack" required> ${t('我确认删除账号与全部云端数据')}</label>
          <label>${t('输入密码确认')}<input name="password" type="password" required autocomplete="current-password"></label>
          <button class="save-btn danger" type="submit">${t('永久注销账号')}</button>
        </form>
      </div>

      <div class="acct-message" hidden></div>
    </div>`;
  }

  /* ---------- 启动与数据 ---------- */
  async function boot(){
    const bootId = ++state.booted;
    const authRev = state.authRev;
    state.health = 'unknown';
    render();
    let health;
    try {
      health = await request('/api/health', { timeout: 6000 });
    } catch(_){
      state.health = 'down';
      state.ready = true;
      render();
      return;
    }
    const healthMode = classifyHealth(health);
    if(healthMode === 'static'){
      // 纯静态：接口 200 但 service=neon-static，只禁用账号入口，不请求 /api/auth/me。
      state.health = 'static';
      state.ready = true;
      render();
      return;
    }
    if(healthMode !== 'full'){
      // 未知 service 不能当成在线；按“服务不可用”处理，避免误开登录表单。
      state.health = 'down';
      state.ready = true;
      render();
      return;
    }
    state.health = 'ok';
    try {
      const data = await request('/api/auth/me');
      if(bootId !== state.booted) return;
      // 用户在这期间已手动登录/注册：以用户操作为准，丢弃启动探测结果
      if(state.authRev !== authRev){ state.ready = true; render(); return; }
      if(!data.user){
        state.me = null;
        state.view = 'login';
      } else {
        state.me = data.user;
        state.session = data.session;
        state.cloud = data.save || null;
        state.localMeta = loadLocalMeta();
        state.autoSync = autoSyncEnabled();
        state.view = 'account';
        // v0.9.117：上次关页前的失败态接着显示；开页即补传一次，别让云端一直停在旧版本
        const restoredFail = restoreSyncFailure();
        // v0.9.119：未决冲突比失败更优先——先让玩家选，不能拿旧 revision 继续撞
        const restoredConflict = restoreSyncConflict();
        await refreshSessions();
        if(!restoredConflict && restoredFail) doUpload(false, { auto: true });
      }
    } catch(e){
      if(bootId !== state.booted) return;
      if(state.authRev !== authRev){ state.ready = true; render(); return; }
      if(e.code === 'unauthenticated' || e.code === 'http_401'){
        state.me = null;
        state.view = 'login';
      } else if(e.code === 'network'){
        state.health = 'down';
      }
    }
    state.ready = true;
    render();
  }

  async function refreshSessions(){
    if(!state.me) return;
    try {
      const data = await request('/api/account/sessions');
      state.sessions = data.sessions || [];
    } catch(_){ state.sessions = []; }
  }

  function mount(body){
    const box = document.createElement('div');
    box.id = 'account-root';
    box.className = 'acct-root';
    body.appendChild(box);
    state.root = box;
    if(state.ready){ render(); }
    else { boot(); }
  }

  /* ---------- 登录/注册/找回 ---------- */
  async function doLogin(form){
    state.authRev += 1;
    const fd = new FormData(form);
    const username = String(fd.get('username') || '').trim();
    const password = String(fd.get('password') || '');
    if(!username || !password) return setMessage(t('请填写用户名和密码'));
    setBusy(true); setMessage('');
    try {
      const data = await request('/api/auth/login', { method: 'POST', body: { username, password } });
      state.me = data.user;
      state.session = data.session;
      state.cloud = data.save || null;
      state.localMeta = loadLocalMeta();
      state.autoSync = autoSyncEnabled();
      state.view = 'account';
      state.conflict = null;
      state.conflictDismissed = false;
      const restoredFail = restoreSyncFailure();
      const restoredConflict = restoreSyncConflict();
      await refreshSessions();
      render();
      // v0.9.119：有未决冲突时不要自动补传，否则又是一次必然失败的 409
      if(!restoredConflict && restoredFail) doUpload(false, { auto: true });
      setMessage(t('登录成功'), 'ok');
    } catch(e){
      setMessage(errText(e.code));
    } finally { setBusy(false); }
  }

  async function doRegister(form){
    state.authRev += 1;
    const fd = new FormData(form);
    const username = String(fd.get('username') || '').trim();
    const password = String(fd.get('password') || '');
    const confirm = String(fd.get('confirm') || '');
    const nickname = String(fd.get('nickname') || '').trim();
    if(password !== confirm) return setMessage(t('两次输入的密码不一致'));
    setBusy(true); setMessage('');
    try {
      const data = await request('/api/auth/register', { method: 'POST', body: { username, password, nickname } });
      state.me = data.user;
      state.session = data.session;
      state.cloud = data.save || null;
      state.recoveryCode = data.recoveryCode;
      state.view = 'registered';
      state.localMeta = null;
      await refreshSessions();
      render();
    } catch(e){
      setMessage(errText(e.code));
    } finally { setBusy(false); }
  }

  async function doRecover(form){
    state.authRev += 1;
    const fd = new FormData(form);
    const username = String(fd.get('username') || '').trim();
    const recoveryCode = String(fd.get('recoveryCode') || '').trim();
    const newPassword = String(fd.get('newPassword') || '');
    const confirm = String(fd.get('confirm') || '');
    if(newPassword !== confirm) return setMessage(t('两次输入的密码不一致'));
    setBusy(true); setMessage('');
    try {
      await request('/api/auth/recover', { method: 'POST', body: { username, recoveryCode, newPassword } });
      state.view = 'login';
      state.me = null;
      render();
      setMessage(t('密码已重置，请用新密码登录'), 'ok');
    } catch(e){
      setMessage(errText(e.code));
    } finally { setBusy(false); }
  }

  /* ---------- 云存档 ---------- */
  // v0.9.120：上传串行化。自动同步遇到在飞的请求直接跳过（下一轮轮询会补），
  // 手动点按钮则排队等前一个结束后再发，保证玩家点的那次一定真的发出去。
  async function doUpload(force = false, options = {}){
    const isAuto = !!(options && options.auto);
    if(state.uploading){
      if(isAuto) return;
      state.pendingUpload = { force, options };
      return;
    }
    state.uploading = true;
    try {
      await uploadOnce(force, options);
    } finally {
      state.uploading = false;
      const pending = state.pendingUpload;
      state.pendingUpload = null;
      if(pending) doUpload(pending.force, pending.options);
    }
  }

  async function uploadOnce(force = false, options = {}){
    const isAuto = !!(options && options.auto);
    if(!state.me) return;
    const saves = engine.getAllSaves ? engine.getAllSaves() : {};
    const filled = Object.keys(saves).filter(k => saves[k] && saves[k].state);
    if(!filled.length){
      if(isAuto) return;
      return setMessage(t('本机还没有存档，先玩一会儿再上传'));
    }
    const local = localSaveInfo();
    const hadFailure = !!state.syncFail;
    // 后台自动上传不抢按钮：否则重试期间设置页的按钮会莫名变灰
    if(!isAuto) setBusy(true);
    if(!isAuto) setMessage('');
    try {
      const baseRevision = state.localMeta ? Number(state.localMeta.revision || 0) : 0;
      const data = await request('/api/saves', {
        method: 'PUT',
        body: {
          saves, baseRevision, force: !!force,
          clientUpdatedAt: local.latestTime,
          device: shortUa(navigator.userAgent)
        },
        timeout: 25000
      });
      state.conflict = null;
      state.conflictDismissed = false;
      state.cloud = data.save;
      saveLocalMeta({ revision: data.save.revision, updatedAt: data.save.updatedAt, saveTime: local.latestTime, syncedAt: new Date().toISOString() });
      removeStoredSyncConflict();
      clearSyncFailure();
      render();
      // 自动同步恢复时给一句明确反馈，否则用户永远不知道“刚才其实失败过”
      setMessage(hadFailure && isAuto ? t('云存档已恢复同步') : t('已上传到云端'), 'ok');
    } catch(e){
      if(e.code === 'save_conflict'){
        // v0.9.119：冲突持久化 + 暂停自动同步，消息页/角标都能自己亮起来
        noteConflict(e.data || {}, { auto: isAuto });
        if(!isAuto) setMessage(t('检测到云端有新存档，请选择保留哪一份'));
      } else if(isAuto){
        noteSyncFailure(e.code);
      } else {
        setMessage(errText(e.code));
      }
    } finally { if(!isAuto) setBusy(false); }
  }

  async function fetchCloud(){
    setBusy(true); setMessage('');
    try {
      const data = await request('/api/saves');
      state.cloud = data.save || null;
      return data;
    } catch(e){
      setMessage(errText(e.code));
      return null;
    } finally { setBusy(false); }
  }

  /* v0.9.121：只恢复云端某一个槽。
   * 冲突页已经能看出哪个槽不一样；玩家往往只想救回被覆盖的那一个，
   * 而不是把另外几个还好的本地进度一起换掉。这里只写目标槽，不读档、不打断当前剧情。 */
  function doRestoreSlot(slot){
    if(!state.conflict || !state.conflictCloud) return;
    const save = state.conflictCloud[slot];
    state.restoreSlotConfirm = null;
    if(!save || !save.state){
      render();
      return setMessage(t('云端这个槽是空的，没有可恢复的存档'));
    }
    const result = engine.applyCloudSaveSlot
      ? engine.applyCloudSaveSlot(slot, save)
      : { ok: false, reason: 'not supported' };
    if(!result.ok){
      render();
      return setMessage(t('恢复失败：') + (result.reason || ''));
    }
    state.restoredSlots[slot] = true;
    if(typeof renderSaves === 'function') renderSaves();
    render();
    setMessage(t('已把「{slot}」恢复到本机，其它槽位未动', { slot: slotTitle(slot, save) }), 'ok');
  }

  async function doDownload(){
    const data = await fetchCloud();
    if(!data) return;
    if(!data.saves) return setMessage(t('云端还没有存档'));
    setBusy(true); setMessage('');
    try {
      const result = engine.applyCloudSaves ? engine.applyCloudSaves(data.saves) : { ok: false, reason: 'not supported' };
      if(!result.ok) return setMessage(t('恢复失败：') + (result.reason || ''));
      if(data.saves.auto && engine.load) engine.load('auto');
      if(typeof afterLoadRefresh === 'function') afterLoadRefresh();
      if(typeof renderSaves === 'function') renderSaves();
      state.confirmDownload = false;
      state.cloud = data.save || state.cloud;
      state.conflict = null;
      state.conflictDismissed = false;
      removeStoredSyncConflict();
      state.autoPaused = false;   // 玩家已经做了选择，自动同步可以继续跑
      refreshSyncBadge();
      saveLocalMeta({ revision: data.save ? data.save.revision : 0, updatedAt: data.save ? data.save.updatedAt : null, saveTime: localSaveInfo().latestTime, syncedAt: new Date().toISOString() });
      render();
      setMessage(t('已用云端存档覆盖本机'), 'ok');
    } finally { setBusy(false); }
  }

  function scheduleAutoUpload(){
    if(!state.me || !state.autoSync || state.autoPaused) return;
    clearTimeout(state.autoTimer);
    state.autoTimer = setTimeout(() => {
      if(!state.me || !state.autoSync || state.autoPaused) return;
      const local = localSaveInfo();
      const lastUploaded = state.localMeta && state.localMeta.saveTime;
      if(!local.latestTime || local.latestTime === lastUploaded) return;
      doUpload(false, { auto: true });
    }, 6000);
  }

  /* ---------- 账号操作 ---------- */
  async function doProfile(form){
    const fd = new FormData(form);
    setBusy(true); setMessage('');
    try {
      const data = await request('/api/account/profile', { method: 'PATCH', body: { nickname: String(fd.get('nickname') || '') } });
      state.me = data.user;
      render();
      setMessage(t('昵称已更新'), 'ok');
    } catch(e){ setMessage(errText(e.code)); }
    finally { setBusy(false); }
  }

  async function doPassword(form){
    const fd = new FormData(form);
    const currentPassword = String(fd.get('currentPassword') || '');
    const newPassword = String(fd.get('newPassword') || '');
    const confirm = String(fd.get('confirm') || '');
    if(newPassword !== confirm) return setMessage(t('两次输入的密码不一致'));
    setBusy(true); setMessage('');
    try {
      await request('/api/account/password', { method: 'POST', body: { currentPassword, newPassword } });
      form.reset();
      await refreshSessions();
      render();
      setMessage(t('密码已修改，其它设备已退出'), 'ok');
    } catch(e){ setMessage(errText(e.code)); }
    finally { setBusy(false); }
  }

  async function doRotateRecovery(form){
    const fd = new FormData(form);
    setBusy(true); setMessage('');
    try {
      const data = await request('/api/account/recovery-code', { method: 'POST', body: { password: String(fd.get('password') || '') } });
      state.recoveryCode = data.recoveryCode;
      render();
      setMessage(t('新找回码已生成，请立即保存'), 'ok');
    } catch(e){ setMessage(errText(e.code)); }
    finally { setBusy(false); }
  }

  async function doLogout(){
    state.authRev += 1;
    setBusy(true);
    const leaving = state.me && state.me.username;
    try { await request('/api/auth/logout', { method: 'POST', body: {} }); } catch(_) {}
    state.me = null; state.session = null; state.sessions = []; state.cloud = null;
    state.localMeta = null; state.recoveryCode = null; state.view = 'login'; state.conflict = null;
    state.autoSync = false; state.autoPaused = false;
    state.conflictToastShown = false; state.conflictDismissed = false;
    clearSyncFailure(leaving); removeStoredSyncConflict(leaving); refreshSyncBadge();
    state.busy = false;
    render();
    setMessage(t('已退出登录'), 'ok');
  }

  async function doDelete(form){
    state.authRev += 1;
    const fd = new FormData(form);
    setBusy(true); setMessage('');
    try {
      await request('/api/account', {
        method: 'DELETE',
        body: { password: String(fd.get('password') || '') }
      });
      const username = state.me ? state.me.username : null;
      if(username){ try { localStorage.removeItem(META_KEY(username)); } catch(_) {} removeStoredSyncFailure(username); removeStoredSyncConflict(username); }
      state.me = null; state.session = null; state.sessions = []; state.cloud = null;
      state.localMeta = null; state.view = 'login'; state.conflict = null;
      render();
      setMessage(t('账号已注销，本机存档仍保留'), 'ok');
    } catch(e){ setMessage(errText(e.code)); }
    finally { setBusy(false); }
  }

  async function doExport(){
    setBusy(true); setMessage('');
    try {
      const data = await request('/api/account/export');
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `neon-heart-account-${(state.me && state.me.username) || 'export'}.json`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
      setMessage(t('账号数据已导出'), 'ok');
    } catch(e){ setMessage(errText(e.code)); }
    finally { setBusy(false); }
  }

  async function revokeSession(id){
    setBusy(true); setMessage('');
    try {
      await request(`/api/account/sessions/${encodeURIComponent(id)}`, { method: 'DELETE' });
      await refreshSessions();
      render();
      setMessage(t('该设备已退出登录'), 'ok');
    } catch(e){ setMessage(errText(e.code)); }
    finally { setBusy(false); }
  }

  function copyRecovery(){
    const code = state.recoveryCode || '';
    if(!code) return;
    const done = () => setMessage(t('找回码已复制'), 'ok');
    if(navigator.clipboard && navigator.clipboard.writeText){
      navigator.clipboard.writeText(code).then(done).catch(() => fallbackCopy(code, done));
    } else fallbackCopy(code, done);
  }
  function fallbackCopy(text, done){
    try {
      const ta = document.createElement('textarea');
      ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select();
      document.execCommand('copy'); ta.remove(); done();
    } catch(_){ setMessage(t('复制失败，请手动抄写')); }
  }

  /* ---------- 事件委托 ---------- */
  function bind(){
    document.addEventListener('submit', e => {
      const form = e.target.closest && e.target.closest('form[data-acct-form]');
      if(!form || !state.root || !state.root.contains(form)) return;
      e.preventDefault();
      const type = form.dataset.acctForm;
      if(type === 'login') doLogin(form);
      else if(type === 'register') doRegister(form);
      else if(type === 'recover') doRecover(form);
      else if(type === 'nickname') doProfile(form);
      else if(type === 'password') doPassword(form);
      else if(type === 'recovery') doRotateRecovery(form);
      else if(type === 'delete') doDelete(form);
    });

    document.addEventListener('click', e => {
      if(!state.root) return;
      const btn = e.target.closest && e.target.closest('[data-acct-action]');
      if(!btn || !state.root.contains(btn)) return;
      const action = btn.dataset.acctAction;
      if(action === 'tab-login'){ state.view = 'login'; state.message = null; render(); }
      else if(action === 'tab-register'){ state.view = 'register'; state.message = null; render(); }
      else if(action === 'tab-recover'){ state.view = 'recover'; state.message = null; render(); }
      else if(action === 'back-login'){ state.view = 'login'; state.message = null; render(); }
      else if(action === 'finish-register'){ state.view = 'account'; state.recoveryCode = null; render(); }
      else if(action === 'copy-recovery') copyRecovery();
      else if(action === 'upload') doUpload(false);
      else if(action === 'upload-force') doUpload(true);
      else if(action === 'download'){ state.confirmDownload = true; render(); }
      else if(action === 'download-confirm') doDownload();
      else if(action === 'restore-slot'){ state.restoreSlotConfirm = btn.dataset.slot; render(); }
      else if(action === 'restore-slot-cancel'){ state.restoreSlotConfirm = null; render(); }
      else if(action === 'restore-slot-confirm') doRestoreSlot(btn.dataset.slot);
      else if(action === 'download-cancel'){ state.confirmDownload = false; render(); }
      else if(action === 'dismiss-conflict'){
        // v0.9.119：原来的“暂不处理”只清了界面状态，重开页面自动同步又撞回来；
        // 现在明确暂停自动同步、保留冲突记录，玩家想处理时入口一直在
        state.conflictDismissed = true;
        state.autoPaused = true;
        persistSyncConflict();
        render();
        setMessage(t('已暂停自动同步，云端与本机都没有被覆盖'));
      }
      else if(action === 'refresh-cloud') doRefreshCloud();
      else if(action === 'sync-retry') doUpload(false, { auto: true });
      else if(action === 'logout') doLogout();
      else if(action === 'export-data') doExport();
      else if(action === 'revoke-session') revokeSession(btn.dataset.id);
      else if(action === 'retry-health'){ state.ready = false; boot(); }
    });

    document.addEventListener('change', e => {
      const box = e.target.closest && e.target.closest('[data-acct-auto]');
      if(!box || !state.root || !state.root.contains(box)) return;
      state.autoSync = !!box.checked;
      try { localStorage.setItem(AUTOSYNC_KEY, state.autoSync ? '1' : '0'); } catch(_) {}
      if(state.autoSync){ state.autoPaused = false; scheduleAutoUpload(); }
      else { clearSyncFailure(); clearSyncConflict(); }   // v0.9.119：主动关同步就不留冲突角标
    });

    // 手动存档后 6 秒自动上传；自动存档没有 gameSaved 事件，由 30 秒轮询兜底
    if(typeof engine !== 'undefined' && engine.on){
      engine.on('gameSaved', () => scheduleAutoUpload());
      setInterval(() => {
        if(document.visibilityState === 'hidden') return;
        if(state.me && state.autoSync && !state.autoPaused) scheduleAutoUpload();
      }, 30000);
    }
  }

  async function doRefreshCloud(){
    const data = await fetchCloud();
    if(!data) return;
    if(state.localMeta && data.save && data.save.revision > state.localMeta.revision){
      // v0.9.119：刷新发现的冲突也要落盘，否则关页就丢，自动同步还会继续撞
      noteConflict({ serverRevision: data.save.revision, serverUpdatedAt: data.save.updatedAt }, {});
    }
    // v0.9.120：这一次 GET 已经把云端 saves 拿回来了，顺手喂给对比区，省一次请求
    if(state.conflict){
      state.conflictCloud = data.saves || {};
      state.conflictCloudTried = true;
      state.conflictCloudError = false;
    }
    render();
    setMessage(t('云端状态已刷新'), 'ok');
  }

  // 语言切换后重渲染文案（renderSettings 会整体重建，mount 会被再次调用）
  window.addEventListener('i18nchange', () => {
    if(state.root && state.root.isConnected) render();
  });

  window.AccountUI = {
    mount, state,
    retryNow: () => doUpload(false, { auto: true }),
    retryDelayMs: syncRetryDelayMs,
    // v0.9.119：冲突的“让玩家选边”入口与“真的继续同步”入口分开，别把冲突当成网络失败重试
    hasConflict: () => !!state.conflict,
    resolveConflictByUpload: () => doUpload(true)
  };
  bind();

  // v0.9.117：只要本地存着失败记录，就在启动时先探一次账号态——把角标和补传提前到
  // 玩家根本不用打开设置的时候；没有失败记录就不发这个请求，保持首屏零额外开销。
  (function bootStoredFailure(){
    let has = false;
    try {
      for(let i = 0; i < localStorage.length; i++){
        const k = localStorage.key(i);
        if(k && (k.indexOf('neon_sync_fail:') === 0 || k.indexOf('neon_sync_conflict:') === 0)){ has = true; break; }
      }
    } catch(_) {}
    if(!has) return;
    // 等 load 再探：引擎与存档槽要先就绪，补传才不会读到空存档
    const kick = () => setTimeout(() => { if(!state.me) boot(); }, 600);
    if(document.readyState === 'complete') kick();
    else window.addEventListener('load', kick, { once: true });
  })();
})();
