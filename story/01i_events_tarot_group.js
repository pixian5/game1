/* ===== 霓虹心事 · 剧情数据：二周目告白变体・塔罗・群聊・雨天 =====
 * 本文件由 story/01_events.js 拆分而来（v0.9.19，纯搬移，条目逐字不变）。
 * 拆分理由：原单文件 2226 行，改剧情时定位成本过高。
 * 往 STORY.events 追加，必须在 01a_events_intro.js 之后加载。
 */

Object.assign(STORY.events, {
    // ===== v0.5.10（F3）：二周目中段变体——告白/危机节点的专属反应（此前变体全在开场） =====
    'route_luci_rooftop_3_ng2': {
      type:'message_batch', delay:0,
      messages:[
        {from:'luci', text:'林夏。上一次在这个天台，我把话憋回去了九年。', then:'route_luci_rooftop_3_ng2_2'}
      ]
    },
    'route_luci_rooftop_3_ng2_2': {
      type:'message_batch', delay:1,
      messages:[
        {from:'luci', text:'这一次我不打算再等。我喜欢你——从高一你借我橡皮那天起，到这个第二次的天台。', then:'route_luci_after_confess'}
      ]
    },
    'route_jiangyu_breakdown_2_ng2': {
      type:'message_batch', delay:0,
      messages:[
        {from:'jiangyu', text:'我活着，有什么用。……这句话，我好像说过一次了。', then:'route_jiangyu_breakdown_2_ng2_2'}
      ]
    },
    'route_jiangyu_breakdown_2_ng2_2': {
      type:'message_batch', delay:1,
      messages:[
        {from:'jiangyu', text:'但你还是来了。第二次也来了。……抱住我。这次我不装了。', then:'route_jiangyu_relic'}
      ]
    },
    'route_shenyan_dinner_2_ng2': {
      type:'message_batch', delay:0,
      messages:[
        {from:'narrator', text:'（又是那场晚宴。他介绍你时——你先一步伸出了手。）', then:'route_shenyan_dinner_2_ng2_2'}
      ]
    },
    'route_shenyan_dinner_2_ng2_2': {
      type:'message_batch', delay:1,
      messages:[
        {from:'shenyan', text:'……林夏会抢在我前面介绍了。她是我请来的策展人，也是这里的常客。', then:'route_shenyan_rain'}
      ]
    },

    // ===== v0.1.12: 塔罗次日指引——换日早晨按昨日牌面 hint 类型播报（苏苏人设：运势播报担当） =====
    'tarot_morning_encounter': {
      type:'message_batch', delay:0,
      messages:[
        {from:'susu', text:'夏夏早！昨日牌面提示：今天「相遇」的运势很高——走哪条路都可能撞见熟人哦。'},
        {from:'susu', text:'出门前记得照镜子，把最好看的样子带上！'}
      ]
    },
    'tarot_morning_affection': {
      type:'message_batch', delay:0,
      messages:[
        {from:'susu', text:'夏夏早！昨日牌面全是恋爱的味道——今天谁对你好一点，都不是巧合。'},
        {from:'susu', text:'心跳的时候别否认，是你自己的心在跳。'}
      ]
    },
    'tarot_morning_memory': {
      type:'message_batch', delay:0,
      messages:[
        {from:'susu', text:'夏夏早！昨日牌面指向「过去」——旧东西、旧地方、旧话题，今天都可能翻出来。'},
        {from:'susu', text:'翻到旧照片别急着划走，说不定有你想不起来的细节。'}
      ]
    },
    'tarot_morning_rational': {
      type:'message_batch', delay:0,
      messages:[
        {from:'susu', text:'夏夏早！昨日牌面提示：今天适合动脑子不适合动心。'},
        {from:'susu', text:'有决定要做的话，列个清单再选。'}
      ]
    },
    'tarot_morning_independent': {
      type:'message_batch', delay:0,
      messages:[
        {from:'susu', text:'夏夏早！昨日牌面只有两个字：「自己」。'},
        {from:'susu', text:'今天谁的话都可以听一半——包括这句。'}
      ]
    },
    'tarot_morning_luck': {
      type:'message_batch', delay:0,
      messages:[
        {from:'susu', text:'夏夏早！昨日牌面是好运预备——今天买咖啡可能买一送一，记得领！'},
        {from:'susu', text:'运气这东西，用掉才有。冲！'}
      ]
    },
    'tarot_morning_ending_hint': {
      type:'message_batch', delay:0,
      messages:[
        {from:'susu', text:'夏夏早！昨天那张牌……有点重，是「结局」的牌。'},
        {from:'susu', text:'最近做的每个决定，都在悄悄写结局。慎重，但别怕。'}
      ]
    },
    'tarot_morning_dream': {
      type:'message_batch', delay:0,
      messages:[
        {from:'susu', text:'夏夏早！昨日牌面与「梦」有关——今晚睡前别刷手机，梦会给你答案。'},
        {from:'susu', text:'醒来记得记下来，梦是限时的。'}
      ]
    },

    // ===== v0.2.4: 塔罗抽牌即时反馈——当日新牌面抽中后，苏苏立刻评论（当日牌面联动） =====
    // 由 engine.drawTarot 按 hint.type 派发；纯消息不带 choice
    'tarot_draw_reaction_encounter': {
      type:'message_batch', delay:0,
      messages:[
        {from:'susu', text:'🔮 夏夏！这张牌……今天会"遇见"重要的人。别低头走路，抬头！'}
      ]
    },
    'tarot_draw_reaction_affection': {
      type:'message_batch', delay:0,
      messages:[
        {from:'susu', text:'🔮 夏夏！这牌面甜到齁——今天谁多看你一眼，都不是偶然。'}
      ]
    },
    'tarot_draw_reaction_memory': {
      type:'message_batch', delay:0,
      messages:[
        {from:'susu', text:'🔮 夏夏！这张牌在翻旧账——旧照片、旧消息，今天别删，会有发现。'}
      ]
    },
    'tarot_draw_reaction_rational': {
      type:'message_batch', delay:0,
      messages:[
        {from:'susu', text:'🔮 夏夏！今天是清醒牌——适合算清楚，不适合上头。'}
      ]
    },
    'tarot_draw_reaction_independent': {
      type:'message_batch', delay:0,
      messages:[
        {from:'susu', text:'🔮 夏夏！今天这张牌是"自己"——别人的意见，参考就好。'}
      ]
    },
    'tarot_draw_reaction_luck': {
      type:'message_batch', delay:0,
      messages:[
        {from:'susu', text:'🔮 夏夏！好牌！今天运气在线，第一杯咖啡都该是买一送一！'}
      ]
    },
    'tarot_draw_reaction_ending_hint': {
      type:'message_batch', delay:0,
      messages:[
        {from:'susu', text:'🔮 夏夏……这张牌有点重。最近的决定，都在悄悄写结局。慢慢来，别怕。'}
      ]
    },
    'tarot_draw_reaction_dream': {
      type:'message_batch', delay:0,
      messages:[
        {from:'susu', text:'🔮 夏夏！今天梦运会很灵——睡前记得把明天的愿望想好。'}
      ]
    },

    // ===== v0.1.12: 群聊第二波——周末聚餐投票（day6 晚上触发，群 choice 写性格与 flag） =====
    'group_neon_wave2_vote': {
      type:'group_message_batch', delay:0, groupId:'group_neon',
      trigger:{ day:6, hour:21 },
      messages:[
        // v0.2.4: 塔罗 hint 文案变体——投票通知随当日运势
        {from:'susu', text:'通知！本周六「霓城小分队」首次线下聚餐！地点投票，现在开始！',
          flavors:{
            luck:'通知！本周六「霓城小分队」首次线下聚餐！地点投票，现在开始！今天你手气旺，选哪家都好吃！',
            affection:'通知！本周六「霓城小分队」首次线下聚餐！地点投票，现在开始！选对地方，某人会开心哦～',
            rational:'通知！本周六「霓城小分队」首次线下聚餐！地点投票，现在开始！三个选项都附了攻略，理性选择！'
          }, then:'group_neon_wave2_vote2'}
      ]
    },
    'group_neon_wave2_vote2': {
      type:'group_message_batch', delay:1, groupId:'group_neon',
      messages:[
        {from:'luci', text:'+1！我可以负责摄影记录。'},
        {from:'jiangyu', text:'都行。别选要我唱歌的地方。'},
        {from:'shenyan', text:'看日程。若在美术馆附近，可预留包间。', choice:{
          prompt:'聚餐地点投票：',
          options:[
            {text:'火锅——热闹最重要', effects:{flags:{group_dinner_hotpot:1}, personality:{emotional:1, active:1}}, thenEvent:'group_neon_wave2_after', hint:'苏苏喜欢'},
            {text:'居酒屋——喝一点刚好', effects:{affection:{jiangyu:1}, flags:{group_dinner_izakaya:1}, personality:{rational:1}}, thenEvent:'group_neon_wave2_after', hint:'江屿主场'},
            {text:'美术馆包间——安静', effects:{affection:{shenyan:1}, flags:{group_dinner_gallery:1}, personality:{passive:1}}, thenEvent:'group_neon_wave2_after', hint:'沈砚之主场'}
          ]
        }}
      ]
    },
    'group_neon_wave2_after': {
      type:'group_message_batch', delay:1, groupId:'group_neon',
      messages:[
        // v0.2.4: 塔罗 hint 文案变体——投票结果公布随当日运势
        {from:'susu', text:'投票有效！周六晚上七点，不许请假，不许迟到！',
          flavors:{
            luck:'投票有效！周六晚上七点，不许请假，不许迟到！今天你运气好，抢位子都顺！',
            affection:'投票有效！周六晚上七点，不许请假，不许迟到！坐得离谁近，你懂的～',
            rational:'投票有效！周六晚上七点，不许请假，不许迟到！攻略已发群公告，预习一下！',
            memory:'投票有效！周六晚上七点，不许请假，不许迟到！这顿吃完，得拍张合影挂群相册！'
          }},
        {from:'susu', text:'（本群唯一的宗旨：盯紧我们夏夏的幸福进度。）'}
      ]
    },

    // ===== v0.2.0: 群聊聚餐现场——按 day6 投票 flag 分歧（checkGroupDinner 于 day7 晚派发） =====
    'group_dinner_scene_hotpot': {
      type:'group_message_batch', delay:0, groupId:'group_neon',
      effects:{ affection:{jiangyu:1}, personality:{emotional:1} },
      messages:[
        // v0.2.3: 塔罗 hint 文案变体——幸运/心动/回忆日，直播开场语气不同
        {from:'susu', text:'🔥首聚现场直击：红锅已开，毛肚已下，人齐了！',
          flavors:{
            luck:'🔥首聚现场直击：红锅已开，人齐了——今天连排队都特别顺，好运开场！',
            affection:'🔥首聚现场直击：红锅已开，沈老板居然主动坐你旁边！氛围感拉满！',
            memory:'🔥首聚现场直击：红锅已开，这锅底的味道，和咱们毕业那顿一模一样！'
          }},
        {from:'luci', text:'[图片] 九宫格。谁点的脑花，站出来。'},
        {from:'jiangyu', text:'我。涮好了给你们留两筷子。'},
        {from:'shenyan', text:'……辣度超预期。水。'},
        {from:'susu', text:'沈老板居然真的来了！夏夏你坐他旁边对不对！拍照了！'}
      ]
    },
    'group_dinner_scene_izakaya': {
      type:'group_message_batch', delay:0, groupId:'group_neon',
      effects:{ affection:{jiangyu:1}, personality:{rational:1} },
      messages:[
        // v0.2.3: 塔罗 hint 文案变体
        {from:'susu', text:'🏮首聚现场：居酒屋小间已包，烤串无限追加！',
          flavors:{
            luck:'🏮首聚现场：居酒屋小间已包，老板说今天酒水买一送一，好运！',
            affection:'🏮首聚现场：居酒屋小间已包，江屿点的全是"她的"——就离谱！',
            memory:'🏮首聚现场：居酒屋小间已包，这个位子，是咱们当年逃课喝酒那间！'
          }},
        {from:'jiangyu', text:'老板，梅子茶泡饭一份——她的。别的随意。'},
        {from:'luci', text:'[图片] 招牌灯下的合影申请，举手的都入镜。'},
        {from:'shenyan', text:'角落位置已占。观灯，比看人舒服。'},
        {from:'susu', text:'沈老板你入了！我看到你举手了！照片为证！'}
      ]
    },
    'group_dinner_scene_gallery': {
      type:'group_message_batch', delay:0, groupId:'group_neon',
      effects:{ affection:{shenyan:1}, personality:{passive:1} },
      messages:[
        // v0.2.3: 塔罗 hint 文案变体
        {from:'susu', text:'🎨首聚现场：美术馆包间，据说菜单都是沈老板亲选。',
          flavors:{
            luck:'🎨首聚现场：美术馆包间，今天闭馆刚好赶上新展布置，运气绝了！',
            affection:'🎨首聚现场：美术馆包间，沈老板亲选菜单——他什么时候这么用心过！',
            rational:'🎨首聚现场：美术馆包间，据可靠情报，菜单是他比了三天价的成果。'
          }},
        {from:'shenyan', text:'闭馆后的展厅，顺路可以看一眼。只一眼。'},
        {from:'luci', text:'[图片] 月光展厅走廊。这张必须发朋友圈。'},
        {from:'jiangyu', text:'这里连酒杯声音都是安静的。有点意思。'},
        {from:'susu', text:'闭馆后的美术馆！四个人包场！这待遇可以吹一年！'}
      ]
    },

    // ===== v0.2.0: 雨天限定——首个雨天晚 20 点后触发（checkRainEvents 派发） =====
    'rain_ambush_msg': {
      type:'message_batch', delay:0,
      messages:[
        // v0.2.2: 塔罗 hint 文案变体——幸运/心动/清醒/回忆日语气不同
        {from:'susu', text:'下雨了！！你带伞没？我看气象雷达，那片一时半会停不了！',
          flavors:{
            luck:'下雨了！！但你看窗外，雨把灯牌的光都点亮了，淋这一场说不定是好运开场！！',
            affection:'下雨了！！你站屋檐下别动！我拿伞去接你——这种天气最适合说点心里话！！',
            rational:'下雨了！！雷达显示四十分钟后停。找个屋檐待着，别冲，淋感冒不划算！！',
            memory:'下雨了！！这雨让我想起去年春天，你也是忘带伞，站在美术馆门口等雨停。'
          }},
        {from:'susu', text:'（窗外，霓城泡在雨里。灯牌的光晕被雨拉成一条条彩线。）', choice:{
          prompt:'雨越下越大。你决定：',
          options:[
            {text:'冲进雨里跑回家', effects:{personality:{active:1, independent:1}, flags:{rain_choice_run:1}, thenEvent:'rain_ambush_after'}, hint:'淋一场，清醒一场'},
            {text:'在檐下等雨小', effects:{personality:{passive:1, rational:1}, flags:{rain_choice_wait:1}, thenEvent:'rain_ambush_after'}, hint:'听雨十分钟'},
            {text:'叫苏苏来接', effects:{personality:{dependent:1, emotional:1}, flags:{rain_choice_susu:1}, thenEvent:'rain_susu_gift'}, hint:'闺蜜是雨天的正义'}
          ]
        }}
      ]
    },
    'rain_susu_gift': {
      type:'message_batch', delay:1,
      collectible:'postcard_rain',  // v0.4.7: 雨天限定明信片——雨天剧情选「叫苏苏」专属
      messages:[
        {from:'susu', text:'（她湿着半边肩膀跑来，伞全打在你头上。）'},
        {from:'susu', text:'给，雨天限定的明信片！霓城一下雨就这样，帅吧？', then:'rain_ambush_after'}
      ]
    },
    'rain_ambush_after': {
      type:'message_batch', delay:2,
      messages:[
        {from:'susu', text:'到家记得喝热的！别感冒！霓城的雨，说大就大。'}
      ]
    },
});
