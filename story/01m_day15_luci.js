/* ===== 霓虹心事 · 剧情数据：第 15 天 · 陆辞两条链 =====
 * v0.9.29：从 01m_day15.js 按线拆出，内容逐字未改（行为零变化）。
 * 结构：专属 5 个事件（独行 2 个）→ 共用 day15_finish（见 01m_day15_common.js）
 * 约束：无 trigger（由引擎在 enterDay15 里手动调度）、只写 day15_* 叙述性 flag、不改好感、不碰 computeEnding。
 */
// —— 陆辞：good / normal / hidden 合用。第一次拍一张不是偷拍的合照 ——
STORY.events['day15_luci'] = {
  type:'message_batch', delay:1,
  messages:[
    {from:'narrator', text:'（第 15 天。照相馆十点开门，他在台阶上等，衬衫上没有药水味。）'},
    {from:'narrator', text:'（手里捏着一张纸条，上面写着要拍几寸、蓝底、两个人。）', then:'day15_luci_room'}
  ]
};

STORY.events['day15_luci_room'] = {
  type:'message_batch', delay:1,
  messages:[
    {from:'narrator', text:'（背景是一块洗得发白的蓝布。摄影师让你们坐近一点，说肩膀要挨着。）'},
    {from:'narrator', text:'（快门响的时候，他没有看镜头。他在看你。）'},
    {from:'narrator', text:'（摄影师说这张废了，重来。他说，不用，就这张。店员把取片单推过来，问加洗几张。）', choice:{
      prompt:'取片单上要写几张。',
      options:[
        {text:'加洗两张。', effects:{flags:{day15_luci_two:1}, thenEvent:'day15_luci_two'}, hint:'一张给他，一张留着'},
        {text:'只要一张。', effects:{flags:{day15_luci_one:1}, thenEvent:'day15_luci_one'}, hint:'一张就够了'}
      ]
    }}
  ]
};

STORY.events['day15_luci_two'] = {
  type:'message_batch', delay:1,
  messages:[
    {from:'luci', text:'一张放钱包。另一张放暗房。'},
    {from:'narrator', text:'（你想说暗房会受潮。他已经把两张都写进单子里了。）', then:'day15_luci_close'}
  ]
};

STORY.events['day15_luci_one'] = {
  type:'message_batch', delay:1,
  messages:[
    {from:'luci', text:'一张就够了。'},
    {from:'narrator', text:'（你把单子接过来，在背面写了日期。他看了一眼，没有问为什么。）', then:'day15_luci_close'}
  ]
};

STORY.events['day15_luci_close'] = {
  type:'message_batch', delay:1,
  messages:[
    {from:'narrator', text:'（取片要三天。出门的时候，他把回执折好，放进衬衫口袋。）'},
    {from:'luci', text:'十年。第一天。', then:'day15_finish'}
  ]
};

// —— 陆辞 BAD：空号之后，你把那卷底片送去冲印店 ——
STORY.events['day15_luci_bad'] = {
  type:'message_batch', delay:1,
  messages:[
    {from:'narrator', text:'（第 15 天。你把那卷底片送到照相馆，店员接过去，对着光看了看。）'},
    {from:'narrator', text:'（「这卷放很久了吧。」她说，「要不要加急？」）', then:'day15_luci_bad_room'}
  ]
};

STORY.events['day15_luci_bad_room'] = {
  type:'message_batch', delay:1,
  messages:[
    {from:'narrator', text:'（价目表贴在柜台上，加急那一栏用红笔圈过。她等着你回答。）'},
    {from:'narrator', text:'（玻璃柜里摆着别人取走的照片，一张张朝外。）', choice:{
      prompt:'这卷要不要加急。',
      options:[
        {text:'加急。', effects:{flags:{day15_luci_bad_rush:1}, thenEvent:'day15_luci_bad_rush'}, hint:'两个小时后来取'},
        {text:'不急，放着。', effects:{flags:{day15_luci_bad_wait:1}, thenEvent:'day15_luci_bad_wait'}, hint:'让它再放一阵'}
      ]
    }}
  ]
};

STORY.events['day15_luci_bad_rush'] = {
  type:'message_batch', delay:1,
  messages:[
    {from:'narrator', text:'（加急要两个小时。你在对面的快餐店坐了两个小时，可乐的冰化完了。）'},
    {from:'narrator', text:'（取片的时候，店员说，这卷大部分是空的。只有一张有人。）', then:'day15_luci_bad_close'}
  ]
};

STORY.events['day15_luci_bad_wait'] = {
  type:'message_batch', delay:1,
  messages:[
    {from:'narrator', text:'（你说不急。她给你开了一张单子，说一个月不来取，就处理掉。）'},
    {from:'narrator', text:'（你把单子夹进书里。回家的路上，你想起他洗杯子时倒扣的样子。）', then:'day15_luci_bad_close'}
  ]
};

STORY.events['day15_luci_bad_close'] = {
  type:'message_batch', delay:1,
  messages:[
    {from:'narrator', text:'（晚上，手机响了一声。是照相馆的取片提醒：您有一卷胶片尚未取件。）'},
    {from:'narrator', text:'（你看着那行字，没有回复。）', then:'day15_finish'}
  ]
};
