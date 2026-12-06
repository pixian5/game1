/* ===== v0.9.33：0.8.x 旧档兼容回归（表驱动）=====
 * 仓库、线上 saves 表、Mac 项目均没有真实 0.8.x 存档；6 份样件按当时 v1/v3 schema 构造：
 *   - v1 三份：0.8.20 / 0.8.21 / 0.8.22，无 pending 数组；
 *   - v3 三份：0.8.25 / 0.8.26 / 0.8.28，有 pending 数组；
 *   - 第 7 例 unknown-field：在 v3 样件里塞入未知 state 字段，验证 load → save → export 不丢。
 * 检查：载入、flags 补齐数（新增 key，不含 _visited_set）、成就保留、_visited_set 恢复、
 * 未知字段保留。命中失败退出码 1。
 */
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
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

const UNKNOWN_FIELD = {
  schemaVersion: 99,
  future: { keep: 'me', nested: [1, 'two', true] },
};

const CASES = [
  { name: 'v0.8.20', version: 1, fixture: 'v0.8.20' },
  { name: 'v0.8.21', version: 1, fixture: 'v0.8.21' },
  { name: 'v0.8.22', version: 1, fixture: 'v0.8.22' },
  { name: 'v0.8.25', version: 3, fixture: 'v0.8.25' },
  { name: 'v0.8.26', version: 3, fixture: 'v0.8.26' },
  { name: 'v0.8.28', version: 3, fixture: 'v0.8.28' },
  {
    // v0.9.62 线上包实际构造：第 12 天、沈砚线、金币/道具/礼物/图鉴齐全；
    // 用于防止 0.9.62 到 0.9.88 之间的存档字段回归。
    name: 'v0.9.62', version: 3, fixture: 'v0.9.62-shenyan',
    time: '2025-06-01T12:34:56.000Z',
    core: {
      day: 12, minute: 600, route: 'shenyan', coins: 777,
      collected: ['postcard_neon', 'stamp_first', 'memento_pen'],
      inventory: [
        { id: 'art_book', ts: 1790000000000 },
        { id: 'vinyl_record', ts: 1790000000001 },
      ],
      gifts: [
        { to: 'shenyan', itemId: 'art_book', mult: 2, gain: 40, ts: 1790000000002, day: 10 },
      ],
      lastTarotDay: 11, taskStreak: 4,
    },
  },
  {
    name: 'unknown-field', version: 3, fixture: 'v0.8.28', unknown: true,
    mutate: raw => { raw.state.future_schema = UNKNOWN_FIELD; },
  },
];

const rows = [];
let passed = 0;
for(const c of CASES){
  localStorage.clear();
  e.newGame();
  clock.advance(5000);
  const raw = JSON.parse(fs.readFileSync(path.join('test/fixtures/saves', c.fixture + '.json'), 'utf8'));
  if(c.mutate) c.mutate(raw);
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
  const coreOk = !c.core || Object.entries(c.core).every(([k, v]) => JSON.stringify(e.state[k]) === JSON.stringify(v));
  const timeOk = !c.time || e.getAllSaves().slot1?.time === c.time;
  let unknownOk = null;
  if(c.unknown){
    // 第一次 load 后保存/导出，再读回：未知字段必须原样还在，而不是只在内存里擦肩而过。
    const saved = e.save('slot1');
    const exported = JSON.parse(e.exportSave('slot1'));
    const exportedUnknown = exported?.save?.state?.future_schema;
    const reloaded = e.load('slot1');
    unknownOk = saved && reloaded
      && JSON.stringify(exportedUnknown) === JSON.stringify(UNKNOWN_FIELD)
      && JSON.stringify(e.state.future_schema) === JSON.stringify(UNKNOWN_FIELD);
    try { assert.deepEqual(exportedUnknown, UNKNOWN_FIELD); } catch(_) { unknownOk = false; }
  }
  const ok = loaded
    && Object.keys(preFlags).every(k => postFlags[k] === preFlags[k])
    && visited.length === preVisited.length
    && kept.length === preAch.length
    && coreOk && timeOk
    && (unknownOk === null || unknownOk === true);
  rows.push({
    name: c.name, version: c.version, loaded,
    flagsFilled: filled.length, flagsFilledNames: filled,
    achievementsKept: kept.length, achievementsTotal: preAch.length,
    visitedRestored: visited.length, visitedTotal: preVisited.length,
    coreKept: coreOk, timeKept: timeOk, time: e.getAllSaves().slot1?.time || null,
    migratedFrom: imp.migratedFrom ?? null, migrated: imp.migrated === true,
    unknown: !!c.unknown, unknownPreserved: unknownOk, ok,
  });
  if(ok) passed++;
  console.log(`${c.name}: 载入=${loaded ? '通过' : '失败'} flags补齐=${filled.length}（${filled.join(',') || '无'}） 成就保留=${kept.length}/${preAch.length} visited恢复=${visited.length}/${preVisited.length}${c.core ? ` 核心字段=${coreOk ? '保留' : '丢失'}` : ''}${c.time ? ` 时间戳=${timeOk ? '保留' : '变化'}` : ''}${imp.migrated ? ` 迁移=${imp.migratedFrom}→4` : ''}${c.unknown ? ` 未知字段=${unknownOk ? '保留' : '丢失'}` : ''}`);
}

const summary = {
  testedOn: '0.9.31 引擎基线；0.9.33 loader 复跑',
  migrationCases: CASES.length,
  versionCases: CASES.filter(c => !c.unknown).length,
  versionCounts: { v1: CASES.filter(c => !c.unknown && c.version === 1).length, v3: CASES.filter(c => !c.unknown && c.version === 3).length },
  unknownFieldPreserved: rows.filter(r => r.unknown).every(r => r.unknownPreserved === true),
  passed, total: CASES.length, rows,
};
const outDir = path.join(process.cwd(), 'qa-shots', 'old-save');
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, 'summary.json'), JSON.stringify(summary, null, 2));
console.log(`[旧档兼容] ${passed}/${CASES.length} 通过；版本样件 v1=${summary.versionCounts.v1} v3=${summary.versionCounts.v3}；未知字段保留=${summary.unknownFieldPreserved ? '通过' : '失败'}`);
if(passed !== CASES.length) process.exit(1);
