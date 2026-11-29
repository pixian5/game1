/* ===== 霓虹心事 · 剧情数据：开幕式当天～路线选择之夜 =====
 * 本文件由 story/01_events.js 拆分而来（v0.9.19，纯搬移，条目逐字不变）。
 * 拆分理由：原单文件 2226 行，改剧情时定位成本过高。
 * 往 STORY.events 追加，必须在 01a_events_intro.js 之后加载。
 */

Object.assign(STORY.events, {
    // ===== 开幕式当天 =====
    'opening_day': {
      type:'advance_day', text:'开幕式当天', hour:18,
      then:'opening_shenyan_msg'
    },
    'opening_shenyan_msg': {
      type:'message_batch', delay:1,
      messages:[{from:'shenyan', text:'林夏，开幕式还有一小时开始。你来一下展厅。', then:'moment_shenyan_opening_day_evt'}]
    },
    'moment_shenyan_opening_day_evt': {
      type:'moment_post', moment:'moment_shenyan_opening_day',
      then:'opening_tension'
    },
    'opening_tension': {
      type:'message_batch', delay:3,
      messages:[
        {from:'luci', text:'林夏，给你拍张工作照？', choice:{
          prompt:'两个男人之间的气氛微妙。',
          options:[
            {text:'陪沈砚之应酬', effects:{affection:{shenyan:2}, thenEvent:'opening_choice_shenyan'}, hint:'沈砚之 +2'},
            {text:'陪陆辞拍照', effects:{affection:{luci:2}, thenEvent:'opening_choice_luci'}, hint:'陆辞 +2'},
            {text:'借口去后台', effects:{affection:{}, thenEvent:'opening_choice_neutral'}, hint:'保持中立'}
          ]
        }}
      ]
    },
    // v0.1.9: 三分支差异化——开幕夜选择不再直接汇流，各插入一段"同行去天台"的专属过渡
    // （shenyan/luci/neutral 三条路径各有一段独有剧情与 flag，之后仍汇流到天台主线）
    'opening_choice_shenyan': {
      type:'message_batch', delay:1,
      effects:{ flags:{ opening_vibe_shenyan: 1 } },
      messages:[
        {from:'shenyan', text:'走吧，给你介绍几个人。', then:'opening_walk_shenyan'}
      ]
    },
    'opening_choice_luci': {
      type:'message_batch', delay:1,
      effects:{ flags:{ opening_vibe_luci: 1 } },
      messages:[
        {from:'luci', text:'看这边——笑一个。你笑起来，比那幅画好看多了。', then:'opening_walk_luci'}
      ]
    },
    'opening_choice_neutral': {
      type:'message_batch', delay:1,
      effects:{ flags:{ opening_vibe_neutral: 1 } },
      messages:[
        {from:'narrator', text:'（你借口去后台，留下两个男人意味深长的沉默。）', then:'opening_walk_neutral'}
      ]
    },
    'opening_walk_shenyan': {
      type:'message_batch', delay:1,
      messages:[
        {from:'narrator', text:'（沈砚之走在你左侧，步子不快，替你挡开举着相机的人群。）'},
        {from:'shenyan', text:'介绍就免了。他们的画会替自己说话。', then:'opening_walk_shenyan_2'}
      ]
    },
    'opening_walk_shenyan_2': {
      type:'message_batch', delay:1,
      messages:[
        {from:'shenyan', text:'天台有个陌生人，不归我管。', then:'rooftop_jiangyu'}
      ]
    },
    'opening_walk_luci': {
      type:'message_batch', delay:1,
      messages:[
        {from:'narrator', text:'（陆辞半跑着在前面带路，像高中放学时那样回头喊你跟上。）'},
        {from:'luci', text:'天台！我刚才踩过点了，视野最好——咳，不是，我什么都还没喝。', then:'opening_walk_luci_2'}
      ]
    },
    'opening_walk_luci_2': {
      type:'message_batch', delay:1,
      messages:[
        {from:'luci', text:'……上面那个人看你的眼神有点复杂。认识的朋友？', then:'rooftop_jiangyu'}
      ]
    },
    'opening_walk_neutral': {
      type:'message_batch', delay:1,
      messages:[
        {from:'narrator', text:'（你自己穿过人群，在通往天台的楼梯口遇到一个刚抽完烟的人。他掐了烟，侧身让你先走。）'},
        {from:'narrator', text:'（酒气混着夜风。他跟在你后面上了楼，谁也没说话。）', then:'rooftop_jiangyu'}
      ]
    },

    // 天台
    'rooftop_jiangyu': {
      type:'advance_time', text:'夜深了', minutes:240,
      then:'rooftop_jiangyu_msg'
    },
    'rooftop_jiangyu_msg': {
      type:'message_batch', delay:1,
      messages:[
        {from:'jiangyu', text:'你在天台吗。', then:'rooftop_jiangyu_msg_2'}
      ]
    },
    'rooftop_jiangyu_msg_2': {
      type:'message_batch', delay:0,
      messages:[
        {from:'jiangyu', text:'我也在。今天累吧。', then:'rooftop_jiangyu_msg_3'}
      ]
    },
    'rooftop_jiangyu_msg_3': {
      type:'message_batch', delay:0,
      messages:[
        {from:'jiangyu', text:'累的时候，适合看灯。霓城的夜，像谁的心事，亮着却没人懂。', choice:{
          prompt:'夜风里，你的心跳漏了一拍。',
          options:[
            {text:'靠近他一点', effects:{affection:{jiangyu:2}, thenEvent:'rooftop_jiangyu_close'}, hint:'江屿 +2'},
            {text:'礼貌保持距离', effects:{affection:{jiangyu:0}, thenEvent:'rooftop_jiangyu_distanced'}, hint:'江屿 +0'}
          ]
        }}
      ]
    },
    'rooftop_jiangyu_close': {
      type:'message_batch', delay:1,
      messages:[{from:'jiangyu', text:'你这个人，总让人想靠近。'}],
      then:'photo_rooftop'
    },
    'rooftop_jiangyu_distanced': {
      type:'message_batch', delay:1,
      messages:[{from:'jiangyu', text:'……早点回去休息。'}],
      then:'photo_rooftop'
    },
    'photo_rooftop': {
      type:'photo_unlock', photo:'rooftop_night',
      then:'route_choice_night'
    },

    // ===== 路线选择之夜 =====
    'route_choice_night': {
      type:'advance_day', text:'一个无眠的夜晚', hour:23,
      then:'route_choice_msgs'
    },
    'route_choice_msgs': {
      type:'message_batch', delay:1,
      messages:[
        {from:'shenyan', text:'早些休息。'},
        {from:'luci', text:'今天谢谢你。晚安。'},
        {from:'jiangyu', text:'……'},
        {from:'narrator', text:'（三个人同时发来消息。你回谁，将决定你的心属于谁。）'}
      ],
      then:'route_choice_trigger'
    },
    'route_choice_trigger': {
      type:'route_choice'
    },
});
