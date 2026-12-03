/* v0.9.49：QuotaExceededError 保护 2 条用例：旧档不被破坏、内存进度可导出、释放空间后可继续写。 */
const assert = require('assert');
const { makeEngine } = require('./test_save_utils.js');

let passed = 0;
async function test(name, fn){
  await fn();
  passed++;
  console.log(`✓ ${name}`);
}

(async()=>{
  await test('配额写满：新存档失败有 quota 事件，旧档原样可读，内存进度可导出', async()=>{
    const { engine, storage } = await makeEngine();
    engine.state.day = 3;
    engine.state.flags.quota_old = 1;
    assert.strictEqual(engine.save('slot1', { manual:true }), true);

    let failed = null;
    engine.on('saveFailed', info => { failed = info; });
    storage.quota = true;
    engine.state.day = 9;
    engine.state.flags.quota_new = 1;
    for(let i = 0; i < 120; i++) engine.state['quota_pad_' + i] = 'p'.repeat(1000);
    assert.strictEqual(engine.save('slot1', { note:'quota-new', manual:true }), false);
    assert.strictEqual(engine.lastStorageError, '浏览器存储已满');
    assert.strictEqual(failed.quota, true);
    // 内存进度没有被写档失败清掉，导出当前进度仍能拿到第 9 天。
    assert.strictEqual(engine.state.day, 9);
    const exported = JSON.parse(engine.exportCurrentSave());
    assert.strictEqual(exported.save.state.day, 9);
    assert.strictEqual(exported.save.state.flags.quota_new, 1);

    // 旧档仍在：读回第 3 天，新标记没有落盘。
    engine._savesCache = null;
    assert.strictEqual(engine.load('slot1'), true);
    assert.strictEqual(engine.state.day, 3);
    assert.strictEqual(engine.state.flags.quota_old, 1);
    assert.strictEqual(engine.state.flags.quota_new, undefined);
  });

  await test('配额恢复：释放空间后继续写，最新进度落盘且不产生白屏/坏档', async()=>{
    const { engine, storage } = await makeEngine();
    engine.state.day = 20;
    assert.strictEqual(engine.save('slot1', { manual:true }), true);
    storage.quota = true;
    engine.state.day = 21;
    assert.strictEqual(engine.save('slot1', { note:'blocked', manual:true }), false);
    assert.strictEqual(engine.state.day, 21);

    storage.quota = false;
    assert.strictEqual(engine.save('slot1', { note:'after-free', manual:true }), true);
    engine._savesCache = null;
    assert.strictEqual(engine.load('slot1'), true);
    assert.strictEqual(engine.state.day, 21);
    assert.strictEqual(engine.state.note, undefined); // note 不进入 state，确认没有串档
  });

  console.log(`[存档配额] ${passed}/2 通过`);
  if(passed !== 2) process.exitCode = 1;
})().catch(err=>{
  console.error('[存档配额] 失败：', err && err.stack || err);
  process.exitCode = 1;
});
