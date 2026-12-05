#!/usr/bin/env node
/* ===== 发布差异可验证断言 =====
 * 读 docs/发布差异-0.9.62到0.9.86.md 的“需上线（9 条）”表，
 * 对每个 commit 做“文件存在 + 关键标记存在”的校验，避免清单只是文字。
 *
 * 用法：npm run check:release-diff
 * 依赖：先 npm run build，校验 dist/ 与 Functions 源码。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DOC = path.join(ROOT, 'docs', '发布差异-0.9.62到0.9.86.md');
const TOTAL = 9;
let jsonPath = '';

const LABELS = {
  '77d8076': '部署前置产物与 SITE_ORIGIN',
  d8e9663: '静态账号探测与 health Functions',
  '2051797': 'Functions 安全头与 404 noindex',
  '9d28691': 'HTML/VERSION 缓存策略',
  e4825a0: '静态 health.json',
  c80637d: '哈希 bundle 与预缓存',
  d8802c3: 'legacy bundle 默认退场',
  '2b4a4e4': 'SW 版本回退保护',
  '21cb3f1': '启动版本探针',
};

function createContext() {
  const errors = [];
  const cache = new Map();

  function add(message) {
    errors.push(message);
  }

  function read(rel) {
    if (cache.has(rel)) return cache.get(rel);
    const full = path.join(ROOT, rel);
    if (!fs.existsSync(full) || !fs.statSync(full).isFile()) {
      add(`${rel} 不存在`);
      cache.set(rel, null);
      return null;
    }
    const text = fs.readFileSync(full, 'utf8');
    cache.set(rel, text);
    return text;
  }

  function json(rel) {
    const text = read(rel);
    if (text === null) return null;
    try {
      return JSON.parse(text);
    } catch (_) {
      add(`${rel} 不是合法 JSON`);
      return null;
    }
  }

  function nonEmpty(rel, label = rel) {
    const full = path.join(ROOT, rel);
    if (!fs.existsSync(full) || !fs.statSync(full).isFile() || fs.statSync(full).size === 0) {
      add(`${label} 不存在或为空`);
    }
  }

  function absent(rel) {
    if (fs.existsSync(path.join(ROOT, rel))) add(`${rel} 仍存在`);
  }

  function includes(rel, marker, label = marker) {
    const text = read(rel);
    if (text !== null && !text.includes(marker)) add(`${rel} 缺少 ${label}`);
  }

  function notIncludes(rel, marker, label = marker) {
    const text = read(rel);
    if (text !== null && text.includes(marker)) add(`${rel} 仍包含 ${label}`);
  }

  function matches(rel, regex, label) {
    const text = read(rel);
    if (text !== null && !regex.test(text)) add(`${rel} 缺少 ${label}`);
  }

  return { errors, add, read, json, nonEmpty, absent, includes, notIncludes, matches };
}

function checkDeployArtifacts(c) {
  for (const file of ['dist/404.html', 'dist/_headers', 'dist/_redirects']) c.nonEmpty(file);

  const html = c.read('dist/index.html');
  if (html) {
    const og = html.match(/<meta property="og:url" content="([^"]+)"/);
    if (!og) {
      c.add('dist/index.html 缺少 og:url');
    } else {
      try {
        const origin = new URL(og[1]).origin;
        if (!origin.startsWith('https://')) c.add(`og:url 不是 https origin：${og[1]}`);
        c.includes('dist/robots.txt', `Sitemap: ${origin}/sitemap.xml`, `Sitemap: ${origin}/sitemap.xml`);
        c.includes('dist/sitemap.xml', `<loc>${origin}/`, `<loc>${origin}/`);
        c.includes('dist/index.html', `content="${origin}/assets/og-cover.jpg"`, `og:image ${origin}`);
      } catch (_) {
        c.add(`og:url 不是合法 URL：${og[1]}`);
      }
    }
    if (html.includes('__SITE_ORIGIN__')) c.add('dist/index.html 仍有 __SITE_ORIGIN__ 占位符');
  }
  for (const file of ['dist/robots.txt', 'dist/sitemap.xml']) {
    const text = c.read(file);
    if (text !== null && text.includes('__SITE_ORIGIN__')) c.add(`${file} 仍有 __SITE_ORIGIN__ 占位符`);
  }
}

function checkStaticAccount(c) {
  for (const marker of ['neon-account-api', "service === 'neon-static'", 'data-acct-static']) {
    c.includes('ui/25_account.js', marker);
  }
  c.includes('pwa.js', "service === 'neon-static'");
  for (const marker of ["service: 'neon-static'", "mode: 'static'", "new URL('/VERSION'"]) {
    c.includes('functions/api/health.js', marker);
  }
}

function checkFunctionsHeaders(c) {
  const headers = [
    'Strict-Transport-Security',
    'X-Content-Type-Options',
    'Referrer-Policy',
    'X-Frame-Options',
    'Content-Security-Policy',
    'Permissions-Policy',
    'X-Robots-Tag',
  ];
  for (const header of headers) c.includes('functions/api/health.js', header);
  for (const value of [
    'max-age=31536000',
    'nosniff',
    'strict-origin-when-cross-origin',
    'DENY',
    "frame-ancestors 'none'",
    'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
    'noindex',
  ]) {
    c.includes('functions/api/health.js', value);
  }
  c.includes('functions/_middleware.js', 'X-Robots-Tag');
  c.includes('functions/_middleware.js', 'noindex');
  c.includes('dist/404.html', 'content="noindex"');
  c.matches('dist/_headers', /\/404\.html\n(?:  [^\n]*\n)*?  X-Robots-Tag: noindex/, '404 X-Robots-Tag: noindex');
}

function checkCacheHeaders(c) {
  c.includes('dist/_headers', '/\n  Cache-Control: no-cache', '根路径 no-cache');
  c.includes('dist/_headers', '/index.html\n  Cache-Control: no-cache', 'index no-cache');
  c.includes('dist/_headers', '/VERSION\n  Cache-Control: no-store', 'VERSION no-store');
  c.matches(
    'dist/_headers',
    /^\/(bundle\.[0-9a-f]{8}\.js)\n  Cache-Control: public, max-age=31536000, immutable$/m,
    'hashed bundle immutable',
  );
}

function checkHealthJson(c) {
  const health = c.json('dist/health.json');
  if (!health) return;
  if (health.service !== 'neon-static') c.add(`health.json service=${health.service}`);
  if (health.mode !== 'static') c.add(`health.json mode=${health.mode}`);
  if (health.cache_hint !== 'no-store') c.add(`health.json cache_hint=${health.cache_hint}`);
  const version = c.read('VERSION');
  if (version !== null && health.version !== version.trim()) {
    c.add(`health.json version=${health.version}，VERSION=${version.trim()}`);
  }
}

function checkHashedBundle(c) {
  const html = c.read('dist/index.html');
  if (!html) return;
  const names = [...html.matchAll(/\bbundle\.([0-9a-f]{8})\.js\b/g)].map(match => match[1]);
  const unique = [...new Set(names)];
  if (unique.length !== 1) {
    c.add(`index.html 哈希 bundle 数量=${unique.length}`);
    return;
  }
  const name = `bundle.${unique[0]}.js`;
  c.nonEmpty(`dist/${name}`);
  c.includes('dist/sw.js', `'./${name}'`);
  c.includes('dist/index.html', `href="${name}?v=`);
  c.includes('dist/index.html', `src="${name}?v=`);
  c.matches(
    'dist/_headers',
    new RegExp(`^/${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\n  Cache-Control: public, max-age=31536000, immutable$`, 'm'),
    `${name} immutable`,
  );
  const manifest = c.json('dist/manifest.json');
  if (manifest && manifest.start_url !== './index.html') {
    c.add(`manifest.json start_url=${manifest.start_url}`);
  }
}

function checkLegacyGone(c) {
  c.absent('dist/bundle.js');
  c.notIncludes('dist/sw.js', "'./bundle.js'");
  c.notIncludes('dist/index.html', 'src="bundle.js"');
}

function checkSwRollback(c) {
  for (const marker of [
    "addEventListener('activate'",
    'higherVersionCaches',
    'const higher = higherVersionCaches(keys)',
    'if(higher.length)',
    'await self.skipWaiting().catch',
    'self.clients.claim()',
  ]) {
    c.includes('dist/sw.js', marker);
  }
}

function checkStartupProbe(c) {
  for (const marker of ['highestCacheVersion', 'sessionStorage', 'GUARD_KEY', 'caches.keys()', 'location.reload()']) {
    c.includes('dist/index.html', marker);
  }
  c.includes('dist/index.html', 'meta name="version"');
}

const CHECKS = {
  '77d8076': checkDeployArtifacts,
  d8e9663: checkStaticAccount,
  '2051797': checkFunctionsHeaders,
  '9d28691': checkCacheHeaders,
  e4825a0: checkHealthJson,
  c80637d: checkHashedBundle,
  d8802c3: checkLegacyGone,
  '2b4a4e4': checkSwRollback,
  '21cb3f1': checkStartupProbe,
};

function readChecklist() {
  if (!fs.existsSync(DOC)) {
    console.error(`RELEASE DIFF FAIL: 0/${TOTAL} 发布差异文档不存在`);
    process.exit(1);
  }
  const text = fs.readFileSync(DOC, 'utf8');
  const start = text.indexOf('## 需上线（9 条）');
  const end = text.indexOf('## 仅 CI', start);
  if (start < 0 || end < 0) {
    console.error(`RELEASE DIFF FAIL: 0/${TOTAL} 找不到“需上线（9 条）”表`);
    process.exit(1);
  }
  const rows = [...text.slice(start, end).matchAll(/^\|\s*`([0-9a-f]{7})`\s*\|\s*(.+?)\s*\|\s*$/gm)]
    .map(match => ({ id: match[1], summary: match[2].trim() }));
  const ids = new Set(rows.map(row => row.id));
  if (rows.length !== TOTAL || ids.size !== TOTAL) {
    console.error(`RELEASE DIFF FAIL: 0/${TOTAL} 清单条数=${rows.length}，去重后=${ids.size}`);
    process.exit(1);
  }
  return rows;
}

function parseArgs() {
  const args = process.argv.slice(2);
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === '--json') {
      if (!args[i + 1]) throw new Error('--json 缺少输出路径');
      jsonPath = path.resolve(process.cwd(), args[i + 1]);
      i += 1;
    } else if (arg.startsWith('--json=')) {
      const value = arg.slice('--json='.length);
      if (!value) throw new Error('--json 缺少输出路径');
      jsonPath = path.resolve(process.cwd(), value);
    } else if (arg === '--help' || arg === '-h') {
      console.log('用法：npm run check:release-diff [-- --json <输出路径>]');
      process.exit(0);
    } else {
      throw new Error(`未知参数：${arg}`);
    }
  }
}

function writeJson(summary, passed, results) {
  if (!jsonPath) return;
  const payload = {
    generated_at: new Date().toISOString(),
    summary,
    ok: passed === results.length,
    passed,
    total: results.length,
    items: results.map(result => ({
      id: result.id,
      label: result.label,
      ok: result.errors.length === 0,
      errors: result.errors,
    })),
  };
  try {
    fs.mkdirSync(path.dirname(jsonPath), { recursive: true });
    fs.writeFileSync(jsonPath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  } catch (err) {
    console.error(`⚠ 无法写 release-diff JSON：${err.message || err}`);
  }
}

function main() {
  try {
    parseArgs();
  } catch (err) {
    console.error(`RELEASE DIFF FAIL: 参数错误：${err.message}`);
    process.exit(1);
  }
  const rows = readChecklist();
  const results = rows.map(row => {
    const ctx = createContext();
    const check = CHECKS[row.id];
    if (!check) {
      ctx.add(`没有为 ${row.id} 配置断言`);
    } else {
      try {
        check(ctx);
      } catch (err) {
        ctx.add(`断言异常：${err.message || err}`);
      }
    }
    return { id: row.id, label: LABELS[row.id] || row.summary, errors: ctx.errors };
  });

  const passed = results.filter(result => result.errors.length === 0).length;
  const summary = passed === results.length
    ? `RELEASE DIFF OK: ${passed}/${results.length}`
    : `RELEASE DIFF FAIL: ${passed}/${results.length} ${results.filter(result => result.errors.length > 0).map(result => `${result.id} ${result.label}`).join('、')}`;

  if (passed === results.length) {
    console.log(summary);
    writeJson(summary, passed, results);
    return;
  }

  console.error(summary);
  for (const result of results.filter(item => item.errors.length > 0)) {
    for (const error of result.errors) console.error(`  - ${result.id}: ${error}`);
  }
  writeJson(summary, passed, results);
  process.exit(1);
}

main();
