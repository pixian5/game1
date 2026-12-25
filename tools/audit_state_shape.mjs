#!/usr/bin/env node
/* 状态字段形态审计（v0.9.294）
 *
 * 背景：v0.9.293 修的那个「设置屏观赏模式开关永远显示关」的缺陷，根因是**同一状态被两处
 * 以不同形态读取**——引擎存布尔值 `watchMode: false`，设置屏读 `state.watchMode?.enabled`。
 * 对布尔取对象字段恒为 undefined，UI 不报错、闸门不红，能潜伏很久。
 *
 * 本脚本做机械比对：
 *   1) 从 `engine.js` 的 `defaultState()` 里解析每个字段的**初始类型**（boolean / number / string / array / object）；
 *   2) 全仓（源码目录，跳过 dist/release/node_modules/playwright 的无关文件）搜 `state.<字段>?.<属性>`
 *      与 `state.<字段>.<属性>` 两种读法；
 *   3) 如果字段类型是 boolean / number / string / array，而属性不在该类型的**合法属性白名单**里，
 *      就报为「疑似形态误读」，退出码 1。
 *
 * 用法：
 *   node tools/audit_state_shape.mjs            # 只报错，退出码 1 表示发现疑似误读
 *   node tools/audit_state_shape.mjs --verbose  # 连合法属性也列出来，便于核对白名单
 */

import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const verbose = process.argv.includes('--verbose');

// 各类型允许被读取的属性（其余一律视为形态误读）
const ALLOWED = {
  boolean: new Set(['valueOf', 'toString']),
  number: new Set(['toFixed', 'toString', 'toPrecision', 'valueOf']),
  string: new Set([
    'length', 'slice', 'substring', 'substr', 'indexOf', 'lastIndexOf', 'includes', 'startsWith',
    'endsWith', 'trim', 'trimStart', 'trimEnd', 'split', 'replace', 'replaceAll', 'toLowerCase',
    'toUpperCase', 'charAt', 'charCodeAt', 'padStart', 'padEnd', 'repeat', 'match', 'search',
    'toString', 'valueOf', 'localeCompare', 'normalize'
  ]),
  array: new Set([
    'length', 'filter', 'map', 'some', 'every', 'find', 'findIndex', 'findLast', 'includes',
    'forEach', 'push', 'pop', 'shift', 'unshift', 'slice', 'splice', 'join', 'indexOf', 'reduce',
    'sort', 'concat', 'reverse', 'flat', 'flatMap', 'at', 'keys', 'values', 'entries', 'fill',
    'lastIndexOf', 'toString'
  ]),
  object: null   // 对象字段的属性无从静态约束，不检查
};

/** 从 engine.js 的 defaultState() 解析字段 → 类型 */
function readStateTypes() {
  const src = fs.readFileSync(path.join(ROOT, 'engine.js'), 'utf8');
  const start = src.indexOf('defaultState()');
  if (start < 0) throw new Error('engine.js 里找不到 defaultState()');
  // 取到 return { ... }; 的平衡花括号块
  const retIdx = src.indexOf('return {', start);
  let i = src.indexOf('{', retIdx);
  let depth = 0, end = -1;
  for (let j = i; j < src.length; j++) {
    const ch = src[j];
    if (ch === '{') depth++;
    else if (ch === '}') { depth--; if (depth === 0) { end = j; break; } }
  }
  const body = src.slice(i + 1, end);

  const types = new Map();
  const re = /^\s{4,}([A-Za-z_$][\w$]*)\s*:\s*(.+?),?\s*(?:\/\/.*)?$/gm;
  let m;
  while ((m = re.exec(body))) {
    const key = m[1];
    const val = m[2].trim();
    let t = null;
    if (/^(true|false)$/.test(val)) t = 'boolean';
    else if (/^-?\d+(\.\d+)?$/.test(val)) t = 'number';
    else if (/^'[^']*'$/.test(val) || /^"[^"]*"$/.test(val)) t = 'string';
    else if (/^\[\]$/.test(val)) t = 'array';
    else if (/^\{\}$/.test(val)) t = 'object';
    else if (/^null$/.test(val)) t = 'null';
    if (t && !types.has(key)) types.set(key, t);
  }
  return types;
}

/** 把行注释与块注释换成空白（保留换行，保证行号一致） */
function stripComments(text) {
  let out = '';
  let i = 0;
  const n = text.length;
  while (i < n) {
    const ch = text[i];
    const next = text[i + 1];
    if (ch === '/' && next === '/') {
      while (i < n && text[i] !== '\n') { out += ' '; i++; }
    } else if (ch === '/' && next === '*') {
      out += '  '; i += 2;
      while (i < n && !(text[i] === '*' && text[i + 1] === '/')) {
        out += text[i] === '\n' ? '\n' : ' ';
        i++;
      }
      if (i < n) { out += '  '; i += 2; }
    } else if (ch === '\'' || ch === '"' || ch === '`') {
      const quote = ch;
      out += ch; i++;
      while (i < n) {
        if (text[i] === '\\') { out += text[i]; if (i + 1 < n) { out += text[i + 1]; i += 2; continue; } }
        out += text[i];
        if (text[i] === quote) { i++; break; }
        i++;
      }
    } else {
      out += ch; i++;
    }
  }
  return out;
}

/** 收集要扫描的源文件 */
function collectFiles() {
  const skipDirs = new Set(['node_modules', 'dist', 'release', '.git', 'test-results', 'playwright-report', 'backup', 'backups']);
  const out = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name.startsWith('.')) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (skipDirs.has(entry.name)) continue;
        walk(full);
      } else if (entry.name.endsWith('.js') || entry.name.endsWith('.mjs')) {
        if (entry.name.endsWith('.min.js')) continue;
        out.push(full);
      }
    }
  };
  walk(ROOT);
  return out;
}

const types = readStateTypes();
const files = collectFiles();
const hits = [];

for (const file of files) {
  const rel = path.relative(ROOT, file);
  // 先剥注释再扫：注释里提到旧写法（如「原来写 state.watchMode?.enabled」）不该被算成误读，
  // 否则审计会被自己的说明文字反复绊住。剥注释时保行数不变，行号才对得上。
  const stripped = stripComments(fs.readFileSync(file, 'utf8'));
  const lines = stripped.split('\n');
  lines.forEach((line, idx) => {
    // state.<field>?.<prop> 与 state.<field>.<prop>（只查一层）
    const re = /\bstate\.([A-Za-z_$][\w$]*)(\??)\.([A-Za-z_$][\w$]*)/g;
    let m;
    while ((m = re.exec(line))) {
      const [, field, opt, prop] = m;
      const t = types.get(field);
      if (!t) continue;
      const allow = ALLOWED[t];
      if (allow === null) continue;                 // object：不静态约束
      if (t === 'null') continue;                    // 类型未知
      if (allow.has(prop)) {
        if (verbose) hits.push({ rel, line: idx + 1, field, type: t, prop, ok: true, text: line.trim().slice(0, 110) });
        continue;
      }
      hits.push({ rel, line: idx + 1, field, type: t, prop, ok: false, text: line.trim().slice(0, 110) });
    }
  });
}

const bad = hits.filter((h) => !h.ok);
const byFile = new Map();
for (const h of bad) {
  if (!byFile.has(h.rel)) byFile.set(h.rel, []);
  byFile.get(h.rel).push(h);
}

if (!bad.length) {
  console.log(`[状态形态审计] ✓ 未发现形态误读（字段 ${types.size} 个，扫描 ${files.length} 个源文件）`);
  if (verbose) for (const h of hits) console.log(`  · ${h.rel}:${h.line} ${h.field}.${h.prop} (${h.type})`);
  process.exit(0);
}

console.log(`[状态形态审计] ✗ 发现 ${bad.length} 处疑似形态误读（字段 ${types.size} 个，扫描 ${files.length} 个源文件）`);
for (const [rel, list] of byFile) {
  console.log(`\n${rel}`);
  for (const h of list) {
    console.log(`  ${h.line}: state.${h.field}.${h.prop} —— ${h.field} 的初始类型是 ${h.type}，取 .${h.prop} 恒为 undefined`);
    console.log(`      ${h.text}`);
  }
}
process.exit(1);
