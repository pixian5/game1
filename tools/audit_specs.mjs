/* 用例接线审计（v0.9.284）
 *
 * 起因：v0.9.283 发现「三内核身份用例」在仓库里被写了三遍，而且三份都不在 package.json、
 * 也不在总闸里——日常没有任何命令会跑它们。这类「写了但没人跑」的用例越多，越容易让人误以为
 * 某项能力有守门（实际没有）。
 *
 * 判据（三档）：
 *   WIRED     被某个 npm 脚本**点名**跑；若该脚本又被总闸引用，则算 GATED
 *   SWEPT     没被点名，但存在「全量跑」脚本（playwright test 不带文件路径），会被顺带跑到
 *   ORPHAN    既没被点名，也没有全量脚本覆盖 —— 这类才是真孤儿
 *
 * 用法：
 *   node tools/audit_specs.mjs            打印审计表，退出码 0
 *   node tools/audit_specs.mjs --strict   有 ORPHAN 就退出 1（总闸用这一档）
 *   node tools/audit_specs.mjs --json     机器可读
 *
 * v0.9.284：加 --strict 并接进总闸。理由是「三份内核用例都没人跑」这种事，
 * 只有在有人主动想起时才被发现；把它变成秒级门禁，新写的用例忘了接线会当场红。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const scripts = pkg.scripts || {};
const gateSrc = fs.readFileSync(path.join(ROOT, 'tools/run_gate.mjs'), 'utf8');

// 总闸里被引用的脚本名：npm('…', 'script:name') 的第二个参数
const gated = new Set();
for (const m of gateSrc.matchAll(/npm\(\s*['"`][^'"`]*['"`]\s*,\s*['"`]([^'"`]+)['"`]\s*\)/g)) gated.add(m[1]);

const specDir = path.join(ROOT, 'playwright');
const specs = fs.readdirSync(specDir).filter(f => f.endsWith('.spec.js')).sort();

// 每个 spec 被哪些脚本点名
const bySpec = new Map(specs.map(s => [s, []]));
const sweepers = [];   // 全量跑（不带具体文件）的脚本
for (const [name, cmd] of Object.entries(scripts)) {
  const mentioned = specs.filter(s => cmd.includes(s));
  if (mentioned.length) {
    for (const s of mentioned) bySpec.get(s).push(name);
    continue;
  }
  // 形如 "playwright test --grep-invert …"（没有任何 .spec.js 路径）→ 视为全量跑
  if (/\bplaywright test\b/.test(cmd) && !/\.spec\.js/.test(cmd)) sweepers.push(name);
}

const rows = specs.map(s => {
  const owners = bySpec.get(s);
  const gatedOwners = owners.filter(o => gated.has(o));
  let state = 'ORPHAN';
  if (gatedOwners.length) state = 'GATED';
  else if (owners.length) state = 'WIRED';
  else if (sweepers.length) state = 'SWEPT';
  return { spec: s, state, owners, gatedOwners };
});

const counts = rows.reduce((a, r) => (a[r.state] = (a[r.state] || 0) + 1, a), {});
const orphans = rows.filter(r => r.state === 'ORPHAN');
if (process.argv.includes('--json')) {
  console.log(JSON.stringify({ total: rows.length, counts, sweepers, gated, rows }, null, 2));
} else {
  console.log(`用例接线审计 | 共 ${rows.length} 个 spec | 总闸引用脚本 ${gated.size} 个 | 全量跑脚本：${sweepers.join(', ') || '（无）'}`);
  console.log(`GATED ${counts.GATED || 0} / WIRED ${counts.WIRED || 0} / SWEPT ${counts.SWEPT || 0} / ORPHAN ${counts.ORPHAN || 0}`);
  for (const state of ['ORPHAN', 'SWEPT', 'WIRED']) {
    const list = rows.filter(r => r.state === state);
    if (!list.length) continue;
    console.log(`\n== ${state}（${list.length}）==`);
    for (const r of list) console.log(`  ${r.spec}  ← ${r.owners.join(', ') || '无脚本点名'}`);
  }
}
if (process.argv.includes('--strict') && orphans.length) {
  console.error(`\n✗ 有 ${orphans.length} 个 spec 既没脚本点名、也没有全量脚本覆盖（等于写了没人跑）：`);
  for (const r of orphans) console.error(`   - ${r.spec}`);
  console.error('  处理：给它写一条 npm 脚本并接进 tools/run_gate.mjs，或者删掉它。');
  process.exit(1);
}
