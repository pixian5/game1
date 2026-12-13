const http = require('http');
const fs = require('fs');
const path = require('path');

// v0.9.152：支持 TEST_ROOT 指向 dist，让 PWA SW 用例能验收构建产物，而不是开发版分文件脚本。
const root = process.env.TEST_ROOT ? path.resolve(__dirname, process.env.TEST_ROOT) : __dirname;
const port = Number(process.env.TEST_PORT || 4187)  // v0.1.7: 4173 易与其他本机项目冲突;
const version = fs.readFileSync(path.join(root, 'VERSION'), 'utf8').trim();
const mime = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml'
};

const server = http.createServer((req, res) => {
  const requestPath = decodeURIComponent((req.url || '/').split('?')[0]);
  // v0.9.14：前端错误上报会懒探测 /api/health。测试用的静态服务没有账号接口，
  // 直接 404 会把「故意制造错误」的用例的探测请求算进控制台错误里，这里回一个明确的「没有账号服务」。
  // v0.9.64：静态模式统一 service=neon-static，前端据此禁用账号入口，而不是误判服务在线。
  if(requestPath === '/api/health'){
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify({ service: 'neon-static', mode: 'static', version }));
    return;
  }
  // v0.9.41：Service Worker 预缓存里有 './'，本地测试服务器要像生产静态站一样
  // 把目录请求落到 index.html，否则 cache.addAll 会因 404 导致 SW 安装失败。
  let relative = requestPath === '/' ? 'index.html' : requestPath.replace(/^\/+/, '');
  if(relative.endsWith('/')) relative += 'index.html';
  const file = path.resolve(root, relative);
  if(!file.startsWith(root + path.sep)){
    res.writeHead(403); res.end('Forbidden'); return;
  }
  fs.stat(file, (error, stat) => {
    if(error || !stat.isFile()) { res.writeHead(404); res.end('Not found'); return; }
    res.writeHead(200, {'Content-Type': mime[path.extname(file).toLowerCase()] || 'application/octet-stream'});
    fs.createReadStream(file).pipe(res);
  });
});

server.listen(port, '127.0.0.1', () => {
  process.stdout.write(`test server listening on http://127.0.0.1:${port}\n`);
});
