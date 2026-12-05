#!/usr/bin/env node
/* ===== SW 预缓存完整性检查 =====
 * 读取构建产物里的 sw.js 的 PRECACHE 列表，逐条检查同目录中是否存在对应文件。
 * 缺项直接列出并 exit 1，避免发版后 SW install 因为 cache.addAll 失败而卡住。
 *
 * 用法：
 *   node tools/check-cache-integrity.mjs [--dir dist] [--sw dist/sw.js]
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function parseArgs(argv) {
  let dir = 'dist';
  let sw = '';
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--dir') {
      if (!argv[i + 1]) throw new Error('--dir 缺少目录参数');
      dir = argv[i + 1];
      i += 1;
    } else if (arg.startsWith('--dir=')) {
      dir = arg.slice('--dir='.length);
    } else if (arg === '--sw') {
      if (!argv[i + 1]) throw new Error('--sw 缺少 sw.js 路径');
      sw = argv[i + 1];
      i += 1;
    } else if (arg.startsWith('--sw=')) {
      sw = arg.slice('--sw='.length);
    } else if (arg === '--help' || arg === '-h') {
      console.log('用法：node tools/check-cache-integrity.mjs [--dir dist] [--sw dist/sw.js]');
      process.exit(0);
    } else {
      throw new Error(`未知参数：${arg}`);
    }
  }
  if (!dir) throw new Error('构建产物目录不能为空');
  return { dir, sw };
}

function readPrecache(swPath) {
  if (!fs.existsSync(swPath)) throw new Error(`sw.js 不存在：${swPath}`);
  const source = fs.readFileSync(swPath, 'utf8');
  const match = source.match(/const\s+PRECACHE\s*=\s*\[([\s\S]*?)\];/);
  if (!match) throw new Error('sw.js 中找不到 PRECACHE 数组');

  // 先去掉注释，避免注释里的路径/引号被误当成条目。
  const body = match[1]
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/[^\n]*/g, '');
  const entries = [...body.matchAll(/['"]([^'"]+)['"]/g)].map(item => item[1]);
  if (entries.length === 0) throw new Error('PRECACHE 数组为空');
  return entries;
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

  const swPath = options.sw ? path.resolve(ROOT, options.sw) : path.join(buildDir, 'sw.js');
  let entries;
  try {
    entries = readPrecache(swPath);
  } catch (err) {
    console.error(`✗ 读取 PRECACHE 失败：${err.message}`);
    process.exit(1);
  }

  const missing = [];
  let checked = 0;
  for (const entry of entries) {
    // PRECACHE 使用 ./ 相对路径；解析后必须仍在构建目录内。
    const target = path.resolve(buildDir, entry);
    const relative = path.relative(buildDir, target);
    if (relative.startsWith('..') || path.isAbsolute(relative)) {
      missing.push({ entry, reason: '路径越出构建目录' });
      continue;
    }
    checked += 1;
    if (!fs.existsSync(target)) {
      missing.push({ entry, reason: '文件不存在' });
    }
  }

  if (missing.length > 0) {
    console.error(`✗ SW 预缓存完整性：${missing.length}/${entries.length} 条缺失（${options.dir}）`);
    for (const item of missing) {
      console.error(`  - ${item.entry}（${item.reason}）`);
    }
    process.exit(1);
  }

  console.log(`✓ SW 预缓存完整性：${checked}/${entries.length} 条均存在（${options.dir}，读取 ${path.relative(ROOT, swPath)}）`);
}

main();
