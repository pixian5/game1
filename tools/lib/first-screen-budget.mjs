/* ===== 首屏体积/请求数硬门（v0.9.58）=====
 * 目标：把 0.9.57 的 code split 成果锁住，防止后续改动把首屏又堆回单包。
 * 口径：
 *   - core 体积 = 入口实际引用的 bundle 原始字节，上限 500KB（512000B）；
 *   - 首屏关键请求 = index.html 文档 1 + 去重后的本地 <script src> + 样式表；
 *   - modulepreload 与 classic script 指向同一 URL 时只算 1 次（浏览器实测复用连接）；
 *   - 路由 chunk 不允许出现在 index.html 的首屏 script 标签里。
 * 负例：FIRST_SCREEN_FORCE_CORE_BYTES / FIRST_SCREEN_FORCE_REQUESTS 可模拟超限，必须非 0 退出。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DIST = path.join(ROOT, 'dist');
const BUDGETS = JSON.parse(fs.readFileSync(path.join(ROOT, 'perf-budgets.json'), 'utf8'));
// 0.9.81：入口默认使用 bundle.<sha8>.js；legacy bundle.js 仅在 opt-in 构建时存在。
const CORE_BUNDLE_RE = /(^|\/)bundle(?:\.[0-9a-f]{8})?\.js$/;

function uniqueLocalUrls(html, regex){
  const urls = new Set();
  for(const m of html.matchAll(regex)){
    const url = m[1];
    if(!url || /^(https?:)?\/\//.test(url) || url.startsWith('data:')) continue;
    urls.add(url.split('?')[0]);
  }
  return [...urls];
}

export function checkFirstScreenBudget(){
  const errors = [];
  const warnings = [];
  const htmlPath = path.join(DIST, 'index.html');
  if(!fs.existsSync(htmlPath)) {
    errors.push(`缺少 ${htmlPath}，请先执行 node tools/build_bundle.mjs`);
    return { pass: false, errors, warnings };
  }

  const html = fs.readFileSync(htmlPath, 'utf8');
  const entryScripts = uniqueLocalUrls(html, /<script\b[^>]*\bsrc="([^"]+)"/g);
  const coreUrl = entryScripts.find(src => CORE_BUNDLE_RE.test(src));
  if(!coreUrl) {
    errors.push(`入口没有找到 bundle/bundle.<sha8>.js：${entryScripts.join(', ') || '无 script'}`);
    return { pass: false, errors, warnings };
  }
  const corePath = path.join(DIST, coreUrl);
  if(!fs.existsSync(corePath)) errors.push(`缺少 ${corePath}，请先执行 node tools/build_bundle.mjs`);
  if(errors.length) return { pass: false, errors, warnings };

  const actualCoreBytes = fs.statSync(corePath).size;
  const coreBytes = Number(process.env.FIRST_SCREEN_FORCE_CORE_BYTES || actualCoreBytes);
  const maxCoreBytes = Number(BUDGETS.firstScreenCoreMaxBytes);
  const baselineRequests = Number(BUDGETS.firstScreenRequestBaseline);
  const maxRequests = Number(BUDGETS.firstScreenRequestMax);
  const expectedMax = Math.floor(baselineRequests * 1.1);

  if(maxRequests !== expectedMax){
    errors.push(`预算配置不合法：firstScreenRequestMax=${maxRequests}，按基线 ${baselineRequests} 的 +10% 应向下取整为 ${expectedMax}`);
  }

  const scripts = uniqueLocalUrls(html, /<script\b[^>]*\bsrc="([^"]+)"/g);
  const styles = uniqueLocalUrls(html, /<link\b[^>]*\brel="stylesheet"[^>]*\bhref="([^"]+)"/g);
  const preloads = uniqueLocalUrls(html, /<link\b[^>]*\brel="(?:modulepreload|preload)"[^>]*\bhref="([^"]+)"/g);
  const chunkScripts = scripts.filter(src => /(^|\/)chunks\//.test(src));
  if(chunkScripts.length) errors.push(`index.html 首屏直接引用了路由 chunk：${chunkScripts.join(', ')}`);

  const critical = new Set([...scripts, ...styles]);
  const actualRequests = 1 + critical.size;
  const requests = Number(process.env.FIRST_SCREEN_FORCE_REQUESTS || actualRequests);

  for(const preload of preloads){
    if(!scripts.includes(preload)) warnings.push(`preload ${preload} 没有对应的首屏 script，可能产生额外请求`);
  }
  // v0.9.60：bundle 必须在 <head> 预加载，才能与 HTML 下载并行；只写 modulepreload 不够。
  if(!preloads.some(p => CORE_BUNDLE_RE.test(p))) errors.push('index.html 缺少 bundle/bundle.<sha8>.js 的 head preload，首屏会退化为串行下载');
  const coreScripts = scripts.filter(src => CORE_BUNDLE_RE.test(src));
  if(coreScripts.length !== 1) errors.push(`首屏 core script 应恰好 1 个，实际 ${coreScripts.length} 个：${scripts.join(', ')}`);

  if(coreBytes > maxCoreBytes) errors.push(`首屏 core ${coreBytes}B 超过上限 ${maxCoreBytes}B（500KB）`);
  if(requests > maxRequests) errors.push(`首屏关键请求 ${requests} 个超过上限 ${maxRequests} 个（基线 ${baselineRequests} +10%）`);

  const chunks = fs.existsSync(path.join(DIST, 'chunks'))
    ? fs.readdirSync(path.join(DIST, 'chunks')).filter(f => f.endsWith('.js')).sort()
    : [];
  if(chunks.length < 5) errors.push(`路由 chunk 少于 5 个，实际 ${chunks.length} 个`);

  return {
    pass: errors.length === 0,
    errors,
    warnings,
    coreBytes,
    actualCoreBytes,
    coreKB: +(coreBytes / 1024).toFixed(1),
    maxCoreBytes,
    maxCoreKB: +(maxCoreBytes / 1024).toFixed(1),
    requests,
    actualRequests,
    maxRequests,
    baselineRequests,
    scripts,
    styles,
    preloads,
    chunks,
  };
}

export function printFirstScreenBudget(result){
  if(!result.pass){
    console.error('[首屏预算] FAIL');
    for(const e of result.errors) console.error('  ✗ ' + e);
    for(const w of result.warnings) console.error('  ! ' + w);
    return;
  }
  console.log(`[首屏预算] PASS：core ${result.coreKB}KB / 上限 ${result.maxCoreKB}KB；首屏关键请求 ${result.requests} / 上限 ${result.maxRequests}；路由 chunk ${result.chunks.length} 个`);
  for(const w of result.warnings) console.log('  ! ' + w);
}
