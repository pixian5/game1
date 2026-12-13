// v0.9.152：本地验收 dist 产物的 PWA Service Worker。
// 背景：全量浏览器回归跑的是仓库根目录的开发版 index.html（分文件脚本，没有 bundle），
//       而 public-sw.spec.js 需要构建后的哈希 bundle 与 sw.js，所以默认跳过。
// 本脚本先 build dist，再用临时端口起一个只读静态服务器，最后跑该用例。
import net from 'node:net';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const BUILD = path.join(ROOT, 'tools', 'build_bundle.mjs');
const SERVER = path.join(ROOT, 'test_server.js');
const PLAYWRIGHT = path.join(ROOT, 'node_modules', '.bin', 'playwright');
const SPEC = path.join('playwright', 'public-sw.spec.js');

function log(message) {
  console.log(`[public-sw] ${message}`);
}

function freePort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const port = probe.address().port;
      probe.close(() => resolve(port));
    });
  });
}

function waitForPort(port, timeoutMs = 10000) {
  const startedAt = Date.now();
  return new Promise((resolve, reject) => {
    const attempt = () => {
      const socket = net.connect(port, '127.0.0.1');
      socket.once('connect', () => { socket.destroy(); resolve(); });
      socket.once('error', () => {
        socket.destroy();
        if(Date.now() - startedAt >= timeoutMs) reject(new Error(`静态服务器 ${port} 端口未就绪`));
        else setTimeout(attempt, 150);
      });
    };
    attempt();
  });
}

function stop(child) {
  if(!child || child.exitCode !== null) return Promise.resolve();
  return new Promise(resolve => {
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      resolve();
    }, 3000);
    child.once('exit', () => { clearTimeout(timer); resolve(); });
    child.kill('SIGTERM');
  });
}

let server = null;
try {
  log('构建 dist…');
  const built = spawnSync(process.execPath, [BUILD], { cwd: ROOT, stdio: 'inherit' });
  if(built.status !== 0) process.exit(built.status || 1);

  const port = await freePort();
  log(`启动 dist 静态服务器 127.0.0.1:${port}`);
  server = spawn(process.execPath, [SERVER], {
    cwd: ROOT,
    env: { ...process.env, TEST_ROOT: 'dist', TEST_PORT: String(port) },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  server.stdout.on('data', chunk => process.stdout.write(`[dist] ${chunk}`));
  server.stderr.on('data', chunk => process.stderr.write(`[dist] ${chunk}`));
  await waitForPort(port);

  log('运行 public-sw.spec.js');
  const runner = spawn(PLAYWRIGHT, ['test', SPEC, '--project=chromium'], {
    cwd: ROOT,
    env: { ...process.env, PUBLIC_BASE: `http://127.0.0.1:${port}` },
    stdio: 'inherit',
  });
  const code = await new Promise(resolve => runner.once('exit', resolve));
  process.exitCode = code ?? 1;
} catch(error) {
  console.error(`[public-sw] 失败：${error.message}`);
  process.exitCode = 1;
} finally {
  await stop(server);
}
