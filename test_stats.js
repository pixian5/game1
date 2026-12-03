/* v0.9.50：统计页口径 4 条用例（全部来自 state/firedEvents，不新增埋点） */
const assert = require('assert');
const { makeEngine } = require('./test_save_utils');

(async () => {
  let pass = 0, total = 0;
  const check = (name, fn) => {
    total++;
    try { fn(); pass++; console.log('✓', name); }
    catch (e) { console.error('✗', name, '\n ', e.message); process.exitCode = 1; }
  };

  const { engine } = await makeEngine();
  const first = engine.getGameStats();

  check('空档统计：事件总数 437、常规结局 16、初始时长为 0/选择为 0', () => {
    assert.equal(first.eventTotal, 437, `eventTotal ${first.eventTotal}`);
    assert.equal(first.endingTotal, 16, `endingTotal ${first.endingTotal}`);
    assert.equal(first.endingSeen, 0);
    assert.ok(first.firedTotal >= 1, '新档至少会触发序章事件');
    assert.equal(first.choiceCount, 0);
    assert.equal(first.totalMinutes, 0);
    assert.equal(first.trueEndingSeen, false);
  });

  check('总游玩时长：按第 1 天 22:30 起点累计游戏内分钟', () => {
    engine.state.day = 3;
    engine.state.minute = 10 * 60;
    const s = engine.getGameStats();
    assert.equal(s.totalMinutes, 2 * 1440 + 600 - (22 * 60 + 30), `totalMinutes ${s.totalMinutes}`);
  });

  check('选择次数：只统计已触发事件中带 choice 的 message', () => {
    const eventId = Object.keys(engine.story.events).find(id => (engine.story.events[id].messages || []).some(m => m && m.choice));
    assert.ok(eventId, '应存在带 choice 的事件');
    engine.state.firedEvents = {};
    engine.state.firedEvents[eventId] = true;
    const s = engine.getGameStats();
    assert.equal(s.choiceCount, 1, `choiceCount ${s.choiceCount}`);
    assert.ok(s.firedTotal >= 1);
  });

  check('路线完成度与结局收集率：按 trigger.route 和常规 16 结局计算，真结局单列', () => {
    const routeEvent = Object.keys(engine.story.events).find(id => engine.story.events[id].trigger?.route === 'shenyan');
    assert.ok(routeEvent, '应存在沈砚之路线事件');
    engine.state.firedEvents[routeEvent] = true;
    engine.state.endingGallerySeen.shenyan_good = true;
    const s = engine.getGameStats();
    const shenyan = s.routeStats.find(r => r.routeId === 'shenyan');
    assert.ok(shenyan.done >= 1, '沈砚之完成度应增加');
    assert.equal(s.endingSeen, 1);
    assert.equal(s.endingRate, 6.3);
    assert.equal(s.trueEndingSeen, false);
    engine.state.endingGallerySeen.true_ending = true;
    assert.equal(engine.getGameStats().trueEndingSeen, true);
  });

  console.log(`\n[统计口径] ${pass}/${total} 通过`);
  if (pass !== total) process.exit(1);
})().catch(e => { console.error(e); process.exit(1); });
