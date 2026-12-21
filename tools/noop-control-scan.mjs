#!/usr/bin/env node
/* ===== 死按钮巡检（noop-control-scan）=====
 * 目的：把「每个可点控件点下去必须有可见结果」变成可重复执行的巡检，而不是一次性脚本。
 * 缘起（v0.9.213）：音乐 App 的 ⏮ / ▶ / ⏭ 三个按钮在 index.html 里存在、全仓库却没有任何事件绑定，
 * 点歌也只改引擎状态不重渲染——玩家看到的是「按钮点了完全没反应」。这类缺陷功能测试不会红，
 * 只有「点一下看有没有变化」才能发现。
 *
 * 做法：逐个应用首层枚举可见的 `button:not([disabled])` 与 `[data-action]:not([disabled])`，
 *       每次只点一个（点前重新进入该应用），比对点击前后的「屏 ID / innerText / toast」；
 *       v0.9.217 起再叠一层逐帧采样（点后 900ms 内每个动画帧比一次），因为有的控件只会「闪一下就回去」——
 *       设置页「重新连接」先渲染「正在连接账号服务…」，本机 abort 太快（实测 2ms 出现 / 18ms 回到原卡），
 *       前后快照完全看不见，被误判成死按钮。只认「内容真的不同」，单纯重绘同样内容（空列表筛选）不算有反应。
 *
 * 用法：
 *   node test_server.js &                       # 先起本地服务（默认 4187）
 *   node tools/noop-control-scan.mjs            # 中文、默认 390×844
 *   node tools/noop-control-scan.mjs --lang en-US --json
 *   node tools/noop-control-scan.mjs --strict   # 出现「未登记」的候选时退出码 1
 *   node tools/noop-control-scan.mjs --selftest # 自检：注入一个真·死按钮，必须被抓到（抓不到退出码 1）
 *   node tools/noop-control-scan.mjs --deep    # 顺带扫第二层：聊天会话、相册照片查看器
 *   node tools/noop-control-scan.mjs --base http://127.0.0.1:4199  # 扫 dist 生产形态 bundle（需 ?debug=1 暴露测试钩子）
 *
 * 判定口径：
 *   - 只枚举「真的看得见」的控件（display:none / 零尺寸跳过），隐藏按钮不算死按钮；
 *   - 已激活的 tab（点击后仍 active）不算缺陷；
 *   - 打开文件选择框 / 触发下载 / 弹系统确认框被自动取消的，登记在 ALLOW 里并写明原因；
 *   - 其余一律算「未登记候选」，需要人工确认是真缺陷还是新登记的合理无变化；
 *   - 静态服务器没有账号接口时 /api/health 会 404：资源级 4xx/5xx 只记在 httpErrors，不算 pageErrors（错误 ≠ 死按钮）。
 * 退出码：0 正常（含发现候选但不 strict）；1 --strict 下出现未登记候选 / 参数或环境错误。
 */
'use strict';
import fs from 'node:fs';
import path from 'node:path';
import pw from 'playwright';

const { chromium } = pw;

const argv = process.argv.slice(2);
const has = (f) => argv.includes(f);
const val = (f, d) => {
  const i = argv.indexOf(f);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : d;
};
const BASE = val('--base', process.env.NOOP_SCAN_BASE || 'http://127.0.0.1:4187');
const LANG = val('--lang', 'zh-CN');
const WIDTH = Number(val('--width', 390));
const HEIGHT = Number(val('--height', 844));
const AS_JSON = has('--json');
const STRICT = has('--strict');
const SELFTEST = has('--selftest');
const DEEP = has('--deep');

/* 第二层入口：首层只扫应用首页，聊天页、照片查看器这类二级界面里的按钮一直没人扫。
 * 每条 = [应用, 进入用的选择器]；进入后必须换屏，否则记为「入口未生效」，避免静默扫了个空气。*/
const DEEP_ENTRIES = [
  ['messages', '[data-conv]'],
  ['album', '[data-photo]'],
];
const OUT = val('--out', '');

/* 已登记的「点下去本来就没有可见变化」：label 给中英两版，按前缀匹配（带副标题的也能命中） */
const ALLOW = [
  ['messages', ['重试', 'Retry'], '手动重试云同步：只发起请求，界面在等待期不变（有 sync-hint 文案）'],
  ['messages', ['正在重试…', 'Retrying…', 'Retrying'], '同上，重试进行中按钮文案'],
  ['phone', ['通话记录', 'Call log', 'Recents'], '已是激活 tab'],
  ['phone', ['全部', 'All'], '语音信箱筛选：已是激活筛选'],
  ['phone', ['未听', 'Unheard'], '语音信箱筛选：无未听时列表不变（列表本身为空）'],
  ['shop', ['商店', 'Shop'], '已是激活 tab'],
  ['collection', ['全部', 'All'], '已是激活筛选'],
  ['stats', ['导出 CSV', 'Export CSV'], '触发下载，不改界面'],
  ['saves', ['导入存档', 'Imported save', 'Import save'], '打开系统文件选择框，不改界面'],
  ['saves', ['导入到此', 'Import Here'], '打开系统文件选择框，不改界面'],
  ['themes', ['海雾', 'Seamist'], '锁定主题：以 toast 提示，已按「出现 toast 即算反馈」判定，此条仅防御'],
  ['dates', [''], '约会场景：点开会弹系统确认框，巡检里 confirm=false 自动取消，故界面不变'],
];

function isAllowed(app, label) {
  for (const [a, labels, why] of ALLOW) {
    if (a !== app) continue;
    if (labels.some((l) => label.startsWith(l))) return why;
  }
  return null;
}

async function main() {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: WIDTH, height: HEIGHT } });
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(String(e.message || e)));
  // 资源加载失败（404 等）单独记 httpErrors：纯静态部署没有账号 API，/api/health 必然 404，
  // 那是环境噪音而不是脚本错误；页面脚本异常才进 pageErrors。
  const httpErrors = [];
  page.on('response', (r) => { if (r.status() >= 400) httpErrors.push(`${r.status()} ${r.url()}`); });
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    const text = m.text();
    // 浏览器对资源错误只给一句「Failed to load resource」，URL 由 httpErrors 记，别当脚本异常
    if (/Failed to load resource|\[NeonDebug\].*resource \d{3}/.test(text)) return;
    pageErrors.push('console: ' + text);
  });

  // 可见性口径：`display:none` / `visibility:hidden` / 零尺寸的控件玩家根本看不见，
  // 不能算进「点了没反应」的候选。教训：`.card-toggle`（查看详情）按设计只在 ≤360px 显示，
  // 在 390 视口下是 display:none，脚本仍能 .click() 成功，于是被误报成 5 个死按钮。
  await page.addInitScript(() => {
    window.clickables = () => [...document.querySelectorAll(
      '.screen.active button:not([disabled]), .screen.active [data-action]:not([disabled])',
    )].filter((el) => {
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return false;
      const st = window.getComputedStyle(el);
      return st.display !== 'none' && st.visibility !== 'hidden';
    });
  });
  await page.goto(`${BASE}/?debug=1`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  // 本地服务由 test_server.js 提供，__neonTest 只在 debug 模式暴露
  await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine, null, { timeout: 30000 });
  await page.evaluate(() => { try { localStorage.clear(); } catch (_) {} });
  await page.click('#lock-screen');

  await page.evaluate(async (lang) => {
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const e = window.__neonTest.engine, S = window.STORY;
    window.confirm = () => false; window.alert = () => {}; window.prompt = () => null;
    e.state.day = 12; e.state.minute = 20 * 60;
    e.state.coins = 500;
    e.state.affection = { shenyan: 16, luci: 16, jiangyu: 16 };
    e.state.collected = Object.keys(S.collectibles || {}).slice(0, 12);
    e.state.photos = Object.keys(S.photos || {}).map((id) => ({ id, ...S.photos[id], unlocked: true }));
    e.state.achievements = Object.fromEntries(Object.keys(S.achievements).slice(0, 8).map((k) => [k, 1]));
    e.state.moments = Object.keys(S.moments || {}).slice(0, 4).map((id) => ({ id, ...S.moments[id], likes: [], comments: [] }));
    e.state.flags = { ...(e.state.flags || {}), group_created_group_neon: true };
    e.state.endingSeen = { shenyan_normal: { day: 12 } };
    e.state.discoveredClues = { c1: true };
    e.state.unlockedThemes = { neon: true, dusk: true };
    e.state.tarotHistory = [{ cardId: Object.keys(S.tarot.cards)[0], reversed: false, day: 8 }];
    e.state.taskStreak = 3;
    await window.I18N.setLang(lang);
    e.emit('stateChange', e.state);
    await sleep(600);
    e.state.appsUnlocked = Object.fromEntries([...document.querySelectorAll('[data-app]')].map((el) => [el.dataset.app, true]));
  }, LANG);

  const apps = await page.evaluate(() => [...document.querySelectorAll('[data-app]')].map((el) => el.dataset.app));
  if (SELFTEST) {
    // 往第一个应用的首层插一个「绝对没有任何监听」的按钮，巡检必须把它报出来，否则说明扫描本身失效
    const injected = await page.evaluate((app) => {
      window.openApp(app);
      const host = document.querySelector(`.screen.active .app-content, .screen.active > .content, .screen.active`) || document.querySelector('.screen.active');
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'noop-selftest-btn';
      btn.textContent = '__selftest_dead__';
      btn.style.cssText = 'display:block;width:120px;height:32px;margin:8px;background:#333;color:#fff;';
      host.appendChild(btn);
      return !!document.querySelector('.noop-selftest-btn');
    }, apps[0]);
    if (!injected) { console.error('NOOP SCAN FAIL | 自检按钮注入失败'); process.exit(1); }
  }
  const hits = [];
  let clickedTotal = 0;

  for (const app of apps) {
    await page.evaluate((a) => window.openApp(a), app);
    await page.waitForTimeout(250);
    const count = await page.evaluate(() => window.clickables().length);

    for (let i = 0; i < count; i += 1) {
      await page.evaluate((a) => window.openApp(a), app);
      // 等界面「长回」首个打开时的控件数量，比死等固定毫秒稳：内容异步渲染时不会漏点
      try {
        await page.waitForFunction((n) => window.clickables().length >= n, count, { timeout: 900, polling: 40 });
      } catch (_) {
        await page.waitForTimeout(300); // 数量本就不稳（例如列表随状态变化）时退回短等
      }
      // 再等「连续两次数量一致」：账号卡这类要等健康探测回来才长出按钮，
      // 只等数量到齐会踩到探测中的中间态，把按钮漏掉（0.9.216 扫 dist 时漏过「重新连接」）。
      try {
        await page.waitForFunction(() => {
          const n = window.clickables().length;
          if (window.__noopLast === n) return true;
          window.__noopLast = n;
          return false;
        }, null, { timeout: 700, polling: 120 });
      } catch (_) { /* 数量一直变（列表轮播等）就按当前状态扫 */ }
      await page.evaluate(() => { window.__noopLast = -1; });
      const label = await page.evaluate((idx) => {
        const list = window.clickables();
        const el = list[idx];
        if (!el) return null;
        return {
          text: (el.innerText || el.getAttribute('aria-label') || el.dataset.action || '').trim().replace(/\s+/g, ' ').slice(0, 40),
          cls: typeof el.className === 'string' ? el.className : '',
          action: el.dataset.action || '',
        };
      }, i);
      if (!label) continue;
      // 破坏性动作不点：会清存档/重置/退出账号
      if (/重置|删除|清空|退出登录|注销|reset|delete|clear/i.test(`${label.text} ${label.action}`)) continue;
      // 已是激活态的 tab / 筛选：天然没有变化，直接跳过（避免把设计当缺陷）
      if (/(^|\s)active(\s|$)/.test(label.cls)) continue;

      // 点前先把 toast 清掉：否则上一轮同类型点击留下的同文案 toast 会让本轮「看起来没变化」
      //（锁定曲连续点几次，文案一模一样，误判成死按钮）
      const before = await page.evaluate(() => {
        const s = document.querySelector('.screen.active');
        const toast = document.getElementById('toast');
        if (toast) toast.hidden = true;
        // v0.9.217：「闪一下就回去」的变化（账号卡那次只有 16ms 的「正在连接…」）靠前后快照抓不到，
        // 会被误判成死按钮。点后逐帧采样屏 ID / 文案 / toast，抓住瞬时变化。
        // 只认「真的不一样」：单纯重绘出同样内容（如空列表筛选）不算有反应。
        window.__noopFlash = false;
        const baseId = s && s.id;
        const baseText = s ? s.innerText : '';
        const started = window.performance.now();
        (function tick() {
          const cur = document.querySelector('.screen.active');
          const tst = document.getElementById('toast');
          if (!cur || cur.id !== baseId || cur.innerText !== baseText || (tst && !tst.hidden && tst.textContent)) {
            window.__noopFlash = true;
            return;
          }
          if (window.performance.now() - started < 900) window.requestAnimationFrame(tick);
        })();
        return { screen: s && s.id, text: s ? s.innerText : '', toast: '' };
      });
      const okClick = await page.evaluate((idx) => {
        const list = window.clickables();
        const el = list[idx];
        if (!el) return false;
        el.scrollIntoView({ block: 'center' });
        el.click();
        return true;
      }, i);
      if (!okClick) continue;
      clickedTotal += 1;
      // 变化一来就算完事（多数控件点下即变），只有「点了确实没反应」才等满 700ms。
      // 早先固定等 750ms，165 个控件要多花 2 分钟，总闸里不划算。
      const snap = () => page.evaluate(() => {
        const s = document.querySelector('.screen.active');
        const toast = document.getElementById('toast');
        return { screen: s && s.id, text: s ? s.innerText : '', toast: toast && toast.hidden === false ? toast.textContent : '' };
      });
      try {
        await page.waitForFunction((b) => {
          if (window.__noopFlash) return true;
          const s = document.querySelector('.screen.active');
          const toast = document.getElementById('toast');
          if (!s || s.id !== b.screen) return true;
          if (s.innerText !== b.text) return true;
          return !!(toast && toast.hidden === false && toast.textContent);
        }, before, { timeout: 700, polling: 60 });
      } catch (_) { /* 等满仍无变化：按「无反应」记候选 */ }
      const after = await snap();
      // 判定：换屏 / 文案变化 / 出现任意 toast，任一条成立即算「有反馈」
      // 逐帧采样抓到过差异也算有反应（捕捉「闪一下就回去」的瞬时反馈）
      const flashed = await page.evaluate(() => !!window.__noopFlash);
      const changed = flashed || before.screen !== after.screen || before.text !== after.text || !!after.toast;
      if (!changed) {
        const text = label.text || label.action;
        hits.push({ app, label: text, cls: label.cls, action: label.action, screen: before.screen, allowed: isAllowed(app, text) });
      }
    }
  }

  // ===== 第二层扫描（--deep）=====
  const deepSkipped = [];
  if (DEEP) {
    for (const [app, entrySel] of DEEP_ENTRIES) {
      const enter = async () => {
        await page.evaluate((a) => window.openApp(a), app);
        await page.waitForTimeout(220);
        const base = await page.evaluate(() => {
          const s = document.querySelector('.screen.active');
          return s && s.id;
        });
        const entered = await page.evaluate((sel) => {
          const el = document.querySelector(`.screen.active ${sel}`);
          if (!el) return false;
          el.click();
          return true;
        }, entrySel);
        if (!entered) return { ok: false, why: '入口不存在' };
        try {
          await page.waitForFunction((b) => {
            const s = document.querySelector('.screen.active');
            return s && s.id !== b;
          }, base, { timeout: 1200, polling: 50 });
        } catch (_) {
          return { ok: false, why: '点了入口没换屏' };
        }
        return { ok: true };
      };

      const first = await enter();
      if (!first.ok) { deepSkipped.push({ app, entry: entrySel, why: first.why }); continue; }
      const deepScreenId = await page.evaluate(() => {
        const s = document.querySelector('.screen.active');
        return (s && s.id) || 'deep';
      });
      const deepCount = await page.evaluate(() => window.clickables().length);

      for (let i = 0; i < deepCount; i += 1) {
        const re = await enter();
        if (!re.ok) break;
        const label = await page.evaluate((idx) => {
          const el = window.clickables()[idx];
          if (!el) return null;
          return {
            text: (el.innerText || el.getAttribute('aria-label') || el.dataset.action || '').trim().replace(/\s+/g, ' ').slice(0, 40),
            cls: typeof el.className === 'string' ? el.className : '',
            action: el.dataset.action || '',
          };
        }, i);
        if (!label) continue;
        if (/重置|删除|清空|退出登录|注销|reset|delete|clear/i.test(`${label.text} ${label.action}`)) continue;
        if (/(^|\s)active(\s|$)/.test(label.cls)) continue;

        const beforeDeep = await page.evaluate(() => {
          const s = document.querySelector('.screen.active');
          const toast = document.getElementById('toast');
          if (toast) toast.hidden = true;
          return { screen: s && s.id, text: s ? s.innerText : '', toast: '' };
        });
        const okClick = await page.evaluate((idx) => {
          const el = window.clickables()[idx];
          if (!el) return false;
          el.scrollIntoView({ block: 'center' });
          el.click();
          return true;
        }, i);
        if (!okClick) continue;
        clickedTotal += 1;
        try {
          await page.waitForFunction((b) => {
            if (window.__noopFlash) return true;
            const s = document.querySelector('.screen.active');
            const toast = document.getElementById('toast');
            if (!s || s.id !== b.screen) return true;
            if (s.innerText !== b.text) return true;
            return !!(toast && toast.hidden === false && toast.textContent);
          }, beforeDeep, { timeout: 700, polling: 60 });
        } catch (_) { /* 无变化 */ }
        const afterDeep = await page.evaluate(() => {
          const s = document.querySelector('.screen.active');
          const toast = document.getElementById('toast');
          return { screen: s && s.id, text: s ? s.innerText : '', toast: toast && toast.hidden === false ? toast.textContent : '' };
        });
        const deepFlashed = await page.evaluate(() => !!window.__noopFlash);
        const changed = deepFlashed || beforeDeep.screen !== afterDeep.screen || beforeDeep.text !== afterDeep.text || !!afterDeep.toast;
        if (!changed) {
          const text = label.text || label.action;
          hits.push({ app: `${app}>${deepScreenId}`, label: text, cls: label.cls, action: label.action, screen: beforeDeep.screen, allowed: isAllowed(app, text) });
        }
      }
    }
  }

  const unexpected = hits.filter((h) => !h.allowed);
  if (SELFTEST) {
    const caught = unexpected.some((h) => /selftest_dead/.test(h.label));
    if (!caught) {
      console.error('NOOP SCAN FAIL | 自检未通过：注入的死按钮没有被报出来，扫描判定已经失效');
      process.exit(1);
    }
    console.log('NOOP SCAN SELFTEST | 注入的死按钮已被抓出，判定口径有效');
  }
  const report = {
    base: BASE,
    lang: LANG,
    viewport: `${WIDTH}x${HEIGHT}`,
    apps: apps.length,
    clicked: clickedTotal,
    candidates: hits.length,
    unexpected: unexpected.length,
    pageErrors: pageErrors.length,
    // 只留前 10 条原文：数量够判断红不红，原文够定位是什么错
    pageErrorSamples: pageErrors.slice(0, 10),
    httpErrors: httpErrors.length,
    httpErrorsSample: httpErrors.slice(0, 8),
    deep: DEEP ? DEEP_ENTRIES.map(([a, sel]) => ({ app: a, entry: sel })) : [],
    deepSkipped,
    hits,
  };

  if (OUT) {
    fs.mkdirSync(path.dirname(OUT), { recursive: true });
    fs.writeFileSync(OUT, JSON.stringify(report, null, 2));
  }

  if (AS_JSON) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(`NOOP SCAN | ${LANG} | ${WIDTH}x${HEIGHT} | apps ${apps.length} | clicked ${clickedTotal} | candidates ${hits.length} | unexpected ${unexpected.length} | pageErrors ${pageErrors.length}`);
    for (const h of hits) console.log(`  ${h.allowed ? '·' : '!'} ${h.app} | ${h.label} ${h.allowed ? '(已登记)' : '(未登记)'}`);
    for (const e of [...new Set(pageErrors)].slice(0, 8)) console.log(`  pageerror: ${e}`);
  }

  await browser.close();
  if (pageErrors.length || (STRICT && unexpected.length)) process.exit(1);
}

main().catch((err) => {
  console.error('NOOP SCAN FAIL |', err && err.message ? err.message : err);
  process.exit(1);
});
