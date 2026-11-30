/* ===== 霓虹心事 · 剧情数据：day8-14 路线专属（v0.9.5）=====
 * 每条线 2 条专属事件（day9/day11），依赖 trigger.route 与 v0.9.5 调度隔离。
 */

// ===== 沈砚之线 =====
STORY.events['day9_shenyan_preview'] = {
  type:'message_batch', delay:1,
  trigger:{ deferWhenBusy:true, day:7, hour:18, route:'shenyan' },
  messages:[
    {from:'shenyan', text:'预展今晚只开给内部。你要不要来？灯还没调完。', choice:{
      auto:true,
      prompt:'展厅的灯只亮了一半。',
      options:[
        {text:'留下来看', effects:{affection:{shenyan:1}, personality:{emotional:1}, thenEvent:'day9_shenyan_preview_yes'}, reply:'（空展厅里只有你们两个人。他关掉最后一排灯。）'},
        {text:'先回家', effects:{affection:{shenyan:1}, personality:{rational:1}, thenEvent:'day9_shenyan_preview_no'}, reply:'（你走到地铁口。他发来一张照片：展厅只剩一盏灯。）'}
      ]
    }}
  ]
};
STORY.events['day9_shenyan_preview_yes'] = {
  type:'message_batch', delay:2,
  messages:[{from:'shenyan', text:'灯全关的时候，画反而更清楚。……你也是。'}]
};
STORY.events['day9_shenyan_preview_no'] = {
  type:'message_batch', delay:2,
  messages:[{from:'shenyan', text:'那盏灯我留着。下次你来了再关。'}]
};
STORY.events['day11_shenyan_critic'] = {
  type:'message_batch', delay:1,
  trigger:{ deferWhenBusy:true, day:7, hour:20, route:'shenyan' },
  messages:[
    {from:'shenyan', text:'评论家提前到了。我本来打算一个人应付——你如果在，站在我旁边就好。', choice:{
      auto:true,
      prompt:'会客室的门开着。',
      options:[
        {text:'站他旁边', effects:{affection:{shenyan:1}, personality:{active:1}, thenEvent:'day11_shenyan_critic_yes'}, reply:'（他介绍你时，语气比平时慢。评论家看了你一眼。）'},
        {text:'让他处理', effects:{affection:{shenyan:1}, personality:{independent:1}, thenEvent:'day11_shenyan_critic_no'}, reply:'（你留在办公室。半小时后他回来说：谈成了。）'}
      ]
    }}
  ]
};
STORY.events['day11_shenyan_critic_yes'] = {
  type:'message_batch', delay:2,
  messages:[{from:'shenyan', text:'他说这个展"有温度"。我知道温度是哪儿来的。'}]
};
STORY.events['day11_shenyan_critic_no'] = {
  type:'message_batch', delay:2,
  messages:[{from:'shenyan', text:'谈成了。下次这种场合，我还是希望你也在。'}]
};

// ===== 陆辞线 =====
STORY.events['day9_luci_negative'] = {
  type:'message_batch', delay:1,
  trigger:{ deferWhenBusy:true, day:9, hour:10, route:'luci' },
  messages:[
    {from:'luci', text:'有卷底片划伤了。可能是那天赶时间。我想重拍一次，你还愿意当模特吗？', choice:{
      auto:true,
      prompt:'暗房的红灯亮着。',
      options:[
        {text:'陪他重拍', effects:{affection:{luci:1}, personality:{emotional:1}, thenEvent:'day9_luci_negative_yes'}, reply:'（你们拍到天完全黑。他说：这次比上次好。）'},
        {text:'改天吧', effects:{affection:{luci:1}, personality:{rational:1}, thenEvent:'day9_luci_negative_no'}, reply:'（他把相机收进包里。划伤的那张，他说留着。）'}
      ]
    }}
  ]
};
STORY.events['day9_luci_negative_yes'] = {
  type:'message_batch', delay:2,
  messages:[{from:'luci', text:'同一张脸，第二次拍，感觉不一样。你比第一次放松了。'}]
};
STORY.events['day9_luci_negative_no'] = {
  type:'message_batch', delay:2,
  messages:[{from:'luci', text:'划伤的地方像一道闪电。也许它本来就该这样。'}]
};
STORY.events['day11_luci_exhibit'] = {
  type:'message_batch', delay:1,
  trigger:{ deferWhenBusy:true, day:9, hour:15, route:'luci' },
  messages:[
    {from:'luci', text:'摄影展下周开幕。我留了一张票给你——不是工作票，是私人票。', choice:{
      auto:true,
      prompt:'一张票压在相机包上。',
      options:[
        {text:'去', effects:{affection:{luci:1}, personality:{emotional:1}, thenEvent:'day11_luci_exhibit_yes'}, reply:'（展厅最里面那张，标签上写着你的名字。）'},
        {text:'不去', effects:{affection:{luci:1}, personality:{independent:1}, thenEvent:'day11_luci_exhibit_no'}, reply:'（他说没关系。后来你收到一本展册，扉页有字。）'}
      ]
    }}
  ]
};
STORY.events['day11_luci_exhibit_yes'] = {
  type:'message_batch', delay:2,
  messages:[{from:'luci', text:'那张照片叫《九年》。你站在它前面的时候，我按下快门了吗？'}]
};
STORY.events['day11_luci_exhibit_no'] = {
  type:'message_batch', delay:2,
  messages:[{from:'luci', text:'扉页那句是：给没来的人。'}]
};

// ===== 江屿线 =====
STORY.events['day9_jiangyu_lyric'] = {
  type:'message_batch', delay:1,
  trigger:{ deferWhenBusy:true, day:9, hour:20, route:'jiangyu' },
  messages:[
    {from:'jiangyu', text:'歌词卡在第二段。写不下去。你要不要来听听，顺便告诉我它缺什么？', choice:{
      auto:true,
      prompt:'排练室的窗开着，风把谱子吹起一角。',
      options:[
        {text:'去听', effects:{affection:{jiangyu:1}, personality:{emotional:1}, thenEvent:'day9_jiangyu_lyric_yes'}, reply:'（他唱到卡住的地方停下。你说：缺一句真话。他笑了。）'},
        {text:'给点建议', effects:{affection:{jiangyu:1}, personality:{rational:1}, thenEvent:'day9_jiangyu_lyric_no'}, reply:'（你发了三行字。他回：这句我留着。）'}
      ]
    }}
  ]
};
STORY.events['day9_jiangyu_lyric_yes'] = {
  type:'message_batch', delay:2,
  messages:[{from:'jiangyu', text:'真话最难写。……那第二段，就写你刚才那句话。'}]
};
STORY.events['day9_jiangyu_lyric_no'] = {
  type:'message_batch', delay:2,
  messages:[{from:'jiangyu', text:'三行字，比我一晚上写的都准。'}]
};
STORY.events['day11_jiangyu_stage'] = {
  type:'message_batch', delay:1,
  trigger:{ deferWhenBusy:true, day:9, hour:21, route:'jiangyu' },
  messages:[
    {from:'jiangyu', text:'周五有个小场，唱三首。票不多，给你留了一张。', choice:{
      auto:true,
      prompt:'手机里躺着一张电子票。',
      options:[
        {text:'去', effects:{affection:{jiangyu:1}, personality:{active:1}, thenEvent:'day11_jiangyu_stage_yes'}, reply:'（台下很挤。他唱到第二首时，看向你这边。）'},
        {text:'不去', effects:{affection:{jiangyu:1}, personality:{independent:1}, thenEvent:'day11_jiangyu_stage_no'}, reply:'（演出结束后他发来一段录音：第三首，留给没来的人。）'}
      ]
    }}
  ]
};
STORY.events['day11_jiangyu_stage_yes'] = {
  type:'message_batch', delay:2,
  messages:[{from:'jiangyu', text:'第二首是《夏》的旧版本。唱到一半我才发现，我在看你。'}]
};
STORY.events['day11_jiangyu_stage_no'] = {
  type:'message_batch', delay:2,
  messages:[{from:'jiangyu', text:'第三首没唱。留着，等你在的时候。'}]
};
// ===== v0.9.13：day10–12 保底过渡内容 =====
// 背景：finaleGate 改为「只压最终抉择」后，day4–12 对任何回复节奏都可见；
// 原来 day10–12 只有通用日常，三条男主线在这三天没有任何专属内容，故补齐。
// 每个事件都放在「快玩家也一定还没结局」的区间内（快玩家第 13 天 0 点结局）。

// day5：消掉 validate:story 的「day5 时间事件仅 1 条」警告
STORY.events['day5_store_light'] = {
  type:'message_batch', delay:0,
  trigger:{ day:5, hour:20 },
  messages:[
    {from:'susu', text:'楼下便利店关东煮半价，去不去？我十分钟后到，过时不候。', choice:{
      prompt:'晚上八点，便利店的热气把玻璃糊白了。',
      options:[
        {text:'去，顺便买瓶热牛奶', effects:{personality:{active:1}, flags:{store_light:1}}, hint:'出门'},
        {text:'今晚算了，我想早点睡', effects:{personality:{passive:1}}, hint:'留在屋里'}
      ]
    }}
  ]
};

// 沈砚之线：把「替你安排好一切」摆到台面上
STORY.events['day10_shenyan_itinerary'] = {
  type:'message_batch', delay:0,
  trigger:{ deferWhenBusy:true, day:10, hour:21, route:'shenyan' },
  messages:[
    {from:'shenyan', text:'下周的行程我排好了，发你。周三晚上那栏我空着——留给你自己填。', choice:{
      prompt:'表格做得漂亮，连你没说出口的安排都替你想好了。',
      options:[
        {text:'谢谢，但周三我自己安排', effects:{affection:{shenyan:1}, personality:{independent:2}, flags:{shenyan_boundary_10:1}}, hint:'划一条线'},
        {text:'你排得比我好，就按这个来', effects:{affection:{shenyan:2}, personality:{passive:1}}, hint:'顺着他'}
      ]
    }}
  ]
};
STORY.events['day12_shenyan_empty_hall'] = {
  type:'message_batch', delay:0,
  trigger:{ deferWhenBusy:true, day:12, hour:16, route:'shenyan' },
  messages:[
    {from:'shenyan', text:'展厅明天开幕。现在里面只有灯，和我。要不要来看看没有观众的样子？', choice:{
      prompt:'开幕前夜，空展厅。',
      options:[
        {text:'去。我想看看没有观众的你', effects:{affection:{shenyan:2}, personality:{emotional:1}, flags:{shenyan_empty_hall:1}}, hint:'走进空的展厅'},
        {text:'明天开幕再见吧', effects:{personality:{rational:1}}, hint:'留到明天'}
      ]
    }}
  ]
};

// 陆辞线：暗房、胶卷、不敢拍的最后一张
STORY.events['day10_luci_contact_sheet'] = {
  type:'message_batch', delay:0,
  trigger:{ deferWhenBusy:true, day:10, hour:20, route:'luci' },
  messages:[
    {from:'luci', text:'洗了一整卷。三十六张，三十五张是你。最后一张是空的，我留着。', choice:{
      prompt:'接触印样摊在桌上，像一段不敢说出口的话。',
      options:[
        {text:'那最后一格，留给我来拍', effects:{affection:{luci:2}, personality:{active:1}, flags:{luci_last_frame:1}}, hint:'接过相机'},
        {text:'别浪费胶卷', effects:{personality:{passive:1}}, hint:'把话岔开'}
      ]
    }}
  ]
};
STORY.events['day12_luci_night_walk'] = {
  type:'message_batch', delay:0,
  trigger:{ deferWhenBusy:true, day:12, hour:20, route:'luci' },
  messages:[
    {from:'luci', text:'今晚不拍照。就走路。你走多慢，我就走多慢。', choice:{
      prompt:'他把相机留在家里了。',
      options:[
        {text:'那就走到天亮', effects:{affection:{luci:2}, personality:{emotional:1}, flags:{luci_walk_dawn:1}}, hint:'不设终点'},
        {text:'走一圈就回去', effects:{personality:{rational:1}}, hint:'按点回家'}
      ]
    }}
  ]
};

// 江屿线：没名字的酒、撕下来的最后一页
STORY.events['day10_jiangyu_unnamed'] = {
  type:'message_batch', delay:0,
  trigger:{ deferWhenBusy:true, day:10, hour:20, route:'jiangyu' },
  messages:[
    {from:'jiangyu', text:'新调了一杯，没名字。你给起一个，我就写进菜单。', choice:{
      prompt:'杯口浮着一层很薄的盐。',
      options:[
        {text:'叫「还没想好」', effects:{affection:{jiangyu:2}, personality:{independent:1}, flags:{jiangyu_unnamed:1}}, hint:'留白'},
        {text:'叫「等一个人」', effects:{affection:{jiangyu:2}, personality:{emotional:1}}, hint:'把话说破'}
      ]
    }}
  ]
};
STORY.events['day12_jiangyu_lyric_book'] = {
  type:'message_batch', delay:0,
  trigger:{ deferWhenBusy:true, day:12, hour:19, route:'jiangyu' },
  messages:[
    {from:'jiangyu', text:'歌词本给你。最后一页我撕下来了——那句还没写完，等你想听的时候我再补。', choice:{
      prompt:'本子边缘有反复擦写的痕迹。',
      options:[
        {text:'现在就补', effects:{affection:{jiangyu:2}, personality:{active:1}, flags:{jiangyu_last_line:1}}, hint:'要一个答案'},
        {text:'留着，等一个更好的时机', effects:{personality:{rational:1}}, hint:'留一个余地'}
      ]
    }}
  ]
};

/* ===== v0.9.20：day10–12 密度补齐（四线各 1 条，纯新增，不改既有事件）=====
 * 背景（2026-11-29 实测触达统计）：day10–12 三段里，独行 5 条、男主线 12 条（15 个可触发位），
 *       四线密度不均，男主线玩家在 day10 之后明显「没消息可回」。
 * 做法：每条线补一条**安静的日常**（不是主线节点、不带 flag 进结局判定），
 *       时间挑各线还没占用的整点（沈 day11 9 / 陆 day10 12 / 江 day12 9 / 独行 day12 13）。
 * 约束：全部带 deferWhenBusy，主线忙时让路；不写任何 computeEnding 用到的 flag。
 */
STORY.events['day11_shenyan_broken_ac'] = {
  type:'message_batch', delay:0,
  trigger:{ deferWhenBusy:true, day:11, hour:9, route:'shenyan' },
  messages:[
    {from:'shenyan', text:'展厅空调坏了，维修要下午才来。现在我一个人坐在三十度的房间里，等一幅画干。', choice:{
      prompt:'他说得很平，但这条消息是发给你的。',
      options:[
        {text:'我带两瓶冰水过去', effects:{affection:{shenyan:2}, personality:{active:1}, thenEvent:'day11_shenyan_broken_ac_yes'}, hint:'过去陪他'},
        {text:'热就开窗，别硬撑', effects:{affection:{shenyan:1}, personality:{rational:1}, thenEvent:'day11_shenyan_broken_ac_no'}}
      ]
    }}
  ]
};
STORY.events['day11_shenyan_broken_ac_yes'] = {
  type:'message_batch', delay:1,
  messages:[{from:'narrator', text:'（你到的时候，他正把衬衫袖子卷到手肘。冰水递过去，他先贴在脸上，才说了句谢谢。）'}]
};
STORY.events['day11_shenyan_broken_ac_no'] = {
  type:'message_batch', delay:1,
  messages:[{from:'narrator', text:'（他回了个「好」。半小时后发来一张照片：窗开着，画前面摆了一把椅子。）'}]
};
STORY.events['day10_luci_darkroom_lunch'] = {
  type:'message_batch', delay:0,
  trigger:{ deferWhenBusy:true, day:10, hour:12, route:'luci' },
  messages:[
    {from:'luci', text:'中午不吃了。暗房的红灯亮着，我进去就忘了时间。', choice:{
      prompt:'他大概又是一夜没睡。',
      options:[
        {text:'把饭放在暗房门口，敲两下就走', effects:{affection:{luci:2}, personality:{passive:1}, thenEvent:'day10_luci_darkroom_lunch_yes'}, hint:'不打扰'},
        {text:'拉着人先出来吃饭', effects:{affection:{luci:1}, personality:{active:1}, thenEvent:'day10_luci_darkroom_lunch_no'}, hint:'把人拽出来'}
      ]
    }}
  ]
};
STORY.events['day10_luci_darkroom_lunch_yes'] = {
  type:'message_batch', delay:1,
  messages:[{from:'narrator', text:'（晚上他发来一张空饭盒的照片，配一句：米粒有点硬。你没回，他又补了一句：但我吃完了。）'}]
};
STORY.events['day10_luci_darkroom_lunch_no'] = {
  type:'message_batch', delay:1,
  messages:[{from:'narrator', text:'（他出来时眼睛还没适应光，眯着看你。在面馆坐下，他说的第一句话是：你刚才站在门口的样子，我想拍。）'}]
};
STORY.events['day12_jiangyu_morning'] = {
  type:'message_batch', delay:0,
  trigger:{ deferWhenBusy:true, day:12, hour:9, route:'jiangyu' },
  messages:[
    {from:'jiangyu', text:'醒了没。我在楼下，买了两个包子，其中一个凉了。', choice:{
      prompt:'他很少这个点出现。',
      options:[
        {text:'下来，凉的我也吃', effects:{affection:{jiangyu:2}, personality:{emotional:1}, thenEvent:'day12_jiangyu_morning_yes'}, hint:'下楼'},
        {text:'你先吃，我再睡会儿', effects:{affection:{jiangyu:1}, personality:{passive:1}, thenEvent:'day12_jiangyu_morning_no'}}
      ]
    }}
  ]
};
STORY.events['day12_jiangyu_morning_yes'] = {
  type:'message_batch', delay:1,
  messages:[{from:'narrator', text:'（他坐在花坛边上，把还热的那个递给你，自己咬凉的。你说换一下，他摇头：凉的也行。）'}]
};
STORY.events['day12_jiangyu_morning_no'] = {
  type:'message_batch', delay:1,
  messages:[{from:'narrator', text:'（他把两个都吃了，纸袋捏成一团。中午发来一句：下次买三个。）'}]
};
STORY.events['day12_solo_noon_market'] = {
  type:'message_batch', delay:0,
  trigger:{ deferWhenBusy:true, day:12, hour:13, soloOnly:true },
  messages:[
    {from:'susu', text:'中午吃啥？我猜你又没吃。', choice:{
      prompt:'冰箱里只剩半盒酸奶。',
      options:[
        {text:'下楼买菜，自己做一顿', effects:{personality:{independent:1, rational:1}, thenEvent:'day12_solo_noon_market_yes'}, hint:'给自己做饭'},
        {text:'便利店随便对付', effects:{personality:{passive:1}, thenEvent:'day12_solo_noon_market_no'}}
      ]
    }}
  ]
};
STORY.events['day12_solo_noon_market_yes'] = {
  type:'message_batch', delay:1,
  messages:[{from:'narrator', text:'（你买了番茄和鸡蛋。锅是新的，油热过了头。吃完把碗洗了，忽然觉得这个房间像自己的了。）'}]
};
STORY.events['day12_solo_noon_market_no'] = {
  type:'message_batch', delay:1,
  messages:[{from:'narrator', text:'（关东煮的汤有点咸。你站在便利店门口吃完，把签子丢进垃圾桶，回去继续改方案。）'}]
};
