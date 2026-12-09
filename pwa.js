/* global sessionStorage, toast, CustomEvent */
/* ===== 霓虹心事 · PWA 注册 =====
 * 注册 Service Worker（离线游玩 / 添加到主屏幕）。
 * file:// 协议或浏览器不支持时静默跳过，不影响正常游戏。
 */
(function(){
  // 前端错误上报
  // v0.2.0：原来上报给自有服务器的 nginx（/collect-error → neon-errors.log）
  // v0.8.1：只在自有服务器启用，静态站没有该端点，避免制造 404
  // v0.9.14：自有服务器已废弃，改由账号服务自己收（POST /api/collect-error → data/errors.log）。
  //          不再按域名白名单判断，而是启动后探测同源 /api/health：有账号服务的站点才上报。
  // v0.9.64：/api/health 明确区分 neon-account（完整）与 neon-static（纯静态）；
  //          只有 neon-account 才开错误上报，neon-static 静默关闭，避免往 Pages Functions 打 404。
  //          只上报摘要（消息 + 位置 + 版本），节流 30 秒一条，失败不影响游玩。
  // 懒探测：只有真的要上报错误时才去问一次 /api/health，正常浏览零额外请求。
  // （第一版是页面加载即探测，结果是每个页面都往静态站打一次 /api/health 并产生 404 噪音，
  //   `tools/verify-endings.mjs` 把控制台错误算作失败，于是 17 个结局全 PASS 但整体判失败。）
  let reportState = 'unknown';      // unknown | on | off
  let probePromise = null;
  let pendingReport = null;
  let lastReportAt = 0;
  // v0.9.64：探测结果同时暴露给账号 UI/测试：full=完整账号服务，static=纯静态，unknown=未知。
  let healthInfo = { service: '', mode: 'unknown', version: '' };
  // v0.9.18：带上设备摘要（屏幕尺寸@像素比,语言,是否触屏），线上报错才好复现。
  // 不上报 IP、时区、机型串——够定位就够，别把识别信息堆上来。
  const deviceTag = () => {
    try {
      const s = window.screen || {};
      const dpr = Math.min(4, Math.round((window.devicePixelRatio || 1) * 10) / 10);
      const lang = String(navigator.language || '').slice(0, 12);
      const touch = (navigator.maxTouchPoints || 0) > 0 ? '1' : '0';
      return `${s.width || 0}x${s.height || 0}@${dpr},${lang},${touch}`;
    } catch(_) { return ''; }
  };
  const send = msg => {
    const now = Date.now();
    if(now - lastReportAt < 30000) return;
    lastReportAt = now;
    try {
      const v = document.querySelector('meta[name="version"]')?.content || '';
      const d = deviceTag();
      navigator.sendBeacon(`/api/collect-error?e=${encodeURIComponent(String(msg).slice(0, 300))}&v=${encodeURIComponent(v)}&d=${encodeURIComponent(d)}`);
    } catch(_) {}
  };
  const probe = () => {
    if(probePromise) return probePromise;
    probePromise = fetch('/api/health', { cache: 'no-store', credentials: 'omit' })
      .then(r => (r.ok ? r.json() : null))
      .then(d => {
        const service = d && typeof d.service === 'string' ? d.service : '';
        const mode = service === 'neon-static' || (d && d.mode === 'static')
          ? 'static'
          : service === 'neon-account' ? 'full' : 'unknown';
        healthInfo = { service, mode, version: (d && d.version) || '' };
        try { window.__neonHealth = healthInfo; } catch(_) {}
        reportState = service === 'neon-account' ? 'on' : 'off';
        return reportState;
      })
      .catch(() => { reportState = 'off'; return reportState; });
    return probePromise;
  };
  const report = msg => {
    if(reportState === 'off') return;
    if(reportState === 'on'){ send(msg); return; }
    pendingReport = msg;                       // 探测期间只留最后一条
    probe().then(st => {
      if(st === 'on' && pendingReport){ const m = pendingReport; pendingReport = null; send(m); }
    });
  };
  window.addEventListener('error', e => report(e.message + ' @' + (e.filename || '') + ':' + (e.lineno || 0)));
  window.addEventListener('unhandledrejection', e => report('unhandledrejection: ' + (e.reason && e.reason.message ? e.reason.message : e.reason)));

  if(typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
  if(location.protocol !== 'https:' && location.hostname !== '127.0.0.1' && location.hostname !== 'localhost') return;

  // v0.9.48：恢复更新检查，但不打断正在进行的剧情。
  // 规则：
  //   - 只在页面重新可见（visibilitychange → visible）或 bfcache 恢复（pageshow.persisted）时检查；
  //   - 同一标签页每小时最多检查一次（sessionStorage 记时间，刷新也不会绕过）；
  //   - 发现 waiting worker 只 toast 提示“重新打开后生效”，绝不 skipWaiting / reload / 监听 controllerchange 强制刷新。
  // 这样既能让长期挂着的 PWA 发现新版本，也不会在玩家点选项时突然跳页。
  let swRegistration = null;
  let lastUpdateCheckAt = 0;
  let updatePrompted = false;
  const UPDATE_CHECK_MS = 60 * 60 * 1000;
  const LAST_CHECK_KEY = 'nh-sw-last-check';
  const readLastCheck = () => {
    try {
      const n = Number(sessionStorage.getItem(LAST_CHECK_KEY));
      return Number.isFinite(n) && n > 0 ? n : 0;
    } catch(_) { return 0; }
  };
  const markCheck = () => {
    lastUpdateCheckAt = Date.now();
    try { sessionStorage.setItem(LAST_CHECK_KEY, String(lastUpdateCheckAt)); } catch(_) {}
  };
  const promptUpdate = () => {
    if(updatePrompted) return;
    updatePrompted = true;
    try {
      if(typeof toast === 'function') toast('发现新版本，重新打开后生效');
      else console.info('[PWA] 发现新版本，重新打开后生效');
    } catch(_) {}
    // 给测试/埋点一个可观察信号；不触发任何页面跳转。
    try { window.dispatchEvent(new CustomEvent('nh-sw-update-available')); } catch(_) {}
  };
  const inspectWaiting = reg => {
    // 首次安装没有 controller，此时 waiting 只是新装好的当前版本，不应提示“更新”。
    if(reg && reg.waiting && navigator.serviceWorker.controller) promptUpdate();
  };
  const checkForUpdate = async () => {
    if(!swRegistration) return false;
    const now = Date.now();
    const last = Math.max(lastUpdateCheckAt, readLastCheck());
    if(now - last < UPDATE_CHECK_MS) return false;   // 每小时去重，避免 resume 频繁打网络
    markCheck();
    try {
      await swRegistration.update();
    } catch(err) {
      console.info('[PWA] 版本检查失败（不影响游玩）:', err && err.message ? err.message : err);
    }
    inspectWaiting(swRegistration);
    return true;
  };
  // 本机/Playwright 专用：清空「每小时一次」节流戳，便于验证 resume 检查。
  // 只监听 localhost / 127.0.0.1，线上不挂这个钩子。
  const isLocalDev = typeof location !== 'undefined'
    && (location.hostname === '127.0.0.1' || location.hostname === 'localhost');
  if(isLocalDev){
    window.__neonSwTest = {
      resetThrottle(){
        lastUpdateCheckAt = 0;
        try { sessionStorage.removeItem(LAST_CHECK_KEY); } catch(_) {}
      },
      state(){ return { lastUpdateCheckAt, updatePrompted }; },
    };
  }

  const watchRegistration = reg => {
    swRegistration = reg;
    lastUpdateCheckAt = readLastCheck();
    reg.addEventListener('updatefound', () => {
      const worker = reg.installing;
      if(!worker) return;
      worker.addEventListener('statechange', () => {
        if(worker.state === 'installed') inspectWaiting(reg);
      });
    });
    inspectWaiting(reg);
  };

  // v0.9.87：目标侧叫醒旧 SW。
  // 注册 URL 带版本号，且 updateViaCache: 'none' 让浏览器更新检查绕过 HTTP 缓存；
  // 页面每次 load 都主动 update 一次，不等浏览器默认 24 小时或本文件的每小时节流。
  const swVersion = String(document.querySelector('meta[name="version"]')?.content || '').replace(/^v/, '').trim();
  const swUrl = swVersion ? `sw.js?v=${encodeURIComponent(swVersion)}` : 'sw.js';
  window.addEventListener('load', () => {
    navigator.serviceWorker.register(swUrl, { scope: './', updateViaCache: 'none' }).then(reg => {
      watchRegistration(reg);
      markCheck();
      return reg.update().catch(err => {
        console.info('[PWA] 页面加载更新检查失败（不影响游玩）:', err && err.message ? err.message : err);
      });
    }).catch(err => {
      console.info('[PWA] Service Worker 注册失败（不影响游玩）:', err.message);
    });
  });
  document.addEventListener('visibilitychange', () => {
    if(document.visibilityState === 'visible') checkForUpdate();
  });
  window.addEventListener('pageshow', event => {
    if(event.persisted) checkForUpdate();
  });
})();
