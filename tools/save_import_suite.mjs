/* ===== v0.9.34：存档导入/导出用例（表驱动，纯引擎，零浏览器）=====
 * 覆盖用户要求的 6 类：合法 v1、合法 v3、坏 JSON、缺字段、未知字段、超大文件；
 * 另加「字段类型错误」「未来 schema 版本」两例，确保报错能精确到 state.xxx / v。
 * 断言：成功例必须 load 成功；失败例必须给出具体 field，而不是一句笼统的无效存档。
 * 退出码：0 全部通过；1 有失败。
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
const { PhoneEngine, SaveMigrations } = globalThis;

const fixture = name => JSON.parse(fs.readFileSync(path.join('test/fixtures/saves', name + '.json'), 'utf8'));
const clone = obj => JSON.parse(JSON.stringify(obj));
const UNKNOWN = { schemaVersion: 99, future: { keep: 'me', nested: [1, 'two', true] } };

const CASES = [
  {
    name: 'valid-v1', kind: 'success',
    payload: () => fixture('v0.8.20'),
    check: (res, e) => {
      assert.equal(res.ok, true);
      assert.equal(e.load('slot1'), true);
      assert.equal(e.state.day, 5);
      assert.equal(res.migratedFrom, 1);
    },
  },
  {
    name: 'valid-v3', kind: 'success',
    payload: () => fixture('v0.8.25'),
    check: (res, e) => {
      assert.equal(res.ok, true);
      assert.equal(e.load('slot1'), true);
      assert.equal(e.state.day, 9);
      assert.equal(res.migratedFrom, 3);
    },
  },
  {
    name: 'bad-json', kind: 'failure',
    payload: () => '{ "save": { "state": ',
    check: res => {
      assert.equal(res.ok, false);
      assert.equal(res.reason, '解析失败');
      assert.equal(res.errors[0].field, 'JSON');
    },
  },
  {
    name: 'missing-field', kind: 'failure',
    payload: () => { const p = fixture('v0.8.25'); delete p.state.day; return p; },
    check: res => {
      assert.equal(res.ok, false);
      assert.equal(res.errors.some(e => e.field === 'state.day' && e.message === '缺失'), true);
    },
  },
  {
    name: 'unknown-field', kind: 'success',
    payload: () => { const p = fixture('v0.8.25'); p.state.future_schema = UNKNOWN; return p; },
    check: (res, e) => {
      assert.equal(res.ok, true);
      assert.equal(e.load('slot1'), true);
      const saved = e.save('slot1');
      const exported = JSON.parse(e.exportSave('slot1'));
      assert.equal(saved, true);
      assert.deepEqual(exported.save.state.future_schema, UNKNOWN);
      assert.equal(e.load('slot1'), true);
      assert.deepEqual(e.state.future_schema, UNKNOWN);
    },
  },
  {
    name: 'oversized', kind: 'failure',
    payload: () => 'x'.repeat(PhoneEngine.MAX_SAVE_BYTES + 1),
    check: res => {
      assert.equal(res.ok, false);
      assert.equal(res.reason, '存档文件过大');
    },
  },
  {
    name: 'invalid-flags-type', kind: 'failure',
    payload: () => { const p = fixture('v0.8.25'); p.state.flags = []; return p; },
    check: res => {
      assert.equal(res.ok, false);
      assert.equal(res.errors.some(e => e.field === 'state.flags' && e.message === '应为对象'), true);
    },
  },
  {
    name: 'future-version', kind: 'failure',
    payload: () => { const p = fixture('v0.8.25'); p.v = SaveMigrations.CURRENT_VERSION + 1; return p; },
    check: res => {
      assert.equal(res.ok, false);
      assert.equal(res.errors.some(e => e.field === 'v' && e.message === '版本高于当前支持'), true);
    },
  },
];

const rows = [];
let passed = 0;
for(const c of CASES){
  localStorage.clear();
  const e = new PhoneEngine(STORY);
  e.newGame();
  clock.advance(5000);
  let res;
  try {
    res = e.importSave(c.payload(), 'slot1');
    c.check(res, e);
    passed++;
    rows.push({ name:c.name, kind:c.kind, ok:true, reason:res.reason || null, fields:(res.errors || []).map(x=>x.field) });
    console.log(`✓ ${c.name}: ${c.kind === 'success' ? '导入并读档成功' : '按预期拒绝（' + res.reason + '）'}`);
  } catch(err){
    rows.push({ name:c.name, kind:c.kind, ok:false, reason:res?.reason || null, fields:(res?.errors || []).map(x=>x.field), error:err.message });
    console.log(`✗ ${c.name}: ${err.message}`);
  }
  e._clearAllTimers?.();
}

const summary = {
  testedOn: '0.9.34',
  total: CASES.length,
  passed,
  failed: CASES.length - passed,
  successCases: CASES.filter(c=>c.kind === 'success').length,
  failureCases: CASES.filter(c=>c.kind === 'failure').length,
  unknownFieldPreserved: rows.find(r=>r.name === 'unknown-field')?.ok === true,
  rows,
};
const outDir = path.join(process.cwd(), 'qa-shots', 'save-import');
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, 'summary.json'), JSON.stringify(summary, null, 2));
console.log(`[存档导入] ${passed}/${CASES.length} 通过；未知字段保留=${summary.unknownFieldPreserved ? '通过' : '失败'}`);
if(passed !== CASES.length) process.exit(1);
