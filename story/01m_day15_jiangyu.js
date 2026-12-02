/* ===== 霓虹心事 · 剧情数据：第 15 天 · 江屿两条链 =====
 * v0.9.29：从 01m_day15.js 按线拆出，内容逐字未改（行为零变化）。
 * 结构：专属 5 个事件（独行 2 个）→ 共用 day15_finish（见 01m_day15_common.js）
 * 约束：无 trigger（由引擎在 enterDay15 里手动调度）、只写 day15_* 叙述性 flag、不改好感、不碰 computeEnding。
 */
// —— 江屿：good / normal / hidden 合用。雾港不卖酒了，隔壁便利店开业 ——
STORY.events['day15_jiangyu'] = {
  type:'message_batch', delay:1,
  messages:[
    {from:'narrator', text:'（第 15 天。雾港的卷帘门拉到一半，门口堆着拆下来的吧台板。）'},
    {from:'narrator', text:'（隔壁便利店今天开业，花篮一直摆到台阶上。他蹲在门口，往一块新木牌上拧螺丝。）', then:'day15_jiangyu_room'}
  ]
};

STORY.events['day15_jiangyu_room'] = {
  type:'message_batch', delay:1,
  messages:[
    {from:'narrator', text:'（木牌上刻着「雾港·排练室」，漆还没干。他让你帮忙扶一下。）'},
    {from:'narrator', text:'（便利店店员端来两杯试喝的咖啡，说以后就是邻居了。）'},
    {from:'jiangyu', text:'（他接过咖啡，问你要不要加糖。）', choice:{
      prompt:'先做哪一件。',
      options:[
        {text:'先挂牌子。', effects:{flags:{day15_jiangyu_sign:1}, thenEvent:'day15_jiangyu_sign'}, hint:'把牌子扶正'},
        {text:'先喝咖啡。', effects:{flags:{day15_jiangyu_coffee:1}, thenEvent:'day15_jiangyu_coffee'}, hint:'接过来喝一口'}
      ]
    }}
  ]
};

STORY.events['day15_jiangyu_sign'] = {
  type:'message_batch', delay:1,
  messages:[
    {from:'narrator', text:'（你把牌子扶正，他拧上最后一颗螺丝。卷帘门被推上去，里面空了，但灯全亮着。）'},
    {from:'jiangyu', text:'以后不卖酒了。排练，谁来都行。', then:'day15_jiangyu_close'}
  ]
};

STORY.events['day15_jiangyu_coffee'] = {
  type:'message_batch', delay:1,
  messages:[
    {from:'narrator', text:'（你接过咖啡，烫得换了一只手。他笑了一下，把螺丝先放下。）'},
    {from:'narrator', text:'（店员问牌子要不要挂在门口。他说，挂，今天就挂。）', then:'day15_jiangyu_close'}
  ]
};

STORY.events['day15_jiangyu_close'] = {
  type:'message_batch', delay:1,
  messages:[
    {from:'narrator', text:'（中午，便利店的开业广播响了三遍。他站在门口，没有把卷帘门拉下来。）'},
    {from:'jiangyu', text:'明天也开。', then:'day15_finish'}
  ]
};

// —— 江屿 BAD：招牌卸下、点唱机拉走，新租客来装便利店的灯箱 ——
STORY.events['day15_jiangyu_bad'] = {
  type:'message_batch', delay:1,
  messages:[
    {from:'narrator', text:'（第 15 天。雾港的招牌靠在墙边，字朝里。点唱机昨天被拉走了。）'},
    {from:'narrator', text:'（新租客在量门宽，准备装便利店的灯箱。他站在台阶上，手里是一串钥匙。）', then:'day15_jiangyu_bad_room'}
  ]
};

STORY.events['day15_jiangyu_bad_room'] = {
  type:'message_batch', delay:1,
  messages:[
    {from:'narrator', text:'（钥匙一把一把从环上卸下来：卷帘门、后门、仓库。卸到最后一把，他停了一下。）'},
    {from:'narrator', text:'（店员问他要不要留一把。）', choice:{
      prompt:'最后一把怎么办。',
      options:[
        {text:'留着。', effects:{flags:{day15_jiangyu_bad_keep:1}, thenEvent:'day15_jiangyu_bad_keep'}, hint:'万一还有东西没拿'},
        {text:'都交了吧。', effects:{flags:{day15_jiangyu_bad_return:1}, thenEvent:'day15_jiangyu_bad_return'}, hint:'一把也不留'}
      ]
    }}
  ]
};

STORY.events['day15_jiangyu_bad_keep'] = {
  type:'message_batch', delay:1,
  messages:[
    {from:'narrator', text:'（他把最后一把放回口袋，说万一还有东西没拿。其实仓库昨天就清空了。）'},
    {from:'narrator', text:'（新租客给灯箱通上电，白光落在他脸上，他眯了一下眼。）', then:'day15_jiangyu_bad_close'}
  ]
};

STORY.events['day15_jiangyu_bad_return'] = {
  type:'message_batch', delay:1,
  messages:[
    {from:'narrator', text:'（他把整串钥匙放进新租客手里，说卷帘门有点卡，往上抬的时候要托一下。）'},
    {from:'narrator', text:'（新租客说谢谢。他说不客气，像在说别人的事。）', then:'day15_jiangyu_bad_close'}
  ]
};

STORY.events['day15_jiangyu_bad_close'] = {
  type:'message_batch', delay:1,
  messages:[
    {from:'narrator', text:'（你走出两条街，手机响了一声。是他发来的：钥匙交了。）'},
    {from:'narrator', text:'（你站在便利店门口，听见里面在放一首很吵的歌。）', then:'day15_finish'}
  ]
};
