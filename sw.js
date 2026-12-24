/* global Response */
/* ===== 霓虹心事 · Service Worker =====
 * 策略：静态资源 cache-first（离线可玩），页面导航 stale-while-revalidate（先出缓存、后台换新）。
 * v0.9.59：导航从 network-first 改为 stale-while-revalidate——二访不再等 255ms 导航 TTFB；
 * 新 SW 安装时写入新 index/bundle，activate 删除旧 cache，避免“新页面配旧 bundle”。
 * 缓存版本号必须与根目录 VERSION 一致——check_version.js 会校验（CACHE_VERSION 行）。
 * 每次发版：VERSION +0.0.1 后同步修改这里的 CACHE_VERSION。
 */
const CACHE_VERSION = 'neon-heart-v0.9.273';
const CACHE_PREFIX = 'neon-heart-v';
// 目标侧迁移窗口：只接管 0.9.86 及之后的旧 SW，避免把老版本 0.9.62 的升级路径也强制重载。
const TARGET_SIDE_MIN = '0.9.86';

// 缓存名里的版本比较：只比较数字段，避免把非本项目 cache 误判成“更高版本”。
function compareCacheVersion(a, b) {
  const pa = String(a).split('.').map(n => parseInt(n, 10) || 0);
  const pb = String(b).split('.').map(n => parseInt(n, 10) || 0);
  const len = Math.max(pa.length, pb.length);
  for(let i = 0; i < len; i += 1) {
    const x = pa[i] || 0;
    const y = pb[i] || 0;
    if(x !== y) return x - y;
  }
  return 0;
}

// 当前 SW 正在接管时，若发现 cache 里存在比自身更高的版本，说明发生了版本回退。
// 注意：这段保护只对包含本段代码的 SW 生效；回滚到 0.9.62 这类更早产物时，旧 SW 不会执行本逻辑。
function higherVersionCaches(keys) {
  const own = CACHE_VERSION.slice(CACHE_PREFIX.length);
  return keys.filter(key => {
    if(!key.startsWith(CACHE_PREFIX) || key === CACHE_VERSION) return false;
    return compareCacheVersion(key.slice(CACHE_PREFIX.length), own) > 0;
  });
}

// 目标侧接管：新 SW 激活时若看到更早版本的 cache，说明当前页面可能还停在旧版。
// 旧 SW 没有自毁逻辑时，必须由新 SW 主动把窗口导航到当前版本；否则用户首刷仍是旧页。
function lowerVersionCaches(keys) {
  const own = CACHE_VERSION.slice(CACHE_PREFIX.length);
  return keys.filter(key => {
    if(!key.startsWith(CACHE_PREFIX) || key === CACHE_VERSION) return false;
    return compareCacheVersion(key.slice(CACHE_PREFIX.length), own) < 0;
  });
}

let switchTriggered = false;
async function switchClients(reason) {
  if(switchTriggered) return;
  switchTriggered = true;
  const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  const version = CACHE_VERSION.slice(CACHE_PREFIX.length);
  console.info('[SW] 目标侧接管，重载窗口：', reason, '→', version);
  await Promise.all(windows.map(client => {
    if(typeof client.navigate !== 'function') return Promise.resolve();
    const url = new URL(client.url);
    // 加一次性 query，绕过 index.html 的 HTTP 缓存，确保拿到新版本 HTML。
    url.searchParams.set('_sw_switch', version);
    return client.navigate(url.toString()).catch(() => {});
  }));
}

// 预缓存核心资源（与 index.html 的脚本清单保持一致）
const PRECACHE = [
  './',
  './index.html',
  './privacy.html',
  './privacy-en.html',
  './manifest.json',
  './manifest-en.json',
  './style.css',
  // i18n 语言包与框架（v0.3.6 / B1-a；v0.3.8 B1-b 增 en 骨架）
  './i18n/zh-CN.js',
  './i18n/en-US.js',
  './i18n/story-en-translations.js',
  './i18n/story-en-translations-2.js',
  './i18n/story-en-translations-3.js',
  './i18n/story-en-translations-4.js',
  './i18n/story-en-translations-5.js',
  './i18n/story-en-translations-6.js',
  './i18n/story-en-translations-7.js',
  './i18n/story-en-translations-8.js',
  './i18n/story-en-translations-9.js',
  './i18n/story-en-translations-10.js',
  './i18n/story-en-translations-11.js',
  './i18n/story-en-translations-12.js',
  './i18n/story-en-translations-13.js',
  './i18n/index.js',
  './i18n/lazy-en.js',
  // 剧情数据层
  './story/00_core.js',
  './story/01a_events_intro.js',
  './story/01b_day45.js',
  './story/01c_day67.js',
  './story/01d_day814.js',
  './story/01e_events_opening.js',
  './story/01f_events_routes.js',
  './story/01g_events_ng2.js',
  './story/01h_events_calls.js',
  './story/01i_events_tarot_group.js',
  './story/01j_events_daily.js',
  './story/01k_events_patch.js',
  './story/01l_day14.js',
  './story/01m_day15_common.js',
  './story/01m_day15_jiangyu.js',
  './story/01m_day15_luci.js',
  './story/01m_day15_shenyan.js',
  './story/01m_day15_solo.js',
  './story/02_moments_dreams.js',
  './story/03_assets.js',
  './story/04_route_ending.js',
  './story/05_locations.js',
  './story/06_intel_invitations.js',
  './story/07_groups_profiles.js',
  './story/08_flashbacks.js',
  './story/09_shop_moods.js',
  './story/10_tarot_achievements.js',
  './story/11_collectibles_puzzles.js',
  './story/12_seasons_perspectives.js',
  './story/13_player_relationship.js',
  './story/14_critical_daily.js',
  './story/15_affection_themes.js',
  './story/16_dates_nightmares.js',
  './story/17_hints_ambiences.js',
  // 引擎
  './interaction_queue.js',
  './save_migrations.js',
  './engine_domains.js',
  './engine.js',
  './engine_social.js',
  './engine_content.js',
  './engine_progress.js',
  './engine_save.js',
  // 音效
  './audio.js',
  './debug.js',
  './pwa.js',
  // UI 层
  './ui/00_shell.js',
  './ui/00b_history_guard.js',
  './ui/01_input_delegate.js',
  './ui/02_map_encounters.js',
  './ui/03_messages.js',
  './ui/04_engine_events.js',
  './ui/05_calls.js',
  './ui/06_album_calendar_music.js',
  './ui/07_notes_logs_endings.js',
  './ui/08_moments.js',
  './ui/09_dreams_memories_intel.js',
  './ui/10_voicemail_groups.js',
  './ui/11_contacts_flashbacks.js',
  './ui/12_shop_mood.js',
  './ui/13_tarot_achievements.js',
  './ui/14_collection_puzzles.js',
  './ui/15_holiday_perspective.js',
  './ui/16_player_profile.js',
  './ui/17_relationship_tasks_watch.js',
  './ui/17a_wallpaper_theme.js',
  './ui/18_affection_theme_gallery_dates.js',
  './ui/19_listeners_nightmares.js',
  './ui/20_saves.js',
  './ui/21_init.js',
  './ui/23_idle_hint.js',
  './ui/24_app_unlock.js',
  './ui/22_settings.js',
  './ui/25_account.js',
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
  event.waitUntil((async () => {
    const keys = await caches.keys();
    const higher = higherVersionCaches(keys);

    // 版本回退：旧 SW 接管时若看到更高版本的 cache，立刻跳过等待，不做“下一次导航再切”。
    if(higher.length) {
      console.info('[SW] 检测到版本回退，立即接管：', higher.join(', '), '→', CACHE_VERSION);
      await self.skipWaiting().catch(() => {});
    }

    // 清理所有非当前版本的 cache（包括更高版本和更早版本）。
    await Promise.all(keys.filter(k => k !== CACHE_VERSION).map(k => caches.delete(k)));
    await self.clients.claim();

    // 目标侧接管：
    // - higher：回滚到更早版本，旧 SW 可能没有自毁逻辑；
    // - lower：正常升级，旧页面可能由旧 SW 的 stale-while-revalidate 返回。
    // 两种情况都主动导航一次；只在 activate 时发生，不会每次访问都重下全套。
    const lower = lowerVersionCaches(keys).filter(key => {
      const version = key.slice(CACHE_PREFIX.length);
      return compareCacheVersion(version, TARGET_SIDE_MIN) >= 0;
    });
    if(higher.length || lower.length) {
      // 不能在 activate 的 waitUntil 里 await client.navigate：
      // 激活要等导航提交，导航又要等激活完成，会互等并把自动接管拖到超时。
      // 触发后让 activate 立即结束，导航由浏览器在控制权切换后完成。
      switchClients([...higher, ...lower].join(', ')).catch(() => {});
    }
  })());
});

// 回滚自愈：导航后台拿到的新 index 版本低于当前 SW 时，说明线上发生了回退。
// 不能只靠“新 SW 的 activate”——旧 SW 会先用 stale-while-revalidate 返回旧 index，
// 用户第一次刷新看到的仍是旧版。这里主动清掉本项目 cache、注销旧 SW，并让所有窗口
// 重新导航一次；只处理“网络版本更低”，正常升级（更高）完全不受影响。
let rollbackTriggered = false;
async function reloadIfRolledBack(res) {
  if(!res || !res.ok || rollbackTriggered) return false;
  let text = '';
  try {
    text = await res.clone().text();
  } catch (_) {
    return false;
  }
  const match = text.match(/<meta\s+name=["']version["']\s+content=["']v?([^"']+)/i);
  if(!match) return false;
  const networkVersion = match[1].trim();
  const ownVersion = CACHE_VERSION.slice(CACHE_PREFIX.length);
  if(compareCacheVersion(networkVersion, ownVersion) >= 0) return false;

  rollbackTriggered = true;
  console.info('[SW] 检测到线上版本回退，自毁并重载：', ownVersion, '→', networkVersion);
  const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  const keys = await caches.keys();
  await Promise.all(keys.filter(k => k.startsWith(CACHE_PREFIX)).map(k => caches.delete(k)));
  await self.registration.unregister().catch(() => {});
  await Promise.all(windows.map(client => {
    if(typeof client.navigate !== 'function') return Promise.resolve();
    // 加一次性 query，绕开 index.html 的 max-age=600，避免自愈后第二次刷新又拿到旧 HTML。
    const url = new URL(client.url);
    url.searchParams.set('_sw_rollback', String(Date.now()));
    return client.navigate(url.toString()).catch(() => {});
  }));
  return true;
}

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
      const network = fetch(req).then(async res => {
        if(res && res.ok) {
          const rolledBack = await reloadIfRolledBack(res);
          if(!rolledBack) await cache.put('./index.html', res.clone());
        }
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
