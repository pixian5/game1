#!/usr/bin/env node
/* ===== 线上同源冒烟（online-smoke） =====
 * 对 Instabox 线上跑 5 步：首页加载 → 开始游戏 → 存档写入 → 刷新后读档 → 退出。
 * 冒烟前/后各记一次页面版本，并等 Service Worker 接管；版本变化记为 sw-switch y。
 * 只读线上、不登录账号、不调用写接口；存档只写当前浏览器 localStorage 的 slot1~3。
 *
 * 用法：
 *   node scripts/online-smoke.mjs
 *   node scripts/online-smoke.mjs --base https://.../ --slow
 *   node scripts/online-smoke.mjs --base <预览> --allow-path /api/health
 * 退出码：0=5/5 且无 pageerror/HTTP 4xx；1=有失败。
 * `--allow-path` 只给纯静态预览用（没有后端，页面自身探 /api/health 必然 404）；
 * 放行的请求仍会打印，但不计入失败。正式站冒烟不带该参数，仍然是严格口径。
 */
import { launchBrowser } from '../tools/browser.mjs';
import { getSiteOrigin } from '../tools/site-origin.mjs';
import { normalizeAllowPaths, isAllowlistedUrl } from '../tools/smoke-allow.mjs';

const DEFAULT_BASE = process.env.PROD_BASE || `${getSiteOrigin()}/`;
const STEP_TOTAL = 5;
const errors = {
  page: [],
  console: [],
  http: [],
  allowed: [],
  request: [],
};

function normalizeBase(input) {
  const url = new URL(input);
  if (!/^https?:$/.test(url.protocol)) throw new Error(`只支持 http/https：${input}`);
  if (!url.pathname.endsWith('/')) url.pathname += '/';
  url.hash = '';
  url.search = '';
  return url.href;
}

function parseArgs(argv) {
  let base = DEFAULT_BASE;
  let slow = false;
  let settleMs = 0;
  const allowPaths = [];
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--base') {
      if (!argv[i + 1]) throw new Error('--base 缺少 URL');
      base = argv[i + 1];
      i += 1;
    } else if (arg.startsWith('--base=')) {
      base = arg.slice('--base='.length);
    } else if (arg === '--slow') {
      slow = true;
    } else if (arg === '--allow-path') {
      if (!argv[i + 1]) throw new Error('--allow-path 缺少路径前缀');
      allowPaths.push(argv[i + 1]);
      i += 1;
    } else if (arg.startsWith('--allow-path=')) {
      allowPaths.push(arg.slice('--allow-path='.length));
    } else if (arg === '--settle-ms') {
      settleMs = Number(argv[i + 1]);
      if (!Number.isFinite(settleMs) || settleMs < 0) throw new Error('--settle-ms 需要非负毫秒数');
      i += 1;
    } else if (arg === '--help' || arg === '-h') {
      console.log('用法：node scripts/online-smoke.mjs [--base <url>] [--slow] [--allow-path <前缀>]... [--settle-ms <毫秒>]');
      console.log('线上 5 步：首页加载 / 开始游戏 / 存档写入 / 刷新后读档 / 退出；只写本机浏览器存档。');
      process.exit(0);
    } else {
      throw new Error(`未知参数：${arg}`);
    }
  }
  return { base: normalizeBase(base), slow, settleMs, allowPaths: normalizeAllowPaths(allowPaths) };
}

function short(text, max = 220) {
  return String(text || '').replace(/\s+/g, ' ').slice(0, max);
}

function record(kind, value) {
  if (!errors[kind]) errors[kind] = [];
  errors[kind].push(short(value));
  if (errors[kind].length > 12) errors[kind].shift();
}

function printProblems() {
  console.log('  pageerror:', errors.page.length ? '' : 'none');
  for (const item of errors.page) console.log(`    - ${item}`);
  if (errors.allowed.length) {
    console.log(`  http>=400（允许清单，不计失败）: ${errors.allowed.length}`);
    for (const item of errors.allowed.slice(-5)) console.log(`    - ${item}`);
  }
  const extra = [
    ['http>=400', errors.http],
    ['requestfailed', errors.request],
    ['console.error', errors.console],
  ];
  for (const [label, list] of extra) {
    if (!list.length) continue;
    console.log(`  ${label}:`);
    for (const item of list.slice(-5)) console.log(`    - ${item}`);
  }
}

async function readVersion(page) {
  return page.evaluate(async () => {
    const meta = document.querySelector('meta[name="version"]');
    const content = meta && meta.content ? String(meta.content) : '';
    const match = content.match(/v?(\d+\.\d+\.\d+)/i);
    if (match) return match[1];
    try {
      const response = await fetch(`VERSION?smoke=${Date.now()}`, { cache: 'no-store' });
      if (!response.ok) return '';
      const text = (await response.text()).trim();
      const fallback = text.match(/^v?(\d+\.\d+\.\d+)$/i);
      return fallback ? fallback[1] : '';
    } catch (_) {
      return '';
    }
  });
}

async function waitForLock(page) {
  await page.locator('#lock-screen.active').waitFor({ state: 'visible', timeout: 25000 });
  await page.locator('#lock-time').waitFor({ state: 'visible', timeout: 10000 });
}

async function waitForHome(page) {
  await page.locator('#home-screen.active').waitFor({ state: 'visible', timeout: 10000 });
}

async function waitForServiceWorker(page) {
  return page.evaluate(async () => {
    if (!('serviceWorker' in navigator)) return { supported: false, ready: false, controlled: false, cache: '' };
    const ready = await Promise.race([
      navigator.serviceWorker.ready.then(() => true).catch(() => false),
      new Promise(resolve => setTimeout(() => resolve(false), 10000)),
    ]);
    if (!ready) return { supported: true, ready: false, controlled: !!navigator.serviceWorker.controller, cache: '' };

    if (!navigator.serviceWorker.controller) {
      await Promise.race([
        new Promise(resolve => navigator.serviceWorker.addEventListener('controllerchange', resolve, { once: true })),
        new Promise(resolve => setTimeout(resolve, 6000)),
      ]);
    }

    let cache = '';
    try {
      const keys = await caches.keys();
      const versions = keys
        .filter(key => key.startsWith('neon-heart-v'))
        .map(key => key.slice('neon-heart-v'.length));
      versions.sort((a, b) => {
        const pa = a.split('.').map(n => parseInt(n, 10) || 0);
        const pb = b.split('.').map(n => parseInt(n, 10) || 0);
        for (let i = 0; i < Math.max(pa.length, pb.length); i += 1) {
          if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0);
        }
        return 0;
      });
      cache = versions[versions.length - 1] || '';
    } catch (_) {}
    return {
      supported: true,
      ready: true,
      controlled: !!navigator.serviceWorker.controller,
      cache,
    };
  });
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const { base, slow, settleMs } = options;
  console.log(`ONLINE SMOKE 线上同源冒烟（只读 + 本机存档） | ${base}`);
  console.log(`模式：${slow ? 'mobile 390×844' : 'desktop 1280×800'}\n`);

  const browser = await launchBrowser({ headless: true });
  const context = await browser.newContext({
    viewport: slow ? { width: 390, height: 844 } : { width: 1280, height: 800 },
    ignoreHTTPSErrors: true,
    serviceWorkers: 'allow',
    locale: 'zh-CN',
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);

  page.on('pageerror', error => record('page', error && error.message ? error.message : error));
  page.on('console', message => {
    if (message.type() === 'error') record('console', `${message.text()} @ ${message.location()?.url || ''}`);
  });
  const allowPaths = options.allowPaths;
  if (allowPaths.length) console.log(`ALLOW PATH | ${allowPaths.join(' , ')}（这些路径的 4xx/5xx 不计失败）`);
  page.on('response', response => {
    if (response.status() < 400) return;
    const entry = `${response.status()} ${response.url()}`;
    if (isAllowlistedUrl(response.url(), allowPaths)) record('allowed', entry);
    else record('http', entry);
  });
  page.on('requestfailed', request => {
    const text = request.failure()?.errorText || '';
    if (/ERR_ABORTED/i.test(text)) return;
    if (!['document', 'script', 'stylesheet', 'fetch', 'xhr'].includes(request.resourceType())) return;
    record('request', `${request.resourceType()} ${request.url()} | ${text}`);
  });

  let passed = 0;
  let currentStep = 'init';
  let beforeVersion = '';
  let afterVersion = '';
  let swBefore = null;
  let swAfter = null;

  async function step(index, name, fn) {
    currentStep = `${index}/${STEP_TOTAL} ${name}`;
    console.log(`▶ [${currentStep}]`);
    try {
      await fn();
      passed += 1;
      console.log('  ✓ ok');
    } catch (error) {
      console.log(`  ✗ fail：${error.message || error}`);
      throw error;
    }
  }

  try {
    await step(1, '首页加载', async () => {
      // v0.9.195：线上偶发「首包 30s 都没返回」——0.9.194 发布时就是这里超时被判 fail，
      // 连锁触发自动回滚（同一时刻 curl 也 30s 无响应，而 node fetch 200，属瞬时网络抖动）。
      // 首次 goto 超时就再试一次，重试仍然失败才算真失败；只对超时重试，HTTP 4xx/5xx 直接报错。
      // v0.9.200：上传后服务重启窗口常超过 30s，重试若只等 3s 会直接撞在重启中途——
      // 首次 goto 超时后等 8s 再试，且两次都放宽到 45s，给重启 + 冷缓存留余量。
      let response = null;
      try {
        response = await page.goto(base, { waitUntil: 'domcontentloaded', timeout: 45000 });
      } catch (error) {
        if (!/Timeout|timed out/i.test(String(error && error.message))) throw error;
        console.log(`  ! 首页首次加载超时，等 8s 重试一次：${error.message}`);
        // 被放弃的那次尝试留下的 requestfailed/console 噪音要清掉，否则重试成功也会因为
        // 上一轮的 ERR_TIMED_OUT 记成 fail（0.9.194 发布时正是这样把整链拖进回滚）。
        for (const kind of ['page', 'console', 'http', 'request']) errors[kind].length = 0;
        await page.waitForTimeout(8000);
        response = await page.goto(base, { waitUntil: 'domcontentloaded', timeout: 45000 });
      }
      if (!response || !response.ok()) throw new Error(`首页 HTTP ${response ? response.status() : 'no response'}`);
      await waitForLock(page);
      beforeVersion = await readVersion(page);
      if (!beforeVersion) throw new Error('首页没有可识别的 version（meta 与 /VERSION 都失败）');
      swBefore = await waitForServiceWorker(page);
      console.log(`  version ${beforeVersion} | SW ${swBefore.supported ? (swBefore.controlled ? 'controlled' : 'ready-not-controlled') : 'unsupported'} | cache ${swBefore.cache || '?'}`);
    });

    await step(2, '开始游戏', async () => {
      await page.locator('#lock-screen').click();
      await waitForHome(page);
      const active = await page.locator('#home-screen').evaluate(el => el.classList.contains('active'));
      if (!active) throw new Error('点击锁屏后主屏未激活');
      console.log('  lock → home');
    });

    await step(3, '存档写入', async () => {
      await page.locator('#app-grid [data-app="saves"]').click();
      await page.locator('#saves-app.active').waitFor({ state: 'visible', timeout: 10000 });
      const write = page.locator('#saves-content [data-save-action="write"][data-slot^="slot"]').first();
      const count = await write.count();
      if (!count) throw new Error('存档 App 没有可写的手动槽位');
      const slot = await write.getAttribute('data-slot');
      await write.click();
      await page.waitForTimeout(250);
      const raw = await page.evaluate(() => localStorage.getItem('neon_phone_saves'));
      if (!raw) throw new Error('保存后 localStorage 没有 neon_phone_saves');
      let parsed;
      try { parsed = JSON.parse(raw); } catch (_) { throw new Error('neon_phone_saves 不是合法 JSON'); }
      if (!parsed[slot]) throw new Error(`保存后槽位 ${slot} 缺失`);
      console.log(`  slot ${slot} | save v${parsed[slot].v || '?'} | bytes ${raw.length}`);
    });

    await step(4, '刷新后读档', async () => {
      await page.reload({ waitUntil: 'domcontentloaded', timeout: 45000 });
      await waitForLock(page);
      await waitForServiceWorker(page);
      afterVersion = await readVersion(page);
      swAfter = await waitForServiceWorker(page);
      console.log(`  SW ${swAfter.controlled ? 'controlled' : 'not-controlled'} | cache ${swBefore?.cache || '?'} → ${swAfter.cache || '?'}`);

      await page.locator('#lock-actions [data-action="open-saves"]').click();
      await page.locator('#saves-app.active').waitFor({ state: 'visible', timeout: 10000 });
      const load = page.locator('#saves-content [data-save-action="load"][data-slot^="slot"]').first();
      if (!(await load.count())) throw new Error('刷新后没有可读取的手动槽位');
      const slot = await load.getAttribute('data-slot');
      await load.click();
      await waitForHome(page);
      console.log(`  reload ${beforeVersion} → ${afterVersion || '?'} | load ${slot} → home`);
    });

    // 调试/验收用：默认不等待；排查「页面自身的延迟请求」时用 --settle-ms 让它落地。
    if (settleMs) {
      console.log(`  settle ${settleMs}ms（等待延迟请求落地后再退出）`);
      await page.waitForTimeout(settleMs);
    }

    await step(5, '退出', async () => {
      if (page.isClosed()) throw new Error('页面已提前关闭');
      await page.close();
      await context.close();
      await browser.close();
      console.log('  page/context/browser closed');
    });
  } catch (error) {
    console.log(`\n✗ ONLINE SMOKE FAIL | stuck ${currentStep} | ${error.message || error}`);
    printProblems();
  } finally {
    if (!page.isClosed()) await page.close().catch(() => {});
    await context.close().catch(() => {});
    await browser.close().catch(() => {});
  }

  const pageProblems = errors.page.length + errors.http.length + errors.request.length;
  const failed = passed !== STEP_TOTAL || pageProblems > 0;
  if (pageProblems > 0 && passed === STEP_TOTAL) {
    console.log('\n✗ 步骤全过，但页面有错误');
    printProblems();
  }
  const swSwitch = beforeVersion && afterVersion && beforeVersion !== afterVersion ? 'y' : 'n';
  const fail = failed ? 1 : 0;
  console.log(`\nONLINE SMOKE | ver ${beforeVersion || '?'} | steps ${passed}/${STEP_TOTAL} | sw-switch ${swSwitch} | fail ${fail}`);
  if (failed) process.exitCode = 1;
}

main().catch((error) => {
  console.error(`\n✗ ONLINE SMOKE FAIL: ${error.stack || error.message || error}`);
  process.exit(1);
});
