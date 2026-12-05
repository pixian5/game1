/* ===== 霓虹心事 · 账号服务入口 =====
 * 同一个 Node 进程同时提供：静态站点（index.html / js / assets）+ /api 账号接口，
 * 这样 Cookie 天然同源，不需要 CORS，也不依赖额外 nginx 规则。
 *
 * 启动：node server/index.mjs（默认 8095）
 * 环境：NH_PORT / NH_HOST / NH_DB / NH_SECURE_COOKIE / NH_SITE_ROOT
 * 说明：容器/生产也可以让 nginx 只反代 /api 到本进程，静态仍由 nginx 发；
 *       NH_SITE_ROOT 指向 dist 时即可作为纯静态+API 一体化服务。
 */
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import zlib from 'node:zlib';
import path from 'node:path';
import { handleApi } from './api.mjs';
import { openDb, createStore } from './db.mjs';
import { PORT, HOST, DB_PATH, SITE_ROOT } from './config.mjs';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8'
};

// 不允许通过静态服务访问的目录/文件（源码、文档、测试、凭据、数据库都在此列）
const DENY_PREFIX = ['server', 'docs', '经验', 'tools', 'deploy', 'playwright', 'node_modules',
  '.git', '.handoff', 'qa-shots', 'dist', 'patches'];
const DENY_FILE = /^(?:test_.*\.js|test_engine_direct\.mjs|eslint\.config\.mjs|playwright\.config\.js|package(?:-lock)?\.json|README\.md|文档索引\.md)$/i;

let appVersion = 'unknown';
try { appVersion = fs.readFileSync(path.join(SITE_ROOT, 'VERSION'), 'utf8').trim(); } catch(_) {}
// 0.9.81：dist 入口使用 bundle.<sha8>.js；从 index.html 读取真实主包名，找不到则不预告。
let coreBundle = null;
try {
  const html = fs.readFileSync(path.join(SITE_ROOT, 'index.html'), 'utf8');
  const match = html.match(/<script\b[^>]*\bsrc="(bundle\.[0-9a-f]{8}\.js)(?:\?[^"]*)?"/);
  coreBundle = match ? match[1] : null;
} catch(_) {}

const store = createStore(openDb(DB_PATH));
store.cleanupSessions();
store.cleanupAudit();

function log(...args){
  console.log(new Date().toISOString(), '[account]', ...args);
}

function sendError(res, status, text){
  res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(text);
}

/* ===== v0.9.14：文本资源 gzip =====
 * 实测：线上 bundle.js 998KB，经 Instabox 网关下载要 56 秒（约 17KB/s），页面在大半分钟内起不来。
 * 服务端不开压缩时，客户端只能干等；gzip 后同文件约 1/4，传输时间同比缩短。
 * 内存缓存按「文件路径 + mtime + 大小」失效，站点静态资源总共 4MB，压缩后约 1MB，常驻无压力。
 */
const TEXT_EXT = new Set(['.html', '.css', '.js', '.mjs', '.json', '.svg', '.txt', '.md', '.xml', '.webmanifest']);
const GZIP_MAX_BYTES = 4 * 1024 * 1024;   // 超过 4MB 的文件不压（本仓库没有这种文本资源，留个上限防止误伤）
const compressCache = new Map();         // `${file}|${kind}` → { mtimeMs, size, buf }
// brotli 比 gzip 再小 15%～20%，现代浏览器都支持；不支持时才回退 gzip
function compressFor(file, stat, kind){
  const cacheKey = `${file}|${kind}`;
  const stamp = Math.floor(stat.mtimeMs);
  const hit = compressCache.get(cacheKey);
  if(hit && hit.mtimeMs === stamp && hit.size === stat.size) return hit.buf;
  const raw = fs.readFileSync(file);
  // v0.9.59：质量 11（bundle 161.9KB）。q11 首次压缩要 1.2s，所以启动时先预热首屏三个文件，
  // 避免重启后的第一个公网样本被压缩阻塞；预热在 listen 之前完成，不占用请求线程。
  const buf = kind === 'br'
    ? zlib.brotliCompressSync(raw, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11 } })
    : zlib.gzipSync(raw, { level: 6 });
  compressCache.set(cacheKey, { mtimeMs: stamp, size: stat.size, buf });
  return buf;
}

function serveStatic(req, res, url){
  // 解码可能抛 URIError（例如请求 /%）：不捕获的话异常会穿透 http 回调
  // 变成 uncaughtException 直接杀死整个服务进程
  // （已实测：curl /% 一个请求就能让服务崩溃，属于远程拒绝服务漏洞）
  let rel;
  try { rel = decodeURIComponent(url.pathname); }
  catch(_){ return sendError(res, 400, 'Bad request'); }
  if(rel === '/' || rel === '') rel = '/index.html';
  const cleanRel = rel.replace(/^\/+/, '');
  const first = cleanRel.split('/')[0].toLowerCase();
  if(DENY_PREFIX.includes(first) || cleanRel.split('/').some(seg => seg.startsWith('.')) || DENY_FILE.test(cleanRel)){
    return sendError(res, 404, 'Not found');
  }
  if(rel.endsWith('/')) rel += 'index.html';
  const file = path.resolve(SITE_ROOT, cleanRel);
  if(file !== SITE_ROOT && !file.startsWith(SITE_ROOT + path.sep)) return sendError(res, 403, 'Forbidden');
  fs.stat(file, (err, stat) => {
    if(err || !stat.isFile()) return sendError(res, 404, 'Not found');
    // v0.9.48：VERSION 没有扩展名，不能走 MIME 白名单；单独放行，固定 text/plain + no-store。
    // 只暴露版本字符串，不暴露目录内容；HEAD 与 GET 都要支持。
    if(cleanRel === 'VERSION'){
      let body;
      try { body = fs.readFileSync(file); }
      catch(_){ return sendError(res, 404, 'Not found'); }
      const headers = {
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'no-store',
        'Content-Length': body.length,
      };
      res.writeHead(200, headers);
      return res.end(req.method === 'HEAD' ? undefined : body);
    }
    const ext = path.extname(file).toLowerCase();
    if(!MIME[ext]) return sendError(res, 404, 'Not found');
    const stamp = `${stat.size.toString(16)}-${Math.floor(stat.mtimeMs).toString(16)}`;
    // 压缩与非压缩是两个不同的表示，ETag 必须区分，否则客户端会拿错缓存
    const acceptEncoding = String(req.headers['accept-encoding'] || '');
    const canCompress = TEXT_EXT.has(ext) && stat.size <= GZIP_MAX_BYTES;
    const encoding = canCompress
      ? (/\bbr\b/.test(acceptEncoding) ? 'br' : (/\bgzip\b/.test(acceptEncoding) ? 'gzip' : null))
      : null;
    const etag = encoding ? `W/"${stamp}-${encoding}"` : `W/"${stamp}"`;
    if(req.headers['if-none-match'] === etag){
      res.writeHead(304, { 'ETag': etag, 'Vary': 'Accept-Encoding' });
      return res.end();
    }
    // v0.9.57：带 ?v= 版本的 JS/CSS 是内容寻址（每次发版版本号必变），可安全 immutable 一年；
    // index.html 仍 no-cache，sw.js 必须 no-cache（否则浏览器拿旧 SW，更新延迟一个 max-age），
    // 其余图片/字体给 7 天，避免壁纸/头像换图后长期不刷新。
    const versionedAsset = (ext === '.js' || ext === '.css') && url.searchParams.has('v');
    const cacheControl = ext === '.html' || cleanRel === 'sw.js'
      ? 'no-cache'
      : versionedAsset
        ? 'public, max-age=31536000, immutable'
        : 'public, max-age=604800';
    const baseHeaders = {
      'Content-Type': MIME[ext],
      'ETag': etag,
      'Last-Modified': stat.mtime.toUTCString(),
      'Cache-Control': cacheControl,
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
      'Vary': 'Accept-Encoding'
    };
    // v0.9.60：HTML 的 200 响应头一到就提示预加载 core bundle，浏览器不必等解析完 <head>；
    // 比 103 Early Hints 兼容性好（实测 103 会让 Instabox 网关下的 Chrome 报 HTTP2_PROTOCOL_ERROR）。
    if(cleanRel === 'index.html'){
      if(coreBundle) baseHeaders.Link = `</${coreBundle}?v=${encodeURIComponent(appVersion)}>; rel=preload; as=script; crossorigin`;
    }
    if(req.method === 'HEAD'){
      res.writeHead(200, { ...baseHeaders, 'Content-Length': encoding ? compressFor(file, stat, encoding).length : stat.size });
      return res.end();
    }
    if(encoding){
      let buf;
      try { buf = compressFor(file, stat, encoding); }
      catch(e){ log('COMPRESS_FAIL', file, e && e.message); return sendError(res, 500, 'Internal error'); }
      res.writeHead(200, { ...baseHeaders, 'Content-Encoding': encoding, 'Content-Length': buf.length });
      return res.end(buf);
    }
    res.writeHead(200, { ...baseHeaders, 'Content-Length': stat.size });
    fs.createReadStream(file).pipe(res);
  });
}

// v0.9.12：安全响应头。静态文件、接口、错误响应统一带上（在请求入口一次性设置，后面各处 writeHead 传入的头与之合并）。
//   X-Frame-Options / frame-ancestors  禁止被别的网页嵌进框架，防「点击劫持」（把真实的登录界面盖在诱饵页面下面）。
//                                       页面里的策略元标签管不到这一项，必须由响应头下发
//   X-Content-Type-Options              浏览器不要自作聪明地猜文件类型
//   Referrer-Policy                     跳到别的网站时不带完整地址，只带来源
//   Permissions-Policy                  本游戏用不到的设备能力一律关闭（摄像头、麦克风、定位、支付、通用串行总线设备）
// 其余内容安全策略仍由 index.html 的策略元标签负责（纯静态部署时同样生效），这里不重复下发，免得两份策略不一致
const SECURITY_HEADERS = {
  'X-Frame-Options': 'DENY',
  'Content-Security-Policy': "frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
};

// v0.9.19：HSTS 回滚开关。默认一年，可被 NH_HSTS_MAX_AGE 覆盖（0 = 不下发）。
// 用途：证书异常时改 86400 一天，降低「一年记住坏状态」的风险；见 deploy/instabox/README.md。
const HSTS_MAX_AGE = (() => {
  const raw = process.env.NH_HSTS_MAX_AGE;
  if(raw === undefined || raw === '') return 31536000;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : 31536000;
})();

/* ===== v0.9.14：前端错误上报端点 POST /api/collect-error =====
 * 背景：pwa.js 原来把上报绑在旧自有服务器（oh.sbbz.tech:9443 的 nginx /collect-error），
 * 那台服务器废弃后，线上玩家的报错就再也收不到了。这里由账号服务自己收，落到 data/errors.log。
 * 约束：只收摘要（≤300 字），不落 Cookie、不落请求体；两层限流防刷（v0.9.20）：
 *       单 IP 每分钟 20 条（key 取 XFF 首段）+ 全站每分钟 300 条（NH_ERROR_GLOBAL_LIMIT 可调，0=关闭）。
 */
const ERROR_LOG = path.join(path.dirname(DB_PATH), 'errors.log');
const errorHits = new Map();   // ip → { count, since }
const ERROR_WINDOW_MS = 60_000;
const ERROR_LIMIT = 20;

/* ===== v0.9.20：全站兜底限流（加固方案 C，单 IP 20 条 + 全站 300 条/分钟）=====
 * 为什么加：单 IP 限额的 key 取 X-Forwarded-For 的第一段且不校验来源。若 Instabox 的代理只透传、
 *           不覆盖这个头，客户端每换一次头就是一个「新 IP」，20 条/分钟的限额形同虚设——
 *           这会刷噪声日志，还可能把真实错误挤出 1MB 的轮转窗口。
 * 为什么选 C 而不是 B：B 用「首段 + 代理 IP」双 key，代理 IP 全站共享 20 条/分钟，
 *           遇到一个真刷屏的玩家会把所有正常上报一起掐掉（误伤）。C 只加一道与 IP 无关的总闸，
 *           单 IP 仍是原来的 20 条，正常玩家完全无感。
 * 回滚：NH_ERROR_GLOBAL_LIMIT=0 即完全关闭本层，回到 v0.9.19 的纯按 IP 限流（不用改代码）。
 * 取值：不设 → 300；0 → 关闭；正数 → 该值；非法（abc / 负数）→ 回退 300。
 * 顺序：先判全站、再判单 IP 并记账——这样被拒绝的请求不会往 errorHits 里塞新 key，
 *       伪造 XFF 的洪水也无法把这张表撑爆（另加 2000 条时的过期清理兜底）。
 */
const ERROR_GLOBAL_LIMIT = (() => {
  const raw = process.env.NH_ERROR_GLOBAL_LIMIT;
  if(raw === undefined || raw === '') return 300;
  const n = Number(raw);
  if(!Number.isFinite(n) || n < 0) return 300;
  return Math.floor(n);
})();
const errorGlobal = { count: 0, since: 0 };
const ERROR_HITS_MAX = 2000;   // 单 IP 记账表的上限，超过就清一遍过期项

function pruneErrorHits(now){
  for(const [k, v] of errorHits){
    if(now - v.since > ERROR_WINDOW_MS) errorHits.delete(k);
  }
}

/* ===== v0.9.16：错误日志轮转与去重 =====
 * 轮转：单个文件超过阈值（默认 1MB，测试可用 NH_ERROR_LOG_MAX 调小）就改名成 .1，
 *       旧档依次后移，只保留 2 份，避免磁盘被刷爆、也避免「几百 MB 日志一读就 OOM」。
 * 去重：同一「版本 + 错误摘要」在 60 秒内只记一行。刷屏型报错（循环里抛异常）往往一秒几十条，
 *       不去重的话日志第一名就是它自己，真正的新错误被埋掉。
 */
const ERROR_LOG_MAX = Math.max(1024, Number(process.env.NH_ERROR_LOG_MAX || 1024 * 1024));
const ERROR_LOG_KEEP = 2;
const ERROR_DEDUP_MS = Math.max(0, Number(process.env.NH_ERROR_DEDUP_MS || 60_000));
// v0.9.18：刷屏保护。窗口内命中时如果距上次落盘超过这个间隔，就强制写一行，
// 否则一条错误连刷十分钟，中间过程在日志里完全不可见。
const ERROR_FLUSH_MS = Math.max(0, Number(process.env.NH_ERROR_FLUSH_MS || 60_000));
const ERROR_DEDUP_MAX = 5000;
const errorDedup = new Map();  // `${v}|${e}` → { at: 窗口起点, dup: 本窗口内被压掉的次数, flushedAt: 上次落盘时间 }

function rotateErrorLog(){
  let size = 0;
  try { size = fs.statSync(ERROR_LOG).size; } catch(_) { return; }
  if(size < ERROR_LOG_MAX) return;
  try {
    for(let i = ERROR_LOG_KEEP; i > 1; i--){
      const older = `${ERROR_LOG}.${i}`;
      const newer = `${ERROR_LOG}.${i - 1}`;
      if(fs.existsSync(newer)) fs.renameSync(newer, older);   // 覆盖同名旧档
    }
    fs.renameSync(ERROR_LOG, `${ERROR_LOG}.1`);
    log('错误日志轮转：', `errors.log → errors.log.1（${size} 字节）`);
  } catch(e){
    log('错误日志轮转失败：', e && e.message ? e.message : e);
  }
}

function allowErrorReport(ip){
  const now = Date.now();
  // 第 1 道：全站兜底（v0.9.20）。先判它，被拒的请求就不会写进 errorHits。
  if(ERROR_GLOBAL_LIMIT > 0){
    if(now - errorGlobal.since > ERROR_WINDOW_MS){ errorGlobal.count = 0; errorGlobal.since = now; }
    errorGlobal.count += 1;
    if(errorGlobal.count > ERROR_GLOBAL_LIMIT) return false;
  }
  // 第 2 道：单 IP（v0.9.14 原逻辑，一字未改，方便回滚后行为完全一致）
  if(errorHits.size > ERROR_HITS_MAX) pruneErrorHits(now);
  const rec = errorHits.get(ip);
  if(!rec || now - rec.since > ERROR_WINDOW_MS){
    errorHits.set(ip, { count: 1, since: now });
    return true;
  }
  rec.count += 1;
  return rec.count <= ERROR_LIMIT;
}

function collectError(req, res, url){
  if(req.method !== 'POST') return sendError(res, 405, 'Method not allowed');
  const ip = (req.headers['x-forwarded-for'] || '').split(',')[0].trim() || (req.socket && req.socket.remoteAddress) || '-';
  if(!allowErrorReport(ip)){
    res.writeHead(204, { 'Cache-Control': 'no-store' });
    return res.end();
  }
  // 单行化：换行/制表符一律换成空格，避免日志被伪造行分隔符切碎
  const clean = v => String(v || '').replace(/[\r\n\t]/g, ' ').slice(0, 300);
  const vTag = clean(url.searchParams.get('v'));
  const eTag = clean(url.searchParams.get('e'));
  const uaTag = clean(req.headers['user-agent']).slice(0, 80);
  // v0.9.18：设备摘要（屏幕尺寸@像素比,语言,是否触屏）。不落 IP、不落时区，够复现又不越界。
  const devTag = clean(url.searchParams.get('d')).slice(0, 60);

  const writeLine = dup => {
    const line = [
      new Date().toISOString(),
      (dup > 0 ? `dup=${dup} ` : '') + (devTag ? `d=${devTag} ` : '') + 'v=' + vTag,
      'e=' + eTag,
      'ua=' + uaTag,
    ].join(' ') + '\n';
    rotateErrorLog();
    try { fs.appendFileSync(ERROR_LOG, line, { mode: 0o600 }); } catch(_) {}
  };

  // 去重键用「版本 + 摘要」：窗口内同一条只落一行，但把被压掉的次数累计下来，
  // 等窗口过后（或超过强制落盘间隔）时写进 dup=N
  const dedupKey = vTag + '|' + eTag;
  const nowMs = Date.now();
  const rec = errorDedup.get(dedupKey);
  if(rec && nowMs - rec.at < ERROR_DEDUP_MS){
    rec.dup += 1;
    if(ERROR_FLUSH_MS > 0 && nowMs - rec.flushedAt >= ERROR_FLUSH_MS){
      writeLine(rec.dup);          // 刷屏中的中间快照：写一行带累计次数，然后清零继续累计
      rec.dup = 0;
      rec.flushedAt = nowMs;
    }
    res.writeHead(204, { 'Cache-Control': 'no-store' });
    return res.end();
  }
  if(errorDedup.size > ERROR_DEDUP_MAX) errorDedup.clear();
  const inheritedDup = rec ? rec.dup : 0;
  errorDedup.set(dedupKey, { at: nowMs, dup: 0, flushedAt: nowMs });
  writeLine(inheritedDup);
  res.writeHead(204, { 'Cache-Control': 'no-store' });
  res.end();
}

/* ===== v0.9.15：错误日志读取端点 GET /api/errors =====
 * v0.9.14 只在收、不给看，等于收集了也没人读。这里给一个只读入口，默认关闭：
 * 必须显式设 NH_ERRORS_TOKEN（≥16 字符）才启用，否则按 404 处理（不暴露「这里有日志」）。
 * 鉴权用 timingSafeEqual 比长度+内容，避免按响应时间猜 token；只读文件尾部 256KB。
 */
const ERRORS_TOKEN = String(process.env.NH_ERRORS_TOKEN || '');
const ERRORS_ENABLED = ERRORS_TOKEN.length >= 16;
const ERRORS_TAIL_SPAN = 256 * 1024;

function readErrorTail(limit){
  let size = 0;
  try { size = fs.statSync(ERROR_LOG).size; } catch(_) { return []; }
  if(!size) return [];
  const span = Math.min(size, ERRORS_TAIL_SPAN);
  let text = '';
  try {
    const fd = fs.openSync(ERROR_LOG, 'r');
    try {
      const buf = Buffer.alloc(span);
      fs.readSync(fd, buf, 0, span, size - span);
      text = buf.toString('utf8');
    } finally { fs.closeSync(fd); }
  } catch(_) { return []; }
  const lines = text.split('\n').filter(Boolean);
  // 从文件中间开始读时，第一行大概率是半行，丢掉避免出现残缺记录
  if(span < size && lines.length) lines.shift();
  return lines.slice(-limit);
}

function errorsEndpoint(req, res, url){
  if(!ERRORS_ENABLED) return sendError(res, 404, 'Not found');
  if(req.method !== 'GET') return sendError(res, 405, 'Method not allowed');
  const token = String(url.searchParams.get('token') || '');
  const got = Buffer.from(token);
  const want = Buffer.from(ERRORS_TOKEN);
  const pass = got.length === want.length && crypto.timingSafeEqual(got, want);
  if(!pass) return sendError(res, 403, 'Forbidden');
  const limit = Math.min(Math.max(Number(url.searchParams.get('limit') || 50) || 50, 1), 200);
  const lines = readErrorTail(limit);
  res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify({ ok: true, version: appVersion, count: lines.length, lines }));
}

const server = http.createServer((req, res) => {
  const started = Date.now();
  let url;
  try { url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`); }
  catch(_){ return sendError(res, 400, 'Bad request'); }

  for(const [name, value] of Object.entries(SECURITY_HEADERS)) res.setHeader(name, value);
  // v0.9.13：HSTS（强制安全传输）。只在「确认这一跳是 HTTPS」时下发：
  // 前面有反向代理时看 x-forwarded-proto，直连 TLS 时看 socket.encrypted。
  // v0.9.19：max-age 延长到 1 年（31536000）。用户 2026-11-29 拍板「按常规延长」：
  // 之前只给 1 天是担心 instabox.tech 子域证书出问题时被锁在门外，权衡后接受常规做法。
  // 仍不加 includeSubDomains / preload——域名不归本项目控制，不能替同域其它子站背书。
  const forwardedProto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  // v0.9.13 实测：Instabox 的外层代理并不转发 x-forwarded-proto，服务看到的永远是 http，
  // 只靠上一行判断，HSTS 在实际入口上永远不会下发。所以线上用 NH_FORCE_HSTS=1 显式打开
  // （沙箱 systemd 单元里设），本地开发不设、保持不发送。
  const isHttps = process.env.NH_FORCE_HSTS === '1' || (req.socket && req.socket.encrypted) || forwardedProto === 'https';
  // v0.9.19：max-age 可用环境变量覆盖，作为证书异常时的回滚开关（见 deploy/instabox/README.md）：
  //   NH_HSTS_MAX_AGE=86400  临时回滚到一天（仍强制 HTTPS，但出问题最多锁一天）
  //   NH_HSTS_MAX_AGE=0      完全不下发（极端情况）
  // 不设或非法值 → 默认一年 31536000。
  if(isHttps && HSTS_MAX_AGE > 0) res.setHeader('Strict-Transport-Security', `max-age=${HSTS_MAX_AGE}`);

  res.on('finish', () => {
    // 只记录方法/路径/状态/耗时，避免把 Cookie、密码写进日志
    log(req.method, url.pathname, res.statusCode, `${Date.now() - started}ms`);
  });

  if(url.pathname === '/api/collect-error') return collectError(req, res, url);
  if(url.pathname === '/api/errors') return errorsEndpoint(req, res, url);
  if(url.pathname === '/api' || url.pathname.startsWith('/api/')){
    handleApi(req, res, url, store, appVersion).catch(e => {
      log('UNHANDLED', e && e.stack ? e.stack : e);
      if(!res.headersSent) sendError(res, 500, 'Internal error');
    });
    return;
  }
  if(req.method !== 'GET' && req.method !== 'HEAD') return sendError(res, 405, 'Method not allowed');
  serveStatic(req, res, url);
});

// v0.9.59：启动时预热首屏压缩缓存，避免第一个公网请求承担 q9 的首次压缩耗时。
function warmCompression(){
  for(const rel of ['index.html', coreBundle, 'style.css'].filter(Boolean)){
    try{
      const file = path.join(SITE_ROOT, rel);
      const stat = fs.statSync(file);
      if(stat.isFile()) compressFor(file, stat, 'br');
    }catch(_){}
  }
}
warmCompression();

server.listen(PORT, HOST, () => {
  log(`listening http://${HOST}:${PORT}`);
  log(`site=${SITE_ROOT}`);
  log(`db=${DB_PATH}`);
  log(`version=${appVersion} users=${store.countUsers()}`);
});

function shutdown(sig){
  log(`收到 ${sig}，准备退出`);
  server.close(() => {
    try { store.db.close(); } catch(_) {}
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 3000).unref();
}
process.on('SIGINT', () => shutdown('SIGINT'));
// 最后一道防线：任何漏网的未捕获异常只记录不退出。
// 账号服务挂掉的代价是所有用户登录态不可用，比带着异常继续跑更糟；
// 精确的解码等缺陷已在各自的 try/catch 里处理，这里只兜真正的意外。
process.on('uncaughtException', (err) => {
  log('UNCAUGHT', err && err.stack ? err.stack : err);
});
process.on('unhandledRejection', (err) => {
  log('UNHANDLED_REJECTION', err && err.stack ? err.stack : err);
});
process.on('SIGTERM', () => shutdown('SIGTERM'));
