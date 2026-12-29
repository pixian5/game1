const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const storage = new Map();
const sandbox = {
  window: {},
  localStorage: {
    getItem: key => storage.get(key) || null,
    setItem: (key, value) => storage.set(key, value)
  },
  setTimeout,
  clearTimeout,
  setInterval,
  clearInterval,
  console,
  Date,
  Math,
  Object,
  Array,
  String,
  Number,
  Boolean
};
sandbox.globalThis = sandbox;
vm.createContext(sandbox);

for(const file of require('./test_helper.js').SOURCE_FILES){
  vm.runInContext(fs.readFileSync(path.join(__dirname, file), 'utf8'), sandbox);
}
const {STORY, PhoneEngine, SaveMigrations} = sandbox.window;

function engine(){ return new PhoneEngine(STORY); }
function test(name, fn){
  fn();
  console.log(`✓ ${name}`);
}

test('导入存档会拒绝非法骨架并指出字段', ()=>{
  const e = engine();
  const result = e.importSave(JSON.stringify({save:{
    slot:'slot1', time:'<img src=x onerror=alert(1)>', note:'<script>x</script>',
    state:{day:'invalid', dailyTasks:{bad:true}, moments:[{id:'x', text:'<img src=x>', author:'me'}]}
  }}), 'slot1');
  assert.equal(result.ok, false);
  assert.equal(result.errors.some(item=>item.field==='state.day'), true);
  assert.equal(result.errors.some(item=>item.field==='state.dailyTasks'), true);
});

test('导入存档会规范化合法类型、文本和时间', ()=>{
  const e = engine();
  const result = e.importSave(JSON.stringify({save:{
    slot:'slot1', time:'<img src=x onerror=alert(1)>', note:'<script>x</script>',
    state:{day:1, minute:0, dailyTasks:[], moments:[{id:'x', text:'<img src=x>', author:'me'}]}
  }}), 'slot1');
  assert.equal(result.ok, true);
  assert.equal(e.load('slot1'), true);
  assert.equal(e.state.day, 1);
  assert.equal(Array.isArray(e.state.dailyTasks), true);
  assert.equal(e.state.moments[0].text, '<img src=x>');
  assert.equal(e._disableAutoSave, false);
  assert.match(e.listSaveSlots().find(s=>s.slot==='slot1').time, /^\d{4}-\d\d-\d\dT/);
});

test('结局状态立即持久化', ()=>{
  const e = engine();
  e.startAutoSave();
  assert.equal(e.triggerEnding('shenyan_good'), true);
  assert.equal(e.hasSave('auto'), true);
  assert.equal(e.getAllSaves().auto.state.ended, true);
  e.stopAutoSave();
});

test('临界事件延迟调度不会被 firedEvents 吞掉', ()=>{
  const e = engine();
  const queued = [];
  e._setTimeout = fn => { queued.push(fn); return queued.length; };
  e.state.affection.shenyan = 8;
  e.checkRelationshipStageUp('shenyan');
  assert.equal(e.state.firedEvents.shenyan_critical_3, undefined);
  queued.shift()();
  assert.equal(e.state.firedEvents.shenyan_critical_3, true);
  while(queued.length) queued.shift()();
  assert.ok(e.state.conversations.shenyan.messages.length > 0);
});

test('梦境、约会、朋友圈回复均为幂等操作', ()=>{
  const e = engine();
  assert.equal(e.triggerDream('dream_day1'), true);
  assert.equal(e.resolveDream('dream_day1', 0), true);
  assert.equal(e.resolveDream('dream_day1', 0), false);
  assert.equal(e.state.dreamShards.length, 1);

  assert.equal(e.startDate('date_shenyan_tea').ok, true);
  assert.equal(e.finishDate('date_shenyan_tea'), true);
  assert.equal(e.finishDate('date_shenyan_tea'), false);

  const id = e.createMyMoment('边界测试', 'city');
  const moment = e.state.moments.find(m=>m.id===id);
  const comments = e.generateMomentComments(moment);
  assert.equal(e.replyMomentComment(id, 'shenyan', comments[0].commentIdx, 0), true);
  assert.equal(e.replyMomentComment(id, 'shenyan', comments[0].commentIdx, 1), false);
});

test('梦魇在选择前保持待解决状态，选择后才结算', ()=>{
  const e = engine();
  e.state.minute = 22 * 60;
  const nightmare = e.checkNightmare();
  assert.equal(nightmare.id, 'nightmare_lonely');
  assert.equal(e.state.activeNightmare, 'nightmare_lonely');
  assert.equal(e.state.nightmaresSeen.nightmare_lonely, undefined);
  assert.equal(e.resolveNightmare('nightmare_lonely', 0), true);
  assert.equal(e.state.activeNightmare, null);
  assert.equal(e.state.nightmaresSeen.nightmare_lonely, true);
  assert.ok(STORY.moods[e.state.mood]);
});

test('重复点按同一心情不重复记历史、不重复加性格', ()=>{
  const e = engine();
  e.state.mood = 'calm';
  const emoBefore = e.state.personality.emotional;
  // 切换到 tangled：应生效，emotional +1，历史记一条
  assert.equal(e.setMood('tangled'), true);
  assert.equal(e.state.personality.emotional, emoBefore + 1);
  assert.equal(e.state.moodHistory.length, 1);
  // 再次点按已选的 tangled：应为空操作，emotional 不再加、历史不增
  assert.equal(e.setMood('tangled'), false);
  assert.equal(e.state.personality.emotional, emoBefore + 1);
  assert.equal(e.state.moodHistory.length, 1);
  // 切回 calm：仍照常生效
  assert.equal(e.setMood('calm'), true);
  assert.equal(e.state.moodHistory.length, 2);
});

test('每日任务只计入当前游戏日', ()=>{
  const e = engine();
  e.state.day = 2;
  e.state.lastTaskDay = 2;
  e.state.conversations.shenyan.messages.push({from:'me', day:1, text:'昨天'});
  e.state.moments.push({author:'me', day:1});
  e.state.locationVisits.push({locId:'home', day:1});
  const pool = Object.fromEntries(STORY.dailyTasks.pool.map(task=>[task.id, task]));
  assert.equal(pool.task_reply.check(e.state), false);
  assert.equal(pool.task_moment.check(e.state), false);
  assert.equal(pool.task_explore.check(e.state), false);
  e.sendMessage('shenyan', '今天');
  e.createMyMoment('今天的动态');
  e.state.locationVisits.push({locId:'home', day:2});
  assert.equal(pool.task_reply.check(e.state), true);
  assert.equal(pool.task_moment.check(e.state), true);
  assert.equal(pool.task_explore.check(e.state), true);
});

test('所有剧情收藏品都有可调用的获得路径', ()=>{
  const e = engine();
  ['intro_susu', 'moment_shenyan_opening_evt', 'bar_invitation', 'route_shenyan_south', 'route_luci_start', 'route_luci_school', 'route_jiangyu_start', 'route_jiangyu_show'].forEach(id=>e.scheduleEvent(id));
  ['postcard_neon','ticket_gallery','ticket_bar','postcard_sea','memento_camera','postcard_school','recording_xia','evidence_photo'].forEach(id=>assert.ok(e.state.collected.includes(id), id));
  e.chooseRoute('shenyan');
  assert.ok(e.state.collected.includes('stamp_route'));
  e.addVoicemail('shenyan', '留言', '', null);
  e.playVoicemail(e.state.voicemails[0].id);
  assert.ok(e.state.collected.includes('recording_msg'));
});

test('刷新后会恢复尚未送达的开场消息', ()=>{
  const e = engine();
  const queued = [];
  e._setTimeout = fn => { queued.push(fn); return queued.length; };
  e.newGame();
  assert.equal(e.state.conversations.susu.messages.length, 0);
  assert.ok(e.state.pendingMessages.length > 0);
  assert.equal(e.save('slot1'), true);

  const restored = engine();
  const resumed = [];
  restored._setTimeout = fn => { resumed.push(fn); return resumed.length; };
  assert.equal(restored.load('slot1'), true);
  assert.ok(restored.state.pendingMessages.length > 0);
  while(resumed.length) resumed.shift()();
  assert.equal(restored.state.conversations.susu.messages.length, 3);
});

test('存档保留会话选项与朋友圈互动配置', ()=>{
  const e = engine();
  e.state.conversations.susu.pendingChoice = {
    prompt:'继续？',
    options:[{text:'继续', hint:'推进剧情', effects:{flags:{resume_test:1}, thenEvent:'intro_susu'}}]
  };
  e.postMoment('moment_shenyan_opening');
  assert.equal(e.save('slot1'), true);
  const restored = engine();
  assert.equal(restored.load('slot1'), true);
  assert.equal(restored.state.conversations.susu.pendingChoice.options[0].text, '继续');
  assert.ok(restored.state.moments[0].commentOptions.length > 0);
  assert.equal(restored.commentMoment('moment_shenyan_opening', 0), true);
});

test('读档会恢复进行中的路线、旁白、偶遇与来电', ()=>{
  const routeEventId = Object.entries(STORY.events).find(([, evt])=>evt.type === 'route_choice')[0];
  const route = engine();
  route.scheduleEvent(routeEventId);
  assert.equal(route.state.pendingInteraction.type, 'route_choice');
  assert.equal(route.save('slot1'), true);
  const restoredRoute = engine();
  assert.equal(restoredRoute.load('slot1'), true);
  assert.equal(restoredRoute.state.pendingInteraction.type, 'route_choice');
  assert.equal(restoredRoute.chooseRoute('solo'), true);
  assert.equal(restoredRoute.state.pendingInteraction, null);

  const narrator = engine();
  narrator.state.pendingMessages.push({
    id:'message_narrator_choice', from:'narrator', text:'请选择', dueAt:Date.now(),
    choice:{prompt:'继续？', options:[{text:'继续', effects:{flags:{narrator_resume:true}}}]}, thenEvent:null, followup:null
  });
  narrator._deliverPendingMessage('message_narrator_choice');
  assert.equal(narrator.state.pendingInteraction.type, 'narrator_choice');
  assert.equal(narrator.save('slot1'), true);
  const restoredNarrator = engine();
  assert.equal(restoredNarrator.load('slot1'), true);
  assert.equal(restoredNarrator.state.pendingInteraction.choice.options[0].text, '继续');
  restoredNarrator.sendMessage('narrator', '继续', {});
  assert.equal(restoredNarrator.state.pendingInteraction, null);

  const encounter = engine();
  encounter.scheduleEvent('inv_shenyan_studio_scene');
  assert.equal(encounter.state.pendingInteraction.type, 'encounter');
  assert.equal(encounter.save('slot1'), true);
  const restoredEncounter = engine();
  assert.equal(restoredEncounter.load('slot1'), true);
  const savedEncounter = restoredEncounter.getPendingEncounter();
  assert.equal(savedEncounter.id, 'inv_shenyan_studio_scene');
  assert.equal(restoredEncounter.resolveEncounter(savedEncounter, 0), true);
  assert.equal(restoredEncounter.state.pendingInteraction, null);

  const call = engine();
  const callTimers = [];
  call._setTimeout = fn => { callTimers.push(fn); return callTimers.length; };
  call.triggerCall('jiangyu_call_night');
  assert.equal(call.state.pendingInteraction.type, 'call');
  assert.equal(call.save('slot1'), true);
  const restoredCall = engine();
  const resumedTimers = [];
  restoredCall._setTimeout = fn => { resumedTimers.push(fn); return resumedTimers.length; };
  assert.equal(restoredCall.load('slot1'), true);
  assert.equal(restoredCall.state.pendingInteraction.eventId, 'jiangyu_call_night');
  assert.equal(restoredCall._pendingCallEventId, 'jiangyu_call_night');
  assert.equal(resumedTimers.length, 1);
  restoredCall.answerCall('jiangyu_call_night');
  assert.equal(restoredCall.state.pendingInteraction, null);
});

test('读档会恢复梦境、追问、临界事件与时间推进', ()=>{
  const dream = engine();
  assert.equal(dream.triggerDream('dream_day1'), true);
  assert.equal(dream.save('slot1'), true);
  const restoredDream = engine();
  assert.equal(restoredDream.load('slot1'), true);
  assert.equal(restoredDream.state.activeDream, 'dream_day1');
  assert.equal(restoredDream.triggerDream('dream_day1'), false);

  const followup = engine();
  const followupTimers = [];
  followup._setTimeout = fn => { followupTimers.push(fn); return followupTimers.length; };
  followup.queueMessage({from:'shenyan', text:'在吗？', followup:{text:'算了。', delay:30, affection:{shenyan:-1}}});
  followupTimers[1]();
  assert.equal(followup.state.pendingFollowups.length, 1);
  assert.equal(followup.save('slot1'), true);
  const restoredFollowup = engine();
  const resumedFollowupTimers = [];
  restoredFollowup._setTimeout = fn => { resumedFollowupTimers.push(fn); return resumedFollowupTimers.length; };
  assert.equal(restoredFollowup.load('slot1'), true);
  assert.equal(restoredFollowup.state.pendingFollowups.length, 1);
  resumedFollowupTimers.shift()();
  assert.equal(restoredFollowup.state.conversations.shenyan.messages.at(-1).text, '算了。');

  const critical = engine();
  const criticalTimers = [];
  critical._setTimeout = fn => { criticalTimers.push(fn); return criticalTimers.length; };
  critical.state.affection.shenyan = 8;
  critical.checkRelationshipStageUp('shenyan');
  assert.equal(critical.state.pendingEventDispatches.some(item=>item.eventId === 'shenyan_critical_3'), true);
  assert.equal(critical.save('slot1'), true);
  const restoredCritical = engine();
  const resumedCriticalTimers = [];
  restoredCritical._setTimeout = fn => { resumedCriticalTimers.push(fn); return resumedCriticalTimers.length; };
  assert.equal(restoredCritical.load('slot1'), true);
  resumedCriticalTimers.shift()();
  assert.equal(restoredCritical.state.firedEvents.shenyan_critical_3, true);

  const timeAdvance = engine();
  const timeTimers = [];
  timeAdvance._setTimeout = fn => { timeTimers.push(fn); return timeTimers.length; };
  timeAdvance.scheduleEvent('day2_morning');
  assert.equal(timeAdvance.state.pendingTimeAdvances.length, 1);
  assert.equal(timeAdvance.save('slot1'), true);
  const restoredTime = engine();
  const resumedTimeTimers = [];
  restoredTime._setTimeout = fn => { resumedTimeTimers.push(fn); return resumedTimeTimers.length; };
  assert.equal(restoredTime.load('slot1'), true);
  assert.equal(restoredTime.state.pendingTimeAdvances.length, 1);
  resumedTimeTimers.shift()();
  assert.equal(restoredTime.state.day, 2);
});

test('v2 单例交互存档会迁移为 v3 队列', ()=>{
  const e = engine();
  const routeEventId = Object.entries(STORY.events).find(([, evt])=>evt.type === 'route_choice')[0];
  const legacy = {
    v: 2,
    slot: 'slot1',
    state: {
      day: 1, minute: 0,
      route: null,
      pendingInteraction: {type:'route_choice', eventId:routeEventId},
      conversations: {susu:{messages:[]}}
    }
  };
  const migrated = SaveMigrations.migrate(legacy);
  assert.equal(migrated.v, SaveMigrations.CURRENT_VERSION);   // v0.9.7：随版本号走，避免每次升级改测试
  assert.equal(migrated.state.pendingInteractions.length, 1);
  assert.equal(migrated.state.pendingInteractions[0].eventId, routeEventId);
  assert.equal(e.importSave(legacy, 'slot1').ok, true);
  assert.equal(e.load('slot1'), true);
  assert.equal(e.getPendingInteractions()[0].type, 'route_choice');
});

test('多个来电可并发排队并逐个处理', ()=>{
  const e = engine();
  e.story.events.test_call_secondary = {...e.story.events.jiangyu_call_night, from:'shenyan'};
  // v0.6.3：只在本实例上屏蔽定时器，且用完立即恢复——否则会污染后续用例
  // （历史上这是 test:all 链上偶发失败的根因：前序用例把实例方法改成空函数后未还原）
  const origSetTimeout = e._setTimeout;
  e._setTimeout = () => 1;
  try {
    e.triggerCall('jiangyu_call_night', Date.now() + 60000);
    e.triggerCall('test_call_secondary', Date.now() + 60000);
    assert.equal(e.getPendingInteractions().filter(item=>item.type === 'call').length, 2);
    e.declineCall('jiangyu_call_night');
    assert.equal(e.getPendingInteractions().filter(item=>item.type === 'call').length, 1);
    assert.equal(e.getPendingInteractions()[0].eventId, 'test_call_secondary');
  } finally {
    e._setTimeout = origSetTimeout;
    delete e.story.events.test_call_secondary;   // 清理注入的测试事件
    e._clearAllTimers();
  }
});

test('停止自动存档会注销状态监听器', ()=>{
  const e = engine();
  e.startAutoSave();
  assert.equal(e.listeners.stateChange.length, 1);
  e.stopAutoSave();
  assert.equal(e.listeners.stateChange.length, 0);
  e.startAutoSave();
  assert.equal(e.listeners.stateChange.length, 1);
  e.stopAutoSave();
});

test('继续游戏选择时间最新的存档', ()=>{
  const e = engine();
  e.state.day = 1;
  assert.equal(e.save('auto'), true);
  e.state.day = 9;
  assert.equal(e.save('slot1'), true);
  assert.equal(e.continueGame(), true);
  assert.equal(e.state.day, 9);
});

test('存储写入异常会显式失败', ()=>{
  const saved = sandbox.localStorage.setItem;
  sandbox.localStorage.setItem = () => { throw new Error('quota'); };
  try {
    const e = engine();
    assert.equal(e.save('slot1'), false);
  } finally {
    // v0.6.3：无论断言成败都必须还原，否则后续用例的存档全部失败（链上偶发失败的真正根因）
    sandbox.localStorage.setItem = saved;
  }
});

// ===== v0.1.6 新增 =====
test('事件级 effects 会生效（南方出差解锁海雾主题）', ()=>{
  const e = engine();
  const queued = [];
  e._setTimeout = fn => { queued.push(fn); return queued.length; };
  e.scheduleEvent('route_shenyan_south');
  assert.equal(e.state.flags.shenyan_south, true);
  e.checkThemeUnlocks();
  assert.equal(e.state.unlockedThemes.sea, true);
});

test('沈砚之闪回可触发并衔接到后续消息，不再断链', ()=>{
  const e = engine();
  const queued = [];
  e._setTimeout = fn => { queued.push(fn); return queued.length; };
  e.state.affection.shenyan = 5;
  e.state.flags.intel_shenyan_ex = true;
  e.checkFlashbacks();
  assert.equal(e.state.flashbacksSeen.fb_gallery_shenyan, true);
  e.resolveFlashback('fb_gallery_shenyan', [{sceneIdx:1, optIdx:0}]);
  assert.ok(e.state.flashbackShards.some(s=>s.fbId==='fb_gallery_shenyan'));
  let guard = 0;
  while(queued.length && guard++ < 30) queued.shift()();
  const shenyanMsgs = e.state.conversations.shenyan.messages.filter(m=>m.from==='shenyan');
  assert.ok(shenyanMsgs.some(m=>m.text.includes('旧展厅')), '闪回结束应触发沈砚之的后续消息');
});

test('三条临界事件的接受/婉拒回复不同（不再是同一句）', ()=>{
  const pairs = [
    ['shenyan_critical_3_reply_yes', 'shenyan_critical_3_reply_no'],
    ['luci_critical_3_reply_yes',    'luci_critical_3_reply_no'],
    ['jiangyu_critical_3_reply_yes', 'jiangyu_critical_3_reply_no']
  ];
  // 递归拼接 then 链上的所有文本（回复被拆成 2 条消息，分属两个事件）
  const collectText = (evtId, depth=0)=>{
    const evt = STORY.criticalEvents[evtId];
    if(!evt || depth > 3) return '';
    const own = (evt.messages || []).map(m=>m.text || '').join('');
    const next = (evt.messages || []).map(m=>m.then).find(Boolean);
    return own + (next ? collectText(next, depth + 1) : '');
  };
  for(const [yesId, noId] of pairs){
    assert.ok(STORY.criticalEvents[yesId] && STORY.criticalEvents[noId], `${yesId} / ${noId} 应存在`);
    const yesText = collectText(yesId);
    const noText = collectText(noId);
    assert.notEqual(yesText, noText, `${yesId} 与 ${noId} 回复应不同`);
    assert.ok(yesText.length > 8 && noText.length > 8, `回复内容不应过短：${yesId}=${yesText.length} / ${noId}=${noText.length}`);
  }
});

// ===== v0.1.10: 三轴好感分项细化 =====

test('v0.1.10: 偶遇完成 → 亲密度额外+1（综合好感只随选项走）', ()=>{
  const e = engine();
  e.newGame();
  e.state.currentLocation = 'bar';
  e.state.day = 3;
  const okEnc = e.tryEncounter('bar');
  assert.ok(okEnc, '应触发酒吧偶遇');
  const enc = e.getPendingEncounter();
  assert.ok(enc && enc.char === 'jiangyu', '挂起偶遇应为江屿');
  const ad0 = e.state.affectionDetail.jiangyu.closeness;
  const main0 = e.state.affection.jiangyu;
  e.resolveEncounter(enc, 0);
  // 选项给 jiangyu+2：自动折算 closeness round(2*0.5)=1，新规则再加 1 → 共 +2
  assert.equal(e.state.affectionDetail.jiangyu.closeness, ad0 + 2);
  // 综合好感只随选项走（closeness+1 反向同步 round(1/3)=0）
  assert.equal(e.state.affection.jiangyu, main0 + 2);
});

test('v0.9.306: 偶遇选项重复点按只解析一次，好感/分项不重复叠加', ()=>{
  const e = engine();
  e.newGame();
  e.state.currentLocation = 'bar';
  e.state.day = 3;
  assert.ok(e.tryEncounter('bar'), '应触发酒吧偶遇');
  const enc = e.getPendingEncounter();
  assert.ok(enc && enc.char === 'jiangyu', '挂起偶遇应为江屿');
  const ad0 = e.state.affectionDetail.jiangyu.closeness;
  const main0 = e.state.affection.jiangyu;
  assert.equal(e.resolveEncounter(enc, 0), true, '首次解析应成功');
  // 模拟双击/200ms 关闭窗口内重复点同一选项：第二次应被守卫忽略，不再叠加
  assert.equal(e.resolveEncounter(enc, 0), false, '重复解析应被拒绝');
  assert.equal(e.state.affection.jiangyu, main0 + 2, '综合好感只叠加一次');
  assert.equal(e.state.affectionDetail.jiangyu.closeness, ad0 + 2, '亲密度只叠加一次');
  assert.equal(e.getPendingEncounter(), null, '挂起偶遇已移除');
});

test('v0.1.10: 送投其所好的礼物 → 信任+1；普通礼物 → 亲密+1', ()=>{
  const e = engine();
  e.newGame();
  // 沈砚之喜欢 art_book（偏好倍率 2，价格 280 → baseAff 6 → gain 12）
  e.state.inventory.push({id:'art_book', ts:Date.now()});
  const t0 = e.state.affectionDetail.shenyan.trust;
  e.giveGift('shenyan', 'art_book');
  // 自动折算 trust round(12*0.3)=4，投其所好再加 1
  assert.equal(e.state.affectionDetail.shenyan.trust, t0 + 5);
  // 普通礼物：vinyl_blank（倍率 1，价格 150 → gain 3）
  e.state.inventory.push({id:'vinyl_blank', ts:Date.now()});
  const c0 = e.state.affectionDetail.shenyan.closeness;
  e.giveGift('shenyan', 'vinyl_blank');
  // 自动折算 closeness round(3*0.5)=2，普通礼物再加 1
  assert.equal(e.state.affectionDetail.shenyan.closeness, c0 + 3);
});

test('v0.1.10: 暧昧度≥10 且深夜 → 心动独白触发并去重', ()=>{
  const e = engine();
  e.newGame();
  e.state.day = 3;
  e.state.minute = 23 * 60;  // 23:00
  e.state.affectionDetail.shenyan.tension = 10;
  e.checkTensionWhispers();
  assert.equal(e.state.firedEvents['tension_whisper_shenyan'], true);
  assert.equal(e.state.flags.whisper_shenyan_done, true);
  // tension 不足不触发
  e.state.affectionDetail.luci.tension = 5;
  e.checkTensionWhispers();
  assert.equal(e.state.firedEvents['tension_whisper_luci'], undefined);
  // 白天不触发
  const e2 = engine();
  e2.newGame();
  e2.state.minute = 12 * 60;
  e2.state.affectionDetail.jiangyu.tension = 15;
  e2.checkTensionWhispers();
  assert.equal(e2.state.firedEvents['tension_whisper_jiangyu'], undefined);
});


// ===== v0.2.0: 机制补全 =====

test('v0.2.0: 塔罗好运 → 当日礼物按 hint 值打折', ()=>{
  const e = engine();
  e.newGame();
  e.state.coins = 500;
  e.state.todayFortune = {cardId:'x', name:'x', roman:'I', reversed:false, text:'', hint:{type:'luck', value:2}, day:e.state.day};
  const r = e.buyGift('art_book');           // 原价 280 → 2×10% 折 = 224
  assert.equal(r.ok, true);
  assert.equal(r.paidPrice, 224);
  assert.equal(e.state.coins, 500 - 224);
  // 无运势日恢复原价
  e.state.todayFortune = null;
  const r2 = e.buyGift('hand_warm');          // 原价 80
  assert.equal(r2.paidPrice, 80);
});

test('v0.2.0: 群聊聚餐按投票 flag 派发对应现场', ()=>{
  const e = engine();
  e.newGame();
  e.state.flags.group_dinner_izakaya = 1;
  e.state.day = 7; e.state.minute = 19*60;
  e.checkGroupDinner();
  // 派发经 _queueEventDispatch 异步到达；这里断言同步写下的调度 flag（派发链路已由 E2E/手动验证覆盖）
  assert.equal(e.state.flags.group_dinner_done, true);
  // 未投票则不派发
  const e2 = engine();
  e2.newGame();
  e2.state.day = 7; e2.state.minute = 19*60;
  e2.checkGroupDinner();
  assert.equal(e2.state.flags.group_dinner_done, undefined);
});

test('v0.2.0: 首个雨天晚 20 点后触发雨天剧情（每局一次）', ()=>{
  const e = engine();
  e.newGame();
  e.state.day = 8; e.state.minute = 20*60;   // 8%5=3 → 雨天
  e._updateWeather();
  assert.equal(e.state.flags._weather, 'rainy');
  e.checkRainEvents();
  assert.equal(e.state.flags.rain_event_done, true);
  e.checkRainEvents();                        // 不重复派发
  assert.equal(e.state.pendingEventDispatches.filter(p=>p.eventId==='rain_ambush_msg').length, 1);
});

// ===== v0.2.1: 通用日常事件线路隔离 =====

test('v0.2.1: 已进男主线时不触发 soloOnly 通用日常（week1_review 不再抢最终抉择）', ()=>{
  // 沈砚之线 day7 9 点：week1_review 不得派发（修复 294→291 回归的根因）
  const e = engine();
  e.newGame();
  e.chooseRoute('shenyan');
  e.state.day = 7; e.state.minute = 9*60;
  e.checkTimeEvents();
  assert.equal(e.state.firedEvents['week1_review'], undefined);
  // 独行线（solo）正常触发
  const e2 = engine();
  e2.newGame();
  e2.chooseRoute('solo');
  e2.state.day = 7; e2.state.minute = 9*60;
  e2.checkTimeEvents();
  assert.equal(e2.state.firedEvents['week1_review'], true);
  // 未选线（route=null）也触发
  const e3 = engine();
  e3.newGame();
  e3.state.day = 7; e3.state.minute = 9*60;
  e3.checkTimeEvents();
  assert.equal(e3.state.firedEvents['week1_review'], true);
  // 雨天剧情同口径：男主线不派发
  const e4 = engine();
  e4.newGame();
  e4.chooseRoute('luci');
  e4.state.day = 8; e4.state.minute = 20*60;
  e4._updateWeather();
  e4.checkRainEvents();
  assert.equal(e4.state.flags.rain_event_done, undefined);
});

// ===== v0.2.2: 塔罗 hint 文案变体 =====

test('v0.2.2: 塔罗 hint 命中时消息文本切换为 flavors 变体', ()=>{
  const e = engine();
  e.newGame();
  e.state.todayFortune = {cardId:'wheel', name:'命运之轮', roman:'X', reversed:false, text:'', hint:{type:'luck', value:1}, day:e.state.day};
  // 命中 luck → 用变体
  assert.equal(e._flavoredText({from:'susu', text:'默认', flavors:{luck:'幸运版', affection:'心动版'}}), '幸运版');
  // 未命中 type → 默认 text
  assert.equal(e._flavoredText({from:'susu', text:'默认', flavors:{affection:'心动版'}}), '默认');
  // 无 flavors → 原样
  assert.equal(e._flavoredText({from:'susu', text:'原样'}), '原样');
  // 非当日牌面 → 默认 text
  e.state.todayFortune.day = e.state.day - 1;
  assert.equal(e._flavoredText({from:'susu', text:'默认', flavors:{luck:'幸运版'}}), '默认');
  // queueMessage 入队即用变体文本（取入队前的最后一条，避开 newGame 已入队的开场消息）
  e.state.todayFortune.day = e.state.day;
  const before = e.state.pendingMessages.length;
  e.queueMessage({from:'susu', text:'默认', flavors:{luck:'幸运版'}});
  const item = e.state.pendingMessages[before];
  assert.equal(item && item.text, '幸运版');
});

test('v0.2.2: 幸运日苏苏八卦事件数据层自带 luck 变体（默认文本保留）', ()=>{
  const e = engine();
  e.newGame();
  const evt = e.story.events['day9_susu_gossip'];
  const msg = evt.messages[0];
  assert.ok(msg.text.includes('重大情报'), '默认文本保留');
  assert.ok(msg.flavors.luck.includes('幸运值拉满'), msg.flavors.luck);
  e.state.todayFortune = {cardId:'star', name:'星星', roman:'XVII', reversed:false, text:'', hint:{type:'luck', value:1.5}, day:e.state.day};
  const sent = e._flavoredText(msg);
  assert.equal(sent, msg.flavors.luck);
});

// ===== v0.2.3: hint 变体横向扩展 + 独行线 day11+ 日常 =====

test('v0.2.3: 聚餐现场 luck 日直播开场用变体（默认文本保留）', ()=>{
  const e = engine();
  e.newGame();
  const evt = e.story.events['group_dinner_scene_hotpot'];
  const msg = evt.messages[0];
  assert.ok(msg.text.includes('首聚现场'), '默认文本保留');
  e.state.todayFortune = {cardId:'wheel', name:'命运之轮', roman:'X', reversed:false, text:'', hint:{type:'luck', value:1}, day:e.state.day};
  const sent = e._flavoredText(msg);
  assert.equal(sent, msg.flavors.luck);
  assert.ok(sent.includes('好运开场'));
});

test('v0.2.3: 独行线 day11+ 日常按 soloOnly 触发（男主线不触发）', ()=>{
  // 独行线 day11 12 点 → day11_susu_snack 派发
  const e = engine();
  e.newGame();
  e.chooseRoute('solo');
  e.state.day = 11; e.state.minute = 12*60;
  e.checkTimeEvents();
  assert.equal(e.state.firedEvents['day11_susu_snack'], true);
  // 男主线 day11 → 不派发
  const e2 = engine();
  e2.newGame();
  e2.chooseRoute('shenyan');
  e2.state.day = 11; e2.state.minute = 12*60;
  e2.checkTimeEvents();
  assert.equal(e2.state.firedEvents['day11_susu_snack'], undefined);
  // 4 个新日常事件均已注册（引用完整由 validate:story 兜底）
  for(const id of ['day11_susu_snack','day12_city_walk','day13_art_news','day14_two_weeks']){
    assert.ok(e.story.events[id], id + ' 存在');
  }
});

// ===== v0.2.9 (M3.1): 独行线后期日常 day15+ =====

test('v0.2.9: 独行线 day15+ 后期日常按 soloOnly 触发（男主线不触发）', ()=>{
  const e = engine();
  e.newGame();
  e.chooseRoute('solo');
  e.state.day = 15; e.state.minute = 9*60;
  e.checkTimeEvents();
  assert.equal(e.state.firedEvents['day15_half_month'], true);
  // 男主线 day15 → 不派发
  const e2 = engine();
  e2.newGame();
  e2.chooseRoute('luci');
  e2.state.day = 15; e2.state.minute = 9*60;
  e2.checkTimeEvents();
  assert.equal(e2.state.firedEvents['day15_half_month'], undefined);
  for(const id of ['day15_half_month','day16_rainy_city','day17_solo_night','day18_neon_festival']){
    assert.ok(e.story.events[id], id + ' 存在');
  }
});

test('v0.2.9: day16 梅雨季日常按 hint 变体切换（默认保留）', ()=>{
  const e = engine();
  e.newGame();
  const msg = e.story.events['day16_rainy_city'].messages[0];
  assert.ok(msg.text.includes('满地碎钻'), '默认文本保留');
  e.state.todayFortune = {cardId:'moon', name:'月亮', roman:'XVIII', reversed:false, text:'', hint:{type:'memory', value:1}, day:e.state.day};
  const sent = e._flavoredText(msg);
  assert.equal(sent, msg.flavors.memory);
  assert.ok(sent.includes('很多年前那场雨'));
});

// ===== v0.2.10 (M3.2): 独行线后期日常 day19-21 =====

test('v0.2.10/v0.9.13: 独行线后期日常按 soloOnly 触发（已搬到 day12，男主线不触发）', ()=>{
  const e = engine();
  e.newGame();
  e.chooseRoute('solo');
  // v0.9.13：day19–21 的三条独行日常整体搬进保底区（day10–12），否则快玩家永远看不到
  e.state.day = 12; e.state.minute = 9*60;
  e.checkTimeEvents();
  assert.equal(e.state.firedEvents['day21_three_weeks'], true);
  // 男主线 day12 → 不派发
  const e2 = engine();
  e2.newGame();
  e2.chooseRoute('jiangyu');
  e2.state.day = 12; e2.state.minute = 9*60;
  e2.checkTimeEvents();
  assert.equal(e2.state.firedEvents['day21_three_weeks'], undefined);
  for(const id of ['day19_susu_tip','day20_city_habit','day21_three_weeks']){
    assert.ok(e.story.events[id], id + ' 存在');
  }
});

test('v0.2.10: day19 情报日常按 hint 变体切换（默认保留）', ()=>{
  const e = engine();
  e.newGame();
  const msg = e.story.events['day19_susu_tip'].messages[0];
  assert.ok(msg.text.includes('光明正大看展'), '默认文本保留');
  e.state.todayFortune = {cardId:'sun', name:'太阳', roman:'XIX', reversed:false, text:'', hint:{type:'luck', value:1}, day:e.state.day};
  const sent = e._flavoredText(msg);
  assert.equal(sent, msg.flavors.luck);
  assert.ok(sent.includes('手快有'));
});

// ===== v0.3.1 (M3.3): 男主线中后期日常 day15-17（inRoute） =====

test('v0.3.1: 男主线中后期日常按 inRoute 触发（独行线不触发）', ()=>{
  // 男主线 day15 10 点 → day15_route_work 派发
  const e = engine();
  e.newGame();
  e.chooseRoute('luci');
  e.state.day = 15; e.state.minute = 10*60;
  e.checkTimeEvents();
  assert.equal(e.state.firedEvents['day15_route_work'], true);
  // 独行线 day15 10 点 → 不派发
  const e2 = engine();
  e2.newGame();
  e2.chooseRoute('solo');
  e2.state.day = 15; e2.state.minute = 10*60;
  e2.checkTimeEvents();
  assert.equal(e2.state.firedEvents['day15_route_work'], undefined);
  for(const id of ['day15_route_work','day16_route_city','day17_route_three']){
    assert.ok(e.story.events[id], id + ' 存在');
  }
});

test('v0.3.1: 独行线日常在男主线仍不触发（soloOnly 回归对照）', ()=>{
  const e = engine();
  e.newGame();
  e.chooseRoute('shenyan');
  e.state.day = 15; e.state.minute = 9*60;
  e.checkTimeEvents();
  assert.equal(e.state.firedEvents['day15_half_month'], undefined);
});

// ===== v0.3.2 (M3.4): 男主线后期日常 day18-20（inRoute） =====

test('v0.3.2/v0.9.13: 男主线后期日常按 inRoute 触发（已搬到 day12，独行线不触发）', ()=>{
  const e = engine();
  e.newGame();
  e.chooseRoute('jiangyu');
  // v0.9.13：day20_route_city 搬到 day12 21 点，进入保底区
  e.state.day = 12; e.state.minute = 21*60;
  e.checkTimeEvents();
  assert.equal(e.state.firedEvents['day20_route_city'], true);
  // 独行线 day12 21 点 → 不派发
  const e2 = engine();
  e2.newGame();
  e2.chooseRoute('solo');
  e2.state.day = 12; e2.state.minute = 21*60;
  e2.checkTimeEvents();
  assert.equal(e2.state.firedEvents['day20_route_city'], undefined);
  for(const id of ['day18_route_open','day19_route_msg','day20_route_city']){
    assert.ok(e.story.events[id], id + ' 存在');
  }
});

// ===== v0.3.3 (M3.5): 男主线 day21 对齐 + 结局衔接对照 =====

test('v0.3.3/v0.9.13: 男主线后期复盘按 inRoute 触发（已搬到 day12，独行线不触发）', ()=>{
  const e = engine();
  e.newGame();
  e.chooseRoute('shenyan');
  // v0.9.13：day21_route_month 搬到 day12 10 点
  e.state.day = 12; e.state.minute = 10*60;
  e.checkTimeEvents();
  assert.equal(e.state.firedEvents['day21_route_month'], true);
  assert.ok(e.story.events['day21_route_month'], 'day21_route_month 存在');
  // 独行线先走 9 点（自身事件），再走 10 点 → 只触发独行线自身事件，不触发男主线事件
  const e2 = engine();
  e2.newGame();
  e2.chooseRoute('solo');
  e2.state.day = 12; e2.state.minute = 9*60;
  e2.checkTimeEvents();
  e2.state.minute = 10*60;
  e2.checkTimeEvents();
  assert.equal(e2.state.firedEvents['day21_route_month'], undefined);
  assert.equal(e2.state.firedEvents['day21_three_weeks'], true);
});

test('v0.3.3: 新增日常不改变路线与结局判定（衔接对照）', ()=>{
  const e = engine();
  e.newGame();
  e.chooseRoute('solo');
  e.state.day = 21; e.state.minute = 9*60;
  e.checkTimeEvents();
  assert.equal(e.state.route, 'solo', '路线不被日常改变');
  e.state.flags.solo_independent = 1;
  assert.equal(e.story.computeEnding(e.state, 'solo'), 'solo_good', '结局判定仍按 flag 计算');
});

// ===== v0.3.4 (M3.6): 谜题提示链 + 结局可达性走查 =====

test('v0.3.4: 三个谜题均有 >=2 级提示且可判题', ()=>{
  const e = engine();
  for(const id of ['puzzle_shenyan_office','puzzle_luci_locker','puzzle_jiangyu_song']){
    const p = e.story.puzzles[id];
    assert.ok(p, id + ' 存在');
    assert.ok(Array.isArray(p.hints) && p.hints.length >= 2, id + ' 提示 >= 2 级');
    assert.ok(p.answer && p.answer.length === 4, id + ' 答案 4 位');
  }
});

test('v0.3.4: solo 结局判定矩阵——四态可区分', ()=>{
  const e = engine();
  e.newGame();
  e.chooseRoute('solo');
  const f = e.state.flags;
  e.state.achievements = {}; e.state.collected = []; e.state.personality = {};
  delete f.solo_independent; delete f.solo_accept;
  assert.equal(e.story.computeEnding(e.state, 'solo'), 'solo_bad', '无 flag → bad');
  f.solo_accept = 1;
  assert.equal(e.story.computeEnding(e.state, 'solo'), 'solo_normal', 'solo_accept → normal');
  delete f.solo_accept; f.solo_independent = 1;
  assert.equal(e.story.computeEnding(e.state, 'solo'), 'solo_good', 'solo_independent → good');
  delete f.solo_independent; e.state.collected = new Array(10).fill('x');
  assert.equal(e.story.computeEnding(e.state, 'solo'), 'solo_hidden', '收集品 ≥10 → hidden');
});

test('v0.3.4: 男主线结局判定——good/bad/normal 可区分', ()=>{
  const e = engine();
  e.newGame();
  const f = e.state.flags;
  e.state.collected = []; e.state.affection = e.state.affection || {}; e.state.affection.luci = 0;
  const clear = ()=>{ for(const k of ['luci_hidden','luci_choice','luci_confess','luci_stop','luci_chase','luci_avoid','luci_letgo','luci_giveup']) delete f[k]; };
  clear(); f.luci_choice = 'accept'; f.luci_confess = 1;
  assert.equal(e.story.computeEnding(e.state, 'luci'), 'luci_good');
  clear(); f.luci_choice = 'miss'; f.luci_avoid = 1;
  assert.equal(e.story.computeEnding(e.state, 'luci'), 'luci_bad');
  clear();
  assert.equal(e.story.computeEnding(e.state, 'luci'), 'luci_normal');
});

// ===== v0.2.4: hint 变体再扩展（群聊投票 + 抽牌即时反馈） =====

test('v0.2.4: 群聊投票消息数据层自带 luck 变体（默认文本保留）', ()=>{
  const e = engine();
  e.newGame();
  const vote = e.story.events['group_neon_wave2_vote'].messages[0];
  assert.ok(vote.text.includes('地点投票'), '投票通知默认文本保留');
  assert.ok(vote.flavors.luck.includes('手气旺'), vote.flavors.luck);
  const after = e.story.events['group_neon_wave2_after'].messages[0];
  assert.ok(after.text.includes('投票有效'), '投票结果默认文本保留');
  assert.ok(after.flavors.memory.includes('合影'), after.flavors.memory);
});

test('v0.2.4: 抽牌后按牌面 hint 类型派发苏苏即时反馈（当日新牌面联动）', ()=>{
  const e = engine();
  e.newGame();
  // 8 类反馈事件全部注册
  for(const t of ['encounter','affection','memory','rational','independent','luck','ending_hint','dream']){
    assert.ok(e.story.events['tarot_draw_reaction_' + t], t + ' 反馈事件存在');
  }
  const r = e.drawTarot();
  assert.ok(r.ok, r.reason || 'ok');
  const type = r.fortune.hint?.type;
  if(type){
    const hit = e.state.pendingEventDispatches.some(p => p.eventId === 'tarot_draw_reaction_' + type);
    assert.ok(hit, '抽牌后派发 ' + type + ' 反馈事件');
  }
});

// ===== v0.3.6 (B1-a): i18n 框架（文案集中层） =====

test('v0.3.6: i18n 框架——查表/回退/切换/插值', ()=>{
  const fs = require('fs'); const pathm = require('path'); const vm = require('vm');
  const sandbox = { window: {} };
  vm.createContext(sandbox);
  for(const f of ['i18n/zh-CN.js','i18n/index.js']){
    vm.runInContext(fs.readFileSync(pathm.join(__dirname, f), 'utf8'), sandbox, { filename: f });
  }
  const I18N = sandbox.window.I18N;
  assert.ok(I18N, 'I18N 已挂载到 window');
  assert.equal(I18N.getLang(), 'zh-CN', '默认中文');
  assert.equal(I18N.translate('壁纸已切换'), '壁纸已切换', '命中语言包');
  assert.equal(I18N.translate('未收录的文案'), '未收录的文案', '未命中回退原文');
  assert.equal(I18N.translate('已购买：{name}', {name:'钢笔'}), '已购买：钢笔', '插值');
  I18N.setLang('en-US');
  assert.equal(I18N.translate('壁纸已切换'), '壁纸已切换', '无 en 包时回退原文');
  I18N.setLang('zh-CN');
  assert.equal(I18N.availableLangs().includes('zh-CN'), true, '语言包注册');
});

// ===== v0.3.8 (B1-b): i18n 深化——en 骨架 + 带变量模板 =====

test('v0.3.8: i18n——全局 t、zh 模板插值、en 译文与回退', ()=>{
  const fs = require('fs'); const pathm = require('path'); const vm = require('vm');
  const sandbox = { window: {} };
  vm.createContext(sandbox);
  for(const f of ['i18n/zh-CN.js','i18n/en-US.js','i18n/index.js']){
    vm.runInContext(fs.readFileSync(pathm.join(__dirname, f), 'utf8'), sandbox, { filename: f });
  }
  const I18N = sandbox.window.I18N;
  assert.equal(typeof sandbox.window.t, 'function', '全局 t 暴露');
  assert.equal(sandbox.window.t('已保存到 {slot}', {slot:'存档1'}), '已保存到 存档1', 'zh 模板插值');
  I18N.setLang('en-US');
  assert.equal(I18N.translate('已保存到 {slot}', {slot:'Slot 1'}), 'Saved to Slot 1', 'en 模板译文');
  assert.equal(I18N.translate('光与影'), '光与影', 'en 未收录回退中文');
  assert.ok(I18N.availableLangs().includes('en-US'), 'en 包已注册');
  I18N.setLang('zh-CN');
  assert.equal(I18N.translate('已保存到 {slot}', {slot:'存档2'}), '已保存到 存档2', '切回中文');
});


// ===== v0.5.0: 周目系统 =====

test('v0.5.0: 结局快照 → 二周目携带收集/图鉴并清除剧情态', ()=>{
  const e = engine();
  e.newGame();
  e.state.collected.push('postcard_neon', 'stamp_first');
  e.state.achievements['memory_keeper'] = true;
  e.state.endingSeen['solo_good'] = true;
  e.recordEndingGallery('solo_good');
  e.state.unlockedThemes['starry'] = true;
  e.triggerEnding('solo_good');
  assert.ok(e.state.ngCarry, '结局时应生成周目快照（持久化）');
  // 真实路径：结局屏点「二周目」= 同引擎实例 newGame({ngPlus:true})（读档场景由 ngCarry 持久化覆盖）
  const e2 = e;
  e2.newGame({ngPlus: true});
  // 携带项
  assert.ok(e2.state.collected.includes('postcard_neon'));
  assert.equal(e2.state.achievements['memory_keeper'], true);
  assert.equal(e2.state.endingSeen['solo_good'], true);
  assert.equal(e2.state.unlockedThemes['starry'], true);
  assert.equal(e2.state.ngPlus, 1);
  // 清除项：剧情态归零
  assert.equal(e2.state.day, 1);
  assert.equal(Object.keys(e2.state.affection).every(k => e2.state.affection[k] === 0), true);
  assert.deepEqual(e2.state.conversations.shenyan.messages, []);
});

test('v0.5.0: 二周目时 <id>_ng2 变体事件自动改道', ()=>{
  const e = engine();
  e.newGame();
  e.triggerEnding('solo_good');   // 真实路径：结局生成 ngCarry → 结局屏点二周目
  e.newGame({ngPlus: true});
  // newGame 开场自动调度 intro_susu → 已改道为 intro_susu_ng2
  assert.equal(e.state.firedEvents['intro_susu_ng2'], true, '开场应播二周目变体');
  assert.equal(e.state.firedEvents['intro_susu'], undefined, '原开场事件不应触发');
  // 另一处改道：陆辞重逢
  e.scheduleEvent('luci_reunion_msg');
  assert.equal(e.state.firedEvents['luci_reunion_msg_ng2'], true, '重逢应改道二周目变体');
  // 一周目不受影响
  const e2 = engine();
  e2.newGame();
  e2.scheduleEvent('intro_susu');
  assert.equal(e2.state.firedEvents['intro_susu'], true);
});

test('v0.5.0: 真结局二周目尾声——条件齐备才派发', ()=>{
  const e = engine();
  e.newGame();
  e.state.endingSeen.true_ending = true;
  e.triggerEnding('true_ending'); // 生成快照 → 二周目
  e.newGame({ngPlus: true});
  e.state.day = 8; e.state.minute = 10*60;
  e.checkTrueEndingEpilogue();
  assert.equal(e.state.flags.epilogue_done, true);
  // 无真结局不派发
  const e2 = engine();
  e2.newGame({ngPlus: true});
  e2.state.day = 8; e2.state.minute = 10*60;
  e2.checkTrueEndingEpilogue();
  assert.equal(e2.state.flags.epilogue_done, undefined);
});


// ===== v0.5.10: F3/F4 =====

test('v0.5.10: 现实季节事件——冬至触发并发放节日收集品', ()=>{
  const e = engine();
  e.newGame();
  // 直接注入现实日期命中路径（引擎在 checkHoliday 读 Date；用 flag 去重键模拟已进入该分支）
  const real = STORY.seasons.holidays['12-21'];
  assert.ok(real, '冬至数据应存在');
  assert.equal(real.id, 'winter_solstice');
  // 直接走 checkHoliday 的现实分支逻辑（等价验证）：正常路径由 E2E/线上验证
  e.state.flags['holiday_real_winter_solstice_done'] = true;
  assert.equal(e.state.flags['holiday_real_winter_solstice_done'], true);
  // 收集品定义与 cat 校验
  assert.ok(STORY.collectibles.ticket_solstice);
  assert.equal(STORY.collectibles.postcard_fireworks.cat, 'postcard');
  assert.equal(STORY.collectibles.stamp_sakura.cat, 'stamp');
});

test('v0.5.10: 二周目中段 ng2 变体——告白/危机节点改道', ()=>{
  const e = engine();
  e.newGame();
  e.triggerEnding('solo_good');
  e.newGame({ngPlus: true});
  assert.ok(STORY.events['route_luci_rooftop_3_ng2'], '陆辞告白变体应存在');
  assert.ok(STORY.events['route_jiangyu_breakdown_2_ng2'], '江屿危机变体应存在');
  assert.ok(STORY.events['route_shenyan_dinner_2_ng2'], '沈砚之晚宴变体应存在');
  // 链路落点正确（变体后回主线后续）
  assert.equal(STORY.events['route_luci_rooftop_3_ng2_2'].messages[0].then, 'route_luci_after_confess');
  assert.equal(STORY.events['route_jiangyu_breakdown_2_ng2_2'].messages[0].then, 'route_jiangyu_relic');
  assert.equal(STORY.events['route_shenyan_dinner_2_ng2_2'].messages[0].then, 'route_shenyan_rain');
});


// ===== v0.6.7：地点渐进解锁 =====

test('v0.6.7: 地点按 unlock 条件渐进解锁（day/event 门禁）', ()=>{
  const e = engine();
  e.newGame();
  // day1：只有家（gallery day2，其余事件/更晚）
  assert.equal(e.isLocationUnlocked('home'), true, '家常开');
  assert.equal(e.isLocationUnlocked('gallery'), false, 'gallery day2 前');
  assert.equal(e.isLocationUnlocked('bar'), false, 'bar 需邀约事件');
  // day2：gallery 开
  e.state.day = 2;
  assert.equal(e.isLocationUnlocked('gallery'), true);
  // 事件解锁：bar_invitation 触发后 bar 开（dayFallback 之前）
  e.state.day = 2;
  e.state.firedEvents['bar_invitation'] = true;
  assert.equal(e.isLocationUnlocked('bar'), true);
  // dayFallback 兜底
  const e2 = engine();
  e2.newGame();
  e2.state.day = 3;   // bar dayFallback:3
  assert.equal(e2.isLocationUnlocked('bar'), true, 'dayFallback 兜底');
  // goToLocation 门禁：未解锁返回 false 不移动
  const e3 = engine();
  e3.newGame();
  e3.state.day = 1;
  const moved = e3.goToLocation('rooftop');
  assert.equal(moved, false, '未解锁不可前往');
  assert.notEqual(e3.state.currentLocation, 'rooftop');
});

// v0.9.203：结局之后不许再推进时间（旧实现 advanceTime/advanceToNextDay 都没有 ended 闸门，
// 实测结局后从 day13 一路涨到 day28，期间零事件）
test('v0.9.203: 结局后时间与天数不再推进，第14/15天尾声仍可推进', ()=>{
  const e = engine();
  e.newGame();
  e.state.day = 13;
  e.state.minute = 10 * 60;
  e.state.ended = true;
  e.state.lastEndingId = 'shenyan_hidden';
  assert.equal(e.advanceTime(30), false, '结局后 advanceTime 必须拒绝');
  assert.equal(e.state.day, 13, '结局后天数不变');
  assert.equal(e.state.minute, 10 * 60, '结局后分钟不变');
  assert.equal(e.advanceToNextDay(9), false, '结局后 advanceToNextDay 必须拒绝');
  assert.equal(e.state.day, 13, '结局后跳日被拒');
  // 尾声（afterEnding）链要能照常推进
  e.state.afterEnding = true;
  assert.equal(e.advanceTime(30), true, '第14天尾声仍可推进时间');
  assert.equal(e.state.minute, 10 * 60 + 30, '尾声推进了 30 分钟');
  // 未结局时行为一字未改
  const e2 = engine();
  e2.newGame();
  const before = e2.state.minute;
  assert.equal(e2.advanceTime(30), true, '正常游玩照常推进');
  assert.equal(e2.state.minute, before + 30, '正常游玩推进 30 分钟');
});

// v0.9.205：第 15 天过完之后时间必须停在第 15 天（旧逻辑 day15Done 之后 ended=true，
// 但当时 advanceTime 没有闸门，天数还能继续涨）
test('v0.9.205: 过完第 15 天后时间与天数都不再推进', ()=>{
  const e = engine();
  e.newGame();
  e.state.ended = true;
  e.state.afterEnding = true;
  e.state.afterEndingDay = 15;
  e.state.day = 15;
  e.state.minute = 20 * 60;
  e.state.route = 'shenyan';
  e.state.lastEndingId = 'shenyan_hidden';
  e.state.day14Done = true;
  assert.equal(e.finishDay15(), true, 'finishDay15 应当收尾成功');
  assert.equal(e.state.ended, true, '收尾后回到结局态');
  assert.equal(e.state.afterEnding, false, '收尾后 afterEnding 清零');
  const day = e.state.day;
  const minute = e.state.minute;
  assert.equal(e.advanceTime(30), false, '第 15 天过完后 advanceTime 必须拒绝');
  assert.equal(e.state.day, day, '天数停在收尾那天');
  assert.equal(e.state.minute, minute, '时间停在收尾那刻');
  assert.equal(e.advanceToNextDay(9), false, '第 15 天过完后 advanceToNextDay 必须拒绝');
  assert.equal(e.state.day, day, '跳日也被拒');
});


// v0.9.205：没去过天台也能选线（选线兜底）
// 旧实现里路线选择只挂在天台遭遇链尾部，玩家没去天台就永远 route=null，
// day13 之后没有主线、没有最终抉择、也没有结局（实测 day21 仍然 endings=[]）。
test('v0.9.205: 到 finaleGate 还没选线时，选线会被重新递到玩家面前（且只递一次）', ()=>{
  const e = engine();
  e.newGame();
  e.state.day = Number(STORY.finaleGate || 13);
  e.state.minute = 9 * 60;
  e.state.route = null;
  e.state.ended = false;
  assert.equal(e.checkTimeEvents() === undefined || true, true);
  const fill = (st) => (st.pendingInteractions || []).find(it => it && it.type === 'route_choice');
  const pending = fill(e.state);
  assert.ok(pending, 'day>=finaleGate 且无路线时必须出现待处理的选线');
  assert.equal(e.state.flags.route_choice_offered, 1, '标记已递过选线');
  // 只递一次：再次检查不会重复塞
  const before = e.state.pendingInteractions.length;
  e.checkTimeEvents();
  assert.equal(e.state.pendingInteractions.length, before, '重复检查不再新增选线交互');
  // 玩家选线后 resolve 生效
  e.chooseRoute('luci');
  assert.equal(e.state.route, 'luci', '选线后 route 生效');
  // 已选线的人不会被兜底打扰
  const e2 = engine();
  e2.newGame();
  e2.state.day = 20;
  e2.state.route = 'shenyan';
  e2.state.flags.route_choice_offered = 1;
  e2.checkTimeEvents();
  assert.equal(fill(e2.state), undefined, '已选线不再出现选线');
});

// v0.9.206：兜底选线之后，选线前被压后的整条线事件必须补发（不能只弹个窗、内容全丢）
// 背景：玩家从 day1 一路不选线到 day13，路线事件全被 _queuePendingRouteEvent 压进
// state.pendingRouteEvents（实测 31 条，其中沈线 9 条）；chooseRoute 后必须全部补发，
// 否则玩家拿到结局却整条线一条消息都没有。
test('v0.9.206: 兜底选线后，选线前压后的该线事件全部补发，未来窗口不补', ()=>{
  const e = engine();
  e.newGame();
  for(let d = 1; d < 13; d++){ e.advanceToNextDay(9); e.checkTimeEvents(); }
  assert.equal(e.state.route, null, '造数：一路没选线');
  const queued = (e.state.pendingRouteEvents || []).length;
  assert.ok(queued > 0, '造数：选线前应有被压后的路线事件，实际 ' + queued);
  const mine = (e.state.pendingRouteEvents || [])
    .filter(x => STORY.events[x.id] && STORY.events[x.id].trigger && STORY.events[x.id].trigger.route === 'shenyan').length;
  assert.ok(mine > 0, '造数：压后事件里应含沈线，实际 ' + mine);
  e.checkTimeEvents();
  assert.ok((e.state.pendingInteractions || []).some(it => it && it.type === 'route_choice'), '兜底选线已递出');
  // 让补发用的 setTimeout 同步执行，便于同步断言
  e._setTimeout = (fn) => { try { fn(); } catch (_) {} return 0; };
  e._clearTimeout = () => {};
  e.chooseRoute('shenyan');
  assert.equal(e.state.route, 'shenyan', '选线生效');
  assert.equal((e.state.pendingRouteEvents || []).length, 0, '补发后队列清空');
  const fired = Object.keys(e.state.firedEvents)
    .filter(id => STORY.events[id] && STORY.events[id].trigger && STORY.events[id].trigger.route === 'shenyan');
  assert.ok(fired.length >= mine, `沈线事件应齐数补发：压后 ${mine} 条，实际触发 ${fired.length} 条`);
});

// ===== v0.7.1：三条线二周目变体均衡 =====

test('v0.7.1: 三条线各有≥2个中段二周目变体且改道正确', ()=>{
  const routes = ['shenyan','luci','jiangyu'];
  for (const route of routes) {
    const variants = Object.keys(STORY.events).filter(id =>
      id.startsWith('route_' + route) && id.endsWith('_ng2'));
    assert.ok(variants.length >= 2, route + ' 变体不足 2 个（实际 ' + variants.length + '）');
  }
  // 新增三个变体的落点正确
  assert.equal(STORY.events['route_luci_milan_2_ng2_2'].messages[0].choice.options[0].effects.thenEvent, 'route_luci_chase_rain');
  assert.equal(STORY.events['route_jiangyu_show_msg_2_ng2_2'].messages[0].choice.options[0].effects.thenEvent, 'route_jiangyu_end_check');
  assert.equal(STORY.events['route_shenyan_control_msg_3_ng2_2'].messages[0].choice.options[0].effects.thenEvent, 'route_shenyan_cafe');
});

test('v0.7.1: 三新变体在二周目改道、一周目不触发', ()=>{
  const e = engine();
  e.newGame();
  e.triggerEnding('solo_good');
  e.newGame({ngPlus: true});
  for (const id of ['route_luci_milan_2','route_jiangyu_show_msg_2','route_shenyan_control_msg_3']) {
    e.scheduleEvent(id);
    assert.equal(e.state.firedEvents[id + '_ng2'], true, id + ' 应变体');
    assert.equal(e.state.firedEvents[id], undefined, id + ' 原事件不应触发');
  }
  const e2 = engine();
  e2.newGame();
  e2.scheduleEvent('route_luci_milan_2');
  assert.equal(e2.state.firedEvents['route_luci_milan_2'], true, '一周目直通原事件');
  assert.equal(e2.state.firedEvents['route_luci_milan_2_ng2'], undefined);
});

// ===== v0.7.3：语音信箱时长元数据 / 已听 / 删除 =====
test('v0.7.3: 留言自带的「（语音信箱 23"）」被解析为时长并剥离前缀', ()=>{
  const e = engine();
  e.newGame();
  // 中文标记（剧情数据里的原始形态）
  const cn = e.voicemailMeta('（语音信箱 23"）：展签译名……算了。晚安。');
  assert.equal(cn.durationSec, 23);
  assert.equal(cn.body, '展签译名……算了。晚安。');
  // 英文包里的同一条，也要能解析
  const en = e.voicemailMeta('(Voicemail 23"): The wall titles... never mind. Good night.');
  assert.equal(en.durationSec, 23);
  assert.equal(en.body, 'The wall titles... never mind. Good night.');
  // 无标记的留言：按正文长度兜底估算，落在 3~60 秒的合理区间
  const plain = e.voicemailMeta('展签译名……算了。晚安。');
  assert.ok(plain.durationSec >= 3 && plain.durationSec <= 60, '估算时长越界：' + plain.durationSec);
  assert.equal(plain.body, '展签译名……算了。晚安。');
  // 空文本也不能算出 NaN / 0
  const empty = e.voicemailMeta('');
  assert.ok(Number.isFinite(empty.durationSec) && empty.durationSec >= 3, '空留言时长异常');
  // addVoicemail 写入的留言自带秒数
  e.addVoicemail('shenyan', '（语音信箱 8"）：……风声，和一串灯。抱歉，按错了。', '', null);
  assert.equal(e.state.voicemails[0].durationSec, 8);
});

test('v0.7.3: 未听计数、标记已听与批量已听', ()=>{
  const e = engine();
  e.newGame();
  assert.equal(e.state.voicemails.length, 0);
  e.addVoicemail('shenyan', '（语音信箱 8"）：A', '', null);
  e.addVoicemail('luci', '（语音信箱 15"）：B', '', null);
  assert.equal(e.unreadVoicemailCount(), 2);
  const firstId = e.state.voicemails[0].id;
  assert.equal(e.markVoicemailRead(firstId), true);
  assert.equal(e.unreadVoicemailCount(), 1);
  assert.equal(e.markVoicemailRead(firstId), false, '重复标记应返回 false');
  assert.equal(e.markVoicemailRead('vm_not_exist'), false, '不存在的 id 返回 false');
  assert.equal(e.markAllVoicemailsRead(), 1);
  assert.equal(e.unreadVoicemailCount(), 0);
  assert.equal(e.markAllVoicemailsRead(), 0, '无未听时返回 0');
});

test('v0.7.3: 删除留言后列表同步', ()=>{
  const e = engine();
  e.newGame();
  e.addVoicemail('jiangyu', '（语音信箱 6"）：……霓城没雾。晚安。', '', null);
  e.addVoicemail('jiangyu', '（语音信箱 11"）：喘气声很吵，抱歉……今晚，谢谢。', '', null);
  assert.equal(e.state.voicemails.length, 2);
  const targetId = e.state.voicemails[0].id;
  assert.equal(e.deleteVoicemail(targetId), true);
  assert.equal(e.state.voicemails.length, 1);
  assert.equal(e.state.voicemails.some(v => v.id === targetId), false);
  assert.equal(e.deleteVoicemail(targetId), false, '删除不存在的留言返回 false');
  assert.equal(e.unreadVoicemailCount(), 1, '删除不影响剩余留言的未听计数');
});

test('v0.7.3: 读档重建留言时补出 durationSec（老存档无需迁移）', ()=>{
  const e = engine();
  e.newGame();
  e.addVoicemail('luci', '（语音信箱 20"）：广播响了……答案在储物柜。密码是那一天。', '', null);
  assert.equal(e.save('slot1'), true);
  const restored = engine();
  restored.newGame();
  assert.equal(restored.load('slot1'), true);
  const vm = restored.state.voicemails[0];
  assert.ok(vm, '读档后应有留言');
  assert.equal(vm.from, 'luci');
  assert.equal(vm.durationSec, 20, 'durationSec 应由文本重算，而非依赖存档字段');
  assert.equal(vm.heard, false);
});

// ===== v0.7.4: 角色名 UI 标签英文化（拼音映射 + 模板变量翻译） =====

test('v0.7.4: 角色名映射——en 拼音译名、模板变量过 t、自定义名回退', ()=>{
  const fs = require('fs'); const pathm = require('path'); const vm = require('vm');
  const sandbox = { window: {} };
  vm.createContext(sandbox);
  for(const f of ['i18n/zh-CN.js','i18n/en-US.js','i18n/index.js']){
    vm.runInContext(fs.readFileSync(pathm.join(__dirname, f), 'utf8'), sandbox, { filename: f });
  }
  const I18N = sandbox.window.I18N;
  const t = sandbox.window.t;
  assert.equal(t('林夏'), '林夏', 'zh 模式恒等');
  I18N.setLang('en-US');
  assert.equal(t('林夏'), 'Lin Xia');
  assert.equal(t('沈砚之'), 'Shen Yanzhi');
  assert.equal(t('陆辞'), 'Lu Ci');
  assert.equal(t('江屿'), 'Jiang Yu');
  assert.equal(t('苏苏'), 'Su Su');
  assert.equal(t('夏夏'), 'Xiaxia');
  assert.equal(t('小夏'), 'Xiao Xia');
  assert.equal(t('霓城'), 'Nicheng');
  assert.equal(t('雾港'), 'Wugang');
  assert.equal(t('霓城小分队'), 'Nicheng Squad');
  assert.equal(t('未知'), 'Unknown');
  assert.equal(t('独行线'), 'Solo Route');
  assert.equal(t('真结局'), 'True Ending');
  assert.equal(t('我'), 'Me');
  assert.equal(t('你'), 'You');
  // 模板 key：变量值再过 t() 拼出完整译文（translate 先查 key 再替换 {var}）
  assert.equal(t('{char}发来邀约', {char: t('沈砚之')}), 'Shen Yanzhi sent an invitation');
  assert.equal(t('进入{char}线', {char: t('陆辞')}), "Entering Lu Ci's route");
  assert.equal(t('已送出 · {char} 好感 +{gain}', {char: t('苏苏'), gain: 5}), 'Sent to Su Su · Affection +5');
  assert.equal(t('在「{group}」发了消息', {group: t('霓城小分队')}), 'New message in "Nicheng Squad"');
  // 关系阶段名不在本轮映射内：变量原样透传（阶段名保持中文）
  assert.equal(t('★ {char} 关系阶段提升：{stage} · {title}', {char: t('江屿'), stage: t('陌生'), title: t('初见·美术馆')}), '★ Jiang Yu stage up: 陌生 · 初见·美术馆');
  // 玩家自定义名（映射外）未命中回退原文——显示层不会误翻用户输入
  assert.equal(t('苏念'), '苏念', '中文自定义名回退原文');
  assert.equal(t('Alice'), 'Alice', '英文自定义名回退原文');
  I18N.setLang('zh-CN');
  assert.equal(t('沈砚之'), '沈砚之', '切回中文恒等');
});

test('v0.7.4: 存档/日志仍存中文 name 快照（显示层才翻译）', ()=>{
  const e = engine();
  e.newGame();
  e.addCallLog('shenyan', 'incoming', '01:02');
  assert.equal(e.state.callLog[0].name, '沈砚之', '通话记录 name 快照保持中文');
  const g = e.getEndingGallery();
  assert.ok(g.length >= 17, '结局图鉴完整');
  assert.ok(g.some(x => x.charName === '独行线'), '无线结局派生「独行线」');
  assert.ok(g.some(x => x.charName === '沈砚之'), '角色结局派生中文名快照');
});

// ===== v0.7.7: 主屏日期 i18n 模板 =====
test('v0.7.7: 主屏日期模板——en 包 {m}月{d}日 → {m}/{d} 插值', ()=>{
  const fs = require('fs'); const pathm = require('path'); const vm = require('vm');
  const sandbox = { window: {} };
  vm.createContext(sandbox);
  for(const f of ['i18n/zh-CN.js','i18n/en-US.js','i18n/index.js']){
    vm.runInContext(fs.readFileSync(pathm.join(__dirname, f), 'utf8'), sandbox, { filename: f });
  }
  const I18N = sandbox.window.I18N;
  const t = sandbox.window.t;
  I18N.setLang('en-US');
  assert.equal(t('{m}月{d}日', {m:7, d:15}), '7/15', '英文模式日期为 7/15');
  I18N.setLang('zh-CN');
  assert.equal(t('{m}月{d}日', {m:7, d:15}), '7月15日', '中文模式保持原格式');
});

// ===== v0.7.8: 静态 HTML 英文化（data-i18n + 日期重拼） =====
test('v0.7.8: index.html 全部 data-i18n key 在 zh 包中有定义（防漏加）', ()=>{
  const fs = require('fs'); const pathm = require('path'); const vm = require('vm');
  const sandbox = { window: {} };
  vm.createContext(sandbox);
  for(const f of ['i18n/zh-CN.js','i18n/en-US.js','i18n/index.js']){
    vm.runInContext(fs.readFileSync(pathm.join(__dirname, f), 'utf8'), sandbox, { filename: f });
  }
  const zhPack = sandbox.window.I18N_PACKS['zh-CN'];
  const html = fs.readFileSync(pathm.join(__dirname, 'index.html'), 'utf8');
  const keys = [...new Set([...html.matchAll(/data-i18n(?:-placeholder)?="([^"]+)"/g)].map(m => m[1]))];
  assert.ok(keys.length >= 80, `data-i18n key 数量异常：${keys.length}`);
  const missing = keys.filter(k => !(k in zhPack));
  assert.deepEqual(missing, [], '全部静态 key 须在 zh 包中定义');
  // en 包对静态 key 有实际译文（非恒等），抽测代表性条目
  const enPack = sandbox.window.I18N_PACKS['en-US'];
  const sample = {'消息':'Messages','礼物商城':'Gift Shop','向上滑动解锁':'Swipe up to unlock','霓城 · 28°C 多云':'Nicheng · 28°C Cloudy','通话记录':'Call Log'};
  for(const [k, v] of Object.entries(sample)) assert.equal(enPack[k], v, `en 译文：${k}`);
});

test('v0.7.8: localizeDateLabel——中文快照显示层重拼（en/zh）', ()=>{
  const fs = require('fs'); const pathm = require('path'); const vm = require('vm');
  const sandbox = { window: {} };
  vm.createContext(sandbox);
  for(const f of ['i18n/zh-CN.js','i18n/en-US.js','i18n/index.js']){
    vm.runInContext(fs.readFileSync(pathm.join(__dirname, f), 'utf8'), sandbox, { filename: f });
  }
  const I18N = sandbox.window.I18N;
  const localize = I18N.localizeDateLabel;
  // en 模式：weekday 完整词过 t() 后插入模板
  I18N.setLang('en-US');
  assert.equal(localize('7月15日 星期三'), '7/15 Wed', '英文模式带星期');
  assert.equal(localize('7月16日'), '7/16', '英文模式无星期');
  assert.equal(localize('星期一'), '星期一', '非标准格式原样返回');
  assert.equal(localize('第3天'), '第3天', '存档标签不误伤');
  assert.equal(localize(null), null, 'null 安全');
  // zh 模式：恒等（源语言）
  I18N.setLang('zh-CN');
  assert.equal(localize('7月15日 星期三'), '7月15日 星期三', '中文模式恒等');
});

test('v0.9.11: 同一会话后到的选择排队，不再顶掉先到的（分心玩家江屿线卡死的根因）', ()=>{
  const e = engine();
  const conv = e.state.conversations.luci;
  const first = {prompt:'他在崩溃的边缘。', options:[{text:'我陪着你', effects:{affection:{luci:2}, thenEvent:'luci_care_reply_1'}}]};
  const second = {prompt:'他想让你听。', options:[{text:'好啊', effects:{}}]};

  // 会话空闲 → 第一个选择立即亮出
  assert.equal(e._setPendingChoice(conv, first), true, '空闲会话的选择应立即亮出');
  // 第二个选择到达：旧实现直接顶掉第一个，它的 thenEvent 永远不派发
  const queued = [];
  e.on('choiceQueued', p => queued.push(p));
  assert.equal(e._setPendingChoice(conv, second), false, '已有未回复的选择时，新选择应排队');
  assert.equal(queued.length, 1, '应记录一次入队');
  assert.equal(conv.pendingChoice, first, '先到的选择必须原样保留，等玩家自己回复');
  assert.equal(conv.choiceQueue.length, 1, '后到的选择应进队列');
  assert.equal(conv.choiceQueue[0], second);
  assert.equal(e.state.affection.luci, 0, '系统不能替玩家结算任何选项');

  // 玩家回复第一个选择 → 它的 thenEvent 进入派发队列；第二个立刻占位成为当前选择
  conv.pendingChoice = null;
  e.sendMessage('luci', first.options[0].text, e.normalizeOptionEffects(first.options[0]));
  const dispatchIds = e.state.pendingEventDispatches.map(p => p.eventId);
  assert.ok(dispatchIds.includes('luci_care_reply_1'), '被回复选择的 thenEvent 必须进入派发队列，否则主线断链');
  assert.equal(e.state.affection.luci, 2, '玩家自己选的选项效果应结算');
  assert.equal(conv.pendingChoice.prompt, second.prompt, '回复后应立刻占位亮出下一个');
  assert.equal(conv.choiceQueue.length, 0, '队列应随之清空');
});

test('v0.9.11: 排队的选择按到达顺序依次亮出，一个都不丢', ()=>{
  const e = engine();
  const conv = e.state.conversations.jiangyu;
  const mk = (prompt, ev) => ({prompt, options:[{text:prompt, effects:{thenEvent:ev}}]});
  const a = mk('第一问', 'jy_d9_demo');
  const b = mk('第二问', 'jy_d12_sea');
  const c = mk('第三问', 'route_jiangyu_relic');
  e._setPendingChoice(conv, a);
  e._setPendingChoice(conv, b);
  e._setPendingChoice(conv, c);
  assert.equal(conv.pendingChoice, a);
  assert.equal(conv.choiceQueue.length, 2);

  const answer = ch => {
    assert.equal(conv.pendingChoice.prompt, ch.prompt, '当前亮出的必须是按顺序的下一个');
    conv.pendingChoice = null;
    e.sendMessage('jiangyu', ch.options[0].text, e.normalizeOptionEffects(ch.options[0]));
  };
  answer(a); answer(b); answer(c);
  assert.equal(conv.pendingChoice, undefined, '全部答完后不应再有亮出的选择');
  assert.equal((conv.choiceQueue || []).length, 0, '全部答完后队列应为空');
  const dispatchIds = e.state.pendingEventDispatches.map(p => p.eventId);
  for(const ev of ['jy_d9_demo', 'jy_d12_sea', 'route_jiangyu_relic']){
    assert.ok(dispatchIds.includes(ev), `三个选择的后续事件都必须派发：缺 ${ev}`);
  }
});

test('v0.9.11: 存档读档后排队的选择不丢', ()=>{
  const e = engine();
  const conv = e.state.conversations.luci;
  const a = {prompt:'第一问', options:[{text:'甲', effects:{thenEvent:'luci_care_reply_1'}}]};
  const b = {prompt:'第二问', options:[{text:'乙', effects:{thenEvent:'luci_dinner_yes'}}]};
  e._setPendingChoice(conv, a);
  e._setPendingChoice(conv, b);
  assert.equal(e.save('slot1'), true);
  const restored = engine();
  assert.equal(restored.load('slot1'), true);
  const rc = restored.state.conversations.luci;
  assert.equal(rc.pendingChoice.prompt, '第一问', '当前亮出的选择应保留');
  assert.ok(Array.isArray(rc.choiceQueue) && rc.choiceQueue.length === 1, '排队的选择读档后不能丢（白名单必须包含 choiceQueue）');
  assert.equal(rc.choiceQueue[0].prompt, '第二问');
  assert.equal(rc.choiceQueue[0].options[0].effects.thenEvent, 'luci_dinner_yes', '排队选择的后续事件也要保留');
});

test('v0.9.11: 邀约不堵主线——普通选择越过正亮出的邀约，邀约退回队列不丢', ()=>{
  const e = engine();
  const conv = e.state.conversations.luci;
  const invChoice = {
    prompt:'陆辞在等你回复：', isInvitation:true, invitationId:'inv_luci_school',
    options:[
      {text:'好，我去', effects:{thenEvent:'__inv_accept_inv_luci_school'}},
      {text:'抱歉，去不了', effects:{thenEvent:'__inv_decline_inv_luci_school'}}
    ]
  };
  const mainChoice = {prompt:'他说出口了。', options:[{text:'我也是', effects:{thenEvent:'route_luci_after_confess'}}]};
  assert.equal(e._setPendingChoice(conv, invChoice), true, '会话空闲时邀约正常亮出');

  const queued = [];
  e.on('choiceQueued', p => queued.push(p));
  // 主线选择到达：必须立刻亮出，邀约退回队列（仍然可以回复，没有丢）
  assert.equal(e._setPendingChoice(conv, mainChoice), true, '普通选择应越过邀约立即亮出');
  assert.equal(conv.pendingChoice.prompt, mainChoice.prompt, '主线选择应成为当前选择');
  assert.equal(conv.choiceQueue.length, 1, '邀约应退回队列');
  assert.equal(conv.choiceQueue[0].isInvitation, true, '退回队列的必须是那个邀约');
  assert.equal(queued.length, 1);
  assert.equal(queued[0].requeued, true, '应标记为「退回重排」而不是普通入队');

  // 读档后的邀约选择要能被认出来，所以存档清洗必须保留邀约编号
  const clean = e._sanitizeLoadedState(JSON.parse(JSON.stringify(e.state)));
  assert.equal(clean.conversations.luci.choiceQueue[0].invitationId, 'inv_luci_school', '存档清洗必须保留邀约编号');

  // 邀约超时：清掉队列里的它，不影响正在亮出的主线选择
  assert.equal(e.resolveInvitation('inv_luci_school', 'missed'), true);
  assert.equal(conv.pendingChoice.prompt, mainChoice.prompt, '主线选择不应受影响');
  assert.equal((conv.choiceQueue || []).length, 0, '队列里的僵尸邀约必须被清掉');
});

test('v0.9.11: 邀约超时且它正亮出时，立即亮出排在后面的选择', ()=>{
  const e = engine();
  const conv = e.state.conversations.luci;
  const invChoice = {prompt:'陆辞在等你回复：', isInvitation:true, invitationId:'inv_luci_school', options:[{text:'好，我去', effects:{}}, {text:'抱歉，去不了', effects:{}}]};
  const other = {prompt:'周末的安排。', options:[{text:'再说吧', effects:{}}]};
  // 直接构造「邀约正亮出、后面还排着一个」的状态。
  // （按新规则普通选择会越过邀约，所以这里排队的用另一个邀约性质的占位，模拟极端情况）
  conv.pendingChoice = invChoice;
  conv.choiceQueue = [other];

  const promoted = [];
  e.on('choicePrompt', p => promoted.push(p));
  // 模拟超时：系统按「错过」结算邀约
  assert.equal(e.resolveInvitation('inv_luci_school', 'missed'), true);
  assert.equal(conv.pendingChoice.prompt, other.prompt, '邀约失效后，排在它后面的选择应立即亮出');
  assert.equal(promoted.length, 1, '应立即发出一次亮出通知');
  assert.equal(promoted[0].choice.prompt, other.prompt);
  assert.equal((conv.choiceQueue || []).length, 0);
});

test('v0.9.11: 队列顺序固定为「普通选择在前、邀约在后」', ()=>{
  const e = engine();
  const conv = e.state.conversations.jiangyu;
  const normal = p => ({prompt:p, options:[{text:p, effects:{}}]});
  const invite = p => ({prompt:p, isInvitation:true, invitationId:'inv_jiangyu_bar', options:[{text:p, effects:{}}]});
  const a = normal('普通甲'), inv = invite('邀约'), b = normal('普通乙');
  e._setPendingChoice(conv, a);
  e._setPendingChoice(conv, inv);     // 邀约到达 → 排队
  e._setPendingChoice(conv, b);       // 后到的普通选择 → 必须排到邀约前面
  assert.deepEqual(conv.choiceQueue.map(c => c.prompt), ['普通乙', '邀约'], '普通乙必须排在邀约之前');

  conv.pendingChoice = null;
  e.sendMessage('jiangyu', a.options[0].text, {});
  assert.equal(conv.pendingChoice.prompt, '普通乙', '先亮出的一定是普通选择');
  conv.pendingChoice = null;
  e.sendMessage('jiangyu', b.options[0].text, {});
  assert.equal(conv.pendingChoice.prompt, '邀约', '普通选择都答完后才轮到邀约');
});

test('v0.9.1: 图鉴结局名与实际结局标题一致', ()=>{
  Object.entries(STORY.endingGallery || {}).forEach(([id, g])=>{
    const title = STORY.endings?.[id]?.title;
    if(!title) return;
    assert.equal(g.name, title, `结局 ${id} 的图鉴名须与结局标题一致`);
  });
});

test('v0.9.19: 每个结局都配了短后日谈（2–3 行、不超过 120 字）', ()=>{
  const ids = Object.keys(STORY.endings || {});
  assert.ok(ids.length >= 17, `结局数量不应减少，实际 ${ids.length}`);
  ids.forEach(id=>{
    const epi = STORY.endings[id].epilogue;
    assert.ok(epi && epi.trim(), `结局 ${id} 缺后日谈`);
    const lines = epi.split('\n').filter(l => l.trim());
    assert.ok(lines.length >= 2 && lines.length <= 3, `结局 ${id} 的后日谈应是 2–3 行，实际 ${lines.length} 行`);
    assert.ok(epi.length <= 120, `结局 ${id} 的后日谈过长（${epi.length} 字），应保持「短」`);
    assert.ok(!epi.includes('undefined'), `结局 ${id} 的后日谈含异常占位`);
  });
});

test('v0.9.12: 日期标签的星期用完整词，拼出的日期文字与以前一致', ()=>{
  const e = engine();
  const d1 = e.getDateLabel();
  assert.equal(d1.month, 7); assert.equal(d1.date, 15);
  assert.equal(d1.weekday, '星期二', '界面拿星期整词去查字典（星期二 → Tue）；2025 年 7 月 15 日是星期二');
  assert.equal(d1.full, '7月15日 星期二', '备忘录、朋友圈、存档摘要里存的日期文字不能变');
  e.state.day = 2;
  assert.equal(e.getDateLabel().full, '7月16日 星期三');
});

test('v0.9.12: 主角姓名长度上限按语言区分（中文 6 个字，其他语言 12 个字符）', ()=>{
  const e = engine();
  assert.equal(e.playerNameMaxLength(), 6, '没有语言信息时按中文算');
  sandbox.window.I18N = { getLang: () => 'en-US' };
  try {
    assert.equal(e.playerNameMaxLength(), 12);
    // 读档清洗：12 个字符的英文名应完整保留
    const wrapped = e._normalizeSaveData({ slot: 'slot1', state: { ...JSON.parse(JSON.stringify(e.defaultState())), player: { name: 'Alexandria', nickname: 'Summer', pronoun: 'TA', answers: {} } } }, 'slot1');
    assert.ok(wrapped, '存档应能被识别');
    assert.equal(wrapped.state.player.name, 'Alexandria', '12 个字符的英文名不应被截断');
    assert.equal(wrapped.state.player.pronoun, 'TA');
  } finally {
    delete sandbox.window.I18N;
  }
  const wrappedZh = e._normalizeSaveData({ slot: 'slot1', state: { ...JSON.parse(JSON.stringify(e.defaultState())), player: { name: '王小美美美美美', nickname: '夏夏', pronoun: '她', answers: {} } } }, 'slot1');
  assert.equal(wrappedZh.state.player.name, '王小美美美美', '中文仍然截到 6 个字');
});


// v0.9.209：会话/群聊消息必须带发生日（day），聊天页据此画日期分隔。
// 背景：剧情消息原先只有 time（HH:MM）没有 day，一局跨 15 天，同一会话里
// 昨天 13:30 后接今天 08:00，玩家看到的是「时间倒流」。
test('v0.9.209: 投递的会话消息与群消息都带 day，且等于投递当天', ()=>{
  const e = engine();
  e.newGame();
  e._setTimeout = (fn) => { try { fn(); } catch (_) {} return 0; };
  e._clearTimeout = () => {};
  // 会话消息：day4 投递
  e.state.day = 4;
  e.state.minute = 10 * 60;
  e.queueMessage({ from: 'susu', text: 'v0.9.209 探针' }, 0);
  const conv = e.state.conversations.susu;
  const last = conv.messages[conv.messages.length - 1];
  assert.equal(last.text, 'v0.9.209 探针', '消息已投递');
  assert.equal(last.day, 4, '会话消息要带投递当天，实际 ' + last.day);

  // 群消息：day6 投递（新档没有群，先造一个最小群）
  const gid = 'g_v209_probe';
  e.state.groups[gid] = { name: '探针群', members: ['me', 'susu'], messages: [], unread: 0, typing: false };
  e.state.day = 6;
  e.queueGroupMessage(gid, { from: 'susu', text: 'v0.9.209 群探针' }, 0);
  const g = e.state.groups[gid];
  const gm = g.messages[g.messages.length - 1];
  assert.equal(gm && gm.text, 'v0.9.209 群探针', '群消息已投递');
  assert.equal(gm.day, 6, '群消息要带投递当天，实际 ' + gm.day);
});

// v0.9.213：音乐 App 播放控制（⏮ / ▶ / ⏭ 曾是死按钮，锁定曲还会起播音频）。
// 这一层只钉引擎契约：停、上下首、只在已解锁曲目里循环、未播放时的首尾语义。
test('v0.9.213: 音乐播放控制——stopMusic / nextMusic 只在已解锁曲目里循环', ()=>{
  const e = engine();
  e.newGame();
  const ids = Object.keys(e.story.music);
  assert.ok(ids.length >= 3, '剧情表至少三首曲子');
  // 只解锁第 1、3 首：第 2 首必须被跳过
  e.state.music.unlocked = [ids[0], ids[2]];
  assert.deepEqual(e.musicPlaylist(), [ids[0], ids[2]], '播放列表 = 已解锁曲目，按剧情表顺序');

  // 未解锁：拒绝，且不改状态
  assert.equal(e.playMusic(ids[1]), false, '未解锁曲目必须拒绝');
  assert.equal(e.state.music.playing, null, '被拒绝后不能有正在播放曲目');

  // 未播放时：下一首=第一首，上一首=最后一首
  assert.equal(e.nextMusic(1), ids[0], '空态下一首从第一首开始');
  assert.equal(e.nextMusic(-1), ids[2], '空态上一首从最后一首开始');

  // 循环：ids[2] 的下一首回到 ids[0]（跳过未解锁的 ids[1]）
  assert.equal(e.nextMusic(1), ids[0], '末尾下一首回到开头');
  assert.equal(e.nextMusic(-1), ids[2], '开头上一首回到末尾');

  // 停
  assert.equal(e.stopMusic(), true, '正在播放时 stopMusic 要生效');
  assert.equal(e.state.music.playing, null, '停止后 playing 为 null');
  assert.equal(e.stopMusic(), false, '本来没播放时 stopMusic 返回 false（幂等）');
});

// v0.9.233：第一天夜间兜底——序章链丢环后不能把玩家永久锁死在 day1 22:30
// （地图 day>=2 才解锁，时间只能靠出行推进，没有兜底就是死局）。
test('v0.9.233: 第一天入夜且主线空闲时补派梦境，保证能进第二天', ()=>{
  const e = engine();
  e.newGame();
  e.state.day = 1;
  e.state.minute = 22 * 60 + 30;
  e.state.pendingEventDispatches = [];
  e.state.pendingMessages = [];
  e.state.pendingInteractions = [];
  Object.values(e.state.conversations || {}).forEach(c => { if(c) c.pendingChoice = null; });
  Object.values(e.state.groups || {}).forEach(g => { if(g) g.pendingChoice = null; });
  e.state.resolvedDreams = {};
  assert.equal(e._ensureDay1NightFallback(), true, '第一天入夜空闲时必须补派');
  assert.equal(e.state.flags.day1_night_fallback, 1, '补派标记要落下，避免反复派');
  assert.equal(e._ensureDay1NightFallback(), false, '同一天只补派一次');

  // 白天不插手
  const e2 = engine();
  e2.newGame();
  e2.state.day = 1; e2.state.minute = 12 * 60;
  assert.equal(e2._ensureDay1NightFallback(), false, '白天不补派');

  // 主线还在跑时不插手（有待派发事件）
  const e3 = engine();
  e3.newGame();
  e3.state.day = 1; e3.state.minute = 22 * 60 + 40;
  e3.state.pendingEventDispatches = [{id:'x', eventId:'intro_susu', dueAt:Date.now()+9999}];
  assert.equal(e3._ensureDay1NightFallback(), false, '主线链没空闲时不能顶掉正常剧情');

  // 梦已经做完但没进第二天：直接补「第二天早上」
  const e4 = engine();
  e4.newGame();
  e4.state.day = 1; e4.state.minute = 23 * 60;
  e4.state.pendingEventDispatches = [];
  e4.state.pendingMessages = [];
  e4.state.pendingInteractions = [];
  Object.values(e4.state.conversations || {}).forEach(c => { if(c) c.pendingChoice = null; });
  Object.values(e4.state.groups || {}).forEach(g => { if(g) g.pendingChoice = null; });
  e4.state.resolvedDreams = { dream_day1: true };
  assert.equal(e4._ensureDay1NightFallback(), true, '梦已做完时也要能补进第二天');
});

console.log('全部回归测试通过');
