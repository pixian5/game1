/* v0.9.56：结局图鉴元数据、次数与存档迁移 4 条用例 */
const assert = require('assert');
const { makeEngine, readContainer, writeContainer } = require('./test_save_utils');

(async () => {
  let pass = 0, total = 0;
  const check = (name, fn) => {
    total++;
    try { fn(); pass++; console.log('✓', name); }
    catch (e) { console.error('✗', name, '\n ', e.message); process.exitCode = 1; }
  };

  const { engine, storage } = await makeEngine();
  const gallery = engine.getEndingGallery();
  const regular = gallery.filter(e => e.id !== 'true_ending');

  check('初始：16 个常规结局 + 1 个真结局均未解锁，元数据为空', () => {
    assert.equal(regular.length, 16, `常规结局数 ${regular.length}`);
    assert.equal(gallery.length, 17, `图鉴总数 ${gallery.length}`);
    assert.ok(gallery.every(e => !e.seen), '初始不应有已解锁结局');
    assert.ok(gallery.every(e => e.unlockedAt === null && e.routeId === null), '初始元数据应为空');
  });

  check('解锁：写入 ISO 时间与路线 id，重复记录不覆盖首次时间', () => {
    engine.state.route = 'shenyan';
    engine.recordEndingGallery('shenyan_good');
    const first = engine.getEndingGallery().find(e => e.id === 'shenyan_good');
    assert.ok(first.seen, '应标记已解锁');
    assert.ok(first.unlockedAt && Number.isFinite(Date.parse(first.unlockedAt)), '解锁时间应为合法 ISO');
    assert.equal(first.routeId, 'shenyan');
    assert.equal(first.count, 1, '首次解锁次数应为 1');
    const originalAt = first.unlockedAt;
    engine.state.route = 'luci';
    engine.recordEndingGallery('shenyan_good');
    const again = engine.getEndingGallery().find(e => e.id === 'shenyan_good');
    assert.equal(again.unlockedAt, originalAt, '重复记录不应覆盖首次时间');
    assert.equal(again.routeId, 'shenyan', '重复记录不应覆盖首次路线');
    assert.equal(again.count, 2, '重复落屏应累加次数');
  });

  check('存档迁移：三槽都保留元数据；旧档只有 endingGallerySeen 时保留解锁，不伪造元数据', () => {
    // 先证明元数据确实进了三个槽位，而不是只在内存里。
    for(const slot of ['slot1','slot2','slot3']){
      engine.save(slot, {manual:true});
      const box = readContainer(storage);
      const meta = box[slot]?.state?.endingGalleryMeta?.shenyan_good;
      assert.ok(meta && meta.unlockedAt && meta.routeId === 'shenyan', `${slot} 应保存图鉴元数据`);
      assert.equal(box[slot]?.state?.endingGalleryCounts?.shenyan_good, 2, `${slot} 应保存结局次数`);
    }
    const box = readContainer(storage);
    box.slot1.v = 2;
    box.slot1.state.endingGalleryMeta = {};
    box.slot1.state.endingGalleryCounts = {};
    writeContainer(storage, box);
    engine._savesCache = null; // 模拟刷新后从 localStorage 重新读，而不是复用内存缓存
    const ok = engine.load('slot1');
    assert.ok(ok, '旧档应能读入');
    const item = engine.getEndingGallery().find(e => e.id === 'shenyan_good');
    assert.ok(item.seen, '迁移后图鉴解锁状态应保留');
    assert.equal(item.unlockedAt, null, '旧档无元数据时不应编造时间');
    assert.equal(item.count, 1, '旧档无 counts 时应按 1 次兼容显示');
  });

  check('空档：读取空槽位返回 false，图鉴状态不变', () => {
    // 上面的三槽写入会占满 slot2；这里显式删掉它，模拟真正的空槽。
    const emptyBox = readContainer(storage);
    delete emptyBox.slot2;
    writeContainer(storage, emptyBox);
    engine._savesCache = null;
    const before = engine.getEndingGallery().filter(e => e.seen).length;
    const ok = engine.load('slot2');
    assert.equal(ok, false, '空槽位应返回 false');
    const after = engine.getEndingGallery().filter(e => e.seen).length;
    assert.equal(after, before, '空档读取不应改变图鉴');
  });

  console.log(`\n[结局图鉴] ${pass}/${total} 通过`);
  if (pass !== total) process.exit(1);
})().catch(e => { console.error(e); process.exit(1); });
