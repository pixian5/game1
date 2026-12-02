/* ===== v0.9.7 路线时序回归（L1 引擎直测，无浏览器）=====
 * 锁死 D1：选线夜在 23:00，day7 白天命中的路线事件曾被永久丢弃。
 * 数据事实：day4/5/6 的线内事件 id 虽带旧日期，trigger.day 已统一重排到 day7。
 * 运行：node test_route_timing.mjs
 */
import { createRequire } from 'node:module';
import { runTrueEndingPath } from './tools/lib/true_ending_path.mjs';
const require = createRequire(import.meta.url);
const fs = require('node:fs');
const path = require('node:path');
const assert = (await import('node:assert')).strict;

globalThis.window = globalThis;
require('./tools/fake_clock.js');            // 虚拟时钟：1.5s 错峰零真实等待
const clock = globalThis.FakeClock.create();
globalThis.Clock = clock.api;
globalThis.setTimeout = clock.setTimeout;
globalThis.clearTimeout = clock.clearTimeout;

const mem = new Map();                        // 最小 localStorage
globalThis.localStorage = {
  getItem: k => (mem.has(k) ? mem.get(k) : null),
  setItem: (k, v) => mem.set(k, String(v)),
  removeItem: k => mem.delete(k),
  clear: () => mem.clear(),
  key: i => [...mem.keys()][i] ?? null,
  get length(){ return mem.size; }
};

require('./engine_domains.js');
require('./interaction_queue.js');
require('./save_migrations.js');
require('./engine.js');
for (const f of ['engine_social.js','engine_content.js','engine_progress.js','engine_save.js']) require('./' + f);

const { STORY } = await import('./story/index.mjs');
const e = new window.PhoneEngine(STORY);

let pass = 0;
const failures = [];
function test(name, fn){
  try { fn(); pass++; console.log('  ok  ' + name); }
  catch(err){ failures.push({name, err}); console.log('FAIL  ' + name + ' :: ' + err.message); }
}

const idsOf = route => Object.keys(STORY.events).filter(k => (STORY.events[k].trigger || {}).route === route);
const upTo = (ids, day) => ids.filter(id => STORY.events[id].trigger.day <= day);
const SHEN = idsOf('shenyan'), LUCI = idsOf('luci'), SOLO = idsOf('solo');
const fired = ids => ids.filter(id => e.state.firedEvents[id]);

function boot(day, hour, route){
  e.newGame();
  clock.flush();                 // 先排空上一用例遗留定时器
  e.state.day = day;
  e.state.minute = hour * 60;
  e.state.route = route;
  e.state.ended = false;
  e.state.firedEvents = {};
  e.state.pendingRouteEvents = [];
  e.state.deferredEventIds = [];
  e._scheduledEvents.clear();
  clock.flush();
}

test('TC-INF-01/02 剧情入口加载 437 条且含 01b/01c', () => {
  // 这个数字是「剧情文件全加载」的绊线：漏加载一个文件就会变少，宁可每次内容轮手动改，
  // 也不要改成 >= 之类的软断言（那样漏文件也照样绿）。
  // v0.9.13：+7 day5/day10–12 过渡事件，338 → 345
  // v0.9.20：+6 江屿身份摊牌（01f）、+12 day10–12 密度补齐（01d），345 → 363
  // v0.9.21：+9 第 14 天（01l，四线各 2 段 + 共用收尾），363 → 372
  // v0.9.22：+8 沈砚 BAD 专属第 14 天（01l），372 → 380
  // v0.9.23：+24 陆辞 / 江屿 / 独行 BAD 专属第 14 天（各 8），380 → 404
  // v0.9.25：+11 第 15 天（沈砚通用 5 + 沈砚 BAD 5 + 共用 day15_finish），404 → 415
  // v0.9.26：+10 第 15 天陆辞（通用 5 + BAD 5，共用收尾已在 415 里），415 → 425
  // v0.9.27：+12 第 15 天江屿（通用 5 + BAD 5）+ 独行（2），425 → 437
  assert.equal(Object.keys(STORY.events).length, 437);
  assert.ok(STORY.events.day5_solo_window, '缺 day5_solo_window（01b 未加载）');
  assert.ok(STORY.events.day7_shenyan_review, '缺 day7_shenyan_review（01c 未加载）');
});

test('TC-RT-01 未选线跨日补扫 day6–7 → 全部入队、零派发', () => {
  boot(7, 23, null);
  e._checkTimeEventsForRange(6, 0, 7, 23);
  const queued = e.state.pendingRouteEvents.map(x => x.id);
  for (const id of [...upTo(SHEN,7), ...upTo(LUCI,7), ...upTo(SOLO,7)]) assert.ok(queued.includes(id), '未入队 ' + id);
  assert.equal(fired([...SHEN, ...LUCI, ...SOLO]).length, 0, '未选线不应派发路线事件');
});

test('TC-RT-02 选沈线后 6/6 补发', () => {
  boot(7, 23, null);
  e._checkTimeEventsForRange(6, 0, 7, 23);
  assert.equal(e.chooseRoute('shenyan'), true);
  clock.advance(30000);
  assert.deepEqual(fired(upTo(SHEN,7)).sort(), [...upTo(SHEN,7)].sort(), '沈线 day7 未全补');
  assert.equal(e.state.pendingRouteEvents.length, 0, '队列应清空');
});

test('TC-RT-03 选陆线只补陆线（含 10:00/15:00 两条旧丢失项）', () => {
  boot(7, 23, null);
  e._checkTimeEventsForRange(6, 0, 7, 23);
  e.chooseRoute('luci');
  clock.advance(30000);
  assert.deepEqual(fired(upTo(LUCI,7)).sort(), [...upTo(LUCI,7)].sort(), '陆线 day7 未全补');
  assert.ok(!e.state.firedEvents.day9_luci_negative, '未来窗口被提前补发');
  assert.ok(e.state.firedEvents.day4_luci_street_photo);
  assert.ok(e.state.firedEvents.day5_luci_darkroom);
  assert.equal(fired(SHEN).length, 0, '串线到沈线');
});

test('TC-RT-04 选独行后补发 day5_solo_window（旧丢失项）', () => {
  boot(7, 23, null);
  e._checkTimeEventsForRange(5, 0, 7, 23);
  e.chooseRoute('solo');
  clock.advance(30000);
  assert.ok(e.state.firedEvents.day5_solo_window, '未补发 day5_solo_window');
});

test('TC-RT-05 已选线时扫描不入队', () => {
  boot(7, 23, 'shenyan');
  e._checkTimeEventsForRange(7, 0, 7, 23);
  assert.equal(e.state.pendingRouteEvents.length, 0);
});

test('TC-RT-06 二次 chooseRoute 返回 false 且不重复补发', () => {
  boot(7, 23, null);
  e._checkTimeEventsForRange(7, 0, 7, 23);
  e.chooseRoute('shenyan');
  clock.advance(30000);
  const before = fired(SHEN).length;
  assert.equal(e.chooseRoute('luci'), false);
  clock.advance(30000);
  assert.equal(fired(SHEN).length, before);
});

test('TC-RT-07 补发后重扫同区间不重复', () => {
  boot(7, 23, null);
  e._checkTimeEventsForRange(7, 0, 7, 23);
  e.chooseRoute('shenyan');
  clock.advance(30000);
  const before = fired(SHEN).length;
  e._checkTimeEventsForRange(7, 0, 7, 23);
  clock.advance(30000);
  assert.equal(fired(SHEN).length, before);
});

test('TC-RT-08 结局后 flush 不派发', () => {
  boot(7, 23, null);
  e._checkTimeEventsForRange(7, 0, 7, 23);
  e.state.ended = true;
  const n = e._flushPendingRouteEvents();
  clock.advance(30000);
  assert.equal(n, 0);
  assert.equal(fired([...SHEN, ...LUCI, ...SOLO]).length, 0);
});

test('TC-RT-09 08:00 扫描不提前挂起 09:00 之后的事件', () => {
  boot(7, 8, null);
  e._checkTimeEventsForRange(7, 0, 7, 8);
  assert.equal(e.state.pendingRouteEvents.length, 0, '未来窗口被提前挂起');
});

test('TC-RT-11 补发按 1.5s 错峰', () => {
  boot(7, 23, null);
  e._checkTimeEventsForRange(7, 0, 7, 23);
  e.chooseRoute('shenyan');
  clock.flush();                       // 执行 0ms 的首条
  const at0 = fired(SHEN).length;
  clock.advance(1000);
  const at1s = fired(SHEN).length;
  clock.advance(30000);
  const atAll = fired(SHEN).length;
  assert.equal(at0, 1, '首条应立刻派发');
  assert.equal(at1s, 1, '1s 内不应有第二条');
  assert.equal(atAll, upTo(SHEN,7).length);
});

test('TC-SAVE-01 v3 旧档迁移补 pendingRouteEvents=[]', () => {
  const out = window.SaveMigrations.migrate({v:3, state:{day:3, minute:100}});
  assert.deepEqual(out.state.pendingRouteEvents, []);
  assert.equal(out.v, 4);
});

test('TC-SAVE-02 v3 已选线旧档清空队列', () => {
  const out = window.SaveMigrations.migrate({v:3, state:{route:'luci'}});
  assert.deepEqual(out.state.pendingRouteEvents, []);
});

test('TC-SAVE-03 挂起队列随存档往返', () => {
  boot(7, 23, null);
  e._checkTimeEventsForRange(7, 0, 7, 23);
  const n = e.state.pendingRouteEvents.length;
  assert.ok(n > 0);
  assert.equal(e.save('slot1'), true, '存档失败');
  e.newGame();
  assert.equal(e.load('slot1'), true, '读档失败');
  assert.equal(e.state.pendingRouteEvents.length, n, '队列未随档恢复');
});

test('TC-SAVE-04 延后队列（deferredEventIds）随档往返', () => {
  boot(7, 23, 'shenyan');
  e.state.deferredEventIds = ['day7_shenyan_review', 'day5_solo_window'];
  assert.equal(e.save('slot2'), true, '存档失败');
  e.newGame();
  assert.equal(e.load('slot2'), true, '读档失败');
  assert.deepEqual(e.state.deferredEventIds.sort(), ['day5_solo_window', 'day7_shenyan_review']);
});

test('TC-SAVE-05 非法/未知事件 id 读档时被剔除', () => {
  const out = window.SaveMigrations.migrate({v:3, state:{}});
  out.state.deferredEventIds = ['__proto__', 'not_an_event', 'day7_shenyan_review'];
  e.newGame();
  e.state = e._sanitizeLoadedState(out.state);
  assert.deepEqual(e.state.deferredEventIds, ['day7_shenyan_review']);
});

// ---------- TC-GATE：D2-A′ 结局日期门槛（原型，默认关闭）----------
test('TC-GATE-01 默认 gate=13：选线即进主线，只有最终抉择被压到第 13 天', () => {
  // v0.9.13：语义从「主线延后」改为「主线照常、只压最终抉择」
  assert.equal(STORY.finaleGate, 13, '默认保底日应为 13');
  boot(6, 23, null);
  const thenId = STORY.routeChoice.options.find(o => o.route === 'shenyan').thenEvent;
  assert.ok(thenId, '数据缺少 thenEvent');
  assert.equal(e.chooseRoute('shenyan'), true);
  clock.advance(60000);
  assert.equal(e.state.pendingFinale, null, '主线起点不应被挂起');
  assert.ok(e.state.firedEvents[thenId], '路线起点未照常派发：' + thenId);
  // 链尾的「最后抉择」才会被压后
  e.scheduleEvent('route_shenyan_end_check');
  clock.advance(60000);
  assert.equal(e.state.pendingFinale.eventId, 'route_shenyan_end_check');
  assert.equal(e.state.pendingFinale.day, 13);
  assert.equal(e.state.firedEvents['route_shenyan_end_check'], undefined, '门槛前不应派发最终抉择');
});

test('TC-GATE-02 gate=9：day6 的最终抉择被挂起，day9 才放行且只放一次', () => {
  STORY.finaleGate = 9;
  try {
    boot(6, 23, null);
    assert.equal(e.chooseRoute('shenyan'), true);
    clock.advance(30000);
    e.scheduleEvent('route_shenyan_end_check');
    clock.advance(60000);
    assert.equal(e.state.firedEvents[e.state.pendingFinale.eventId], undefined, '门槛前就派发了');
    assert.equal(e.state.pendingFinale.day, 9);
    assert.ok(e.state.pendingFinale.eventId);

    // 门槛未到：反复检查也不放行
    e.state.day = 8; e.state.minute = 23 * 60;
    const stillHeld = e.state.pendingFinale.eventId;
    e.checkTimeEvents(); clock.advance(60000);
    assert.equal(e.state.firedEvents[stillHeld], undefined);
    assert.ok(e.state.pendingFinale, '门槛未到不应放行');

    // 到 day9：放行一次
    const heldId = e.state.pendingFinale.eventId;
    e.state.day = 9; e.state.minute = 0;
    e.checkTimeEvents(); clock.advance(60000);
    assert.ok(e.state.firedEvents[heldId], '到日子未放行：' + heldId);
    assert.equal(e.state.pendingFinale, null, '放行后应清空');

    const routeFired = Object.keys(e.state.firedEvents).filter(id => (SHEN.includes(id))).length;
    e.checkTimeEvents(); clock.advance(60000);
    assert.equal(e.state.pendingFinale, null);
    assert.equal(Object.keys(e.state.firedEvents).filter(id => SHEN.includes(id)).length, routeFired, '重复放行');
  } finally { STORY.finaleGate = null; }
});

test('TC-GATE-03 被门槛拦下的最终抉择随存档往返', () => {
  STORY.finaleGate = 11;
  try {
    boot(6, 23, null);
    e.chooseRoute('luci');
    clock.advance(30000);
    e.scheduleEvent('route_luci_end_check');
    clock.advance(60000);
    const held = {...e.state.pendingFinale};
    assert.equal(held.day, 11);
    assert.ok(held.eventId, '门槛应挂住一个事件');
    assert.equal(e.save('slot3'), true);
    e.newGame();
    assert.equal(e.load('slot3'), true);
    assert.deepEqual(e.state.pendingFinale, held);
  } finally { STORY.finaleGate = null; }
});


/* ===== v0.9.25：第 15 天（结局之后的第三天）===== */
const cloneState = () => JSON.parse(JSON.stringify(e.state));
function bootDay15(ending='shenyan_good', route='shenyan'){
  boot(14, 22, route);
  e.state.ended = true;
  e.state.afterEnding = false;
  e.state.afterEndingDay = 0;
  e.state.day14Done = true;
  e.state.day15Done = false;
  e.state.lastEndingId = ending;
}

test('TC-D15-01 第 15 天必须接在第 14 天之后，过完就不再给', ()=>{
  bootDay15();
  e.state.day14Done = false;
  assert.equal(e.canEnterDay15(), false, '没过第 14 天不该能进第 15 天');
  assert.equal(e.canEnterNextDay(), true, '这时按钮应该指向第 14 天');

  bootDay15();
  assert.equal(e.canEnterDay15(), true);

  bootDay15();
  e.state.day15Done = true;
  assert.equal(e.canEnterDay15(), false, '过完第 15 天不该再进');
  assert.equal(e.canEnterDay14(), false, '过完第 15 天也不该退回第 14 天');
  assert.equal(e.canEnterNextDay(), false, '按钮必须彻底消失');

  bootDay15('true_ending');
  assert.equal(e.canEnterDay15(), false, '真结局不给第三天');
});

test('TC-D15-02 第 15 天选路：沈砚 BAD 走专属，其它结局走通用；没内容的线不给进', ()=>{
  const pick = (ending, route='shenyan') => {
    bootDay15(ending, route);
    return e._day15StartEventId();
  };
  for(const id of ['shenyan_good','shenyan_normal','shenyan_hidden']){
    assert.equal(pick(id), 'day15_shenyan', id + ' 应该走通用第 15 天');
  }
  assert.equal(pick('shenyan_bad'), 'day15_shenyan_bad');

  // v0.9.26：陆辞也已有第 15 天内容，good / normal / hidden 走通用，BAD 走专属
  for(const id of ['luci_good','luci_normal','luci_hidden']){
    bootDay15(id, 'luci');
    assert.equal(e._day15StartEventId(), 'day15_luci', id + ' 应该走陆辞通用第 15 天');
    assert.equal(e.canEnterDay15(), true, id + ' 应该能进第 15 天');
  }
  bootDay15('luci_bad', 'luci');
  assert.equal(e._day15StartEventId(), 'day15_luci_bad');
  assert.equal(e.canEnterDay15(), true, '陆辞 BAD 应该能进专属第 15 天');

  // v0.9.27：江屿与独行线也已铺第 15 天；真结局仍然被挡住
  for(const id of ['jiangyu_good','jiangyu_normal','jiangyu_hidden']){
    bootDay15(id, 'jiangyu');
    assert.equal(e._day15StartEventId(), 'day15_jiangyu', id + ' 应该走江屿通用第 15 天');
    assert.equal(e.canEnterDay15(), true, id + ' 应该能进第 15 天');
  }
  bootDay15('jiangyu_bad', 'jiangyu');
  assert.equal(e._day15StartEventId(), 'day15_jiangyu_bad');
  assert.equal(e.canEnterDay15(), true, '江屿 BAD 应该能进专属第 15 天');

  for(const id of ['solo_good','solo_normal','solo_hidden','solo_bad']){
    bootDay15(id, 'solo');
    assert.equal(e._day15StartEventId(), 'day15_solo', id + ' 应该走独行第 15 天');
    assert.equal(e.canEnterDay15(), true, id + ' 应该能进第 15 天');
  }
  bootDay15('true_ending', 'solo');
  assert.equal(e.canEnterDay15(), false, '真结局仍然不给第 15 天');
});

test('TC-D15-03 沈砚两条第 15 天链：无 trigger、单出口、只写 day15 flag', ()=>{
  const evt = id => STORY.events[id];
  const edges = id => {
    const x = evt(id);
    assert.ok(x, '缺事件：' + id);
    const out = [];
    if(x.then) out.push(x.then);
    (x.messages || []).forEach(m => {
      if(m.then) out.push(m.then);
      ((m.choice && m.choice.options) || []).forEach(o => {
        const t = o.thenEvent || (o.effects && o.effects.thenEvent);
        if(t) out.push(t);
        Object.keys((o.effects && o.effects.flags) || {}).forEach(f => {
          assert.ok(f.startsWith('day15_'), `${id} 写了非 day15 flag：${f}`);
        });
        assert.equal(o.effects && o.effects.affection, undefined, `${id} 不该改好感`);
      });
    });
    return out;
  };
  for(const [start, label] of [['day15_shenyan','沈砚通用'], ['day15_shenyan_bad','沈砚 BAD']]){
    const seen = new Set();
    const stack = [start];
    let ends = 0;
    while(stack.length){
      const id = stack.pop();
      if(seen.has(id)) continue;
      seen.add(id);
      assert.equal(evt(id).trigger, undefined, id + ' 不该有 trigger');
      const next = edges(id);
      if(!next.length){
        assert.equal(evt(id).type, 'after_ending', `${label}的 ${id} 是死路但不是收尾事件`);
        ends++;
        continue;
      }
      next.forEach(n => stack.push(n));
    }
    assert.equal(ends, 1, `${label}应当只有 day15_finish 一个出口`);
    assert.ok(seen.has('day15_finish'), label + ' 没有汇回共用收尾');
    // 5 个专属事件 + 共用 day15_finish
    assert.equal(seen.size, 6, `${label} 第 15 天链应为 6 个节点（5 专属 + 共用收尾），实际 ${seen.size}`);
  }
});

test('TC-D15-06 陆辞两条第 15 天链：图结构、选路与只有 day14Done 的老存档', ()=>{
  const evt = id => STORY.events[id];
  const edges = id => {
    const x = evt(id);
    assert.ok(x, '缺事件：' + id);
    const out = [];
    if(x.then) out.push(x.then);
    (x.messages || []).forEach(m => {
      if(m.then) out.push(m.then);
      ((m.choice && m.choice.options) || []).forEach(o => {
        const t = o.thenEvent || (o.effects && o.effects.thenEvent);
        if(t) out.push(t);
        Object.keys((o.effects && o.effects.flags) || {}).forEach(f => {
          assert.ok(f.startsWith('day15_'), `${id} 写了非 day15 flag：${f}`);
        });
        assert.equal(o.effects && o.effects.affection, undefined, `${id} 不该改好感`);
      });
    });
    return out;
  };
  for(const [start, label] of [['day15_luci','陆辞通用'], ['day15_luci_bad','陆辞 BAD']]){
    const seen = new Set();
    const stack = [start];
    let ends = 0;
    while(stack.length){
      const id = stack.pop();
      if(seen.has(id)) continue;
      seen.add(id);
      assert.equal(evt(id).trigger, undefined, id + ' 不该有 trigger');
      const next = edges(id);
      if(!next.length){
        assert.equal(evt(id).type, 'after_ending', `${label}的 ${id} 是死路但不是收尾事件`);
        ends++;
        continue;
      }
      next.forEach(n => stack.push(n));
    }
    assert.equal(ends, 1, `${label}应当只有 day15_finish 一个出口`);
    assert.ok(seen.has('day15_finish'), label + ' 没有汇回共用收尾');
    assert.equal(seen.size, 6, `${label} 第 15 天链应为 6 个节点（5 专属 + 共用收尾），实际 ${seen.size}`);
  }

  // 老存档：只有 day14Done，没有 day15Done / afterEndingDay，也要能走陆辞线
  for(const [ending, start] of [['luci_good','day15_luci'], ['luci_bad','day15_luci_bad']]){
    bootDay15(ending, 'luci');
    const legacy = cloneState();
    delete legacy.day15Done;
    delete legacy.afterEndingDay;
    e.state = e._sanitizeLoadedState(legacy);
    assert.equal(e.state.day15Done, false);
    assert.equal(e.state.afterEndingDay, 0);
    assert.equal(e.canEnterDay15(), true, ending + ' 的老存档必须能进第 15 天');
    assert.equal(e.enterDay15(), true);
    assert.equal(e.state.day, 15);
    assert.ok(e.state.firedEvents[start], ending + ' 进入后开场应为 ' + start);
  }
});

test('TC-D15-07 江屿两条第 15 天链：图结构、选路与只有 day14Done 的老存档', ()=>{
  const evt = id => STORY.events[id];
  const edges = id => {
    const x = evt(id);
    assert.ok(x, '缺事件：' + id);
    const out = [];
    if(x.then) out.push(x.then);
    (x.messages || []).forEach(m => {
      if(m.then) out.push(m.then);
      ((m.choice && m.choice.options) || []).forEach(o => {
        const t = o.thenEvent || (o.effects && o.effects.thenEvent);
        if(t) out.push(t);
        Object.keys((o.effects && o.effects.flags) || {}).forEach(f => {
          assert.ok(f.startsWith('day15_'), `${id} 写了非 day15 flag：${f}`);
        });
        assert.equal(o.effects && o.effects.affection, undefined, `${id} 不该改好感`);
      });
    });
    return out;
  };
  for(const [start, label] of [['day15_jiangyu','江屿通用'], ['day15_jiangyu_bad','江屿 BAD']]){
    const seen = new Set();
    const stack = [start];
    let ends = 0;
    while(stack.length){
      const id = stack.pop();
      if(seen.has(id)) continue;
      seen.add(id);
      assert.equal(evt(id).trigger, undefined, id + ' 不该有 trigger');
      const next = edges(id);
      if(!next.length){
        assert.equal(evt(id).type, 'after_ending', `${label}的 ${id} 是死路但不是收尾事件`);
        ends++;
        continue;
      }
      next.forEach(n => stack.push(n));
    }
    assert.equal(ends, 1, `${label}应当只有 day15_finish 一个出口`);
    assert.ok(seen.has('day15_finish'), label + ' 没有汇回共用收尾');
    assert.equal(seen.size, 6, `${label} 第 15 天链应为 6 个节点（5 专属 + 共用收尾），实际 ${seen.size}`);
  }

  for(const [ending, start] of [['jiangyu_good','day15_jiangyu'], ['jiangyu_bad','day15_jiangyu_bad']]){
    bootDay15(ending, 'jiangyu');
    const legacy = cloneState();
    delete legacy.day15Done;
    delete legacy.afterEndingDay;
    e.state = e._sanitizeLoadedState(legacy);
    assert.equal(e.state.day15Done, false);
    assert.equal(e.state.afterEndingDay, 0);
    assert.equal(e.canEnterDay15(), true, ending + ' 的老存档必须能进第 15 天');
    assert.equal(e.enterDay15(), true);
    assert.equal(e.state.day, 15);
    assert.ok(e.state.firedEvents[start], ending + ' 进入后开场应为 ' + start);
  }
});

test('TC-D15-08 独行线第 15 天：四种非真结局共用、真结局挡住、老存档可进', ()=>{
  for(const id of ['solo_good','solo_normal','solo_hidden','solo_bad']){
    bootDay15(id, 'solo');
    assert.equal(e._day15StartEventId(), 'day15_solo', id + ' 应该走 day15_solo');
  }

  const evt = id => STORY.events[id];
  const seen = new Set();
  const stack = ['day15_solo'];
  let ends = 0;
  while(stack.length){
    const id = stack.pop();
    if(seen.has(id)) continue;
    seen.add(id);
    const x = evt(id);
    assert.ok(x, '缺事件：' + id);
    assert.equal(x.trigger, undefined, id + ' 不该有 trigger');
    const next = [];
    if(x.then) next.push(x.then);
    (x.messages || []).forEach(m => { if(m.then) next.push(m.then); });
    if(!next.length){
      assert.equal(x.type, 'after_ending', id + ' 是死路但不是收尾事件');
      ends++;
    }
    next.forEach(n => stack.push(n));
  }
  assert.equal(ends, 1, '独行第 15 天应当只有 day15_finish 一个出口');
  assert.ok(seen.has('day15_finish'), '独行第 15 天没有汇回共用收尾');
  assert.equal(seen.size, 3, '独行第 15 天应为 3 个节点（2 专属 + 共用收尾）');

  // 老存档：只有 day14Done，没有 day15Done / afterEndingDay
  bootDay15('solo_good', 'solo');
  const legacy = cloneState();
  delete legacy.day15Done;
  delete legacy.afterEndingDay;
  e.state = e._sanitizeLoadedState(legacy);
  assert.equal(e.canEnterDay15(), true, '只有 day14Done 的独行老存档必须能进第 15 天');
  assert.equal(e.enterDay15(), true);
  assert.ok(e.state.firedEvents['day15_solo'], '进入后开场应为 day15_solo');

  bootDay15('true_ending', 'solo');
  assert.equal(e.canEnterDay15(), false, '真结局的老存档也不能进第 15 天');
});

test('TC-D15-04 进第 15 天、走完收尾：day15Done、结局 id 不变、按钮消失', ()=>{
  bootDay15();
  assert.equal(e.enterDay15(), true);
  assert.equal(e.state.day, 15);
  assert.equal(e.state.minute, 9 * 60);
  assert.equal(e.state.afterEndingDay, 15);
  assert.ok(e.state.firedEvents['day15_shenyan'], '没派发第 15 天开场');
  assert.ok(!e.state.firedEvents['day15_shenyan_bad']);

  const seen = [];
  e.on('ending', x => seen.push(x));
  e.scheduleEvent('day15_shenyan_close');
  for(let i = 0; i < 6; i++){ clock.flush(); clock.advance(10000); }
  assert.equal(e.state.day15Done, true);
  assert.equal(e.state.ended, true);
  assert.equal(e.state.afterEndingDay, 0);
  assert.equal(seen.length, 1, '结局屏只该落一次');
  assert.equal(seen[0].id, 'shenyan_good', '收尾必须还是原来那个结局');
  assert.equal(seen[0].day15, true);
  assert.equal(seen[0].day14, undefined);
  assert.equal(e.canEnterNextDay(), false, '两天都过完后按钮必须消失');
});

test('TC-D15-05 存档往返：第 15 天进行中回结局屏，老存档（只有 day14Done）仍能进第 15 天', ()=>{
  bootDay15();
  // 过完第 15 天：两个 Done 都留住
  const finished = e._sanitizeLoadedState({...cloneState(), ended: true, day14Done: true, day15Done: true, afterEnding: false, afterEndingDay: 0});
  assert.equal(finished.day14Done, true);
  assert.equal(finished.day15Done, true);

  // 第 15 天进行中：读回来回结局屏，但 day14Done 不能被清掉（否则会退回第 14 天）
  e.state.ended = false;
  e.state.afterEnding = true;
  e.state.afterEndingDay = 15;
  const midway = e._sanitizeLoadedState(cloneState());
  assert.equal(midway.ended, true);
  assert.equal(midway.afterEnding, false);
  assert.equal(midway.day14Done, true, '第 15 天进行中读档不能退回第 14 天');
  assert.equal(midway.day15Done, false);
  e.state = midway;
  assert.equal(e.canEnterDay15(), true, '读回后应该还能再点一次「再往后一天」');

  // 老存档：完全没有 day15 字段
  const legacy = cloneState();
  delete legacy.day15Done;
  delete legacy.afterEndingDay;
  const oldSave = e._sanitizeLoadedState(legacy);
  assert.equal(oldSave.day15Done, false);
  assert.equal(oldSave.afterEndingDay, 0);
  e.state = oldSave;
  assert.equal(e.canEnterDay15(), true, '只过完第 14 天的老存档必须能进第 15 天');
});


/* ===== v0.9.29：老存档跨版本矩阵 =====
 * 四份真实 schema 的存档（0.9.24 没有 day15 字段 / 0.9.25 有 / 0.9.26 已通关某线 /
 * 0.9.27 第 15 天进行中），外加一份 true_ending。全部走 _sanitizeLoadedState 读档，
 * 断言：进度字段不丢、进行中的第 15 天能回到结局屏并重进、真结局仍然被挡。
 */
const SAVE_MATRIX = [
  { file: 'v0.9.24.json', label: 'v0.9.24 第14天刚结束', canEnterDay15: true },
  { file: 'v0.9.25.json', label: 'v0.9.25 沈砚第15天已通关', canEnterDay15: false },
  { file: 'v0.9.26.json', label: 'v0.9.26 陆辞第15天已通关', canEnterDay15: false },
  { file: 'v0.9.27.json', label: 'v0.9.27 江屿第15天进行中', canEnterDay15: true },
  { file: 'v0.9.27-true.json', label: 'v0.9.27 真结局', canEnterDay15: false },
];

test('TC-D15-09 老存档跨版本矩阵：加载不丢进度，true_ending 守卫仍生效', ()=>{
  let passed = 0;
  for(const item of SAVE_MATRIX){
    const src = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'test/fixtures/saves', item.file), 'utf8'));
    const st = e._sanitizeLoadedState(src);
    // 基础进度：逐项比对，任何一项被读档白名单吃掉都算丢进度
    assert.equal(st.day, src.day, `${item.label} day 丢了`);
    assert.equal(st.coins, src.coins, `${item.label} coins 丢了`);
    assert.equal(st.route, src.route, `${item.label} route 丢了`);
    assert.equal(st.lastEndingId, src.lastEndingId, `${item.label} lastEndingId 丢了`);
    assert.deepEqual(st.flags, src.flags, `${item.label} flags 丢了`);
    assert.deepEqual(st.firedEvents, src.firedEvents, `${item.label} firedEvents 丢了`);
    assert.deepEqual(st.collected, src.collected, `${item.label} collected 丢了`);
    assert.deepEqual(st.inventory, src.inventory, `${item.label} inventory 丢了`);
    assert.deepEqual(st.achievements, src.achievements, `${item.label} achievements 丢了`);
    for(const [cid, value] of Object.entries(src.affection)) assert.equal(st.affection[cid], value, `${item.label} affection.${cid} 丢了`);
    // 第 14 / 15 天不变量
    assert.equal(st.day14Done, true, `${item.label} day14Done 应为 true`);
    assert.equal(st.day15Done, !!src.day15Done, `${item.label} day15Done 与存档不一致`);
    assert.equal(st.afterEnding, false, `${item.label} 读档后不该停在 afterEnding`);
    assert.equal(st.afterEndingDay, 0, `${item.label} 读档后 afterEndingDay 应归零`);

    e.state = st;
    e._scheduledEvents.clear();
    assert.equal(e.canEnterDay15(), item.canEnterDay15, `${item.label} canEnterDay15 判定错误`);

    if(item.file === 'v0.9.24.json'){
      // 升级后第一次能进第 15 天：验证不是「能判定」而是真能落地
      assert.equal(e.enterDay15(), true, '0.9.24 老档升级后应能进入第 15 天');
      assert.equal(e.state.day, 15);
      assert.equal(e.state.afterEndingDay, 15);
      assert.equal(e.state.flags.day15_started, 1);
      assert.equal(e._scheduledEvents.size, 1, '进入第 15 天应只排一个开场事件');
    }
    if(item.file === 'v0.9.27.json'){
      // 进行中的存档：读回来必须先回结局屏，且能按 BAD 结局重进专属链
      assert.equal(e.state.ended, true, '进行中的第 15 天读档后应回到结局屏');
      assert.equal(e.state.day15Done, false, '没通关不能标 day15Done');
      assert.equal(e._day15StartEventId(), 'day15_jiangyu_bad', '江屿 BAD 应重进专属链');
      assert.equal(e.enterDay15(), true, '应能重新进入第 15 天');
    }
    if(item.file === 'v0.9.27-true.json'){
      assert.equal(e.canEnterDay15(), false, '真结局必须挡住第 15 天');
      assert.equal(e.canEnterDay14(), false, '真结局也必须挡住第 14 天');
      assert.equal(e.canEnterNextDay(), false, '真结局不该出现「再过一天」按钮');
    }
    passed++;
  }
  console.log(`  矩阵 ${passed}/${SAVE_MATRIX.length} 通过`);
});


/* ===== v0.9.30：真结局实际可达性 =====
 * 这不是把状态改成 true_ending，而是从 newGame 开始走完整条玩家路径：
 * 回消息 → 选独行线 → 抽塔罗/送礼/发动态/群聊/走地点 → 第 13 天最终抉择 → _compute。
 * 固定选项写在 tools/lib/true_ending_path.mjs，文案一变就会失败，逼后续修改复核。
 */
test('TC-TRUE-01 从第 1 天走到 true_ending：成就 ≥9、独行线、最终抉择真落地', ()=>{
  const r = runTrueEndingPath(e, clock, STORY, {saveRoundTrip:true});
  assert.equal(r.ended, true, '没有走到结局');
  assert.equal(r.route, 'solo', '真结局必须走独行线');
  assert.equal(r.endingId, 'true_ending', '最终 ID 不是 true_ending');
  assert.ok(r.achievementCount >= 9, `成就只有 ${r.achievementCount} 个，达不到 9 个阈值`);
  assert.ok(r.achievements.includes('solo_path'), '缺少 solo_path');
  assert.ok(r.achievements.includes('first_reply'), '缺少 first_reply');
  assert.ok(r.prompts.includes('你的最后抉择：'), '没有走到最终抉择');
  assert.ok(r.choices.some(c => c.prompt === '你的最后抉择：' && c.text === '感谢，但婉拒所有暧昧'), '最终抉择选项未记录');
  assert.ok(r.roundTrip && r.roundTrip.saved && r.roundTrip.loaded, '最终抉择前的存档/读档失败');
  if(!r.roundTrip.flagsSame) console.log('  flagDiffValues', JSON.stringify(r.roundTrip.flagDiffValues));
  assert.equal(r.roundTrip.flagsSame, true, `存档前后 flags 不一致：${r.roundTrip.beforeFlags} → ${r.roundTrip.afterFlags}，差异 ${r.roundTrip.flagDiff.join(',')}`);
  assert.equal(r.roundTrip.achievementsSame, true, `存档前后成就列表不一致：${r.roundTrip.beforeAchievements} → ${r.roundTrip.afterAchievements}`);
  console.log(`  路径：${r.choices.length} 个选择 / ${r.achievementCount} 个成就 / 第 ${r.day} 天 / ${r.endingId} / 存档往返 flags ${r.roundTrip.beforeFlags}→${r.roundTrip.afterFlags}、成就 ${r.roundTrip.beforeAchievements}→${r.roundTrip.afterAchievements}`);
});


test('TC-TRUE-02 最终抉择第二分支「接受帮助，保持距离」同样落到 true_ending', ()=>{
  const r = runTrueEndingPath(e, clock, STORY, {finalChoice:'接受帮助，保持距离', saveRoundTrip:true});
  assert.equal(r.endingId, 'true_ending', '第二分支没有落到 true_ending');
  assert.ok(r.choices.some(c => c.prompt === '你的最后抉择：' && c.text === '接受帮助，保持距离'), '第二分支选项未记录');
  assert.ok(r.roundTrip && r.roundTrip.saved && r.roundTrip.loaded, '第二分支最终抉择前的存档/读档失败');
  assert.equal(r.roundTrip.flagsSame, true, `第二分支存档前后 flags 不一致：${r.roundTrip.beforeFlags} → ${r.roundTrip.afterFlags}，差异 ${r.roundTrip.flagDiff.join(',')}`);
  assert.equal(r.roundTrip.achievementsSame, true, `第二分支存档前后成就列表不一致：${r.roundTrip.beforeAchievements} → ${r.roundTrip.afterAchievements}`);
  console.log(`  路径：${r.choices.length} 个选择 / ${r.achievementCount} 个成就 / 第 ${r.day} 天 / ${r.endingId} / 存档往返 flags ${r.roundTrip.beforeFlags}→${r.roundTrip.afterFlags}、成就 ${r.roundTrip.beforeAchievements}→${r.roundTrip.afterAchievements}`);
});

console.log('\n' + pass + ' passed, ' + failures.length + ' failed');
if (failures.length){
  for (const f of failures) console.error('\n--- ' + f.name + '\n' + f.err.stack);
  process.exit(1);
}

/* ===== v0.9.21：第 14 天（再过一天）===== */
test('TC-D14-01 结局后进第 14 天：ended 关、afterEnding 开、时钟落在 14 日 09:00', ()=>{
  boot(13, 22, 'shenyan');
  e.state.lastEndingId = 'shenyan_good';
  e.state.ended = true;
  assert.equal(e.canEnterDay14(), true);
  assert.equal(e.enterDay14(), true);
  assert.equal(e.state.ended, false);
  assert.equal(e.state.afterEnding, true);
  assert.equal(e.state.day14Done, false);
  assert.equal(e.state.day, 14);
  assert.equal(e.state.minute, 9 * 60);
  assert.ok(e.state.firedEvents['day14_shenyan'], '没派发 day14_shenyan');
});

test('TC-D14-02 链尾重新落结局：ended 回真、day14Done 标记、结局 id 原样不变', ()=>{
  const seen = [];
  e.on('ending', x => seen.push(x));
  e.scheduleEvent('day14_shenyan_close');
  // 链尾靠 then 的定时派发；虚拟时钟要分几拍前进——每一拍推进时新排的定时器
  // 是「当前虚拟时刻 + 延迟」，同一拍里不会立刻到期（flush 只跑已到期的）。
  for(let i = 0; i < 6; i++){ clock.flush(); clock.advance(10000); }
  assert.equal(e.state.ended, true);
  assert.equal(e.state.day14Done, true);
  assert.equal(e.state.afterEnding, false);
  assert.equal(seen.length, 1, '结局屏应只再落一次');
  assert.equal(seen[0].id, 'shenyan_good');
  assert.equal(seen[0].day14, true);
});

test('TC-D14-03 真结局、无路线、已过第 14 天都不给入口', ()=>{
  boot(13, 22, 'shenyan');
  e.state.lastEndingId = 'true_ending';
  e.state.ended = true;
  assert.equal(e.canEnterDay14(), false, '真结局不该再加一天');

  boot(13, 22, 'shenyan');
  e.state.lastEndingId = 'shenyan_good';
  e.state.ended = true;
  e.state.day14Done = true;
  assert.equal(e.canEnterDay14(), false, '已经过一次就不该再来');

  boot(13, 22, null);
  e.state.lastEndingId = 'solo_good';
  e.state.ended = true;
  assert.equal(e.canEnterDay14(), false, '没有路线时没有 day14_solo 的归属');
});

test('TC-D14-04 第 14 天进行中再触发结局会被挡住', ()=>{
  boot(13, 22, 'jiangyu');
  e.state.lastEndingId = 'jiangyu_good';
  e.state.ended = true;
  assert.equal(e.enterDay14(), true);
  assert.equal(e.triggerEnding('jiangyu_bad'), false, '进行中不该被别的结局判定踢回结局屏');
  assert.equal(e.state.ended, false);
  assert.equal(e.state.afterEnding, true);
});

test('TC-D14-05 四线各两段且都汇到共用收尾，选项只写叙述性 flag', ()=>{
  for(const route of ['shenyan','luci','jiangyu','solo']){
    const start = STORY.events[`day14_${route}`];
    const close = STORY.events[`day14_${route}_close`];
    assert.ok(start && close, `${route} 缺第 14 天事件`);
    assert.equal(start.trigger, undefined, `${route} 不该有 trigger（否则会被时间扫描重复命中）`);
    const opts = start.messages[start.messages.length - 1].choice.options;
    assert.equal(opts.length, 2, `${route} 应有 2 个选项`);
    for(const o of opts){
      assert.equal(o.effects.thenEvent, `day14_${route}_close`);
      assert.equal(o.effects.affection, undefined, '第 14 天不改好感');
      const flags = Object.keys(o.effects.flags || {});
      assert.equal(flags.length, 1);
      assert.ok(flags[0].startsWith('day14_'), '只允许写 day14_* 叙述性 flag');
    }
    assert.equal(close.messages[close.messages.length - 1].then, 'day14_finish');
  }
  assert.equal(STORY.events.day14_finish.type, 'after_ending');
});

test('TC-D14-06 day14_* flag 不参与 computeEnding（17 结局分布不动）', ()=>{
  const base = e.defaultState();
  base.route = 'shenyan';
  base.affection = {shenyan: 60, luci: 10, jiangyu: 10, solo: 10};
  base.flags = {shenyan_truth: 1};
  const before = STORY.computeEnding(JSON.parse(JSON.stringify(base)), 'shenyan');
  base.flags.day14_started = 1; base.flags.day14_shenyan_again = 1; base.flags.day14_done = 1;
  const after = STORY.computeEnding(JSON.parse(JSON.stringify(base)), 'shenyan');
  assert.equal(after, before, `day14 flag 改变了结局：${before} → ${after}`);
});

test('TC-D14-07 存档往返：过完的第 14 天留住，进行中的第 14 天读回结局屏', ()=>{
  // 过完：ended + day14Done + lastEndingId 都要留在存档里
  const finished = e._sanitizeLoadedState({...JSON.parse(JSON.stringify(e.state)), ended: true, day14Done: true, afterEnding: false, lastEndingId: 'shenyan_good'});
  assert.equal(finished.ended, true);
  assert.equal(finished.day14Done, true);
  assert.equal(finished.lastEndingId, 'shenyan_good');

  // 进行中：读回来必须回到结局屏，而不是「没结局也没事件」的死局
  const midway = e._sanitizeLoadedState({...JSON.parse(JSON.stringify(e.state)), ended: false, day14Done: false, afterEnding: true, lastEndingId: 'shenyan_good'});
  assert.equal(midway.ended, true, '进行中读档要回到已结局状态');
  assert.equal(midway.afterEnding, false);
  assert.equal(midway.day14Done, false, '可以再点一次再过一天');

  // 伪造的 ending id 要被丢掉
  const forged = e._sanitizeLoadedState({...JSON.parse(JSON.stringify(e.state)), lastEndingId: 'not_an_ending'});
  assert.equal(forged.lastEndingId, null);
});

/* ===== v0.9.22：沈砚 BAD END 的第 14 天（专属开场）===== */
test('TC-D14-08 沈砚 BAD 走专属开场，链尾仍回到同一个结局 id', ()=>{
  boot(13, 22, 'shenyan');
  e.state.lastEndingId = 'shenyan_bad';
  e.state.ended = true;
  assert.equal(e._day14StartEventId(), 'day14_shenyan_bad');
  assert.equal(e.enterDay14(), true);
  assert.ok(e.state.firedEvents['day14_shenyan_bad'], '没派发专属开场');
  assert.ok(!e.state.firedEvents['day14_shenyan'], '不该同时派发通用开场');

  const seen = [];
  e.on('ending', x => seen.push(x));
  e.scheduleEvent('day14_shenyan_bad_close');
  for(let i = 0; i < 6; i++){ clock.flush(); clock.advance(10000); }
  assert.equal(e.state.day14Done, true);
  assert.equal(e.state.ended, true);
  assert.equal(seen.length, 1);
  assert.equal(seen[0].id, 'shenyan_bad', '收尾必须还是原来那个坏结局');
  assert.equal(seen[0].day14, true);
});

test('TC-D14-09 四条线的 BAD 都换专属开场，好 / 普通 / 隐藏结局仍走共用早晨', ()=>{
  const pick = (route, ending) => {
    boot(13, 22, route);
    e.state.lastEndingId = ending;
    e.state.ended = true;
    return e._day14StartEventId();
  };
  // 四条线的 BAD：各走各的专属链
  assert.equal(pick('shenyan', 'shenyan_bad'), 'day14_shenyan_bad');
  assert.equal(pick('luci', 'luci_bad'), 'day14_luci_bad');
  assert.equal(pick('jiangyu', 'jiangyu_bad'), 'day14_jiangyu_bad');
  assert.equal(pick('solo', 'solo_bad'), 'day14_solo_bad');
  // 同一批线的其它结局仍是共用早晨
  for(const id of ['shenyan_good','shenyan_normal','shenyan_hidden']){
    assert.equal(pick('shenyan', id), 'day14_shenyan', id + ' 不该用专属开场');
  }
  for(const id of ['luci_good','luci_normal','luci_hidden']){
    assert.equal(pick('luci', id), 'day14_luci', id + ' 不该用专属开场');
  }
  for(const id of ['jiangyu_good','jiangyu_normal','jiangyu_hidden']){
    assert.equal(pick('jiangyu', id), 'day14_jiangyu', id + ' 不该用专属开场');
  }
  for(const id of ['solo_good','solo_normal','solo_hidden','true_ending']){
    assert.equal(pick('solo', id), 'day14_solo', id + ' 不该用专属开场');
  }
});

test('TC-D14-10 四条 BAD 链的每条分支都能走到 day14_finish，且不写非 day14 flag', ()=>{
  const evt = id => STORY.events[id];
  const edges = id => {
    const x = evt(id);
    assert.ok(x, '缺事件：' + id);
    const out = [];
    if(x.then) out.push(x.then);
    (x.messages || []).forEach(m => {
      if(m.then) out.push(m.then);
      ((m.choice && m.choice.options) || []).forEach(o => {
        const t = o.thenEvent || (o.effects && o.effects.thenEvent);
        if(t) out.push(t);
        Object.keys((o.effects && o.effects.flags) || {}).forEach(f => {
          assert.ok(f.startsWith('day14_'), `${id} 写了非 day14 flag：${f}`);
        });
        assert.equal(o.effects && o.effects.affection, undefined, `${id} 不该改好感`);
      });
    });
    return out;
  };
  for(const [start, label] of [
    ['day14_shenyan_bad', '沈砚'],
    ['day14_luci_bad', '陆辞'],
    ['day14_jiangyu_bad', '江屿'],
    ['day14_solo_bad', '独行线'],
  ]){
    const seen = new Set();
    const stack = [start];
    let ends = 0;
    while(stack.length){
      const id = stack.pop();
      if(seen.has(id)) continue;
      seen.add(id);
      assert.equal(evt(id).trigger, undefined, id + ' 不该有 trigger');
      const next = edges(id);
      if(!next.length){
        assert.equal(evt(id).type, 'after_ending', `${label}的 ${id} 是死路但不是收尾事件`);
        ends++;
        continue;
      }
      next.forEach(n => stack.push(n));
    }
    assert.equal(ends, 1, `${label}应当只有 day14_finish 一个出口`);
    assert.ok(seen.has('day14_finish'), label + ' 没有汇回共用收尾');
    // 8 个专属事件 + 与通用链共用的 day14_finish
    assert.equal(seen.size, 9, `${label} BAD 链应为 9 个节点（8 专属 + 共用收尾），实际 ${seen.size}`);
  }
});
