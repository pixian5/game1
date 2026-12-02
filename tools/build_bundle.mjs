#!/usr/bin/env node
/* ===== 霓虹心事 · 发布构建：主 bundle + 英文懒加载包 + dist 产物 =====
 * 背景（v0.4.7 性能实测）：本地 load 186ms，但线上 52 个脚本串行跨网络往返 → load 18s。
 * 方案：部署时按 index.html 的脚本顺序合并为单个 bundle.js（等价性由 check:ui 合并编译长期保证），
 *       开发仍直接双击 index.html（零构建不变）；deploy.sh 改从 dist/ 部署。
 * v0.9.39：英文 14 个译包从主 bundle 拆出为 dist/i18n/en-US.bundle.js；
 *          中文首屏不再传输英文，首次切英文时由 i18n/lazy-en.js 按需注入。
 * 产物：dist/index.html（单 bundle 引用）、dist/bundle.js、dist/i18n/en-US.bundle.js、
 *       dist/sw.js（只预缓存主 bundle，英文包运行时缓存）、其余资产原样。
 * 用法：node tools/build_bundle.mjs   （CI 与 deploy.sh 调用）
 */
'use strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const __filename = fileURLToPath(import.meta.url);

const ROOT = path.dirname(path.dirname(__filename));
const OUT = path.join(ROOT, 'dist');
const VERSION = fs.readFileSync(path.join(ROOT, 'VERSION'), 'utf8').trim();

// FUSE 挂载（本地开发机的 dist）偶发 EBUSY/ENOTEMPTY：不删除正在被静态服务器使用的旧目录，
// 先改名再建新目录；旧目录清理失败就留给系统/下次启动，不能因此让发版构建失败。
let previousOut = null;
if (fs.existsSync(OUT)) {
  previousOut = OUT + '.old-' + process.pid + '-' + Date.now();
  try {
    fs.renameSync(OUT, previousOut);
  } catch (_) {
    // 连改名都不行时退回逐项删除；仍然失败则直接报错，不能默默产出半套 dist。
    fs.rmSync(OUT, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 });
    previousOut = null;
  }
}
fs.mkdirSync(OUT, { recursive: true });
if (previousOut) {
  try { fs.rmSync(previousOut, { recursive: true, force: true, maxRetries: 2, retryDelay: 100 }); } catch (_) {}
}

// 1) 解析 index.html：收集本地 <script src>，生成 bundle
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const scriptRe = /<script src="([^"]+?)\?v=[\d.]+"><\/script>/g;
const srcs = [];
let m;
while ((m = scriptRe.exec(html))) {
  if (m[1].startsWith('http')) continue;      // 外部脚本不动
  srcs.push(m[1]);
}
if (srcs.length < 10) throw new Error('script 清单异常：仅解析到 ' + srcs.length + ' 个');

// v0.9.39：英文译包单独合并，主 bundle 不再包含它们。
// 匹配范围与 test_i18n.js 的 enPacks 口径一致：i18n/en-US.js + i18n/story-en-translations(-N).js。
const EN_SRC_RE = /^i18n\/(?:en-US|story-en-translations(?:-\d+)?)\.js$/;
const enSrcs = srcs.filter(src => EN_SRC_RE.test(src));
const mainSrcs = srcs.filter(src => !EN_SRC_RE.test(src));
if (enSrcs.length < 10) throw new Error('英文译包清单异常：仅解析到 ' + enSrcs.length + ' 个');
if (!mainSrcs.includes('i18n/lazy-en.js')) throw new Error('主 bundle 缺少 i18n/lazy-en.js 加载器');

function mergeScripts(label, files){
  const parts = [`/* neon-heart ${label} v${VERSION} — 由 ${files.length} 个源文件按加载顺序合并（tools/build_bundle.mjs） */`];
  for (const src of files) {
    let code = fs.readFileSync(path.join(ROOT, src), 'utf8');
    // v0.5.6（F2.1）：源文件已 ES Modules 化，bundle 为传统脚本——剥离 import/export 语句
    if (src.startsWith('story/')) {
      code = code
        .replace(/^import\s+\{[^}]*\}\s+from\s+'[^']*';\s*$/gm, '')
        .replace(/^export const STORY/m, 'const STORY');
    }
    parts.push(`/* ===== ${src} ===== */\n` + code.replace(/^\s*\/\* =+ .+? =+ \*\/\s*$/, '').trimStart());
  }
  return parts.join('\n\n') + '\n';
}

const bundle = mergeScripts('bundle', mainSrcs);
fs.writeFileSync(path.join(OUT, 'bundle.js'), bundle);
const enBundle = mergeScripts('英文译包', enSrcs);

// 2) index.html：52 个标签 → 单 bundle 标签
const firstTag = `<script src="${srcs[0]}?v=${VERSION}"></script>`;
const lastTag = `<script src="${srcs[srcs.length - 1]}?v=${VERSION}"></script>`;
const i1 = html.indexOf(firstTag);
const i2 = html.indexOf(lastTag) + lastTag.length;
if (i1 < 0 || i2 <= i1) throw new Error('script 标签定位失败');
const distHtml = html.slice(0, i1)
  + `<script src="bundle.js?v=${VERSION}"></script>`
  + html.slice(i2);
// v0.9.14：删除 v0.7.8 的「构建期把 og 地址改写成抱脸 Space」逻辑。
// 原因：抱脸 Space 已停在 v0.9.0 且令牌失效，唯一在维护的入口是 Instabox；
// 无条件重写会让分享卡片永远落到旧站（本轮就是这样发现线上 og:url 指向 hf.space 的）。
// 现在 og 地址以源码 index.html 为准，换入口只改那一处，并由 tools/live-check.mjs 的 linkPreview 校验。
if (!/property="og:url" content="https:\/\/[^"]+"/.test(distHtml)) throw new Error('og:url 缺失或不是绝对地址');
fs.writeFileSync(path.join(OUT, 'index.html'), distHtml);

// 3) sw.js：预缓存清单只留主 bundle；英文包不进 precache，首次切换时走网络并由运行时缓存。
const sw = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
// v0.4.3 起预缓存清单含按需缓存调整，行集与 index.html 不再一一对应——
// 稳妥做法：删除全部 .js 预缓存行（含 i18n 各文件），插入单 bundle 行。
// 英文包故意不写入：否则首装仍会下载 300KB 英文，懒加载就失去意义。
const swLines = sw.split('\n').filter(l => !/^\s*'\.\/[^']+\.js',\s*$/.test(l));
const anchorLine = swLines.findIndex(l => l.includes("style.css"));
if (anchorLine < 0) throw new Error('sw.js 中未找到 style.css 锚点');
swLines.splice(anchorLine, 0, "  './bundle.js',");
const swDist = swLines.join('\n').replace(/neon-heart-v[\d.]+/, `neon-heart-v${VERSION}`);
if (!swDist.includes("./bundle.js") || swDist === sw) throw new Error('sw.js 预缓存清单替换失败');
fs.writeFileSync(path.join(OUT, 'sw.js'), swDist);

// 4) 其余静态资产原样复制
function cp(src, dest) {
  const s = path.join(ROOT, src);
  const d = path.join(OUT, dest || src);
  fs.mkdirSync(path.dirname(d), { recursive: true });
  if (fs.statSync(s).isDirectory()) {
    for (const n of fs.readdirSync(s)) cp(path.join(src, n), path.join(dest || src, n));
  } else fs.copyFileSync(s, d);
}
// v0.9.14：manifest-en.json 是新增的双语清单，漏掉会导致英文玩家切语言后清单 404
for (const f of ['style.css', 'manifest.json', 'manifest-en.json', 'privacy.html', 'privacy-en.html', 'robots.txt', 'sitemap.xml']) {
  if (fs.existsSync(path.join(ROOT, f))) cp(f);
}
for (const d of ['i18n', 'assets']) cp(d);
// 英文单包写入 dist/i18n，源目录不生成，避免开发期误把生成物当源文件。
fs.writeFileSync(path.join(OUT, 'i18n', 'en-US.bundle.js'), enBundle);

// GitHub Pages 需要 .nojekyll，避免下划线开头的资源被 Jekyll 忽略
fs.writeFileSync(path.join(OUT, '.nojekyll'), '');

// 5) 产物报告
const size = p => (fs.statSync(path.join(OUT, p)).size / 1024).toFixed(0);
console.log(`✓ dist/bundle.js ${size('bundle.js')}KB（${mainSrcs.length} 源文件合并）`);
console.log(`✓ dist/i18n/en-US.bundle.js ${size('i18n/en-US.bundle.js')}KB（${enSrcs.length} 个英文译包合并）`);
console.log(`✓ dist/index.html（单脚本引用）`);
console.log(`✓ dist/sw.js（预缓存已对齐）`);
const total = (function walk(d){ let t=0; for(const n of fs.readdirSync(d)){ const p=path.join(d,n); if(fs.statSync(p).isDirectory()) t+=walk(p); else t+=fs.statSync(p).size; } return t; })(OUT);
console.log(`✓ dist 总体积 ${(total/1024/1024).toFixed(2)}MB`);
