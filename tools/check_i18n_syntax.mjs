/* ===== v0.9.24：译包语法预检（node --check）=====
 * 背景：v0.9.23 补译时，英文译文里直接嵌了双引号（"Misc" / "I'm fine"），
 *       把 i18n 译包写成了语法错误。覆盖率工具不会报「语法错」，它只会发现「字典为空、缺口 241 条」，
 *       看起来像漏译，实际是整个文件加载失败——排查方向一开始就错了。
 * 做法：在总闸最前面把 i18n/*.js 逐个交给 node --check，语法错在第一秒就报出来，
 *       并且直接指出是哪个文件、哪一行。
 * 为什么不用 import：这些文件会挂到 window.STORY_I18N 上、依赖浏览器全局；
 *       用 --check 只做语法解析，不执行，最干净。
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIR = path.join(ROOT, 'i18n');

const files = fs.existsSync(DIR)
  ? fs.readdirSync(DIR).filter(f => f.endsWith('.js')).sort()
  : [];

if (!files.length) {
  console.error('✗ i18n 目录下没有找到任何 .js 文件：' + DIR);
  process.exit(1);
}

const bad = [];
for (const f of files) {
  const abs = path.join(DIR, f);
  const r = spawnSync(process.execPath, ['--check', abs], { encoding: 'utf8' });
  if (r.status !== 0) {
    // node --check 的错误里第一段就带文件名与行号，取前两行足够定位
    const detail = String(r.stderr || '').split('\n').filter(Boolean).slice(0, 3).join(' | ');
    bad.push({ file: f, detail });
  }
}

if (bad.length) {
  console.error(`✗ 译包语法预检失败：${bad.length} / ${files.length} 个文件有语法错误`);
  for (const b of bad) console.error(`  ${b.file} :: ${b.detail}`);
  console.error('  常见原因：译文里直接写了英文双引号。改成中文引号「」或不加引号，别在 JS 双引号字符串里嵌双引号。');
  process.exit(1);
}

console.log(`✓ 译包语法预检通过（${files.length} 个文件全部通过 node --check）`);
