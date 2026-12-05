#!/usr/bin/env node
/* ===== 部署文件与 index 缓存检查 =====
 * 断言 dist 中存在 404.html、_headers、_redirects、health.json；
 * 并确认 index.html 不会被强缓存：优先检查 _headers 的匹配规则，回退到 meta。
 *
 * 用法：
 *   node tools/check-deploy-files.mjs [--dir dist]
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const REQUIRED_FILES = ['404.html', '_headers', '_redirects', 'health.json'];

function parseArgs(argv) {
  let dir = 'dist';
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--dir') {
      if (!argv[i + 1]) throw new Error('--dir 缺少目录参数');
      dir = argv[i + 1];
      i += 1;
    } else if (arg.startsWith('--dir=')) {
      dir = arg.slice('--dir='.length);
    } else if (arg === '--help' || arg === '-h') {
      console.log('用法：node tools/check-deploy-files.mjs [--dir dist]');
      process.exit(0);
    } else {
      throw new Error(`未知参数：${arg}`);
    }
  }
  if (!dir) throw new Error('构建产物目录不能为空');
  return { dir };
}

function attrValue(attrs, name) {
  const re = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i');
  const match = attrs.match(re);
  return match ? (match[1] ?? match[2] ?? match[3]) : null;
}

function hasNoCacheValue(value) {
  return String(value || '')
    .split(',')
    .map(token => token.trim().toLowerCase())
    .some(token => token === 'no-cache' || token === 'no-store' || token === 'max-age=0');
}

// 解析 Pages _headers：路径行不带缩进，响应头行带缩进。
// 注释和空行只结束当前块，不影响已收集的规则。
function parseHeaderRules(source) {
  const rules = new Map();
  let current = null;
  for (const raw of source.split(/\r?\n/)) {
    const line = raw.replace(/\s+$/, '');
    if (!line.trim()) {
      current = null;
      continue;
    }
    if (line.trim().startsWith('#')) continue;
    if (!/^\s/.test(line)) {
      const rulePath = line.trim();
      if (!rules.has(rulePath)) rules.set(rulePath, { path: rulePath, headers: new Map() });
      current = rules.get(rulePath);
      continue;
    }
    if (!current) continue;
    const match = line.match(/^\s+([A-Za-z0-9-]+):\s*(.*)$/);
    if (match) current.headers.set(match[1].toLowerCase(), match[2].trim());
  }
  return rules;
}

function hasNoCacheMeta(html) {
  for (const match of html.matchAll(/<meta\b[^>]*>/gi)) {
    const httpEquiv = (attrValue(match[0], 'http-equiv') || '').trim().toLowerCase();
    const content = attrValue(match[0], 'content') || '';
    if (httpEquiv === 'cache-control' && hasNoCacheValue(content)) return true;
    if (httpEquiv === 'pragma' && /\bno-cache\b/i.test(content)) return true;
  }
  return false;
}

function inspectIndexCache(buildDir) {
  const indexPath = path.join(buildDir, 'index.html');
  if (!fs.existsSync(indexPath)) {
    return { ok: false, reason: 'index.html 不存在，无法校验缓存' };
  }

  const html = fs.readFileSync(indexPath, 'utf8');
  const headersPath = path.join(buildDir, '_headers');
  const headerRules = fs.existsSync(headersPath)
    ? parseHeaderRules(fs.readFileSync(headersPath, 'utf8'))
    : new Map();

  // "/" 与 "/index.html" 都可能命中首页；收集所有 Cache-Control，避免窄规则被宽规则掩盖。
  const matchingRules = ['/', '/index.html']
    .map(rulePath => headerRules.get(rulePath))
    .filter(rule => rule && rule.headers.has('cache-control'));
  if (matchingRules.length > 0) {
    const values = matchingRules.map(rule => rule.headers.get('cache-control'));
    if (values.every(hasNoCacheValue)) {
      return {
        ok: true,
        source: `_headers: ${matchingRules.map(rule => rule.path).join('、')}`,
      };
    }
    return {
      ok: false,
      reason: `_headers 的 Cache-Control 不是 no-cache/no-store/max-age=0：${values.join(' | ')}`,
    };
  }

  // 没有可用的 _headers 规则时，才回退到 HTML meta；HTTP 头存在时 meta 不能覆盖它。
  if (hasNoCacheMeta(html)) {
    return { ok: true, source: 'meta Cache-Control/Pragma' };
  }
  return {
    ok: false,
    reason: '_headers 未给 / 或 /index.html 设置 no-cache，index.html 也没有等价 meta',
  };
}

function main() {
  let options;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (err) {
    console.error(`✗ 参数错误：${err.message}`);
    process.exit(2);
  }

  const buildDir = path.resolve(ROOT, options.dir);
  if (!fs.existsSync(buildDir) || !fs.statSync(buildDir).isDirectory()) {
    console.error(`✗ 构建产物目录不存在：${buildDir}`);
    console.error('  先运行 npm run build');
    process.exit(1);
  }

  const missing = REQUIRED_FILES.filter(file => {
    const target = path.join(buildDir, file);
    return !fs.existsSync(target) || !fs.statSync(target).isFile();
  });
  const cache = inspectIndexCache(buildDir);
  const errors = [];

  if (missing.length > 0) {
    errors.push(...missing.map(file => `缺少部署文件：${file}`));
  }
  if (!cache.ok) {
    errors.push(`index.html 可能被强缓存：${cache.reason}`);
  }

  if (errors.length > 0) {
    console.error(`✗ 部署文件与 index 缓存检查失败（${options.dir}）：`);
    for (const error of errors) console.error(`  - ${error}`);
    process.exit(1);
  }

  console.log(`✓ 部署文件与 index 缓存：${REQUIRED_FILES.length}/${REQUIRED_FILES.length} 个文件存在；index.html no-cache（${cache.source}）`);
}

main();
