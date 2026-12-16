const {defineConfig} = require('@playwright/test');
const fs = require('fs');
const os = require('os');
const path = require('path');

// v0.9.13 内核兜底：容器里 PLAYWRIGHT_BROWSERS_PATH 指向预装目录，但预装的是 1169 版，
// 而当前 playwright 1.61.1 要 1228 版，启动会直接报「Executable doesn't exist at …」，
// 表现为全部用例秒失败。这里按顺序找第一个「三个内核都齐、且 chromium 可执行文件真在」的目录。
// 换机器首次使用需先装内核：npx playwright install chromium firefox webkit
function usableBrowsersDir() {
  const candidates = [
    process.env.PW_BROWSERS_DIR,
    process.env.PLAYWRIGHT_BROWSERS_PATH,
    path.join(os.homedir(), '.cache', 'ms-playwright')
  ].filter(Boolean);
  for (const dir of candidates) {
    try {
      const entries = fs.readdirSync(dir);
      const shell = entries.find(e => /^chromium_headless_shell-\d+$/.test(e));
      const firefox = entries.find(e => /^firefox-\d+$/.test(e));
      const webkit = entries.find(e => /^webkit-\d+$/.test(e));
      if (!shell || !firefox || !webkit) continue;
      const exe = path.join(dir, shell, 'chrome-headless-shell-linux64', 'chrome-headless-shell');
      if (!fs.existsSync(exe)) continue;
      return dir;
    } catch {
      // 目录不存在/无权限：跳过，继续试下一个候选
    }
  }
  return null;
}
const BROWSERS_DIR = usableBrowsersDir();
if (BROWSERS_DIR && BROWSERS_DIR !== process.env.PLAYWRIGHT_BROWSERS_PATH) {
  process.env.PLAYWRIGHT_BROWSERS_PATH = BROWSERS_DIR;
  console.log(`[playwright] 内核目录：${BROWSERS_DIR}`);
}

// 浏览器可选：PW_CHANNEL=chrome|msedge|none，PW_EXECUTABLE_PATH 指定自定义内核
// v0.9.12：默认从真实安装的谷歌浏览器（chrome）改为框架自带的内核（none）。原因（2026-11-25 实测）：
//   两个工作进程各自启动一个真实浏览器实例、又几乎同时收尾时，进程会卡死不退出（要等 300 秒被强制结束，
//   整组用例被判失败）。同一套用例用自带内核 46 秒跑完；真实浏览器单进程顺序执行也正常，只有并发收尾才卡。
//   之前没暴露，只是因为各进程结束时间刚好错开。自带内核版本固定、结果可复现，也不会去动正在使用的浏览器。
//   想用电脑上的真实浏览器：PW_CHANNEL=chrome npm run test:browser
const CHANNEL = process.env.PW_CHANNEL || 'none';
const chromiumUse = { baseURL: 'http://127.0.0.1:4187', headless: true };
if (CHANNEL !== 'none') chromiumUse.channel = CHANNEL;
if (process.env.PW_EXECUTABLE_PATH) {
  chromiumUse.channel = undefined;
  chromiumUse.launchOptions = { executablePath: process.env.PW_EXECUTABLE_PATH, args: ['--no-sandbox', '--disable-dev-shm-usage'] };
}

module.exports = defineConfig({
  testDir: './playwright',
  timeout: 30000,
  webServer: {
    command: 'node test_server.js',
    port: 4187,
    reuseExistingServer: true
  },
  projects: [
    {
      name: 'chromium',
      use: chromiumUse
    },
    {
      name: 'firefox',
      testIgnore: /(mobile-flow|en-lazy|en-all-endings|public-sw|sw-update)\.spec\.js/,
      use: {
        // v0.9.168：之前漏写 browserName，Playwright 默认一律 Chromium——「firefox」project 实际跑的是 Chromium！
        browserName: 'firefox',
        baseURL: 'http://127.0.0.1:4187',
        headless: true
      }
    },
    {
      name: 'webkit',
      testIgnore: /(mobile-flow|en-lazy|en-all-endings|public-sw|sw-update)\.spec\.js/,
      use: {
        // v0.9.168：同上，显式声明 WebKit 内核（本机缺系统库时需先 install-deps webkit）
        browserName: 'webkit',
        baseURL: 'http://127.0.0.1:4187',
        headless: true
      }
    }
  ]
});
