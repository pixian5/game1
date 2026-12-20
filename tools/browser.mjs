// 巡检脚本统一的浏览器启动入口。
// 背景：v0.7.6 的 5 个巡检脚本硬编码 executablePath=/root/.cache/ms-playwright/chromium-1243/...，
// 该路径随 Playwright 版本与机器变化，换环境即 "executable doesn't exist" 崩溃。
// 这里改为按优先级自动选择，任何环境都能跑：
//   PW_EXECUTABLE_PATH（显式路径）> PW_CHANNEL（显式通道）> 系统 Chrome 通道 > 系统 chromium 二进制 > Playwright 自带内核。
import fs from 'node:fs';
import { chromium } from '@playwright/test';

// v0.9.13：Linux 容器常见只装了发行版自带的 chromium 二进制（没有 chrome 通道），
// 旧逻辑只试 channel:'chrome' 会直接崩。这里补一层常见路径探测。
const SYSTEM_CHROMIUM_PATHS = [
  '/usr/local/bin/chromium',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
  '/opt/google/chrome/chrome',
];

// v0.9.201：本机（豆包云电脑）浏览器出网必须走 HTTP 代理——直连 *.instabox.tech 一律
// net::ERR_TIMED_OUT，而同一时刻 curl / node fetch（吃 env 代理）200。Playwright 不会自己读
// HTTP(S)_PROXY，于是线上冒烟、发布后自检全部假红。这里显式把代理交给浏览器；
// 设 PW_NO_PROXY=1 可关掉（例如目标就是内网 / 本地静态站且代理会捣乱时）。
function proxyFromEnv() {
  if (process.env.PW_NO_PROXY === '1') return null;
  const server = process.env.HTTPS_PROXY || process.env.https_proxy || process.env.HTTP_PROXY || process.env.http_proxy || process.env.PROXY;
  if (!server) return null;
  return { server, bypass: 'localhost,127.0.0.1,::1' };
}

export async function launchBrowser(options = {}) {
  const proxy = proxyFromEnv();
  const opts = {
    headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
    ...(proxy ? { proxy } : {}),
    ...options,
  };
  if (process.env.PW_EXECUTABLE_PATH) {
    return chromium.launch({ ...opts, executablePath: process.env.PW_EXECUTABLE_PATH });
  }
  if (process.env.PW_CHANNEL && process.env.PW_CHANNEL !== 'none') {
    return chromium.launch({ ...opts, channel: process.env.PW_CHANNEL });
  }
  try {
    return await chromium.launch({ ...opts, channel: 'chrome' });
  } catch (err) {
    // 没有 chrome 通道的环境：先找系统 chromium 二进制，再回退 Playwright 自带内核
    for (const p of SYSTEM_CHROMIUM_PATHS) {
      if (!fs.existsSync(p)) continue;
      try {
        return await chromium.launch({ ...opts, executablePath: p });
      } catch (_) { /* 该路径不可用，继续试下一个 */ }
    }
    return chromium.launch(opts);
  }
}
