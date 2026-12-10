/* v0.9.121：单槽恢复（applyCloudSaveSlot）的行为锁。
 * 背景：冲突页能列出「哪几个槽不一样」之后，玩家常只想救回被覆盖的那一个槽。
 * 这里锁住 4 件事：只动目标槽 / 旧版云端档也要迁移清洗 / 坏输入绝不落盘 / 写失败不改内存旧档。 */
const assert = require('assert');
const { makeEngine, readContainer } = require('./test_save_utils.js');

let passed = 0;
function test(name, fn){
  return Promise.resolve().then(fn).then(()=>{
    passed++;
    console.log(`✓ ${name}`);
  });
}

function makeCloudSave(day, extra = {}){
  return {
    v: 5,
    state: {
      day,
      minute: 540,
      player: { name: '林夏' },
      route: 'luci',
      affection: {},
      mood: 'calm'
    },
    time: '2026-12-10T04:00:00.000Z',
    label: `第${day}天 · 09:00`,
    summary: { day, clock: '09:00', routeLabel: '陆辞' },
    ...extra
  };
}

(async()=>{
  await test('只动目标槽：另外 3 个本地槽内容与时间原样保留', async()=>{
    const { engine } = await makeEngine();
    engine.state.day = 3;
    assert.strictEqual(engine.save('auto', { silent: true }), true);
    assert.strictEqual(engine.save('slot2', { manual: true }), true);
    assert.strictEqual(engine.save('slot3', { manual: true }), true);
    engine.state.day = 4;
    assert.strictEqual(engine.save('slot1', { manual: true }), true);
    const before = engine.getAllSaves();

    const result = engine.applyCloudSaveSlot('slot1', makeCloudSave(9));
    assert.strictEqual(result.ok, true);
    assert.strictEqual(result.slot, 'slot1');

    const after = engine.getAllSaves();
    assert.strictEqual(after.slot1.state.day, 9, '目标槽应换成云端内容');
    assert.strictEqual(after.slot1.summary.clock, '09:00');
    for(const slot of ['auto', 'slot2', 'slot3']){
      assert.strictEqual(JSON.stringify(after[slot]), JSON.stringify(before[slot]), `${slot} 不应被单槽恢复改动`);
    }
  });

  await test('旧版云端档：迁移 + 清洗后再写入，缺字段补默认值', async()=>{
    const { engine } = await makeEngine();
    assert.strictEqual(engine.save('slot2', { manual: true }), true);

    const old = { v: 1, state: { day: 12, minute: 61, route: 'luci', player: { name: '林夏' } }, time: 'not-a-date' };
    const result = engine.applyCloudSaveSlot('slot2', old);
    assert.strictEqual(result.ok, true, '旧版档应能迁移');
    const save = engine.getAllSaves().slot2;
    // minute 61 = 01:01，避免负数/越界时间进档；非 ISO 时间回退成当前时间
    assert.strictEqual(save.summary.clock, '01:01');
    assert.strictEqual(save.state.day, 12);
    assert.ok(save.state.flags && typeof save.state.flags === 'object', '清洗后应有 flags 默认对象');
    assert.ok(Number.isFinite(Date.parse(save.time)), '非法时间应回退成可解析的 ISO 时间');
  });

  await test('坏输入不落盘：无效槽位 / 空档 / 非对象 / 缺 state 一律拒绝', async()=>{
    const { engine, storage } = await makeEngine();
    assert.strictEqual(engine.save('slot1', { manual: true }), true);
    const snapshot = JSON.stringify(readContainer(storage));

    assert.strictEqual(engine.applyCloudSaveSlot('slot9', makeCloudSave(9)).ok, false);
    assert.strictEqual(engine.applyCloudSaveSlot('slot1', null).ok, false);
    assert.strictEqual(engine.applyCloudSaveSlot('slot1', 'text').ok, false);
    assert.strictEqual(engine.applyCloudSaveSlot('slot1', { v: 5 }).ok, false, '缺 state 应拒绝');
    assert.strictEqual(engine.applyCloudSaveSlot('__proto__', makeCloudSave(9)).ok, false);

    assert.strictEqual(JSON.stringify(readContainer(storage)), snapshot, '被拒绝的输入不能改存档容器');
  });

  await test('自动档标记随云端档保留，不把轮转槽误标成手动档', async()=>{
    const { engine } = await makeEngine();
    assert.strictEqual(engine.save('slot1', { manual: true }), true);
    const cloud = makeCloudSave(7, { auto: true, manual: false, ringSlot: 'slot1', autoSeq: 5 });
    assert.strictEqual(engine.applyCloudSaveSlot('slot1', cloud).ok, true);
    const save = engine.getAllSaves().slot1;
    assert.strictEqual(save.auto, true);
    assert.strictEqual(save.manual, false);
    assert.strictEqual(save.autoSeq, 5);
    assert.strictEqual(save.ringSlot, 'slot1');
  });

  await test('写失败返回 ok:false，内存旧档不被覆盖', async()=>{
    const { engine, storage } = await makeEngine();
    engine.state.day = 5;
    assert.strictEqual(engine.save('slot1', { manual: true }), true);
    const before = engine.getAllSaves().slot1.state.day;

    storage.quota = true;
    const result = engine.applyCloudSaveSlot('slot1', makeCloudSave(9));
    assert.strictEqual(result.ok, false);
    assert.ok(typeof result.reason === 'string' && result.reason.length > 0);
    assert.strictEqual(engine.getAllSaves().slot1.state.day, before, '写失败时应回到旧的可用存档');
  });

  console.log(`\n单槽恢复 ${passed} 个用例全部通过`);
})().catch(e=>{
  console.error('单槽恢复用例失败：', e && e.stack || e);
  process.exit(1);
});
