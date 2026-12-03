/* v0.9.49：自动存档三槽位轮转、坏档隔离、回滚、空槽、版本迁移、断电中断 6 条用例。 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { makeEngine, readContainer, writeContainer } = require('./test_save_utils.js');

let passed = 0;
function test(name, fn){
  return Promise.resolve().then(fn).then(()=>{
    passed++;
    console.log(`✓ ${name}`);
  });
}

(async()=>{
  await test('三槽轮转：slot1→slot2→slot3→slot1，保留最近 3 份', async()=>{
    const { engine } = await makeEngine();
    for(let day = 1; day <= 4; day++){
      engine.state.day = day;
      assert.strictEqual(engine.autoSave(true), true, `第 ${day} 次自动存档应成功`);
    }
    const saves = engine.getAllSaves();
    assert.strictEqual(saves.slot1.autoSeq, 4);
    assert.strictEqual(saves.slot2.autoSeq, 2);
    assert.strictEqual(saves.slot3.autoSeq, 3);
    assert.strictEqual(saves.auto.autoSeq, 4);
    assert.strictEqual(saves.slot1.ringSlot, 'slot1');
    assert.strictEqual(saves.slot1.state.day, 4);
    assert.strictEqual(saves.slot2.state.day, 2);
    assert.strictEqual(saves.slot3.state.day, 3);
    assert.strictEqual(Object.keys(saves).filter(k => k !== 'auto').length, 3);
  });

  await test('坏档隔离：坏槽位移入 corrupted/，好档不被覆盖', async()=>{
    const { engine, storage } = await makeEngine();
    engine.state.day = 11;
    engine.state.flags.keep_me = 'good-slot1';
    assert.strictEqual(engine.save('slot1', {manual:true}), true);
    engine.state.day = 12;
    engine.state.flags.keep_me = 'good-slot2';
    assert.strictEqual(engine.save('slot2', {manual:true}), true);
    const raw = readContainer(storage);
    raw.slot3 = { v: 3, slot: 'slot3', state: 'not-an-object' };
    writeContainer(storage, raw);
    engine._savesCache = null;

    const saves = engine.getAllSaves();
    assert.strictEqual(saves.slot1.state.day, 11);
    assert.strictEqual(saves.slot2.state.day, 12);
    assert.strictEqual(saves.slot3, undefined);
    assert.ok(engine.listCorruptedSaves().some(key => key.includes('/slot3/')));
    // 隔离后重写主文件，坏槽位不再每轮刷新都触发提示；好档仍在。
    const rewritten = readContainer(storage);
    assert.strictEqual(rewritten.slot1.state.day, 11);
    assert.strictEqual(rewritten.slot2.state.day, 12);
    assert.strictEqual(rewritten.slot3, undefined);
  });

  await test('读档回滚：目标槽损坏时读取上一档并标记 rolledBack', async()=>{
    const { engine, storage } = await makeEngine();
    engine.state.day = 1;
    engine.save('slot1', {manual:true});
    engine.state.day = 2;
    engine.save('slot2', {manual:true});
    const raw = readContainer(storage);
    raw.slot3 = { v: 3, slot: 'slot3', state: { day: 'bad' } };
    writeContainer(storage, raw);
    engine._savesCache = null;
    engine.getAllSaves();
    engine.state.day = 99;

    assert.strictEqual(engine.load('slot3'), true);
    assert.strictEqual(engine.state.day, 2);
    assert.strictEqual(engine.lastLoadInfo.requestedSlot, 'slot3');
    assert.strictEqual(engine.lastLoadInfo.loadedSlot, 'slot2');
    assert.strictEqual(engine.lastLoadInfo.rolledBack, true);
  });

  await test('空槽：读取空槽返回 false，不抛错、不产生假存档', async()=>{
    const { engine } = await makeEngine();
    assert.strictEqual(engine.load('slot2'), false);
    assert.strictEqual(engine.hasSave('slot2'), false);
    const slots = engine.listSaveSlots();
    assert.strictEqual(slots.length, 4);
    assert.ok(slots.every(slot => slot.empty));
  });

  await test('版本迁移：v1 旧档导入后迁移并可读', async()=>{
    const { engine } = await makeEngine();
    const raw = JSON.parse(fs.readFileSync(path.join(__dirname, 'test', 'fixtures', 'saves', 'v0.8.20.json'), 'utf8'));
    const result = engine.importSave(JSON.stringify(raw), 'slot1');
    assert.strictEqual(result.ok, true);
    assert.strictEqual(result.migratedFrom, 1);
    assert.strictEqual(result.migrated, true);
    assert.strictEqual(engine.load('slot1'), true);
    assert.strictEqual(engine.state.day, 5);
  });

  await test('断电中断：主文件截断时从上一份备份恢复，好档仍在', async()=>{
    const { engine, storage } = await makeEngine();
    engine.state.day = 21;
    engine.state.flags.power_loss_marker = 'slot1-good';
    engine.save('slot1', {manual:true});
    engine.state.day = 22;
    engine.save('slot2', {manual:true});
    const backupBefore = storage.getItem('neon_phone_saves_backup');
    assert.ok(backupBefore && backupBefore.length > 0);

    // 模拟写主键过程中断电：主键只剩前半截，备份还是完整的一份。
    storage.setItem('neon_phone_saves', '{"slot1":{"v":3,');
    engine._savesCache = null;
    const saves = engine.getAllSaves();
    assert.strictEqual(saves.slot1.state.day, 21);
    assert.strictEqual(saves.slot2.state.day, 22);
    assert.strictEqual(engine.saveRecovery.kind, 'backup');
    assert.ok(engine.listCorruptedSaves().some(key => key.includes('/raw/main/')));
    assert.strictEqual(engine.load('slot1'), true);
    assert.strictEqual(engine.state.flags.power_loss_marker, 'slot1-good');
    assert.strictEqual(engine.state.day, 21);
  });

  console.log(`[存档可靠性] ${passed}/6 通过`);
  if(passed !== 6) process.exitCode = 1;
})().catch(err=>{
  console.error('[存档可靠性] 失败：', err && err.stack || err);
  process.exitCode = 1;
});
