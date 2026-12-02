/* ===== 霓虹心事 · 剧情数据：第 15 天（结局之后的第三天）=====
 * v0.9.25：第一期只做沈砚一条线——hidden 与 good / normal 合用一个早晨，BAD 走专属链。
 * 结构：day15_shenyan[_bad]（两拍）→ _room（三拍 + 二选一）→ 两个分支各两拍 → _close（两拍）→ day15_finish
 * 约束：无 trigger（由引擎在 enterDay15 里手动调度）、只写 day15_* 叙述性 flag、不改好感、不碰 computeEnding。
 * 第 15 天的母题和第 14 天不同：第 14 天是「还疼」，第 15 天是「别人已经开始正常，你还没有」。
 */

// —— 沈砚：good / normal / hidden 合用。装框店里第一次被当成「林夏」介绍给外人 ——
STORY.events['day15_shenyan'] = {
  type:'message_batch', delay:1,
  messages:[
    {from:'narrator', text:'（第 15 天。装框店在巷子最里面，卷帘门刚开一半，老板蹲在门口抽烟。）'},
    {from:'narrator', text:'（画用毯子包着，靠在墙边。他站在旁边，没有催。）', then:'day15_shenyan_room'}
  ]
};

STORY.events['day15_shenyan_room'] = {
  type:'message_batch', delay:1,
  messages:[
    {from:'narrator', text:'（老板把毯子掀开一角，看了很久，烟忘了弹。）'},
    {from:'narrator', text:'（「这画的是谁？」他问。）'},
    {from:'shenyan', text:'（沈砚看了你一眼，没有立刻回答。）', choice:{
      prompt:'你要不要先开口。',
      options:[
        {text:'让他说。', effects:{flags:{day15_shenyan_let:1}, thenEvent:'day15_shenyan_say'}, hint:'把这句话交给他'},
        {text:'我自己说。', effects:{flags:{day15_shenyan_self:1}, thenEvent:'day15_shenyan_self'}, hint:'先报自己的名字'}
      ]
    }}
  ]
};

STORY.events['day15_shenyan_say'] = {
  type:'message_batch', delay:1,
  messages:[
    {from:'shenyan', text:'这是林夏。'},
    {from:'narrator', text:'（老板点点头，说画得好，人也站在旁边呢。他没有再补一句「我的模特」。）', then:'day15_shenyan_close'}
  ]
};

STORY.events['day15_shenyan_self'] = {
  type:'message_batch', delay:1,
  messages:[
    {from:'narrator', text:'（「是我。」你说。）'},
    {from:'shenyan', text:'她叫林夏。', then:'day15_shenyan_close'}
  ]
};

STORY.events['day15_shenyan_close'] = {
  type:'message_batch', delay:1,
  messages:[
    {from:'narrator', text:'（老板量了尺寸，问挂在哪面墙。沈砚说，她自己决定。）'},
    {from:'narrator', text:'（你接过单子，在落款那一栏签了自己的名字。）', then:'day15_finish'}
  ]
};

// —— 沈砚 BAD：画被买家取走，挂进别人的客厅，铜牌上只有他的名字 ——
STORY.events['day15_shenyan_bad'] = {
  type:'message_batch', delay:1,
  messages:[
    {from:'narrator', text:'（第 15 天。画室空出一面墙，钉子还留在上面，画昨天被取走了。）'},
    {from:'narrator', text:'（买家的地址压在桌上。他把车钥匙放在地址旁边，没有拦你。）', then:'day15_shenyan_bad_room'}
  ]
};

STORY.events['day15_shenyan_bad_room'] = {
  type:'message_batch', delay:1,
  messages:[
    {from:'narrator', text:'（买家的客厅很大，画挂在壁炉上方，灯打得比画室里还讲究。）'},
    {from:'narrator', text:'（标签是一块铜牌，刻着他的名字和年份。没有你。）'},
    {from:'shenyan', text:'（他站在旁边，像在等你说点什么。）', choice:{
      prompt:'你要不要看完。',
      options:[
        {text:'看完再走。', effects:{flags:{day15_shenyan_bad_stay:1}, thenEvent:'day15_shenyan_bad_stay'}, hint:'在画前多站一会儿'},
        {text:'现在就走。', effects:{flags:{day15_shenyan_bad_leave:1}, thenEvent:'day15_shenyan_bad_leave'}, hint:'不在别人家里停'}
      ]
    }}
  ]
};

STORY.events['day15_shenyan_bad_stay'] = {
  type:'message_batch', delay:1,
  messages:[
    {from:'narrator', text:'（你在画前站了很久。画里的你比现在年轻，眼睛看着画外的某个地方。）'},
    {from:'narrator', text:'（收藏家过来握手，说沈先生很少画人。你说，我知道。）', then:'day15_shenyan_bad_close'}
  ]
};

STORY.events['day15_shenyan_bad_leave'] = {
  type:'message_batch', delay:1,
  messages:[
    {from:'narrator', text:'（你转身往外走。他在门口叫了一声你的名字，你没有回头。）'},
    {from:'narrator', text:'（门厅的镜子照出你，也照出客厅里那幅画的一角。）', then:'day15_shenyan_bad_close'}
  ]
};

STORY.events['day15_shenyan_bad_close'] = {
  type:'message_batch', delay:1,
  messages:[
    {from:'shenyan', text:'标签可以改。'},
    {from:'narrator', text:'（你看着那行字，看了一会儿，把对话框删掉了。）', then:'day15_finish'}
  ]
};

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

// 共用收尾：引擎按 afterEndingDay 决定这一个是第 15 天
STORY.events['day15_finish'] = {
  type:'after_ending', delay:0
};
