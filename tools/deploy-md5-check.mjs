#!/usr/bin/env node
/* ===== 六文件部署清单校验 =====
 * 为什么单独做：v0.9.45 手工部署只传了五个文件，漏掉 style.css；服务器能开、
 * 版本号也对，但玩家的锁屏坏档提示条没有样式。仅对单文件抽查不足以发现“少传一个”。
 * 规则：
 *   - 清单必须正好六个文件，路径不得重复；
 *   - 线上任一文件 404、字节数不符、md5 不符，立即 exit 1；
 *   - 输出六文件匹配数 + style.css 单项匹配数，供发版回执直接引用。
 * 用法：
 *   PUBLIC_BASE=https://<域名> node tools/deploy-md5-check.mjs deploy/manifests/v0.9.46.json
 *   node tools/deploy-md5-check.mjs deploy/manifests/v0.9.46.json --base=https://<域名>
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const REQUIRED = ['VERSION', 'index.html', 'bundle.js', 'sw.js', 'i18n/en-US.bundle.js', 'style.css'];
// v0.9.57：首屏六文件之外允许 chunks/*.js；清单必须列全，线上逐项校验。
const isChunk = p => /^chunks\/[A-Za-z0-9_-]+\.js$/.test(p);
const args = process.argv.slice(2);
const manifestArg = args.find(a => !a.startsWith('--'));
const baseArg = args.find(a => a.startsWith('--base='));
const BASE = (baseArg ? baseArg.slice('--base='.length) : (process.env.PUBLIC_BASE || process.env.BASE || '')).trim().replace(/\/+$/, '');
if(!manifestArg){
  console.error('用法：PUBLIC_BASE=https://<域名> node tools/deploy-md5-check.mjs deploy/manifests/v0.9.46.json');
  process.exit(2);
}
if(!BASE){
  console.error('缺少 PUBLIC_BASE 或 --base=');
  process.exit(2);
}

const manifestPath = path.resolve(manifestArg);
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
const files = Array.isArray(manifest) ? manifest : manifest.files;
const failures = [];
const must = (cond, msg) => { if(!cond) failures.push(msg); };

must(Array.isArray(files), '清单缺少 files 数组');
must(files.length >= REQUIRED.length, `清单至少 ${REQUIRED.length} 个文件，实际 ${files ? files.length : 0}`);
const paths = (files || []).map(f => f.path);
must(new Set(paths).size === paths.length, '清单存在重复路径');
for(const p of REQUIRED) must(paths.includes(p), `清单缺少必需文件 ${p}`);
for(const p of paths) must(REQUIRED.includes(p) || isChunk(p), `清单出现未知文件项 ${p}`);

const md5 = buf => crypto.createHash('md5').update(buf).digest('hex');
const results = [];
for(const file of files || []){
  // VERSION 没有扩展名，静态服务按 MIME 白名单会 404；它由服务端读取后通过 /api/health 暴露。
  // 这里用 health.version 还原字节（不含换行）再算 md5，等价校验这个六文件之一。
  const isVersion = file.path === 'VERSION';
  const url = isVersion ? `${BASE}/api/health?md5_probe=${Date.now()}` : `${BASE}/${file.path}?md5_probe=${Date.now()}`;
  try {
    const res = await fetch(url, { cache: 'no-store', headers: { 'cache-control': 'no-cache' } });
    let buf;
    if(isVersion){
      const body = await res.json().catch(() => null);
      buf = Buffer.from(String(body && body.version || ''), 'utf8');
    } else {
      buf = Buffer.from(await res.arrayBuffer());
    }
    const got = md5(buf);
    const okStatus = res.status === 200 && buf.length > 0;
    const okBytes = buf.length === file.bytes;
    const okMd5 = got === file.md5;
    const ok = okStatus && okBytes && okMd5;
    if(!okStatus) failures.push(`${file.path} HTTP ${res.status}`);
    if(okStatus && !okBytes) failures.push(`${file.path} 字节 ${buf.length} != 清单 ${file.bytes}`);
    if(okStatus && !okMd5) failures.push(`${file.path} md5 ${got} != 清单 ${file.md5}`);
    results.push({ path: file.path, status: res.status, bytes: buf.length, expectedBytes: file.bytes, md5: got, expectedMd5: file.md5, ok, source: isVersion ? '/api/health' : '/file' });
    console.log(`${ok ? 'OK ' : 'BAD'} ${file.path} bytes=${buf.length}/${file.bytes} md5=${got}/${file.md5}${isVersion ? ' (via /api/health)' : ''}`);
  } catch (err) {
    failures.push(`${file.path} 请求失败：${String(err.message || err).slice(0, 200)}`);
    results.push({ path: file.path, status: null, bytes: 0, expectedBytes: file.bytes, md5: null, expectedMd5: file.md5, ok: false });
    console.log(`BAD ${file.path} 请求失败`);
  }
}

const matched = results.filter(r => r.ok).length;
const style = results.find(r => r.path === 'style.css');
const summary = { base: BASE, manifest: manifestPath, version: manifest.version || null, matched, total: files.length, styleMatched: style && style.ok ? 1 : 0, results };
console.log(`\nmanifest=${manifestPath}`);
console.log(`match=${matched}/${files.length} style.css=${summary.styleMatched}/1`);
if(failures.length){
  console.error('\nFAIL:');
  for(const f of failures) console.error(' - ' + f);
  process.exit(1);
}
console.log(`PASS: ${files.length} 个文件逐项 md5 与清单一致`);
