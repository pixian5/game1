/* ===== 霓虹心事 · 剧情数据：彩蛋・暧昧独白・二周目变体 =====
 * 本文件由 story/01_events.js 拆分而来（v0.9.19，纯搬移，条目逐字不变）。
 * 拆分理由：原单文件 2226 行，改剧情时定位成本过高。
 * 往 STORY.events 追加，必须在 01a_events_intro.js 之后加载。
 */

Object.assign(STORY.events, {
    // ===== v0.1.7: 幽灵消息彩蛋（egg_ghost_msg 的达成条件） =====
    // 第 4 天凌晨 2 点送达——一条迟到五年的消息。advanceToNextDay 现在会补查睡眠跨过的中间小时，
    // 所以无论玩家当晚几点睡下都能收到。
    'ghost_msg_5y': {
      type:'message_batch', delay:0,
      trigger:{ day:4, hour:2 },
      effects:{ flags:{ ghost_msg_triggered:true } },
      messages:[
        {from:'luci', text:'……睡了吗？', then:'ghost_msg_5y_2'}
      ]
    },
    'ghost_msg_5y_2': {
      type:'message_batch', delay:1,
      messages:[
        {from:'luci', text:'翻旧手机，翻到五年前的一条草稿。打了很长，一直没敢发。', then:'ghost_msg_5y_3'}
      ]
    },
    'ghost_msg_5y_3': {
      type:'message_batch', delay:1,
      messages:[
        {from:'luci', text:'"今天你回头笑的样子，像整个夏天。"', then:'ghost_msg_5y_4'}
      ]
    },
    'ghost_msg_5y_4': {
      type:'message_batch', delay:1,
      messages:[
        {from:'luci', text:'迟到了五年的晚安。快睡吧，明天还要去美术馆报到。'}
      ]
    },

    // ===== v0.1.10: 暧昧度分项——深夜心动独白（tension≥10 时 23 点后触发，每角色一次） =====
    'tension_whisper_shenyan': {
      type:'message_batch', delay:0,
      effects:{ flags:{ whisper_shenyan_done: 1 } },
      messages:[
        {from:'shenyan', text:'还没睡。'},
        {from:'shenyan', text:'……美术馆的灯，替你留了一盏。'}
      ]
    },
    'tension_whisper_luci': {
      type:'message_batch', delay:0,
      effects:{ flags:{ whisper_luci_done: 1 } },
      messages:[
        {from:'luci', text:'想你想到睡不着，很幼稚吧。'},
        {from:'luci', text:'——当我没发。快睡。'}
      ]
    },
    'tension_whisper_jiangyu': {
      type:'message_batch', delay:0,
      effects:{ flags:{ whisper_jiangyu_done: 1 } },
      messages:[
        {from:'jiangyu', text:'新写的旋律，还差一句词。'},
        {from:'jiangyu', text:'词是：「深夜的风把你吹进我梦里」。睡觉。'}
      ]
    },

    // ===== v0.5.0（E3 周目）：二周目变体——引擎对 <id>_ng2 自动改道，此处只放数据 =====
    'intro_susu_ng2': {
      type:'message_batch', delay:0,
      messages:[
        {from:'susu', text:'又来霓城了？这次可看仔细点哦——有些东西，第一次会错过。', then:'intro_susu_ng2_2'}
      ]
    },
    'intro_susu_ng2_2': {
      type:'message_batch', delay:1,
      messages:[
        {from:'susu', text:'（她的语气像在打趣一个老朋友。也许，本来就是。）', then:'intro_susu_2'}
      ]
    },
    'shenyan_first_msg_ng2': {
      type:'message_batch', delay:2,
      messages:[
        {from:'shenyan', text:'林夏。我是沈砚之。', then:'shenyan_first_msg_ng2_2'}
      ]
    },
    'shenyan_first_msg_ng2_2': {
      type:'message_batch', delay:0,
      messages:[
        {from:'shenyan', text:'……感觉像是第三次自我介绍。抱歉，我最近总想起一些没道理的事。', then:'shenyan_first_msg_2'}
      ]
    },
    'luci_reunion_msg_ng2': {
      type:'message_batch', delay:0,
      messages:[
        {from:'luci', text:'听说你回霓城了！', then:'luci_reunion_msg_ng2_2'}
      ]
    },
    'luci_reunion_msg_ng2_2': {
      type:'message_batch', delay:1,
      messages:[
        {from:'luci', text:'这次换我先到校门口。九年的事，我们边走边说。', then:'luci_reunion_msg_3'}
      ]
    },
    'jiangyu_first_msg_ng2': {
      type:'message_batch', delay:1,
      messages:[
        {from:'jiangyu', text:'名字不错。', then:'jiangyu_first_msg_ng2_2'}
      ]
    },
    'jiangyu_first_msg_ng2_2': {
      type:'message_batch', delay:0,
      messages:[
        {from:'jiangyu', text:'（他盯着好友申请看了很久，像在确认什么。）——这次，换我先开口。', then:'jiangyu_first_msg_3'}
      ]
    },

    // ===== v0.5.0（E3 周目）：真结局二周目尾声——「霓城无事」之后的一周（checkTrueEndingEpilogue 派发） =====
    'true_ending_epilogue': {
      type:'message_batch', delay:0,
      messages:[
        {from:'narrator', text:'（独立策展落地后的第一个周一。霓城照常醒来，你也是。）', then:'true_ending_epilogue_2'}
      ]
    },
    'true_ending_epilogue_2': {
      type:'message_batch', delay:2,
      messages:[
        {from:'shenyan', text:'新展的名字定了：《无事》。第一个展签，留给你写。'},
        {from:'luci', text:'[图片] 清晨的校门口。银杏第一次结了果——九年，值得。'},
        {from:'jiangyu', text:'《夏》的完整版录好了。这次，B面不是空白。'},
        {from:'susu', text:'（本群永久置顶：夏夏的幸福进度——已完结，撒花！）'}
      ]
    },

    // ===== v0.6.1（G2）：新曲解锁链 =====
    'music_wu_unlock':   { type:'music_unlock', music:'wu' },
    'music_hai_unlock':  { type:'music_unlock', music:'hai' },
    'music_bside_unlock':{ type:'music_unlock', music:'bside' },
    // 《灯》：天台照片解锁后的第二天，苏苏转来你那晚哼的调子（她自己录的）
    'music_deng_unlock': {
      type:'message_batch', delay:0,
      trigger:{ day:6, hour:12 },
      messages:[
        {from:'susu', text:'夏夏！天台那晚你哼的那个调子，我录下来了发给小杨——他编成完整的一段！'}
      ],
      then:'music_deng_grant'
    },
    'music_deng_grant': { type:'music_unlock', music:'deng' },

    // ===== v0.7.1：二周目变体补齐——三条线的中段情感节点（此前每线仅 1 个变体） =====
    // 陆辞「米兰道别」（原：你不用回答我。我只是……来道个别。）
    'route_luci_milan_2_ng2': {
      type:'message_batch', delay:0,
      messages:[
        {from:'luci', text:'你不用回答我。上一次，我就这样说了然后真的走了。', then:'route_luci_milan_2_ng2_2'}
      ]
    },
    'route_luci_milan_2_ng2_2': {
      type:'message_batch', delay:1,
      messages:[
        {from:'luci', text:'这一次我把话说完：机票我买了，但退掉的手续费我也查好了。所以——你只要说一个字，我就不上那班飞机。', choice:{
          prompt:'他把选择权交给你的第二次。',
          options:[
            {text:'喊住他，不让他走', effects:{affection:{luci:2}, thenEvent:'route_luci_chase_rain'}, hint:'向 GOOD END'},
            {text:'看着他离开', effects:{affection:{luci:1}, thenEvent:'route_luci_rain_night'}, hint:'向 BAD END'}
          ]
        }}
      ]
    },
    // 江屿「试登台」（原：我可能唱不完。但我想试。）
    'route_jiangyu_show_msg_2_ng2': {
      type:'message_batch', delay:0,
      messages:[
        {from:'jiangyu', text:'我可能唱不完。但我想试。……上一次我也是这么说的。', then:'route_jiangyu_show_msg_2_ng2_2'}
      ]
    },
    'route_jiangyu_show_msg_2_ng2_2': {
      type:'message_batch', delay:1,
      messages:[
        {from:'jiangyu', text:'上一次我停在副歌前。这一次我想知道，如果知道你在台下，我能不能唱完。', choice:{
          prompt:'同一个舞台，第二次。',
          options:[
            {text:'站起来，走到台前', effects:{affection:{jiangyu:2}, flags:{jiangyu_stand:1}, thenEvent:'route_jiangyu_end_check'}, hint:'向 GOOD END'},
            {text:'安静等他自己开口', effects:{affection:{jiangyu:1}, flags:{jiangyu_silent:1}, thenEvent:'route_jiangyu_end_check'}, hint:'向 BAD END'}
          ]
        }}
      ]
    },
    // 沈砚之「朋友的警告」（原：他说你忙。可你根本没收到过那些电话，对吧？）
    'route_shenyan_control_msg_3_ng2': {
      type:'message_batch', delay:0,
      messages:[
        {from:'luci', text:'他说你忙。可你根本没收到过那些电话，对吧？……这话我上一次也说过。', then:'route_shenyan_control_msg_3_ng2_2'}
      ]
    },
    'route_shenyan_control_msg_3_ng2_2': {
      type:'message_batch', delay:1,
      messages:[
        {from:'luci', text:'上一次你选择替沈砚之解释，然后我沉默了九年。这一次——我不问对错了，只问你还想不想被人替他"过滤"掉。', choice:{
          prompt:'同一个问题，第二次。',
          options:[
            {text:'立刻去找陆辞问清楚', effects:{affection:{luci:2}, thenEvent:'route_shenyan_cafe'}, hint:'追查真相'},
            {text:'替沈砚之解释', effects:{affection:{luci:1}, thenEvent:'route_shenyan_end_check'}, hint:'继续相信他'}
          ]
        }}
      ]
    },

    // ===== v0.8.5（H4）：三线 day7-14 日常纵深——每线 6 条专属日常消息 =====
    // -- 沈砚之线 --
    'sy_d7_late': {
      type:'message_batch', delay:0, trigger:{day:7, hour:22},
      messages:[
        {from:'shenyan', text:'还在整理展签？', choice:{
          prompt:'深夜的展厅只剩你一人。',
          options:[
            {text:'马上就走', effects:{affection:{shenyan:1}, personality:{independent:1}}},
            {text:'再等五分钟', effects:{affection:{shenyan:2}, personality:{passive:1}}}
          ]
        }}
      ]
    },
    'sy_d8_coffee': {
      type:'message_batch', delay:0, trigger:{day:8, hour:14},
      messages:[
        {from:'shenyan', text:'你桌上的咖啡凉了。我替你换了一杯。'},
        {from:'shenyan', text:'不用谢。路过。'}
      ]
    },
    'sy_d9_rain': {
      type:'message_batch', delay:0, trigger:{day:9, hour:18},
      messages:[
        {from:'shenyan', text:'下雨了。你带伞了吗。', choice:{
          prompt:'他的语气像在陈述一个事实。',
          options:[
            {text:'没带，正在等雨停', effects:{affection:{shenyan:2}, thenEvent:'sy_d9_rain_pick'}},
            {text:'带了，谢谢关心', effects:{affection:{shenyan:1}, personality:{rational:1}}}
          ]
        }}
      ]
    },
    'sy_d9_rain_pick': {
      type:'message_batch', delay:2,
      messages:[{from:'shenyan', text:'展厅门口。等你。'}]
    },
    'sy_d11_sketch': {
      type:'message_batch', delay:0, trigger:{day:11, hour:20},
      messages:[
        {from:'shenyan', text:'今天画的速写，模特是自己。', choice:{
          prompt:'他很少主动提起自己的画。',
          options:[
            {text:'能看看吗？', effects:{affection:{shenyan:2}, personality:{emotional:1}}},
            {text:'画得像你本人吗？', effects:{affection:{shenyan:1}, personality:{active:1}}}
          ]
        }}
      ]
    },
    'sy_d13_archive': {
      type:'message_batch', delay:0, trigger:{day:13, hour:16},
      messages:[
        {from:'shenyan', text:'档案室整理完了。比预想的快。'},
        {from:'shenyan', text:'……你不在的时候，安静得有点过分。'}
      ]
    },
    // -- 陆辞线 --
    'lc_d7_film': {
      type:'message_batch', delay:0, trigger:{day:7, hour:13},
      messages:[
        {from:'luci', text:'[图片] 今天扫街拍的。猜猜这是哪条路。', choice:{
          prompt:'照片里的路被夕阳染成橘色。',
          options:[
            {text:'城南那条梧桐路？', effects:{affection:{luci:2}, personality:{rational:1}}},
            {text:'不知道，带我去看看？', effects:{affection:{luci:2}, personality:{dependent:1}}}
          ]
        }}
      ]
    },
    'lc_d8_song': {
      type:'message_batch', delay:0, trigger:{day:8, hour:21},
      messages:[
        {from:'luci', text:'刚才路过一家琴行，有人在弹《卡农》。'},
        {from:'luci', text:'我站在门口听完了整首。路人以为我在等人。'},
        {from:'luci', text:'其实我在想，九年前的你会不会也路过那里。'}
      ]
    },
    'lc_d10_darkroom': {
      type:'message_batch', delay:0, trigger:{day:10, hour:19},
      messages:[
        {from:'luci', text:'暗房的灯坏了，红灯还在。', choice:{
          prompt:'他说他在黑暗里待了一下午。',
          options:[
            {text:'别在暗房待太久，对眼睛不好', effects:{affection:{luci:2}, personality:{emotional:1}}},
            {text:'洗出来的照片给我看看', effects:{affection:{luci:2}, personality:{active:1}}}
          ]
        }}
      ]
    },
    'lc_d11_ginkgo': {
      type:'message_batch', delay:0, trigger:{day:11, hour:15},
      messages:[
        {from:'luci', text:'操场边的银杏开始黄了。'},
        {from:'luci', text:'我记得你说过喜欢银杏。'}
      ]
    },
    'lc_d13_old': {
      type:'message_batch', delay:0, trigger:{day:13, hour:22},
      messages:[
        {from:'luci', text:'翻到高中时的校牌。你的是蓝色的，我的是红色的。', choice:{
          prompt:'他很少主动聊高中的事。',
          options:[
            {text:'你还留着那些？', effects:{affection:{luci:2}, personality:{emotional:1}}},
            {text:'明天带给我看', effects:{affection:{luci:2}, personality:{active:1}}}
          ]
        }}
      ]
    },
    'lc_d14_walk': {
      type:'message_batch', delay:0, trigger:{day:14, hour:17},
      messages:[
        {from:'luci', text:'下班走回来的时候，发现霓城有一条路我从没走过。'},
        {from:'luci', text:'等你哪天有空，带你去走一遍。'}
      ]
    },
    // -- 江屿线 --
    'jy_d7_hangover': {
      type:'message_batch', delay:0, trigger:{day:7, hour:11},
      messages:[
        {from:'jiangyu', text:'昨晚喝多了。'}, {from:'jiangyu', text:'……说了什么吗。', choice:{
          prompt:'他在确认自己有没有失言。',
          options:[
            {text:'你说了一首歌的名字', effects:{affection:{jiangyu:2}, personality:{rational:1}}},
            {text:'你什么都没说，只是沉默', effects:{affection:{jiangyu:1}, personality:{emotional:1}}}
          ]
        }}
      ]
    },
    'jy_d8_ramen': {
      type:'message_batch', delay:0, trigger:{day:8, hour:13},
      messages:[{from:'jiangyu', text:'今天的员工餐是拉面。老板娘多给了一个蛋。她说看我瘦。'}]
    },
    'jy_d9_demo': {
      type:'message_batch', delay:0, trigger:{day:9, hour:23},
      messages:[
        {from:'jiangyu', text:'[语音 8"]'}, {from:'jiangyu', text:'demo。副歌还差两个字。', choice:{
          prompt:'他想让你听。',
          options:[
            {text:'很好听，别急', effects:{affection:{jiangyu:2}, personality:{emotional:1}}},
            {text:'差的那两个字是什么？', effects:{affection:{jiangyu:2}, personality:{rational:1}}}
          ]
        }}
      ]
    },
    'jy_d11_smoke': {
      type:'message_batch', delay:0, trigger:{day:11, hour:20},
      messages:[{from:'jiangyu', text:'酒吧今天来了个唱歌的女孩。唱得不错。但不是那首歌。'}]
    },
    'jy_d12_sea': {
      type:'message_batch', delay:0, trigger:{day:12, hour:18},
      messages:[
        {from:'jiangyu', text:'下班骑车去了海边。风很大。', choice:{
          prompt:'他说海边的风把他的话吹散了。',
          options:[
            {text:'什么话？', effects:{affection:{jiangyu:2}}},
            {text:'下次带我一起去', effects:{affection:{jiangyu:2}, personality:{dependent:1}}}
          ]
        }}
      ]
    },
    'jy_d14_stage': {
      type:'message_batch', delay:0, trigger:{day:14, hour:21},
      messages:[
        {from:'jiangyu', text:'雾港的舞台今晚没人用。'}, {from:'jiangyu', text:'我上去站了一会。追光没开，但我知道它在那。'}
      ]
    },
});
