/* ===== v0.9.30：真结局实际可达路径（引擎直跑，零浏览器）=====
 * 目标不是「把状态改成 true_ending」，而是从 newGame 开始，只通过玩家可做的动作
 * （回消息、选线、赴约、抽塔罗、送礼、发动态、群聊、出行、解梦/梦魇）走到最终抉择。
 *
 * 这条路径的固定选择写死在 CHOICE_TEXT 里；任何剧情改动导致选项文案变化，测试会失败并要求复核。
 * 成功条件：route=solo、成就 >= ceil(15*0.6)=9、最终抉择走 ending_true（_compute 返回 true_ending）。
 */
export const CHOICE_TEXT = {
  '苏苏在等你的回复：': '刚到，累死了，先睡了',
  '陆辞约你晚上吃饭。': '好啊，下班联系',
  '雨越下越大。你决定：': '冲进雨里跑回家',
  '他要加你好友。': '通过',
  '沈砚之的考验。你的回复：': '好，我来盯。',
  '他想让你听。': '很好听，别急',
  '他很少主动提起自己的画。': '能看看吗？',
  '江屿邀请你听首唱。': '去。',
  '他说海边的风把他的话吹散了。': '什么话？',
  '冰箱里只剩半盒酸奶。': '下楼买菜，自己做一顿',
  '沈砚之在等你回复：': '好，我去',
  '陆辞在等你回复：': '好，我去',
  '江屿在等你回复：': '好，我去',
  '陆辞的话里似乎有别的意思。': '谢谢你啦，我会注意的',
  '苏苏在等你的决定：': '别问了，我相信他',
  '苏苏替你着急：': '去问问他',
  '晚上八点，便利店的热气把玻璃糊白了。': '去，顺便买瓶热牛奶',
  '两个男人之间的气氛微妙。': '借口去后台',
  '躺在床上，你想：': '这一周认识了三个人，不错',
  '夜风里，你的心跳漏了一拍。': '礼貌保持距离',
  '难得安静的清晨。你决定：': '出门走走，看看睡着的霓城',
  '深夜的展厅只剩你一人。': '马上就走',
  '他的语气像在陈述一个事实。': '带了，谢谢关心',
  '照片里的路被夕阳染成橘色。': '城南那条梧桐路？',
  '他说他在黑暗里待了一下午。': '洗出来的照片给我看看',
  '他在确认自己有没有失言。': '你说了一首歌的名字',
  '沈砚之想约你。': '最近有点忙…',
  '陆辞想带你去旧学校。': '现在…还不行。',
  '苏苏的问题戳中了你：': '别瞎说，我们只是朋友',
  '你的最后抉择：': '感谢，但婉拒所有暧昧',
};

export function runTrueEndingPath(e, clock, STORY, opts = {}){
  const finalChoice = opts.finalChoice || CHOICE_TEXT['你的最后抉择：'];
  const saveRoundTrip = !!opts.saveRoundTrip;
  let roundTrip = null;
  const seenChoices = [];
  const seenPrompts = new Set();
  // 固定随机源：抽塔罗的牌面/偶遇分支不再随每次运行改变；偶遇统一取消，不进入主路径。
  const originalRandom = Math.random;
  let seed = 0x9e3779b9;
  Math.random = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 0x100000000;
  };
  const advance = ms => clock.advance(ms);
  const choose = (prompt, options) => {
    seenPrompts.add(prompt);
    const want = prompt === '你的最后抉择：' ? finalChoice : CHOICE_TEXT[prompt];
    if(!want) throw new Error(`真结局路径遇到未登记选项：${prompt}；可选项：${options.map(o=>o.text).join(' | ')}`);
    const opt = options.find(o => o.text === want);
    if(!opt) throw new Error(`选项「${want}」不存在于：${prompt}`);
    return opt;
  };

  const snapshot = () => ({
    flags: JSON.parse(JSON.stringify(e.state.flags || {})),
    achievements: Object.keys(e.state.achievements || {}).sort(),
  });
  const sameJson = (a, b) => JSON.stringify(a) === JSON.stringify(b);

  e._disableAutoSave = true;
  e.newGame();
  advance(5000);

  let lastDay = 0;
  let tarotDays = 0;
  let momentDone = false;
  let giftDone = false;
  let groupDone = false;
  let exploreDone = false;

  function handleOnce(){
    if(e.state.activeDream){
      e.resolveDream(e.state.activeDream, 0);
      advance(2000);
      return true;
    }
    if(e.state.activeNightmare){
      e.resolveNightmare(e.state.activeNightmare, 0);
      advance(2000);
      return true;
    }
    // 交互优先级：选线 > 旁白选择 > 偶遇/来电。偶遇一律取消，避免随机分支污染路径。
    for(let i = 0; i < 12; i++){
      const it = e.getPendingInteractions()[0];
      if(!it) break;
      if(it.type === 'route_choice'){
        e.chooseRoute('solo');
      } else if(it.type === 'narrator_choice'){
        // v0.9.31：最终抉择前存档 → 读档 → 再从读档状态选，证明真结局不依赖内存态。
        if(saveRoundTrip && !roundTrip && it.choice.prompt === '你的最后抉择：'){
          const before = snapshot();
          const saved = e.save('slot1', {note:'true_ending_before_final'});
          const loaded = saved && e.load('slot1');
          const after = snapshot();
          roundTrip = {
            saved: !!saved,
            loaded: !!loaded,
            before,
            after,
            flagsSame: sameJson(before.flags, after.flags),
            achievementsSame: sameJson(before.achievements, after.achievements),
            beforeFlags: Object.keys(before.flags).length,
            afterFlags: Object.keys(after.flags).length,
            beforeAchievements: before.achievements.length,
            afterAchievements: after.achievements.length,
            flagDiff: [...new Set([...Object.keys(before.flags), ...Object.keys(after.flags)])]
              .filter(k => JSON.stringify(before.flags[k]) !== JSON.stringify(after.flags[k])),
            flagDiffValues: Object.fromEntries([...new Set([...Object.keys(before.flags), ...Object.keys(after.flags)])]
              .filter(k => JSON.stringify(before.flags[k]) !== JSON.stringify(after.flags[k]))
              .map(k => [k, {before: before.flags[k], after: after.flags[k]}])),
          };
          advance(2000);
          return true;   // 读档后重新取 pendingInteractions，避免继续用旧引用
        }
        const opt = choose(it.choice.prompt, it.choice.options);
        seenChoices.push({prompt:it.choice.prompt, text:opt.text});
        e.sendMessage('narrator', opt.text, e.normalizeOptionEffects(opt));
      } else if(it.type === 'encounter'){
        e.cancelPendingInteraction('encounter');
      } else if(it.type === 'call'){
        e.declineCall(it.eventId);
      } else {
        e.cancelPendingInteraction(it.type);
      }
      advance(2000);
    }
    // 会话选择（普通对话 / 邀约）
    for(const [cid, conv] of Object.entries(e.state.conversations)){
      let guard = 0;
      while(conv.pendingChoice && guard++ < 8){
        const ch = conv.pendingChoice;
        const opt = choose(ch.prompt, ch.options);
        seenChoices.push({prompt:ch.prompt, text:opt.text});
        e.sendMessage(cid, opt.text, e.normalizeOptionEffects(opt));
        advance(2000);
      }
    }
    return false;
  }

  // 玩家侧动作：每天抽塔罗；第 2 天发动态、送礼；群聊出现后发言；第 8 天起走遍六处地点。
  function sideActions(){
    if(e.state.day !== lastDay){
      lastDay = e.state.day;
      const r = e.drawTarot();
      if(r.ok) tarotDays++;
      advance(3000);
    }
    if(!momentDone && e.state.day >= 2){
      const id = e.createMyMoment('霓城的夜里，我还在找自己的位置。');
      if(id){ momentDone = true; advance(6000); }
    }
    if(!giftDone && e.state.day >= 2){
      const bought = e.buyGift('film_roll');
      if(bought.ok){
        const given = e.giveGift('shenyan', 'film_roll');
        if(given.ok) giftDone = true;
        advance(2000);
      }
    }
    if(!groupDone){
      const gid = Object.keys(e.state.groups || {})[0];
      if(gid){
        e.sendGroupMessage(gid, '我在。');
        groupDone = true;
        advance(2000);
      }
    }
    if(!exploreDone && e.state.day >= 8){
      let all = true;
      for(const loc of Object.keys(STORY.locations)){
        if(!e.goToLocation(loc)) all = false;
        advance(2000);
      }
      if(all) exploreDone = true;
    }
  }

  try {
    let guard = 0;
    while(!e.state.ended && guard++ < 24 * 30){
      sideActions();
      handleOnce();
      e.advanceTime(60);
      advance(5000);
      handleOnce();
    }
  } finally {
    Math.random = originalRandom;
  }

  const achievements = Object.keys(e.state.achievements || {});
  return {
    ended: e.state.ended,
    route: e.state.route,
    endingId: e.state.lastEndingId,
    day: e.state.day,
    achievements,
    achievementCount: achievements.length,
    tarotDays,
    momentDone,
    giftDone,
    groupDone,
    exploreDone,
    choices: seenChoices,
    prompts: [...seenPrompts],
    roundTrip,
  };
}
