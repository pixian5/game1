/* ===== 霓虹心事 · PWA 注册 =====
 * 注册 Service Worker（离线游玩 / 添加到主屏幕）。
 * file:// 协议或浏览器不支持时静默跳过，不影响正常游戏。
 */
(function(){
  // 前端错误上报
  // v0.2.0：原来上报给自有服务器的 nginx（/collect-error → neon-errors.log）
  // v0.8.1：只在自有服务器启用，静态站没有该端点，避免制造 404
  // v0.9.14：自有服务器已废弃，改由账号服务自己收（POST /api/collect-error → data/errors.log）。
  //          不再按域名白名单判断，而是启动后探测同源 /api/health：有账号服务的站点才上报，
  //          纯静态部署（GitHub Pages / 抱脸 Space）探测失败就静默关闭，不会产生 404。
  //          只上报摘要（消息 + 位置 + 版本），节流 30 秒一条，失败不影响游玩。
  // 懒探测：只有真的要上报错误时才去问一次 /api/health，正常浏览零额外请求。
  // （第一版是页面加载即探测，结果是每个页面都往静态站打一次 /api/health 并产生 404 噪音，
  //   `tools/verify-endings.mjs` 把控制台错误算作失败，于是 17 个结局全 PASS 但整体判失败。）
  let reportState = 'unknown';      // unknown | on | off
  let probePromise = null;
  let pendingReport = null;
  let lastReportAt = 0;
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
      .then(d => { reportState = (d && d.ok && d.service === 'neon-account') ? 'on' : 'off'; return reportState; })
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
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('sw.js').catch(err => {
      console.info('[PWA] Service Worker 注册失败（不影响游玩）:', err.message);
    });
  });
})();
