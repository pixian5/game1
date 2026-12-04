#!/usr/bin/env node
/* ===== 纯静态账号入口检查（本地假服务）=====
 * 用 test_server.js 模拟 neon-static（Pages Functions 的 /api/health），
 * 再用真实浏览器打开设置页，断言：
 *   1) /api/health 返回 service=neon-static；
 *   2) 账号卡片显示“账号服务未启用”；
 *   3) 登录按钮为 disabled，且不渲染登录表单。
 *
 * 用法：node tools/static-account-mode-check.mjs
 * 说明：这是本地 UI 金丝雀，不塞进 CI 静态预检（CI runner 不保证有 Playwright 内核）。
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.NH_STATIC_CHECK_PORT || 4193);
const BASE = `http://127.0.0.1:${PORT}`;

function fail(message) {
  console.error(`✗ ${message}`);
  process.exit(1);
}

function findChromium() {
  const candidates = [process.env.PW_EXECUTABLE_PATH].filter(Boolean);
  // 先让 Playwright 自己按平台找；它给出的路径最稳，但可能不存在。
  try {
    const builtin = chromium.executablePath();
    if (builtin) candidates.push(builtin);
  } catch (_) {}
  const cache = path.join(os.homedir(), '.cache', 'ms-playwright');
  if (fs.existsSync(cache)) {
    const dirs = fs.readdirSync(cache)
      .filter(name => /^chromium-\d+$/.test(name))
      .sort().reverse();
    for (const dir of dirs) {
      const base = path.join(cache, dir);
      // 兼容 Linux / macOS / Windows 三种本地开发机。
      candidates.push(
        path.join(base, 'chrome-linux64', 'chrome'),
        path.join(base, 'chrome-linux', 'chrome'),
        path.join(base, 'chrome-mac', 'Chromium.app', 'Contents', 'MacOS', 'Chromium'),
        path.join(base, 'chrome-win', 'chrome.exe'),
      );
    }
  }
  candidates.push('/usr/local/bin/chromium', '/Applications/Chromium.app/Contents/MacOS/Chromium');
  return candidates.find(file => fs.existsSync(file));
}

function getJson(url) {
  return new Promise((resolve, reject) => {
    const req = http.get(url, { timeout: 1500 }, res => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', chunk => { body += chunk; });
      res.on('end', () => {
        try { resolve({ status: res.statusCode, data: JSON.parse(body) }); }
        catch (err) { reject(err); }
      });
    });
    req.on('error', reject);
    req.on('timeout', () => { req.destroy(new Error('timeout')); });
  });
}

async function waitHealth() {
  for (let i = 0; i < 80; i += 1) {
    try {
      const { status, data } = await getJson(`${BASE}/api/health`);
      if (status === 200 && data && data.service) return data;
    } catch (_) {}
    await new Promise(r => setTimeout(r, 150));
  }
  throw new Error('test_server 未在预期时间内启动');
}

const executablePath = findChromium();
if (!executablePath) fail('找不到 Chromium；请先 npx playwright install chromium');

let child = null;
let childLog = '';
let browser = null;

try {
  child = spawn(process.execPath, ['test_server.js'], {
    cwd: ROOT,
    env: { ...process.env, TEST_PORT: String(PORT) },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', d => { childLog += d; });
  child.stderr.on('data', d => { childLog += d; });

  const health = await waitHealth();
  if (health.service !== 'neon-static' || health.mode !== 'static') {
    fail(`假服务不是静态模式：${JSON.stringify(health)}`);
  }

  browser = await chromium.launch({
    executablePath,
    headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
  });
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const collectErrorRequests = [];
  page.on('request', request => {
    if (request.url().includes('/api/collect-error')) collectErrorRequests.push(request.url());
  });
  await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
  await page.locator('#lock-screen').waitFor({ state: 'visible', timeout: 10000 });
  await page.locator('#lock-screen').click();
  await page.evaluate(() => openApp('settings'));
  await page.waitForFunction(() => {
    const root = document.querySelector('#account-root');
    return !!root && root.textContent.includes('账号服务未启用');
  }, null, { timeout: 10000 });

  const card = await page.locator('#account-root').innerText();
  if (!card.includes('账号服务未启用')) fail(`账号入口文案不对：${card.slice(0, 160)}`);

  const staticButton = page.locator('#account-root button[data-acct-static="1"]');
  if (await staticButton.count() !== 1) fail('找不到静态模式的账号入口按钮');
  if (!(await staticButton.isDisabled())) fail('静态模式下账号入口按钮未禁用');

  const loginForms = await page.locator('#account-root form[data-acct-form="login"]').count();
  if (loginForms !== 0) fail('静态模式下仍渲染了登录表单');

  // pwa.js 的探测也走同一份 /api/health：静态模式必须只记录 mode=static，
  // 不能把错误上报到 /api/collect-error（Pages 上不存在该端点）。
  await page.evaluate(() => {
    window.dispatchEvent(new ErrorEvent('error', { message: 'static-account-check' }));
  });
  await page.waitForFunction(() => window.__neonHealth && window.__neonHealth.mode === 'static', null, { timeout: 5000 });
  await page.waitForTimeout(300);
  if (collectErrorRequests.length) fail(`静态模式仍尝试上报错误：${collectErrorRequests[0]}`);

  console.log('✓ /api/health service=neon-static mode=static');
  console.log('✓ 账号入口显示“账号服务未启用”');
  console.log('✓ 登录按钮 disabled，未渲染登录表单');
  console.log('✓ pwa.js 静态模式不上报 /api/collect-error');
  console.log('静态账号模式检查通过。');
} catch (err) {
  console.error(`✗ ${err && err.message ? err.message : err}`);
  if (childLog) console.error(`--- test_server log ---\n${childLog}`);
  process.exitCode = 1;
} finally {
  if (browser) await browser.close().catch(() => {});
  if (child) {
    child.kill('SIGTERM');
    await new Promise(r => setTimeout(r, 200));
    if (!child.killed) child.kill('SIGKILL');
  }
}
