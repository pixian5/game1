#!/usr/bin/env node
/* ===== 霓虹心事 · 发布构建：首屏核心 bundle + 路由懒加载 chunk + 英文懒加载包 =====
 * 背景（v0.4.7 性能实测）：本地 load 186ms，但线上 52 个脚本串行跨网络往返 → load 18s。
 * 方案：部署时按 index.html 的脚本顺序合并；开发仍直接双击 index.html（零构建不变）。
 * v0.9.39：英文 14 个译包从主 bundle 拆出为 dist/i18n/en-US.bundle.js；
 *          中文首屏不再传输英文，首次切英文时由 i18n/lazy-en.js 按需注入。
 * v0.9.57：按「路由/功能面」把重 UI 从首屏 bundle 拆成 chunk/：
 *          - core（bundle.js）：剧情数据 + 引擎 + 首屏壳/锁屏/存档 + 启动所需 UI；
 *          - life：电话、语音信箱、群聊、闲逛提示；
 *          - social：朋友圈、联系人、关系/任务；
 *          - growth：商店、塔罗、收集、日历二页、玩家档案；
 *          - account：账号与云存档（设置页内嵌）。
 *          chunk 由 core 顶部注入的 __neonEnsureApp 在打开对应 App 前按需加载；
 *          modulepreload 只提示首屏 core，不预取路由 chunk，避免把懒加载又拉回首屏。
 * 产物：dist/index.html、dist/bundle.<sha8>.js、dist/chunks/*.js、dist/i18n/en-US.bundle.js、dist/sw.js；
 *       dist/bundle.js 仅在 BUILD_LEGACY_BUNDLE=1 时作为兼容副本产出。
 * 用法：node tools/build_bundle.mjs   （CI 与 deploy.sh 调用）
 */
'use strict';
import crypto from 'node:crypto';
import vm from 'node:vm';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';
const __filename = fileURLToPath(import.meta.url);

const ROOT = path.dirname(path.dirname(__filename));
const OUT = path.join(ROOT, 'dist');
const VERSION = fs.readFileSync(path.join(ROOT, 'VERSION'), 'utf8').trim();

// 生成静态托管可读的版本探针。纯静态站没有 Functions，/api/health 无法由构建产物提供；
// health.json 随 dist 一起发布，至少让监控/部署核对能确认版本与构建来源。
function gitShortCommit() {
  const result = spawnSync('git', ['rev-parse', '--short=7', 'HEAD'], {
    cwd: ROOT,
    encoding: 'utf8',
  });
  return result.status === 0 ? result.stdout.trim() : 'unknown';
}

// 站点绝对地址唯一入口：SITE_ORIGIN 环境变量 > 根目录 site.config.json 的 origin。
// 迁移到正式域名时不需要改 index.html / robots.txt / sitemap.xml，也不需要改构建脚本：
//   只改 site.config.json 一处；临时覆盖用 SITE_ORIGIN=https://neon.sbbz.tech npm run build
// 源码里只保留 __SITE_ORIGIN__ 占位符，构建后必须全部被替换。
const SITE_CONFIG_PATH = path.join(ROOT, 'site.config.json');
function loadConfiguredOrigin() {
  let config;
  try {
    config = JSON.parse(fs.readFileSync(SITE_CONFIG_PATH, 'utf8'));
  } catch (err) {
    throw new Error(`读取 site.config.json 失败：${err.message}`);
  }
  const origin = config && typeof config.origin === 'string' ? config.origin.trim() : '';
  if (!origin) throw new Error('site.config.json 缺少 origin 字段');
  return origin;
}
function resolveSiteOrigin(raw) {
  let url;
  try {
    url = new URL(String(raw || '').trim() || loadConfiguredOrigin());
  } catch (_) {
    throw new Error(`SITE_ORIGIN 不是合法 URL：${raw}`);
  }
  if (!/^https?:$/.test(url.protocol)) throw new Error(`SITE_ORIGIN 只支持 http/https：${raw}`);
  if (url.username || url.password) throw new Error('SITE_ORIGIN 不允许包含账号密码');
  if (url.pathname !== '/' || url.search || url.hash) {
    throw new Error(`SITE_ORIGIN 只能是纯 origin（例：https://neon.sbbz.tech），实际：${raw}`);
  }
  return url.origin;
}
const SITE_ORIGIN = resolveSiteOrigin(process.env.SITE_ORIGIN);

// v0.9.60：发布产物压缩。只做「去注释/空白 + 语法级死代码消除」，不改标识符；
// 源文件是全局函数拼接模型，跨文件重命名会破坏运行时约定。
function minifyJs(code, label){
  const out = esbuild.transformSync(code, {
    loader: 'js',
    minifyWhitespace: true,
    minifySyntax: true,
    minifyIdentifiers: false,
    legalComments: 'none',
    charset: 'utf8',
    target: 'es2019',
    // 重复对象键会让先写的译文被静默覆盖（0.9.152 构建有 6 条警告）。
    // 0.9.153 清理干净后改为硬失败：以后新增重复键必须在源码里显式改名/去重。
    logOverride: { 'duplicate-object-key': 'error' },
  });
  if(out.warnings && out.warnings.length){
    for(const w of out.warnings) console.warn(`[构建警告] ${label}: ${w.text}`);
  }
  return out.code;
}
function minifyCss(code, label){
  const out = esbuild.transformSync(code, {
    loader: 'css',
    minify: true,
    legalComments: 'none',
    charset: 'utf8',
  });
  if(out.warnings && out.warnings.length){
    for(const w of out.warnings) console.warn(`[构建警告] ${label}: ${w.text}`);
  }
  return out.code;
}

// FUSE 挂载（本地开发机的 dist）偶发 EBUSY/ENOTEMPTY：不删除正在被静态服务器使用的旧目录，
// 先改名再建新目录；旧目录清理失败就留给系统/下次启动，不能因此让发版构建失败。
let previousOut = null;
if (fs.existsSync(OUT)) {
  previousOut = OUT + '.old-' + process.pid + '-' + Date.now();
  try {
    fs.renameSync(OUT, previousOut);
  } catch (_) {
    // 连改名都不行时退回逐项删除；仍然失败则直接报错，不能默默产出半套 dist。
    fs.rmSync(OUT, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 });
    previousOut = null;
  }
}
fs.mkdirSync(OUT, { recursive: true });
if (previousOut) {
  try { fs.rmSync(previousOut, { recursive: true, force: true, maxRetries: 2, retryDelay: 100 }); } catch (_) {}
}

// 1) 解析 index.html：收集本地 <script src>，生成 bundle
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const scriptRe = /<script src="([^"]+?)\?v=[\d.]+"><\/script>/g;
const srcs = [];
let m;
while ((m = scriptRe.exec(html))) {
  if (m[1].startsWith('http')) continue;      // 外部脚本不动
  srcs.push(m[1]);
}
if (srcs.length < 10) throw new Error('script 清单异常：仅解析到 ' + srcs.length + ' 个');

// v0.9.39：英文译包单独合并，主 bundle 不再包含它们。
// 匹配范围与 test_i18n.js 的 enPacks 口径一致：i18n/en-US.js + i18n/story-en-translations(-N).js。
const EN_SRC_RE = /^i18n\/(?:en-US|story-en-translations(?:-\d+)?)\.js$/;
const enSrcs = srcs.filter(src => EN_SRC_RE.test(src));
const mainSrcs = srcs.filter(src => !EN_SRC_RE.test(src));
if (enSrcs.length < 10) throw new Error('英文译包清单异常：仅解析到 ' + enSrcs.length + ' 个');

// v0.9.154：esbuild 的 duplicate-object-key 只看同一个对象字面量，看不到
// 「en-US.js 多个 Object.assign 段之间」和「14 个译包 Object.assign 合并时」的覆盖。
// 构建前按真实加载顺序扫一遍 key，任何重复都直接失败，避免译文被静默换掉。
function assertEnPacksUnique(files){
  const owners = new Map();
  const dups = [];
  for (const file of files){
    const src = fs.readFileSync(path.join(ROOT, file), 'utf8');
    const local = new Map();
    for (const m of src.matchAll(/^\s*(["'])((?:\\.|(?!\1).)*)\1\s*:/gm)){
      let key;
      try { key = vm.runInNewContext(m[1] + m[2] + m[1]); } catch { continue; }
      if (local.has(key)) dups.push(`${key}（${file} 内重复）`);
      local.set(key, true);
      if (owners.has(key)) dups.push(`${key}（${owners.get(key)} / ${file}）`);
      else owners.set(key, file);
    }
  }
  if (dups.length) throw new Error(`英文译包存在 ${dups.length} 处重复键，会让先写译文被静默覆盖：${dups.slice(0, 5).join('、')}`);
}
assertEnPacksUnique(enSrcs);
if (!mainSrcs.includes('i18n/lazy-en.js')) throw new Error('主 bundle 缺少 i18n/lazy-en.js 加载器');

// v0.9.57：路由 chunk。每个 UI 文件只能属于一个 chunk，避免重复执行导致重复绑定事件。
// 只拆「打开 App 才需要」的模块；首屏壳、锁屏、存档、启动订阅、图鉴/统计仍留在 core。
const CHUNK_DEFS = {
  life: [
    'ui/10_voicemail_groups.js',
    'ui/23_idle_hint.js',
  ],
  social: [
    'ui/08_moments.js',
    'ui/11_contacts_flashbacks.js',
    'ui/17_relationship_tasks_watch.js',
  ],
  gallery: [
    'ui/18_affection_theme_gallery_dates.js',
  ],
  growth: [
    'ui/06_album_calendar_music.js',   // v0.9.303：相册/日历/音乐随 growth chunk 懒加载，控制键初始化改为 renderMusic 内幂等绑定
    'ui/12_shop_mood.js',
    'ui/13_tarot_achievements.js',
    'ui/14_collection_puzzles.js',
    'ui/15_holiday_perspective.js',
    'ui/16_player_profile.js',
  ],
  account: [
    'ui/25_account.js',
    'ui/22_settings.js',   // v0.9.286：设置屏只在打开时渲染，从 core 挪进 account chunk（首屏 core 只剩 27B 余量）
  ],
};
// App → chunk：openApp 前先加载；没有映射的 App 全部在 core。
const APP_CHUNK = {
  phone: 'life', groups: 'life',
  moments: 'social', contacts: 'social',
  relations: 'social', tasks: 'social', watch: 'social',
  shop: 'growth', mood: 'growth', tarot: 'growth', achievements: 'growth',
  collection: 'growth', puzzles: 'growth', calendar2: 'growth', perspective: 'growth',
  player: 'growth',
  album: 'growth', calendar: 'growth', music: 'growth',
  affection: 'gallery', themes: 'gallery', endings: 'gallery', stats: 'gallery', dates: 'gallery',
  settings: 'account',
};
const chunkSrcSet = new Set(Object.values(CHUNK_DEFS).flat());
for (const src of chunkSrcSet) {
  if (!mainSrcs.includes(src)) throw new Error(`chunk 源文件不在 index.html 脚本清单中：${src}`);
}
// v0.9.61：audio/debug 不阻塞首屏。首屏先放一个无副作用的音频桩；首帧后再异步加载真身。
const LAZY_SRCS = new Set(['audio.js', 'debug.js']);
for (const src of LAZY_SRCS) {
  if (!mainSrcs.includes(src)) throw new Error(`懒加载源文件不在 index.html 脚本清单中：${src}`);
}
const coreSrcs = mainSrcs.filter(src => !chunkSrcSet.has(src) && !LAZY_SRCS.has(src));
if (coreSrcs.length < 20) throw new Error('core 源文件异常：仅 ' + coreSrcs.length + ' 个');

function mergeScripts(label, files){
  const parts = [`/* neon-heart ${label} v${VERSION} — 由 ${files.length} 个源文件按加载顺序合并（tools/build_bundle.mjs） */`];
  for (const src of files) {
    let code = fs.readFileSync(path.join(ROOT, src), 'utf8');
    // v0.5.6（F2.1）：源文件已 ES Modules 化，bundle 为传统脚本——剥离 import/export 语句
    if (src.startsWith('story/')) {
      code = code
        .replace(/^import\s+\{[^}]*\}\s+from\s+'[^']*';\s*$/gm, '')
        .replace(/^export const STORY/m, 'const STORY');
    }
    parts.push(`/* ===== ${src} ===== */\n` + code.replace(/^\s*\/\* =+ .+? =+ \*\/\s*$/, '').trimStart());
  }
  return parts.join('\n\n') + '\n';
}

// 英文包是懒加载，不在首屏关键路径；保留源文件边界注释，离线检查靠这些标记核对译包是否齐全。
const enBundle = mergeScripts('英文译包', enSrcs);

// v0.9.57：把 chunk 加载器放在 core 最前，保证 openApp 被调用前 window.__neonEnsureApp 已存在。
// 加载器只负责「按需拉取 + 去重」；chunk 自身仍是传统脚本，沿用全局函数共享模型。
const loader = `/* neon-heart v${VERSION} 首屏 chunk 加载器（由 tools/build_bundle.mjs 生成） */
(function(){
  var VERSION = ${JSON.stringify(VERSION)};
  var CHUNKS = ${JSON.stringify(Object.fromEntries(Object.keys(CHUNK_DEFS).map(name => [name, `chunks/${name}.js`])), null, 2)};
  var APP_CHUNK = ${JSON.stringify(APP_CHUNK, null, 2)};
  var states = Object.create(null);
  function isReady(name){
    return !!(states[name] && states[name].loaded);
  }
  function load(name){
    if(!CHUNKS[name]) return Promise.resolve();
    if(states[name]) return states[name].promise;
    var state = states[name] = { loaded: false, promise: null };
    state.promise = new Promise(function(resolve, reject){
      var s = document.createElement('script');
      s.src = CHUNKS[name] + '?v=' + VERSION;
      s.async = true;
      s.onload = function(){
        state.loaded = true;
        resolve();
      };
      s.onerror = function(){
        state.promise = null;
        states[name] = null;
        reject(new Error('chunk load failed: ' + name));
      };
      document.head.appendChild(s);
    });
    return state.promise;
  }
  function ensureApp(app){
    var name = APP_CHUNK[app];
    if(!name || isReady(name)) return Promise.resolve();
    return load(name);
  }
  function isAppReady(app){
    var name = APP_CHUNK[app];
    return !name || isReady(name);
  }
  function preload(){
    // 首屏稳定后再空闲预取，避免和锁屏首屏抢带宽；打开 App 时 ensureApp 仍会兜底。
    var names = Object.keys(CHUNKS);
    function next(i){
      if(i >= names.length) return;
      load(names[i]).then(function(){ next(i + 1); }, function(){ next(i + 1); });
    }
    next(0);
  }
  // v0.9.61：audio/debug 首帧后再加载，避免和锁屏首屏抢带宽；点击时立即补载。
  var LAZY = { audio: 'audio.js', debug: 'debug.js' };
  var lazyState = Object.create(null);
  function loadLazy(key){
    var src = LAZY[key];
    if(!src || lazyState[key]) return lazyState[key];
    if(key === 'audio' && window.AudioSys && !window.AudioSys.__stub) return Promise.resolve();
    if(key === 'debug' && window.NeonDebug) return Promise.resolve();
    var state = lazyState[key] = { promise: null };
    state.promise = new Promise(function(resolve, reject){
      var s = document.createElement('script');
      s.src = src + '?v=' + VERSION;
      s.async = true;
      s.onload = function(){
        if(key === 'debug' && window.NeonDebug && window.__neonEngine){
          try { window.NeonDebug.attach(window.__neonEngine); } catch(_) {}
        }
        resolve();
      };
      s.onerror = function(){ lazyState[key] = null; reject(new Error('lazy load failed: ' + key)); };
      document.head.appendChild(s);
    });
    return state.promise;
  }
  function bootLazy(){ loadLazy('audio'); loadLazy('debug'); }
  var lazyTimer = null;
  function scheduleLazy(delay){
    if(lazyTimer) return;
    lazyTimer = setTimeout(function(){ lazyTimer = null; bootLazy(); }, delay);
  }
  function firstFrameLazy(){
    // 首帧完成后再排 2.5s，确保锁屏可交互时不被 30KB 音效/调试代码抢带宽；
    // 用户提前点击时 pointerdown 会立即补载，不阻塞现有交互。
    if(typeof window.requestAnimationFrame === 'function'){
      window.requestAnimationFrame(function(){ window.requestAnimationFrame(function(){ scheduleLazy(2500); }); });
    } else scheduleLazy(2500);
  }
  if(document.readyState === 'complete') firstFrameLazy();
  else window.addEventListener('load', firstFrameLazy, { once: true });
  if(typeof window.addEventListener === 'function'){
    window.addEventListener('pointerdown', function(){ if(lazyTimer){ clearTimeout(lazyTimer); lazyTimer = null; } bootLazy(); }, { once: true, passive: true });
    window.addEventListener('touchstart', function(){ if(lazyTimer){ clearTimeout(lazyTimer); lazyTimer = null; } bootLazy(); }, { once: true, passive: true });
    window.addEventListener('keydown', function(){ if(lazyTimer){ clearTimeout(lazyTimer); lazyTimer = null; } bootLazy(); }, { once: true });
  }
  // v0.9.62：全量样式加载器从内联 script 移入 bundle，避免 CSP script-src 'self' 拦截。
  var styleHref = 'style.css?v=' + VERSION;
  var styleLoaded = false;
  function loadStyles(){
    if(styleLoaded) return;
    styleLoaded = true;
    var link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = styleHref;
    link.setAttribute('data-full-style', '1');
    link.onload = function(){ link.setAttribute('data-full-style-loaded', '1'); };
    document.head.appendChild(link);
  }
  window.__neonLoadStyles = loadStyles;
  window.addEventListener('pointerdown', loadStyles, { once: true, passive: true });
  window.addEventListener('touchstart', loadStyles, { once: true, passive: true });
  window.addEventListener('keydown', loadStyles, { once: true });
  if(document.readyState === 'complete') setTimeout(loadStyles, 2500);
  else window.addEventListener('load', function(){ setTimeout(loadStyles, 2500); }, { once: true });
  window.__neonLoadLazy = loadLazy;
  // v0.9.62：补齐 openApp/性能门使用的全局入口，否则按需 chunk 永远不会加载。
  window.__neonEnsureApp = ensureApp;
  window.__neonLoadChunk = load;
  window.__neonIsAppChunkReady = isAppReady;
  window.__neonPreloadChunks = preload;
  window.__neonChunkState = CHUNKS;
  if(typeof window.addEventListener === 'function'){
    window.addEventListener('load', function(){
      // 4 秒是给首屏交互留出的净空；3G Fast 冷启 P95 的测量点在锁屏出现时，不会被预取污染。
      setTimeout(function(){
        if(typeof window.requestIdleCallback === 'function') window.requestIdleCallback(preload, { timeout: 2000 });
        else preload();
      }, 4000);
    });
  }
})();
`;

// v0.9.61：audio.js 改成首帧后加载，先放一个同名无副作用桩，保证 ui 初始化与点击音调用不炸。
// 真正的 audio.js 加载后会整体覆盖 window.AudioSys；桩的 __stub 标记用于避免重复加载。
const audioStub = `/* v${VERSION} AudioSys 首屏桩：真实 audio.js 在首帧后异步加载并覆盖 */
window.AudioSys = window.AudioSys || {
  __stub: true,
  play(){}, startVoicemail(){}, stopVoicemail(){}, playTrack(){}, playingTrack(){ return null; }, syncTrack(){ return null; },
  isEnabled(){ return true; }, setVolume(){}, getVolumes(){ return { master: 1, music: 0.8, sfx: 1 }; },
  isBgmEnabled(){ return false; }, setSound(){}, setBgm(){}, applyTheme(){}, applyAmbience(){}
};
`;
const bundle = minifyJs(loader + audioStub + mergeScripts('bundle', coreSrcs), 'bundle');
// v0.9.81：内容哈希文件名；legacy bundle.js 改为 opt-in（默认不产出）。
// 旧 URL 仍被 0.9.78 的 SW 预缓存，去掉预缓存后再关闭默认副本，避免白白多传 477KB。
const legacyEnabled = process.env.BUILD_LEGACY_BUNDLE === '1';
const bundleSha8 = crypto.createHash('sha256').update(Buffer.from(bundle, 'utf8')).digest('hex').slice(0, 8);
const bundleName = `bundle.${bundleSha8}.js`;
fs.writeFileSync(path.join(OUT, bundleName), bundle);
if (legacyEnabled) fs.writeFileSync(path.join(OUT, 'bundle.js'), bundle);

// 写路由 chunk；chunk 之间的加载顺序由 loader 控制，但每个 chunk 内部严格按 index.html 原顺序合并。
for (const [name, files] of Object.entries(CHUNK_DEFS)) {
  const chunk = minifyJs(mergeScripts(`chunk ${name}`, files), `chunk ${name}`);
  fs.mkdirSync(path.join(OUT, 'chunks'), { recursive: true });
  fs.writeFileSync(path.join(OUT, 'chunks', `${name}.js`), chunk);
}

// 2) index.html：52 个标签 → 单 bundle 标签
const firstTag = `<script src="${srcs[0]}?v=${VERSION}"></script>`;
const lastTag = `<script src="${srcs[srcs.length - 1]}?v=${VERSION}"></script>`;
const i1 = html.indexOf(firstTag);
const i2 = html.indexOf(lastTag) + lastTag.length;
if (i1 < 0 || i2 <= i1) throw new Error('script 标签定位失败');
const bundleUrl = `${bundleName}?v=${VERSION}`;
let distHtml = html.slice(0, i1)
  + `<script src="${bundleUrl}" crossorigin></script>`
  + html.slice(i2);
// v0.9.60：把 bundle 预加载放到 <head> 最前，让 158KB 的 core 与 HTML 下载并行；
// 原来的 modulepreload 在 </body> 前，发现得太晚，无法缩短关键路径。
const headOpen = distHtml.indexOf('<head>');
if(headOpen < 0) throw new Error('index.html 缺少 <head>');
distHtml = distHtml.slice(0, headOpen + '<head>'.length)
  + `\n<link rel="preload" as="script" href="${bundleUrl}" crossorigin fetchpriority="high">`
  + distHtml.slice(headOpen + '<head>'.length);
// v0.9.59：把首屏样式内联进 index，去掉 style.css 这一个关键请求。
// 公网首访里 style TTFB 714ms 是独立往返；内联后 HTML 稍大，但省掉整段往返，首访净收益约 700ms。
const styleLinkRe = /<link rel="stylesheet" href="style\.css\?v=[\d.]+">/;
if (!styleLinkRe.test(distHtml)) throw new Error('index.html 中未找到 style.css 样式入口');
// v0.9.61：只内联锁屏/主屏需要的 CSS（到 App header 之前），其余样式首帧/首次点击后加载。
// 全量 dist/style.css 仍保留给 SW 预缓存与运行时兜底；内联部分重复加载无副作用。
const fullCss = fs.readFileSync(path.join(ROOT, 'style.css'), 'utf8');
const criticalEnd = fullCss.indexOf('/* App header */');
if (criticalEnd < 0) throw new Error('style.css 中未找到 App header 关键 CSS 分界');
const criticalCss = fullCss.slice(0, criticalEnd);
if (criticalCss.length < 5000) throw new Error('关键 CSS 片段异常：' + criticalCss.length + 'B');
const inlineCss = minifyCss(criticalCss, 'inline critical style.css').replace(/<\/style/gi, '<\\/style');
distHtml = distHtml.replace(styleLinkRe, `<style data-inline-critical="1">\n${inlineCss}\n</style>`);
// v0.9.63：OG/Twitter/robots/sitemap 的域名统一从 SITE_ORIGIN 注入。
// 源码保留 __SITE_ORIGIN__ 占位符；换域名时只传环境变量，不再手改三份文件。
// v0.9.14：删除 v0.7.8 的「构建期把 og 地址改写成抱脸 Space」逻辑。
// 原因：抱脸 Space 已停在 v0.9.0 且令牌失效，唯一在维护的入口是 Instabox；
// 无条件重写会让分享卡片永远落到旧站（本轮就是这样发现线上 og:url 指向 hf.space 的）。
// 现在 og 地址由 SITE_ORIGIN 决定，并由 tools/live-check.mjs 的 linkPreview 校验 host。
distHtml = distHtml.split('__SITE_ORIGIN__').join(SITE_ORIGIN);
if (distHtml.includes('__SITE_ORIGIN__')) throw new Error('dist/index.html 仍有未替换的 __SITE_ORIGIN__');
if (!/property="og:url" content="https?:\/\/[^"]+"/.test(distHtml)) throw new Error('og:url 缺失或不是绝对地址');
fs.writeFileSync(path.join(OUT, 'index.html'), distHtml);
// 构建产物版本文件：静态部署后 /VERSION 可直接读取，不需要 Node 服务。
fs.writeFileSync(path.join(OUT, 'VERSION'), VERSION);

// 纯静态托管探针：/api/health 依赖 Cloudflare Functions，GitHub Pages 等静态站读这个文件。
// cache_hint 只表达建议值，实际响应头仍由托管方决定（GitHub Pages 不读 _headers）。
const health = {
  service: 'neon-static',
  mode: 'static',
  version: VERSION,
  git_commit_short: gitShortCommit(),
  built_at: new Date().toISOString(),
  cache_hint: 'no-store',
};
fs.writeFileSync(path.join(OUT, 'health.json'), `${JSON.stringify(health, null, 2)}\n`, 'utf8');

// 3) sw.js：预缓存清单 = 首屏 core + 路由 chunk；英文包不进 precache，首次切换时走网络并由运行时缓存。
// v0.9.57：chunk 也必须预缓存，否则离线时打开电话/朋友圈等 App 会 404；它们只在 SW install 阶段下载，
// 不占首屏关键路径。
const sw = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
const swLines = sw.split('\n').filter(l => !/^\s*'\.\/[^']+\.js',\s*$/.test(l));
const anchorLine = swLines.findIndex(l => l.includes("style.css"));
if (anchorLine < 0) throw new Error('sw.js 中未找到 style.css 锚点');
const precacheChunkLines = Object.keys(CHUNK_DEFS).map(name => `  './chunks/${name}.js',`);
const precacheLazyLines = [...LAZY_SRCS].map(src => `  './${src}',`);
// 默认只预缓存 hashed 文件；只有显式 BUILD_LEGACY_BUNDLE=1 才同时预缓存 legacy 副本。
const precacheBundleLines = [`  './${bundleName}',`];
if (legacyEnabled) precacheBundleLines.push("  './bundle.js',");
swLines.splice(anchorLine, 0, ...precacheBundleLines, ...precacheChunkLines, ...precacheLazyLines);
const swDist = swLines.join('\n').replace(/neon-heart-v[\d.]+/, `neon-heart-v${VERSION}`);
const requiredPrecache = [`./${bundleName}`, ...(legacyEnabled ? ['./bundle.js'] : []), './chunks/life.js', './audio.js', './debug.js'];
if (!requiredPrecache.every(item => swDist.includes(item)) || swDist === sw) throw new Error('sw.js 预缓存清单替换失败');
if (!legacyEnabled && swDist.includes('./bundle.js')) throw new Error('未启用 legacy 时 sw.js 不应包含 ./bundle.js');
fs.writeFileSync(path.join(OUT, 'sw.js'), swDist);

// 4) 其余静态资产原样复制
function cp(src, dest) {
  const s = path.join(ROOT, src);
  const d = path.join(OUT, dest || src);
  fs.mkdirSync(path.dirname(d), { recursive: true });
  if (fs.statSync(s).isDirectory()) {
    for (const n of fs.readdirSync(s)) cp(path.join(src, n), path.join(dest || src, n));
  } else fs.copyFileSync(s, d);
}
// v0.9.14：manifest-en.json 是新增的双语清单，漏掉会导致英文玩家切语言后清单 404
// v0.9.63：加入 Cloudflare Pages 的 _headers / _redirects / 404.html，并把 robots/sitemap 的域名注入。
for (const f of ['manifest.json', 'manifest-en.json', 'privacy.html', 'privacy-en.html', 'robots.txt', 'sitemap.xml', '_headers', '_redirects', '404.html']) {
  if (!fs.existsSync(path.join(ROOT, f))) throw new Error(`构建缺少发布文件：${f}`);
  cp(f);
  if (f === 'robots.txt' || f === 'sitemap.xml') {
    const outFile = path.join(OUT, f);
    const replaced = fs.readFileSync(outFile, 'utf8').split('__SITE_ORIGIN__').join(SITE_ORIGIN);
    if (replaced.includes('__SITE_ORIGIN__')) throw new Error(`${f} 仍有未替换的 __SITE_ORIGIN__`);
    fs.writeFileSync(outFile, replaced);
  }
}
// 内容哈希文件必须走 immutable 长缓存；_headers 无法写通配符（静态预检会拒绝
// /bundle.*.js 这种星号位置），所以构建时把本次精确文件名追加到 dist/_headers。
fs.appendFileSync(path.join(OUT, '_headers'), `\n/${bundleName}\n  Cache-Control: public, max-age=31536000, immutable\n`);
// 分享卡片、robots、sitemap 必须使用同一个站点 origin，避免迁移后一半新域名一半旧域名。
for (const f of ['robots.txt', 'sitemap.xml']) {
  if (!fs.readFileSync(path.join(OUT, f), 'utf8').includes(SITE_ORIGIN)) throw new Error(`${f} 未注入 SITE_ORIGIN`);
}
for (const d of ['i18n', 'assets']) cp(d);
// v0.9.61：audio/debug 从 bundle 拆出，单独发布；SW 预缓存它们，离线仍可用。
for (const f of ['audio.js', 'debug.js']) {
  fs.writeFileSync(path.join(OUT, f), minifyJs(fs.readFileSync(path.join(ROOT, f), 'utf8'), f));
}
// v0.9.60：style.css 仍保留在 dist 供运行时/离线兜底，但发布版也压缩。
fs.writeFileSync(path.join(OUT, 'style.css'), minifyCss(fullCss, 'style.css'));
// 英文单包写入 dist/i18n，源目录不生成，避免开发期误把生成物当源文件。
fs.writeFileSync(path.join(OUT, 'i18n', 'en-US.bundle.js'), enBundle);

// GitHub Pages 需要 .nojekyll，避免下划线开头的资源被 Jekyll 忽略
fs.writeFileSync(path.join(OUT, '.nojekyll'), '');

// 5) 产物报告
const size = p => (fs.statSync(path.join(OUT, p)).size / 1024).toFixed(0);
console.log(`✓ dist/${bundleName} ${size(bundleName)}KB（core ${coreSrcs.length} 源文件，sha256=${bundleSha8}）`);
if (legacyEnabled) console.log(`✓ dist/bundle.js ${size('bundle.js')}KB（同内容兼容副本，BUILD_LEGACY_BUNDLE=1）`);
else console.log('✓ legacy bundle skipped（默认不产出；需要兼容副本时设 BUILD_LEGACY_BUNDLE=1）');
for (const name of Object.keys(CHUNK_DEFS)) {
  console.log(`✓ dist/chunks/${name}.js ${size(`chunks/${name}.js`)}KB（${CHUNK_DEFS[name].length} 源文件）`);
}
console.log(`✓ dist/i18n/en-US.bundle.js ${size('i18n/en-US.bundle.js')}KB（${enSrcs.length} 个英文译包合并）`);
console.log(`✓ dist/index.html（core + head preload + 内联关键 CSS + 懒加载全量 CSS）`);
console.log(`✓ dist/VERSION（${VERSION}）`);
console.log(`✓ dist/health.json（纯静态版本探针：version=${VERSION}）`);
console.log(`✓ dist/_headers / dist/_redirects / dist/404.html（Cloudflare Pages 迁移前置）`);
console.log(`✓ dist/robots.txt / dist/sitemap.xml（SITE_ORIGIN=${SITE_ORIGIN}）`);
console.log(`✓ dist/sw.js（core + ${Object.keys(CHUNK_DEFS).length} 个 chunk 预缓存）`);
const total = (function walk(d){ let t=0; for(const n of fs.readdirSync(d)){ const p=path.join(d,n); if(fs.statSync(p).isDirectory()) t+=walk(p); else t+=fs.statSync(p).size; } return t; })(OUT);
console.log(`✓ dist 总体积 ${(total/1024/1024).toFixed(2)}MB`);
