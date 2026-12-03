/* v0.9.51：图鉴/统计接真实存档，三条路线各存一次再读回，核对口径。
 * 真实存档链路：state → triggerEnding → save(slot1) → 清缓存 → load(slot1)。
 * 期望值从 localStorage 里的原始 state 独立重算，不调用 getGameStats，避免用被测函数验证自己。
 */
const assert = require('assert');
const { makeEngine, readContainer } = require('./test_save_utils');

const CASES = [
  {
    route: 'shenyan', ending: 'shenyan_good', day: 13, minute: 21 * 60 + 10,
    flags: { shenyan_choice: 'confront', shenyan_resist: 1 }, collected: []
  },
  {
    route: 'luci', ending: 'luci_normal', day: 12, minute: 18 * 60 + 40,
    flags: { luci_choice: 'accept' }, collected: []
  },
  {
    route: 'jiangyu', ending: 'jiangyu_hidden', day: 14, minute: 9 * 60 + 5,
    flags: { jiangyu_choice: 'stay' }, collected: ['evidence_lyrics']
  }
];

function referenceStats(state, story){
  const events = story.events || {};
  const fired = state.firedEvents || {};
  const ids = Object.keys(events);
  const firedIds = ids.filter(id => !!fired[id]);
  const totalMinutes = Math.max(0, (Math.max(1, Number(state.day) || 1) - 1) * 1440 + (Number(state.minute) || 0) - (22 * 60 + 30));
  let choiceCount = 0;
  firedIds.forEach(id => (events[id].messages || []).forEach(m => { if(m && m.choice) choiceCount++; }));
  const routeStats = ['shenyan','luci','jiangyu','solo'].map(routeId => {
    const routeIds = ids.filter(id => events[id]?.trigger?.route === routeId);
    const done = routeIds.filter(id => !!fired[id]).length;
    return { routeId, done, total: routeIds.length, rate: routeIds.length ? Math.round(done * 1000 / routeIds.length) / 10 : 0 };
  });
  const regular = Object.values(story.endingGallery || {}).filter(e => e.id !== 'true_ending');
  const endingSeen = regular.filter(e => !!state.endingGallerySeen?.[e.id]).length;
  return {
    eventTotal: ids.length, firedTotal: firedIds.length, totalMinutes, choiceCount, routeStats,
    endingSeen, endingTotal: regular.length,
    endingRate: regular.length ? Math.round(endingSeen * 1000 / regular.length) / 10 : 0,
    trueEndingSeen: !!state.endingGallerySeen?.true_ending
  };
}

function compare(label, actual, expected, diffs){
  if(JSON.stringify(actual) !== JSON.stringify(expected)){
    diffs.push(label);
    return false;
  }
  return true;
}

(async () => {
  let totalDiffs = 0;
  for(const c of CASES){
    const { engine, storage } = await makeEngine();
    const story = engine.story;
    const state = engine.state;
    state.route = c.route;
    state.flags = { ...c.flags };
    state.collected = [...c.collected];
    state.affection = { shenyan: 0, luci: 0, jiangyu: 0 };
    state.day = c.day;
    state.minute = c.minute;
    state.ended = false;
    state.afterEnding = false;
    state.lastEndingId = null;
    state.endingSeen = {};
    state.endingGallerySeen = {};
    state.endingGalleryMeta = {};
    // 真实进度：该路线事件全部算已触发，再加一部分共通事件；选择数由这些事件自然累计。
    state.firedEvents = {};
    Object.keys(story.events).forEach((id, idx) => {
      const evt = story.events[id];
      if(evt.trigger?.route === c.route || idx % 11 === 0) state.firedEvents[id] = true;
    });

    engine.recordEndingGallery(c.ending);
    const triggered = engine.triggerEnding(c.ending);
    assert.ok(triggered, 'triggerEnding 应成功');
    const saved = engine.save('slot1', { manual: true });
    assert.ok(saved, '手动存档应成功');

    const raw = readContainer(storage);
    const rawState = raw.slot1?.state;
    assert.ok(rawState, 'slot1 应包含 state');
    const expected = referenceStats(rawState, story);

    engine._savesCache = null;
    const loaded = engine.load('slot1');
    assert.ok(loaded, 'slot1 应能读回');
    const actual = engine.getGameStats();
    const diffs = [];
    ['eventTotal','firedTotal','totalMinutes','choiceCount','endingSeen','endingTotal','endingRate','trueEndingSeen'].forEach(key => {
      compare(key, actual[key], expected[key], diffs);
    });
    compare('routeStats', actual.routeStats, expected.routeStats, diffs);

    const galleryItem = engine.getEndingGallery().find(e => e.id === c.ending);
    if(!galleryItem?.seen) diffs.push('gallery.seen');
    if(galleryItem?.routeId !== c.route) diffs.push('gallery.routeId');
    if(!galleryItem?.unlockedAt) diffs.push('gallery.unlockedAt');
    if(rawState.endingGalleryMeta?.[c.ending]?.routeId !== c.route) diffs.push('save.galleryMeta');

    totalDiffs += diffs.length;
    console.log(`${diffs.length ? '✗' : '✓'} [真实存档] ${c.route}/${c.ending} 时长=${actual.totalMinutes} 事件=${actual.firedTotal}/${actual.eventTotal} 选择=${actual.choiceCount} 结局=${actual.endingSeen}/${actual.endingTotal} 偏差=${diffs.length}${diffs.length ? ' ' + diffs.join(',') : ''}`);
  }

  console.log(`\n[统计真实存档] ${CASES.length} 条路线，口径偏差 ${totalDiffs} 项`);
  if(totalDiffs !== 0) process.exit(1);
})().catch(e => { console.error(e); process.exit(1); });

