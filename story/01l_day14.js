/* ===== 霓虹心事 · 剧情数据：第 14 天（结局之后的第二天）=====
 * v0.9.21：把结局屏的「后日谈」从纯静态段落，升级成可以真的再过一天。
 *
 * 结构（四线各两段 + 一个共用收尾）：
 *   day14_<route>  →（选项，只写叙述性 flag）→ day14_<route>_close → day14_finish
 *   day14_finish 是 type:'after_ending'，引擎收到就把 ended 重新置真并再落一次结局屏。
 *
 * 为什么这些事件没有 trigger：
 *   它们是引擎在 enterDay14() 里手动 scheduleEvent 的，不参与 checkTimeEvents 的时间扫描；
 *   有 trigger 反而会被 day14 的时间扫描重复命中。
 *
 * 数值约束（与 v0.9.20 的江屿摊牌一致）：
 *   只写 day14_* 叙述性 flag，不接 computeEnding、不改好感——17 个结局的可达性与分布必须逐字不变。
 *   进入本段的前提是「已经落过结局」，此时再算结局没有意义，也会把可达性测试的账搅乱。
 */

STORY.events['day14_shenyan'] = {
  type:'message_batch', delay:1,
  messages:[
    {from:'narrator', text:'（第 14 天的雨停在窗沿上。画室比平时早开了半小时——他在裱一张不大的纸。）'},
    {from:'shenyan', text:'醒了？水在那个箱子上，凉了。'},
    {from:'narrator', text:'（他没抬头。纸边被他一点点压平，像在收拾昨天没说完的话。）', choice:{
      prompt:'你要不要让他再说一次。',
      options:[
        {text:'刚才那句不算。你看着我说。', effects:{flags:{day14_shenyan_again:1}, thenEvent:'day14_shenyan_close'}, hint:'让他重复一遍'},
        {text:'不用了。我记住了。', effects:{flags:{day14_shenyan_hold:1}, thenEvent:'day14_shenyan_close'}, hint:'把话留在昨天'}
      ]
    }}
  ]
};

STORY.events['day14_shenyan_close'] = {
  type:'message_batch', delay:1,
  messages:[
    {from:'shenyan', text:'这张纸昨天夜里返潮了。今天再裱一次。'},
    {from:'narrator', text:'（他说的是纸。你听懂了，也没拆穿。）'},
    {from:'shenyan', text:'明天送去装框。你要是有空，一起来。', then:'day14_finish'}
  ]
};

STORY.events['day14_luci'] = {
  type:'message_batch', delay:1,
  messages:[
    {from:'narrator', text:'（第 14 天，暗房的红灯亮得比往常久。门开了一条缝，他在里面换药水。）'},
    {from:'luci', text:'进来记得把门关严。光会坏底片。'},
    {from:'narrator', text:'（显影盘里浮着一张还没定影的相纸，人影模糊得只剩轮廓。）', choice:{
      prompt:'这张要不要现在冲完。',
      options:[
        {text:'我看看。', effects:{flags:{day14_luci_look:1}, thenEvent:'day14_luci_close'}, hint:'蹲下去看'},
        {text:'先别冲，等我一起。', effects:{flags:{day14_luci_wait:1}, thenEvent:'day14_luci_close'}, hint:'把这一张留到下午'}
      ]
    }}
  ]
};

STORY.events['day14_luci_close'] = {
  type:'message_batch', delay:1,
  messages:[
    {from:'luci', text:'昨天那卷，我只冲出来三张。剩下的……先留着。'},
    {from:'narrator', text:'（他把相纸夹起来，水顺着边角滴回盘里，一滴一滴。）'},
    {from:'luci', text:'留着，总比冲坏了强。', then:'day14_finish'}
  ]
};

STORY.events['day14_jiangyu'] = {
  type:'message_batch', delay:1,
  messages:[
    {from:'narrator', text:'（第 14 天早上，雾港没开门。卷帘门拉了一半，他蹲在门口擦杯子。）'},
    {from:'jiangyu', text:'这么早。椅子还在里面，自己搬。'},
    {from:'narrator', text:'（吧台上放着两个杯子，一个已经倒好了，还冒着热气。）', choice:{
      prompt:'昨晚那句话，你要怎么算。',
      options:[
        {text:'那就是真的。', effects:{flags:{day14_jiangyu_true:1}, thenEvent:'day14_jiangyu_close'}, hint:'不给他退路'},
        {text:'我当没听见。', effects:{flags:{day14_jiangyu_pretend:1}, thenEvent:'day14_jiangyu_close'}, hint:'先把今天过完'}
      ]
    }}
  ]
};

STORY.events['day14_jiangyu_close'] = {
  type:'message_batch', delay:1,
  messages:[
    {from:'jiangyu', text:'今天不开门。就我们俩。'},
    {from:'narrator', text:'（他把擦干的杯子倒扣在架子上，动作比平时慢。）'},
    {from:'jiangyu', text:'明天开。你还会来吗。', then:'day14_finish'}
  ]
};

STORY.events['day14_solo'] = {
  type:'message_batch', delay:1,
  messages:[
    {from:'narrator', text:'（第 14 天，展厅开始撤。纸箱堆在门口，墙上还留着没撕干净的胶带。）'},
    {from:'susu', text:'我来帮你。别一个人弄，上次你弄到凌晨三点。'},
    {from:'narrator', text:'（她把手套戴上，站在梯子下面，等你决定先拆哪面墙。）', choice:{
      prompt:'先拆哪一面。',
      options:[
        {text:'从最里面那面开始。', effects:{flags:{day14_solo_inner:1}, thenEvent:'day14_solo_close'}, hint:'按顺序来'},
        {text:'先留着主墙，等我想好。', effects:{flags:{day14_solo_hold:1}, thenEvent:'day14_solo_close'}, hint:'再拖一天'}
      ]
    }}
  ]
};

STORY.events['day14_solo_close'] = {
  type:'message_batch', delay:1,
  messages:[
    {from:'susu', text:'其实……你要是不想拆，也可以再放两天。'},
    {from:'narrator', text:'（你把胶带撕下来，卷成一团，扔进纸箱。）'},
    {from:'narrator', text:'（墙上留下一块比周围浅的方形。光从那里照进来。）', then:'day14_finish'}
  ]
};

// 共用收尾：引擎在 applyEvent 里识别 after_ending，把 ended 重新置真并再落一次结局屏。
STORY.events['day14_finish'] = {
  type:'after_ending', delay:0
};

/* ===== v0.9.22：沈砚线 BAD END 的第 14 天（专属开场）=====
 * 问题：v0.9.21 的四线第 14 天是共用的「安静早晨」，沈砚 BAD END（镀金的笼）第二天早上
 *       他还在裱纸、还说「明天送去装框，你要是有空一起来」——把「你是他的作品」这件事洗掉了。
 * 做法：只在「路线=shenyan 且 lastEndingId 以 _bad 结尾」时，改用这一条专属链；
 *       引擎侧只多一个选路函数（_day14StartEventId），不改 ended 的任何闸门，也不碰 computeEnding。
 * 结构：bad → room（二选一）→ ask/leave 各两拍 → mid → close → day14_finish
 */
STORY.events['day14_shenyan_bad'] = {
  type:'message_batch', delay:1,
  messages:[
    {from:'narrator', text:'（第 14 天。你在一张不是床的沙发上醒过来，身上盖着他的外套，领口有松节油的味道。）'},
    {from:'narrator', text:'（画室没开灯。那幅画已经挂在最里侧的墙上，灯是单独打的，玻璃擦得很干净。）', then:'day14_shenyan_bad_room'}
  ]
};

STORY.events['day14_shenyan_bad_room'] = {
  type:'message_batch', delay:1,
  messages:[
    {from:'shenyan', text:'醒了。水在桌上，温的。'},
    {from:'narrator', text:'（他站在梯子上，正把标签钉平。标签上是两个印刷体：林夏。下面是他的名字。）'},
    {from:'shenyan', text:'今天不用摆姿势。你坐那儿就行。', choice:{
      prompt:'你要不要开口。',
      options:[
        {text:'把标签改了。写我的名字。', effects:{flags:{day14_bad_label:1}, thenEvent:'day14_shenyan_bad_ask'}, hint:'要一个署名'},
        {text:'我要走了。', effects:{flags:{day14_bad_leave:1}, thenEvent:'day14_shenyan_bad_leave'}, hint:'把门推开'}
      ]
    }}
  ]
};

STORY.events['day14_shenyan_bad_ask'] = {
  type:'message_batch', delay:1,
  messages:[
    {from:'shenyan', text:'标签是我写的。'},
    {from:'shenyan', text:'字是我的，画是我的，模特也是我的。', then:'day14_shenyan_bad_ask_2'}
  ]
};

STORY.events['day14_shenyan_bad_ask_2'] = {
  type:'message_batch', delay:1,
  messages:[
    {from:'narrator', text:'（他说这些的时候没有提高声音，像在讲一幅画的材质。）'},
    {from:'shenyan', text:'你要是想改，等你有一天画得比我好。', then:'day14_shenyan_bad_mid'}
  ]
};

STORY.events['day14_shenyan_bad_leave'] = {
  type:'message_batch', delay:1,
  messages:[
    {from:'narrator', text:'（你把外套叠好放在扶手上。他没拦，只是从梯子上下来，站到门口。）'},
    {from:'shenyan', text:'外面在下雨。', then:'day14_shenyan_bad_leave_2'}
  ]
};

STORY.events['day14_shenyan_bad_leave_2'] = {
  type:'message_batch', delay:1,
  messages:[
    {from:'shenyan', text:'你走出去，这画就永远是现在这样。磨砂的。'},
    {from:'narrator', text:'（他把门让开半步，又停住。你们之间隔着一整个画框的距离。）', then:'day14_shenyan_bad_mid'}
  ]
};

STORY.events['day14_shenyan_bad_mid'] = {
  type:'message_batch', delay:1,
  messages:[
    {from:'narrator', text:'（最后他转身，取下一块罩布，把画盖上。动作很轻，像在盖一件易碎的东西。）'},
    {from:'shenyan', text:'明天我还在这里。', then:'day14_shenyan_bad_close'}
  ]
};

STORY.events['day14_shenyan_bad_close'] = {
  type:'message_batch', delay:1,
  messages:[
    {from:'narrator', text:'（你走到楼下，回头看了一眼。那扇窗的灯还亮着，磨砂的，什么也看不见。）'},
    {from:'narrator', text:'（第 14 天的雨停得很晚。）', then:'day14_finish'}
  ]
};
