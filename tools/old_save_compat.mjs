/* ===== v0.9.32：0.8.x 旧档兼容回归 =====
 * 0.8.20 / 0.8.25 / 0.8.28 三份旧档按当时 schema 构造（仓库与线上均无真实旧档）：
 *   - 0.8.20：v1，无 pending 数组；
 *   - 0.8.25：v3，有 pending 数组；
 *   - 0.8.28：v3，独行线六地点全访问。
 * 在 0.9.31 引擎上 importSave + load，检查：
 *   flags 补齐数（新增 key，不含 _visited_set）、成就保留数、_visited_set 恢复地点数。
 */
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const fs = require('node:fs');
const path = require('node:path');
globalThis.window = globalThis;
require('./fake_clock.js');
const clock = globalThis.FakeClock.create();
globalThis.Clock = clock.api;
globalThis.setTimeout = clock.setTimeout;
globalThis.clearTimeout = clock.clearTimeout;
const mem = new Map();
globalThis.localStorage = {
  getItem: k => mem.has(k) ? mem.get(k) : null,
  setItem: (k, v) => mem.set(k, String(v)),
  removeItem: k => mem.delete(k),
  clear: () => mem.clear(),
  key: i => [...mem.keys()][i] ?? null,
  get length(){ return mem.size; }
};
for(const f of ['../engine_domains.js','../interaction_queue.js','../save_migrations.js','../engine.js','../engine_social.js','../engine_content.js','../engine_progress.js','../engine_save.js']) require('./' + f);
const { STORY } = await import('../story/index.mjs');
const e = new window.PhoneEngine(STORY);
const files = ['v0.8.20', 'v0.8.25', 'v0.8.28'];
const rows = [];
let passed = 0;
for(const name of files){
  localStorage.clear();
  e.newGame();
  clock.advance(5000);
  const raw = JSON.parse(fs.readFileSync(path.join('test/fixtures/saves', name + '.json'), 'utf8'));
  const preFlags = { ...(raw.state.flags || {}) };
  delete preFlags._visited_set;
  const preAch = Object.keys(raw.state.achievements || {});
  const preVisited = Object.keys(raw.state.flags?._visited_set || {});
  const imp = e.importSave(raw, 'slot1');
  const loaded = imp.ok && e.load('slot1');
  const postFlags = { ...(e.state.flags || {}) };
  delete postFlags._visited_set;
  const postAch = Object.keys(e.state.achievements || {});
  const postVisited = Object.keys(e.state.flags?._visited_set || {});
  const filled = Object.keys(postFlags).filter(k => !(k in preFlags));
  const kept = preAch.filter(k => postAch.includes(k));
  const visited = preVisited.filter(k => postVisited.includes(k));
  const ok = loaded
    && Object.keys(preFlags).every(k => postFlags[k] === preFlags[k])
    && visited.length === preVisited.length
    && kept.length === preAch.length;
  rows.push({ name, loaded, flagsFilled: filled.length, flagsFilledNames: filled, achievementsKept: kept.length, achievementsTotal: preAch.length, visitedRestored: visited.length, visitedTotal: preVisited.length, ok });
  if(ok) passed++;
  console.log(`${name}: 载入=${loaded ? '通过' : '失败'} flags补齐=${filled.length}（${filled.join(',') || '无'}） 成就保留=${kept.length}/${preAch.length} visited恢复=${visited.length}/${preVisited.length}`);
}
const summary = { testedOn: '0.9.31', passed, total: files.length, rows };
const outDir = path.join(process.cwd(), 'qa-shots', 'old-save');
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, 'summary.json'), JSON.stringify(summary, null, 2));
console.log(`[旧档兼容] ${passed}/${files.length} 通过`);
if(passed !== files.length) process.exit(1);
