/* 设置屏（account 路由 chunk）在**真实构建产物 × 三内核**下能用（v0.9.287）
 *
 * 为什么需要这一条：
 *   v0.9.286 把 `ui/22_settings.js` 从 core 挪进 account chunk，但当时的三层验证都有洞：
 *   ① `tools/test-settings-chunk.mjs` 只对 dist 做**静态**字符串核对（结构没回退，但没跑）；
 *   ② Playwright 用例跑的是仓库根源码（开发态根本没有 chunk，`__neonIsAppChunkReady` 都不存在）；
 *   ③ 我手工对 gh-pages 预览站跑过一次 chromium 探针（一次性，不入库、也没覆盖 firefox/webkit）。
 *   于是「chunk 守卫在 Firefox/WebKit 上一样能接住」这件事**从来没被验证过**——chunk 加载走
 *   `fetch` + `eval`/script 注入，正是三内核差异最容易暴露的地方。
 *
 * 这条脚本：起本地静态服务 → 托管 dist → 三内核各跑两段真实玩家路径：
 *   ① 冷启带玩家偏好（减弱动效 + 英文）→ 断言偏好**在启动就生效**、切回中文后已渲染文本真的重译；
 *   ② 解锁 → 点设置 → 改音量 → 断言 chunk 按需请求、设置屏渲染完整、滑块生效落盘、无脚本错误。
 *
 * 第①段是 v0.9.287 补的：v0.9.286 把 22 整个文件挪进 chunk 时，连带把 `applyPersistedSettings()`
 * 和 `i18nchange` 重渲染监听也挪走了，导致**减弱动效失效、英文玩家冷启回到中文**（开发态源码没有 chunk，
 * 现有 Playwright 用例全绿也发现不了；只有 dist 才暴露）。
 *
 * 用法：node tools/test-settings-chunk-e2e.mjs [--engine chromium,firefox,webkit]
 */
/* global I18N, AudioSys, Event */
import http from 'node:http';
import { createReadStream, existsSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist');

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon',
  '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.wav': 'audio/wav', '.webmanifest': 'application/manifest+json',
  '.txt': 'text/plain; charset=utf-8', '.woff2': 'font/woff2',
};

if (!existsSync(path.join(DIST, 'index.html'))) {
  console.error('✗ 设置屏三内核 e2e：dist/index.html 不存在，请先 node tools/build_bundle.mjs');
  process.exit(1);
}

const server = http.createServer((req, res) => {
  const urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
  let file = path.join(DIST, urlPath === '/' ? 'index.html' : urlPath);
  if (!file.startsWith(DIST)) { res.writeHead(403).end(); return; }
  if (!existsSync(file) || statSync(file).isDirectory()) {
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }).end('not found');
    return;
  }
  res.writeHead(200, {
    'content-type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
    'cache-control': 'no-store',   // 每次都读最新产物，避免 SW/缓存在同一轮里串味
    'service-worker-allowed': '/',
    // WebKit 对 Service Worker 脚本的加载比 Chromium 严：缺这条会报
    // 「Cannot load .../sw.js due to access control checks」，属本地测试服务的坑，不是产品缺陷
    'access-control-allow-origin': '*',
  });
  createReadStream(file).pipe(res);
});

const enginesArg = process.argv.find(a => a.startsWith('--engine'));
const engines = enginesArg
  ? enginesArg.split('=')[1].split(',').map(s => s.trim()).filter(Boolean)
  : ['chromium', 'firefox', 'webkit'];

const { chromium, firefox, webkit } = await import('playwright');
const TYPE = { chromium, firefox, webkit };

const fails = [];
const results = [];

await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const port = server.address().port;
const base = `http://127.0.0.1:${port}`;

for (const name of engines) {
  const started = Date.now();
  let browser;
  try {
    browser = await TYPE[name].launch();
    const page = await browser.newPage();
    const chunkReqs = [];
    const pageErrors = [];
    page.on('request', r => { if (r.url().includes('/chunks/')) chunkReqs.push(r.url()); });
    page.on('pageerror', e => pageErrors.push(String(e).slice(0, 200)));

    // ---- ① 冷启带偏好：设置屏在 chunk 里，但玩家偏好必须启动即生效 ----
    await page.goto(`${base}/index.html`, { waitUntil: 'load', timeout: 30000 });
    await page.waitForSelector('#lock-screen', { timeout: 30000 });
    await page.evaluate(() => { localStorage.setItem('neon_reduce_motion', '1'); localStorage.setItem('neon_lang', 'en-US'); });
    await page.goto(`${base}/index.html`, { waitUntil: 'load', timeout: 30000 });
    await page.waitForSelector('#lock-screen', { timeout: 30000 });
    await page.waitForTimeout(2200);
    const boot = await page.evaluate(() => ({
      reduce: document.body.classList.contains('reduce-motion'),
      lang: (window.I18N && I18N.getLang) ? I18N.getLang() : 'n/a',
      lockDate: (document.getElementById('lock-date') || {}).textContent || '',
    }));
    if (!boot.reduce) fails.push(`${name}: 冷启未应用「减弱动效」（body 没有 reduce-motion）`);
    if (boot.lang !== 'en-US') fails.push(`${name}: 冷启未恢复英文（I18N=${boot.lang}），英文玩家会掉回中文首屏`);
    if (/[月日]/.test(boot.lockDate)) fails.push(`${name}: 英文模式下锁屏日期仍是中文「${boot.lockDate}」`);
    // 切回中文：已渲染文本必须重译（这条监听器也在 core，不能跟着设置屏进 chunk）
    await page.evaluate(() => window.I18N && I18N.setLang && I18N.setLang('zh-CN'));
    await page.waitForTimeout(900);
    const switched = await page.evaluate(() => (document.getElementById('lock-date') || {}).textContent || '');
    if (!/月/.test(switched)) fails.push(`${name}: 切回中文后锁屏日期没重译（仍是「${switched}」）——i18nchange 重渲染监听丢了`);
    await page.evaluate(() => { localStorage.removeItem('neon_reduce_motion'); localStorage.setItem('neon_lang', 'zh-CN'); });

    // ---- ② 设置屏：chunk 按需加载 + 渲染完整 + 滑块生效 ----
    await page.goto(`${base}/index.html`, { waitUntil: 'load', timeout: 30000 });
    await page.waitForSelector('#lock-screen', { timeout: 30000 });
    await page.waitForTimeout(1200);
    await page.click('#lock-screen');
    await page.waitForTimeout(600);

    // 解锁后、开设置前：设置屏的代码不该已经下载下来（首屏不为它付费）
    const readyBefore = await page.evaluate(() => (window.__neonIsAppChunkReady ? window.__neonIsAppChunkReady('settings') : 'no-hook'));
    if (readyBefore === true) fails.push(`${name}: 打开设置屏之前 account chunk 就已就绪——设置屏又回到首屏了`);

    await page.click('[data-app="settings"]');
    await page.waitForSelector('#settings-app.active', { timeout: 25000 });

    const shape = await page.evaluate(() => ({
      inputs: document.querySelectorAll('#settings-body input').length,
      langRadios: document.querySelectorAll('input[name="set-lang"]').length,
      hasVol: !!document.getElementById('set-vol-master'),
      groups: document.querySelectorAll('#settings-body .set-group').length,
      chunkReady: window.__neonIsAppChunkReady ? window.__neonIsAppChunkReady('settings') : 'no-hook',
    }));
    if (shape.groups < 3) fails.push(`${name}: 设置屏只有 ${shape.groups} 组，渲染不完整（空壳屏）`);
    if (!shape.hasVol) fails.push(`${name}: 找不到音量滑块 #set-vol-master`);
    if (shape.langRadios !== 2) fails.push(`${name}: 语言单选项应为 2 个，实际 ${shape.langRadios}`);
    if (shape.chunkReady !== true) fails.push(`${name}: 设置屏已打开但 chunk 未就绪（${shape.chunkReady}）`);

    // 真改一次音量：证明 chunk 里绑的事件是活的（不是只渲染了静态 DOM）
    const vol = await page.evaluate(() => {
      const before = AudioSys.getVolumes().master;
      const el = document.getElementById('set-vol-master');
      el.value = '37';
      el.dispatchEvent(new Event('input', { bubbles: true }));
      return { before, after: AudioSys.getVolumes().master, saved: localStorage.getItem('neon_vol') };
    });
    if (typeof vol.after !== 'number' || Math.abs(vol.after - 0.37) > 0.001) {
      fails.push(`${name}: 滑块没改到音量（${vol.before} → ${vol.after}）`);
    }
    if (!vol.saved || !vol.saved.includes('0.37')) fails.push(`${name}: 音量没落盘（neon_vol=${vol.saved}）`);

    if (!chunkReqs.some(u => u.includes('/chunks/account'))) fails.push(`${name}: 没请求过 chunks/account.js（chunk 路径或 SW 缓存有问题）`);
    // sw.js 的注册失败只在本地这套极简静态服务上出现（WebKit 的 SW 访问检查更严），与产品行为无关
    const realErrors = pageErrors.filter(e => !/favicon/i.test(e) && !/sw\.js/i.test(e));
    if (realErrors.length) fails.push(`${name}: 页面脚本报错 ${realErrors[0]}`);

    // ---- ③ v0.9.341：chunk 首次加载期间来定时来电，chunk 到达后不能把正在响的来电屏切走 ----
    // 旧实现 `__neonEnsureApp(app).then(()=>openApp(app))` 不校验加载期间画面是否被来电/弹窗接管，
    // 慢网首次点 App 时会在 chunk 到达后强行 showScreen(app)：来电屏被切走、25 秒计时继续，玩家漏接。
    // 用独立 context 并禁用 SW：同浏览器前面场景注册的 SW 会直接从缓存回 chunk，绕过 route 延迟，测不到竞态窗口。
    const context3 = await browser.newContext({ serviceWorkers: 'block' });
    const p3 = await context3.newPage();
    const errs3 = [];
    p3.on('pageerror', e => errs3.push(String(e)));
    let chunkRouteHits3 = 0;
    await p3.route('**/chunks/account.js*', async route => {
      chunkRouteHits3++;
      await new Promise(r => setTimeout(r, 1000)); // 模拟慢网：延迟 1 秒返回分块
      await route.continue();
    });
    await p3.goto(`${base}/index.html`, { waitUntil: 'load', timeout: 30000 });
    await p3.waitForSelector('#lock-screen', { timeout: 30000 });
    await p3.waitForTimeout(350);
    await p3.click('#lock-screen');
    await p3.waitForSelector('#home-screen.active');
    await p3.waitForTimeout(200);
    const readyBefore3 = await p3.evaluate(() => (window.__neonIsAppChunkReady ? window.__neonIsAppChunkReady('settings') : 'no-hook'));
    if (readyBefore3 !== false) fails.push(`${name}: 竞态场景开跑前 account chunk 已就绪（${readyBefore3}），延迟来电未落在加载窗口`);
    await p3.click('[data-app="settings"]'); // 触发 account chunk 加载，被 route 延迟 1 秒
    await p3.waitForTimeout(150);
    const raceCallId = await p3.evaluate(() => {
      const e = window.__neonEngine;
      const id = Object.keys(e.story.events || {}).find(k => e.story.events[k] && e.story.events[k].type === 'call');
      e.triggerCall(id);
      return id;
    });
    await p3.waitForSelector('#incoming-call.active', { timeout: 4000 });
    await p3.waitForTimeout(1600); // 等延迟的 chunk 到达并跑完旧的 .then 回调（若有）
    const race = await p3.evaluate(() => {
      const call = document.getElementById('incoming-call');
      const accept = call.querySelector('[data-call="accept"]');
      const r = accept ? accept.getBoundingClientRect() : { width: 0, height: 0 };
      return {
        active: document.querySelector('.screen.active')?.id || '',
        callActive: call.classList.contains('active'),
        settingsActive: document.getElementById('settings-app').classList.contains('active'),
        callInert: !!call.closest('[inert]'),
        acceptClickable: !!accept && !accept.disabled && r.width > 0 && r.height > 0,
        pendingCalls: (window.__neonEngine.getPendingInteractions?.() || []).filter(x => x.type === 'call').length,
        settingsReady: window.__neonIsAppChunkReady ? window.__neonIsAppChunkReady('settings') : 'no-hook',
        chunks: window.__neonChunkState ? Object.keys(window.__neonChunkState) : [],
      };
    });
    if (chunkRouteHits3 < 1) fails.push(`${name}: 延迟分块的 route 未被命中（chunk 请求数为 0，竞态场景未生效）`);
    if (race.active !== 'incoming-call' || !race.callActive || race.settingsActive
      || race.callInert || !race.acceptClickable || race.pendingCalls < 1 || race.settingsReady !== true) {
      fails.push(`${name}: 分块加载期间来电被 chunk 回调抢屏（active=${race.active} callActive=${race.callActive} settingsActive=${race.settingsActive} callInert=${race.callInert} acceptClickable=${race.acceptClickable} pendingCalls=${race.pendingCalls} settingsReady=${race.settingsReady} routeHits=${chunkRouteHits3} call=${raceCallId}）`);
    } else {
      // 真实点点挂断，确认来电屏仍可交互并回到主屏，且挂起来电已被清掉
      await p3.click('#incoming-call [data-call="decline"]');
      await p3.waitForSelector('#home-screen.active', { timeout: 5000 });
      const afterDecline = await p3.evaluate(() => ({
        active: document.querySelector('.screen.active')?.id || '',
        pendingCalls: (window.__neonEngine.getPendingInteractions?.() || []).filter(x => x.type === 'call').length,
      }));
      if (afterDecline.active !== 'home-screen' || afterDecline.pendingCalls !== 0) {
        fails.push(`${name}: 分块竞态后真实挂断未回到主屏/未清掉来电（active=${afterDecline.active} pendingCalls=${afterDecline.pendingCalls}）`);
      }
    }
    const realErrors3 = errs3.filter(e => !/favicon/i.test(e) && !/sw\.js/i.test(e));
    if (realErrors3.length) fails.push(`${name}: 分块竞态场景页面脚本报错 ${realErrors3[0]}`);
    await context3.close();

    results.push(`${name}: 偏好 减弱动效=${boot.reduce} 语言=${boot.lang} / 组 ${shape.groups} / input ${shape.inputs} / 音量 ${vol.before}→${vol.after} / chunk ${chunkReqs.filter(u => u.includes('account')).length} 次 / 分块延迟来电 active=${race.active} ready=${race.settingsReady} hits=${chunkRouteHits3} / ${((Date.now() - started) / 1000).toFixed(1)}s`);
  } catch (error) {
    fails.push(`${name}: 执行异常 ${String(error).split('\n')[0].slice(0, 200)}`);
  } finally {
    if (browser) await browser.close();
  }
}

server.close();

for (const line of results) console.log(`  · ${line}`);
if (fails.length) {
  console.error(`✗ 设置屏三内核 e2e 失败（${engines.join('/')}）：${fails.join('；')}`);
  process.exit(1);
}
console.log(`✓ 设置屏三内核 e2e 通过（${engines.join(' / ')}：冷启偏好生效、切语言重译、chunk 按需加载、渲染完整、滑块生效落盘、分块延迟时来电不被抢屏）`);
