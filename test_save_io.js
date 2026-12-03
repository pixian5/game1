/* v0.9.49：存档导出/导入单文件（版本号 + 校验和）4 条用例。 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { makeEngine } = require('./test_save_utils.js');

let passed = 0;
async function test(name, fn){
  await fn();
  passed++;
  console.log(`✓ ${name}`);
}

(async()=>{
  await test('正常导出导入：含版本号与校验和，导入后可读', async()=>{
    const { engine } = await makeEngine();
    engine.state.day = 8;
    engine.state.flags.io_marker = 'normal';
    assert.strictEqual(engine.save('slot1', { manual:true }), true);
    const text = engine.exportSave('slot1');
    const parsed = JSON.parse(text);
    assert.strictEqual(parsed.exportVersion, 2);
    assert.strictEqual(parsed.version, 3);
    assert.match(parsed.checksum, /^[0-9a-f]{8}$/);

    const other = await makeEngine();
    const imported = other.engine.importSave(text, 'slot2');
    assert.strictEqual(imported.ok, true);
    assert.strictEqual(other.engine.load('slot2'), true);
    assert.strictEqual(other.engine.state.day, 8);
    assert.strictEqual(other.engine.state.flags.io_marker, 'normal');
  });

  await test('坏 checksum：拒绝写入，目标槽保持空', async()=>{
    const { engine } = await makeEngine();
    engine.state.day = 9;
    engine.save('slot1', { manual:true });
    const parsed = JSON.parse(engine.exportSave('slot1'));
    parsed.save.state.day = 10; // 篡改内容但不改 checksum
    const other = await makeEngine();
    const result = other.engine.importSave(JSON.stringify(parsed), 'slot2');
    assert.strictEqual(result.ok, false);
    assert.strictEqual(result.reason, '存档校验和不匹配');
    assert.strictEqual(other.engine.hasSave('slot2'), false);
  });

  await test('旧版本：v1 无 checksum 的旧导出仍可迁移导入', async()=>{
    const { engine } = await makeEngine();
    const raw = JSON.parse(fs.readFileSync(path.join(__dirname, 'test', 'fixtures', 'saves', 'v0.8.20.json'), 'utf8'));
    const result = engine.importSave(JSON.stringify(raw), 'slot1');
    assert.strictEqual(result.ok, true);
    assert.strictEqual(result.migratedFrom, 1);
    assert.strictEqual(result.migrated, true);
    assert.strictEqual(engine.load('slot1'), true);
    assert.strictEqual(engine.state.day, 5);
  });

  await test('超大文件：超过 MAX_SAVE_BYTES 直接拒绝，不解析不写入', async()=>{
    const { engine } = await makeEngine();
    const result = engine.importSave('x'.repeat(engine.constructor.MAX_SAVE_BYTES + 1), 'slot1');
    assert.strictEqual(result.ok, false);
    assert.strictEqual(result.reason, '存档文件过大');
    assert.strictEqual(engine.hasSave('slot1'), false);
  });

  console.log(`[存档导入导出] ${passed}/4 通过`);
  if(passed !== 4) process.exitCode = 1;
})().catch(err=>{
  console.error('[存档导入导出] 失败：', err && err.stack || err);
  process.exitCode = 1;
});
