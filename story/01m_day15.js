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

// 共用收尾：引擎按 afterEndingDay 决定这一个是第 15 天
STORY.events['day15_finish'] = {
  type:'after_ending', delay:0
};
