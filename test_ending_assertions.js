/* v0.9.52：17 条具体结局断言（含需 10 件收集品的 solo_hidden）
 * 目的：把此前 16 条结局与新增的 solo_hidden 收敛为一条可逐条打印的引擎级断言；
 * 每条先走真实 computeEnding，再真实 triggerEnding，最后核对 lastEndingId 与图鉴。
 * solo_hidden 使用剧情文档列出的 10 件真实收集品，并逐件校验存在于 STORY.collectibles。
 * 不修改剧情正文、不写 hidden 标记；状态只补正常游玩可达的 flag / 收集品 / 成就。
 */
const assert = require('assert');
const { makeEngine } = require('./test_save_utils');

// docs/ending-paths.md 第 17 条列出的 10 件收集品（全部有真实发放点）。
const SOLO_HIDDEN_ITEMS = [
  'postcard_neon', 'stamp_first', 'stamp_route', 'ticket_gallery', 'ticket_bar',
  'postcard_rain', 'memento_pen', 'evidence_letter', 'evidence_lyrics', 'stamp_bff',
];

const CASES = [
  { id: 'shenyan_hidden', route: 'shenyan', flags: { shenyan_choice: 'confront' }, collected: ['memento_pen'] },
  { id: 'shenyan_good', route: 'shenyan', flags: { shenyan_choice: 'confront', shenyan_resist: 1 }, collected: [] },
  { id: 'shenyan_bad', route: 'shenyan', flags: { shenyan_choice: 'endure', shenyan_deny: 1 }, collected: [] },
  { id: 'shenyan_normal', route: 'shenyan', flags: { shenyan_choice: 'confront' }, collected: [] },
  { id: 'luci_hidden', route: 'luci', flags: { luci_choice: 'accept' }, collected: ['evidence_letter'] },
  { id: 'luci_good', route: 'luci', flags: { luci_choice: 'accept', luci_confess: 1 }, collected: [] },
  { id: 'luci_bad', route: 'luci', flags: { luci_choice: 'miss', luci_letgo: 1 }, collected: [] },
  { id: 'luci_normal', route: 'luci', flags: { luci_choice: 'accept' }, collected: [] },
  { id: 'jiangyu_hidden', route: 'jiangyu', flags: { jiangyu_choice: 'stay' }, collected: ['evidence_lyrics'] },
  { id: 'jiangyu_good', route: 'jiangyu', flags: { jiangyu_choice: 'stay', jiangyu_hold: 1 }, collected: [] },
  { id: 'jiangyu_bad', route: 'jiangyu', flags: { jiangyu_choice: 'leave', jiangyu_leave: 1 }, collected: [] },
  { id: 'jiangyu_normal', route: 'jiangyu', flags: { jiangyu_choice: 'stay' }, collected: [] },
  { id: 'solo_hidden', route: 'solo', flags: {}, collected: SOLO_HIDDEN_ITEMS },
  { id: 'solo_good', route: 'solo', flags: { solo_independent: 1 }, collected: [] },
  { id: 'solo_normal', route: 'solo', flags: { solo_accept: 1 }, collected: [] },
  { id: 'solo_bad', route: 'solo', flags: {}, collected: [] },
  { id: 'true_ending', route: 'solo', flags: {}, collected: [], achievements: true },
];

(async () => {
  const { engine } = await makeEngine();
  let passed = 0;

  for(let i=0; i<CASES.length; i++){
    const c = CASES[i];
    const state = engine.state;
    // 归零：每条结局从同一份干净状态出发，避免上一条的 flag 污染。
    state.route = c.route;
    state.flags = { ...c.flags };
    state.collected = [...(c.collected || [])];
    state.affection = { shenyan: 0, luci: 0, jiangyu: 0 };
    state.personality = { independent: 0, active: 0, passive: 0, emotional: 0, rational: 0, dependent: 0 };
    state.achievements = c.achievements
      ? Object.fromEntries(Object.keys(engine.story.achievements).slice(0, 9).map(k => [k, true]))
      : {};
    state.ended = false;
    state.afterEnding = false;
    state.lastEndingId = null;
    state.endingSeen = {};
    state.endingGallerySeen = {};
    state.endingGalleryMeta = {};

    const computed = engine.story.computeEnding(state, c.route);
    const label = `${String(i+1).padStart(2,'0')}/17 ${c.id}`;
    try {
      assert.equal(new Set(state.collected).size, state.collected.length, '收集品不应重复');
      for(const id of state.collected) assert.ok(engine.story.collectibles[id], `未知收集品 ${id}`);
      if(c.id === 'solo_hidden') assert.equal(state.collected.length, 10, 'solo_hidden 必须恰好 10 件收集品');
      assert.equal(computed, c.id, `computeEnding 期望 ${c.id}，实际 ${computed}`);
      const ok = engine.triggerEnding(computed);
      assert.ok(ok, 'triggerEnding 应返回 true');
      assert.equal(state.lastEndingId, c.id, 'lastEndingId 不一致');
      assert.ok(state.ended, 'ended 应为 true');
      assert.ok(state.endingGallerySeen[c.id], '图鉴应记录解锁');
      assert.equal(state.endingGalleryMeta[c.id]?.routeId, c.route, '图鉴路线应一致');
      assert.ok(state.endingGalleryMeta[c.id]?.unlockedAt, '图鉴应写解锁时间');
      passed++;
      console.log(`✓ ${label} PASS computed=${computed} galleryRoute=${state.endingGalleryMeta[c.id].routeId}`);
    } catch(e) {
      console.error(`✗ ${label} FAIL ${e.message}`);
      process.exitCode = 1;
    }
  }

  console.log(`\n[结局断言] ${passed}/17 通过`);
  if(passed !== 17) process.exit(1);
})().catch(e => { console.error(e); process.exit(1); });
