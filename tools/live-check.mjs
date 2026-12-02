import path from 'node:path';
import httpMod from 'node:http';
import httpsMod from 'node:https';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { launchBrowser } from './browser.mjs';

const BASE = process.env.BASE || 'https://xbzsb-neon-heart.static.hf.space/index.html';
const OUT = process.env.OUT || path.join(process.cwd(), 'qa-shots', 'live');
fs.mkdirSync(OUT, { recursive: true });

const browser = await launchBrowser({ headless: true });
const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const page = await context.newPage();
const errors = [];
const failed = [];
page.on('console', m => { if (m.type() === 'error') errors.push(m.text().slice(0, 200)); });
page.on('pageerror', e => errors.push('pageerror: ' + String(e).slice(0, 200)));
page.on('requestfailed', r => failed.push(r.url() + ' :: ' + (r.failure() && r.failure().errorText)));
page.on('response', r => { if (r.status() >= 400) failed.push(r.status() + ' ' + r.url()); });

const out = { base: BASE, steps: [] };
await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 60000 });
await page.waitForSelector('#lock-screen', { visible: true, timeout: 30000 });
out.title = await page.title();
out.version = await page.evaluate(() => document.querySelector('meta[name="version"]')?.content || '');
out.scripts = await page.evaluate(() => [...document.querySelectorAll('script[src]')].map(s => s.getAttribute('src')));
try { out.localVersion = fs.readFileSync(path.join(process.cwd(), 'VERSION'), 'utf8').trim(); } catch(_) {}
out.versionMatch = out.localVersion ? String(out.version).replace(/^v/, '') === out.localVersion : null;
await page.screenshot({ path: path.join(OUT, '01-lock.png') });
out.steps.push('lock-visible');

await page.click('#lock-screen');
await page.waitForSelector('#home-screen.active', { timeout: 15000 });
out.appCount = await page.evaluate(() => document.querySelectorAll('[data-app]').length);
await page.screenshot({ path: path.join(OUT, '02-home.png') });
out.steps.push('home-unlocked');

await page.click('[data-app="messages"]');
await page.waitForSelector('#messages-app.active', { timeout: 10000 });
out.convCount = await page.evaluate(() => document.querySelectorAll('.conv-item').length);
await page.screenshot({ path: path.join(OUT, '03-messages.png') });
out.steps.push('messages-open');

if (out.convCount > 0) {
  await page.click('.conv-item');
  await page.waitForSelector('#chat-screen.active', { timeout: 10000 });
  await page.waitForTimeout(800);
  out.chatName = await page.evaluate(() => document.getElementById('chat-name')?.textContent || '');
  out.bubbleCount = await page.evaluate(() => document.querySelectorAll('#chat-body .msg').length);
  await page.screenshot({ path: path.join(OUT, '04-chat.png') });
  out.steps.push('chat-open');
}

out.swControlled = await page.evaluate(() => !!(navigator.serviceWorker && navigator.serviceWorker.controller));
// v0.9.24：把「四条线的坏结局第 14 天」变成线上可核对的标记。
// 背景：这些内容是纯数据，部署时 bundle.js 没换、或换了旧的，页面照样能开，玩家只是看不到新早晨；
// 光看版本号不够（版本号在 index.html 与 /api/health 里，bundle 可能是旧的）。
// 这里直接在被服务的 bundle 文本里找开场事件与分支 flag，缺一个就记进 failed。
// v0.9.25：第 15 天的两条沈砚链也纳入同一份清单。
// v0.9.29：按 day14 / day15 分组，缺标记时能一眼看出是哪一天的哪条线。
const DAY14_MARKERS = [
  'day14_shenyan_bad',
  'day14_luci_bad_develop',
  'day14_luci_bad_keep',
  'day14_jiangyu_bad_buy',
  'day14_jiangyu_bad_cup',
  'day14_solo_bad_reply',
  'day14_solo_bad_silent',
];
const DAY15_MARKERS = [
  'day15_shenyan',
  'day15_shenyan_bad',
  'day15_luci',
  'day15_luci_bad',
  'day15_jiangyu',
  'day15_jiangyu_bad',
  'day15_solo',
];
const CONTENT_MARKERS = [...DAY14_MARKERS, ...DAY15_MARKERS];
const markerGroup = (list, found) => {
  const missing = list.filter(m => !found[m]);
  const markers = {};
  list.forEach(m => { markers[m] = !!found[m]; });
  return { checked: list.length, markers, missing, ok: missing.length === 0 };
};
out.storySync = null;
out.bundle = null;
const bundleSrc = (out.scripts || []).find(s => /bundle\.js/.test(s));
if (bundleSrc) {
  try {
    const res = await context.request.get(new URL(bundleSrc, BASE).href, { timeout: 60000 });
    if (res.ok()) {
      const buf = await res.body();
      const hash = crypto.createHash('sha256').update(buf).digest('hex');
      const localBundle = path.join(process.cwd(), 'dist', 'bundle.js');
      const localHash = fs.existsSync(localBundle) ? crypto.createHash('sha256').update(fs.readFileSync(localBundle)).digest('hex') : null;
      out.bundle = { url: new URL(bundleSrc, BASE).href, size: buf.length, hash: hash.slice(0, 16), localHash: localHash && localHash.slice(0, 16), match: localHash ? hash === localHash : null };
      const text = buf.toString('utf8');
      const found = {};
      for (const m of CONTENT_MARKERS) found[m] = text.includes(m);
      const missing = CONTENT_MARKERS.filter(m => !found[m]);
      out.storySync = {
        checked: CONTENT_MARKERS.length, markers: found, missing, ok: missing.length === 0,
        groups: {
          day14: markerGroup(DAY14_MARKERS, found),
          day15: markerGroup(DAY15_MARKERS, found),
        },
      };
    }
  } catch (_) {}
}
// v0.9.15：压缩回归断言。
// v0.9.14 给静态资源加了 brotli/gzip（998KB→216KB，线上 56 秒→15 秒），但巡检没有检查这一层：
// 一旦 serveStatic 被改坏、或部署漏了 server/index.mjs，页面会悄悄退回未压缩，只在玩家那里表现为「很慢」。
// 这里用裸 http(s) 请求读响应头（Playwright 的 request 会自动解压并抹掉 content-encoding，读不到真相）。
async function probeCompression(target){
  return new Promise(resolve => {
    let mod;
    let u;
    try { u = new URL(target); mod = u.protocol === 'https:' ? httpsMod : httpMod; } catch(_) { return resolve(null); }
    const req = mod.request(u, { method: 'GET', headers: { 'Accept-Encoding': 'br, gzip' } }, res => {
      const headers = res.headers;
      res.destroy();
      resolve({
        encoding: String(headers['content-encoding'] || 'none'),
        contentLength: Number(headers['content-length'] || 0) || null,
        vary: String(headers['vary'] || ''),
        etag: String(headers['etag'] || ''),
      });
    });
    req.setTimeout(60000, () => { req.destroy(); resolve(null); });
    req.on('error', () => resolve(null));
    req.end();
  });
}
out.compression = null;
if (bundleSrc) {
  const probe = await probeCompression(new URL(bundleSrc, BASE).href);
  if (probe) {
    out.compression = {
      ...probe,
      // 服务端支持 br，浏览器也声明了 br，正常结果就应该是 br；gzip 说明只走了回退
      compressed: probe.encoding === 'br' || probe.encoding === 'gzip',
      // 与解压后的真实体积比：br 大约 0.2 上下，接近 1 说明没压
      ratio: probe.contentLength && out.bundle ? Number((probe.contentLength / out.bundle.size).toFixed(2)) : null,
    };
  }
}
out.errors = [...new Set(errors)].slice(0, 20);
if (out.storySync && !out.storySync.ok) {
  const detail = ['day14', 'day15']
    .filter(g => !out.storySync.groups[g].ok)
    .map(g => `${g}=[${out.storySync.groups[g].missing.join(', ')}]`)
    .join('; ');
  failed.push('bundle 缺少内容标记：' + detail);
}
out.failed = [...new Set(failed)].slice(0, 20);

// v0.9.13：README 声明与线上实际版本比对。
// 背景：README 的「线上 **vX**」是人工写的，此前多次滞后于真实部署（v0.9.9 写成 v0.9.10 已部署、
// 提交号写成 3780fb1 实际已在 10813c3）。这里把声明变成可机检项，跑一次就知道该改哪边。
try {
  const readme = fs.readFileSync(path.join(process.cwd(), 'README.md'), 'utf8');
  const declared = (readme.match(/线上\s*\*\*v([0-9]+(?:\.[0-9]+)+)\*\*/) || [])[1] || null;
  const apiBase = BASE.replace(/\/index\.html$/, '').replace(/\/$/, '');
  let healthVersion = null;
  try {
    const res = await context.request.get(apiBase + '/api/health', { timeout: 20000 });
    if (res.ok()) healthVersion = (await res.json()).version || null;
  } catch (_) { /* 纯静态部署（抱脸 / Pages）没有接口，跳过 */ }
  out.versionSync = {
    readmeDeclared: declared,
    healthVersion,
    localVersion: out.localVersion,
    healthMatch: healthVersion && out.localVersion ? healthVersion === out.localVersion : null,
    readmeMatch: declared && healthVersion ? declared === healthVersion : null,
    // v0.9.24：版本对得上、内容却是旧的，是这个项目最容易漏的一种「假同步」——这里一并报出来
    // v0.9.25：标记清单扩到第 15 天，字段名从 badDay14 改成 contentMarkers
    contentMarkers: out.storySync ? { ok: out.storySync.ok, missing: out.storySync.missing } : null,
  };
} catch (_) { out.versionSync = null; }

// v0.9.14：分享卡片（og / twitter）里的绝对地址必须指向当前入口。
// 背景：og:url 与 og:image 原本写死旧自有服务器 oh.sbbz.tech:9443，服务器废弃后分享出去的卡片图和链接全是死的，
// 而且这种「静态文本里的地址」不会因为部署新代码而变，只能靠检查发现。
try {
  const html = await context.request.get(BASE, { timeout: 20000 }).then(r => r.text());
  const pick = name => (html.match(new RegExp(`<meta property="${name}" content="([^"]+)"`)) || [])[1] || null;
  const ogUrl = pick('og:url');
  const ogImage = pick('og:image');
  const hostOf = u => { try { return new URL(u).host; } catch (_) { return null; } };
  const baseHost = hostOf(BASE);
  const deadHosts = new Set(['oh.sbbz.tech', 'uw.sbbz.tech', 'ue.sbbz.tech']);
  out.linkPreview = {
    ogUrl,
    ogImage,
    hostMatch: ogUrl ? hostOf(ogUrl) === baseHost : null,
    imageHostMatch: ogImage ? hostOf(ogImage) === baseHost : null,
    deadHost: [ogUrl, ogImage].some(u => u && deadHosts.has(hostOf(u))),
  };
} catch (_) { out.linkPreview = null; }

fs.writeFileSync(path.join(OUT, 'result.json'), JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, null, 2));
await browser.close();