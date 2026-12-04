/* global Response */
/* ===== 霓虹心事 · Service Worker =====
 * 策略：静态资源 cache-first（离线可玩），页面导航 stale-while-revalidate（先出缓存、后台换新）。
 * v0.9.59：导航从 network-first 改为 stale-while-revalidate——二访不再等 255ms 导航 TTFB；
 * 新 SW 安装时写入新 index/bundle，activate 删除旧 cache，避免“新页面配旧 bundle”。
 * 缓存版本号必须与根目录 VERSION 一致——check_version.js 会校验（CACHE_VERSION 行）。
 * 每次发版：VERSION +0.0.1 后同步修改这里的 CACHE_VERSION。
 */
const CACHE_VERSION = 'neon-heart-v0.9.78';

// 预缓存核心资源（与 index.html 的脚本清单保持一致）
const PRECACHE = [
  './',
  './index.html',
  './privacy.html',
  './privacy-en.html',
  './manifest.json',
  './manifest-en.json',
  './bundle.fdf906d4.js',
  './bundle.js',
  './chunks/life.js',
  './chunks/social.js',
  './chunks/gallery.js',
  './chunks/growth.js',
  './chunks/account.js',
  './audio.js',
  './debug.js',
  './style.css',
  // i18n 语言包与框架（v0.3.6 / B1-a；v0.3.8 B1-b 增 en 骨架）
  // 剧情数据层
  // 引擎
  // 音效
  // UI 层
  // 图标（安装与桌面图标必需）
  './assets/icons/icon-192.png',
  './assets/icons/icon-512.png',
  './assets/icons/icon-180.png',
  // v0.4.3 (D5 缓存策略): 仅预缓存首屏必需图片；其余图片（其余壁纸/相册/氛围/OG/截图）
  // 改为运行时按需缓存——见下方 fetch 的 cache-first + 写回逻辑，避免首装一次性拉 2.6MB。
  "./assets/cg/cg_nightmare_stage.jpg",
  "./assets/cg/cg_rooftop_night.jpg",
  "./assets/cg/cg_shenyan_confess.jpg",
  "./assets/cg/cg_luci_confess.jpg",
  "./assets/cg/cg_jiangyu_confess.jpg",
  "./assets/cg/cg_true_ending.jpg",
  './assets/wallpapers/default.jpg',
  './assets/avatars/thumbs/shenyan.jpg',
  './assets/avatars/thumbs/luci.jpg',
  './assets/avatars/thumbs/jiangyu.jpg',
  './assets/avatars/thumbs/susu.jpg',
];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_VERSION)
      .then(cache => cache.addAll(PRECACHE))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE_VERSION).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  const req = event.request;
  if(req.method !== 'GET') return;
  const url = new URL(req.url);
  if(url.origin !== self.location.origin) return;
  // 账号/云存档接口绝不进 Cache Storage：/api/auth/me 等响应带登录态，
  // 一旦被 cache-first 命中，刷新后会拿旧响应，表现为“登录态丢失”。
  if(url.pathname.startsWith('/api/')) return;

  // 页面导航：stale-while-revalidate。有缓存先返回，后台拉新并写回；无缓存才等网络。
  // v0.9.59：二访 P95 目标 ≤900ms，网络优先后导航 TTFB 255ms 是主要可压段。
  if(req.mode === 'navigate'){
    event.respondWith((async () => {
      const cache = await caches.open(CACHE_VERSION);
      const cached = await cache.match('./index.html');
      const network = fetch(req).then(res => {
        if(res && res.ok) cache.put('./index.html', res.clone());
        return res;
      });
      if(cached){
        event.waitUntil(network.catch(() => {}));
        return cached;
      }
      try {
        return await network;
      } catch (_) {
        return (await caches.match('./index.html')) || Response.error();
      }
    })());
    return;
  }
  // 静态资源：cache-first，未命中回网络并写入缓存
  // v0.1.13: ignoreSearch——页面请求带 ?v=版本号，预缓存存的是无参数路径，
  // 严格匹配会全部 miss（离线时 JS/CSS 全挂），必须忽略查询参数匹配
  event.respondWith(
    caches.match(req, { ignoreSearch: true }).then(hit => hit || fetch(req).then(res => {
      if(res.ok){
        const copy = res.clone();
        caches.open(CACHE_VERSION).then(c => c.put(req, copy));
      }
      return res;
    }))
  );
});
