/* ===== 霓虹心事 · 剧情数据：中后期日常（day7-21，四线） =====
 * 本文件由 story/01_events.js 拆分而来（v0.9.19，纯搬移，条目逐字不变）。
 * 拆分理由：原单文件 2226 行，改剧情时定位成本过高。
 * 往 STORY.events 追加，必须在 01a_events_intro.js 之后加载。
 */

Object.assign(STORY.events, {
    // ===== v0.2.0: 中后期日常（day7-10）——选项回复按性格分化 =====
    'week1_review': {
      type:'message_batch', delay:0,
      // v0.2.1: soloOnly——通用日常仅未进男主线时触发，防止侵入男主线结局段
      trigger:{ day:7, hour:9, soloOnly:true },
      messages:[
        {from:'narrator', text:'（来霓城的第七天。闹钟响之前你就醒了——身体先接受了这座城市的节奏。）', choice:{
          prompt:'躺在床上，你想：',
          options:[
            {text:'这一周认识了三个人，不错', effects:{personality:{active:1, rational:1}, thenEvent:'day7_shenyan_evening'}, reply:'（你把三个名字在心里过了一遍，像清点战利品。）'},
            {text:'好像还是没适应', effects:{personality:{passive:1, emotional:1}, thenEvent:'day7_shenyan_evening'}, reply:'（陌生感没有消失，只是学会了和它同睡一张床。）'},
            {text:'先起来，想这些没用', effects:{personality:{independent:1, rational:1}, thenEvent:'day7_shenyan_evening'}, reply:'（你掀开被子。霓城不相信赖床的人。）'}
          ]
        }}
      ]
    },
    'day7_shenyan_evening': {
      type:'message_batch', delay:0,
      // v0.2.1: soloOnly——通用日常仅未进男主线时触发
      trigger:{ day:7, hour:19, soloOnly:true },
      messages:[
        // v0.2.2: 塔罗 hint 文案变体——心动/幸运/清醒日语气不同
        {from:'shenyan', text:'布展方案通过了。今晚不留下来加班？——这是陈述，不是命令。',
          flavors:{
            affection:'布展方案通过了。闭馆后只留一盏灯，你要不要来看看它独自发光的样子？',
            luck:'布展方案通过了，还顺带抽到个好档期。今晚不忙的话，陪我验收一下？',
            rational:'布展方案通过了。流程都核过了，你今晚不必陪跑，好好休息。'
          }},
        {from:'shenyan', text:'（你注意到，他开始区分"命令"和"请求"了。）',
          flavors:{
            affection:'（他这句话说得很慢，像在练习怎么把"命令"换成"邀请"。）',
            rational:'（他说完自己顿了一下，像是意识到刚才那句话已经不再是命令了。）'
          }}
      ]
    },
    'day8_luci_photos': {
      type:'message_batch', delay:0,
      // v0.2.1: soloOnly——通用日常仅未进男主线时触发
      trigger:{ day:8, hour:13, soloOnly:true },
      messages:[
        // v0.2.2: 塔罗 hint 文案变体——幸运/回忆/心动日语气不同
        {from:'luci', text:'[图片] 早上扫街拍的。霓城早上七点和晚上七点，是两个城市。',
          flavors:{
            luck:'[图片] 早上扫街正好撞见一束光，整个路口都是亮的。运气好，拍到了。',
            memory:'[图片] 路过咱们以前常走的那条街，多按了两张。路没变，光变了。',
            affection:'[图片] 街角那家店换了招牌，但玻璃上还映着你上次站的位置。顺手拍下来了。'
          }},
        {from:'luci', text:'哪张好？我投第二张——构图里有你上周站过的那个路口。'}
      ]
    },
    'day8_jiangyu_clip': {
      type:'message_batch', delay:0,
      // v0.2.1: soloOnly——通用日常仅未进男主线时触发
      trigger:{ day:8, hour:22, soloOnly:true },
      messages:[
        // v0.2.2: 塔罗 hint 文案变体——梦境/心动/回忆日，副歌文案随运势变化
        {from:'jiangyu', text:'[语音 12"]',
          flavors:{ dream:'[语音 15"]' }},
        {from:'jiangyu', text:'新歌demo，副歌还缺两个字。睡不着的代价就是半夜写歌。',
          flavors:{
            dream:'昨晚梦见一段旋律，醒了一半，只抓住这个副歌。梦比白天会写歌。',
            affection:'demo 写完了。副歌最后两个字，是那天晚上你随口哼的调子。',
            memory:'改的是十年前那首没写完的歌。今天总算知道后面该接什么了。'
          }}
      ]
    },
    'day9_susu_gossip': {
      type:'message_batch', delay:0,
      // v0.2.1: soloOnly——通用日常仅未进男主线时触发
      trigger:{ day:9, hour:15, soloOnly:true },
      messages:[
        // v0.2.2: 塔罗 hint 文案变体——幸运/心动/清醒/回忆日，苏苏八卦语气不同
        {from:'susu', text:'重大情报！！本周你被三个人同时约的概率是100%！！',
          flavors:{
            luck:'重大情报！！今天你幸运值拉满，走到哪都有桃花雷达自动锁定你！！',
            affection:'重大情报！！你今天整个人的气场甜到发齁，恋爱信号爆表，快出门收割！！',
            rational:'重大情报！！我做了个统计：本周你被同时约的概率是 100%，结论：你需要一个日程管理 App！！',
            memory:'重大情报！！我刚翻到去年的聊天记录，你那天说的话居然全应验了，玄学！！'
          }},
        {from:'susu', text:'（统计样本：我。误差范围：我说是就是。）'}
      ]
    },
    'day10_morning_reflect': {
      type:'message_batch', delay:0,
      // v0.2.1: soloOnly——通用日常仅未进男主线时触发
      trigger:{ day:10, hour:8, soloOnly:true },
      messages:[
        {from:'narrator', text:'（第十天。窗外的霓虹灯还没醒，城市露出少见的灰色轮廓。）', choice:{
          prompt:'难得安静的清晨。你决定：',
          options:[
            {text:'出门走走，看看睡着的霓城', effects:{personality:{active:1, independent:1}}, reply:'（你拍下了一张没有霓虹的霓城。相册里第一张"素颜"照片。）', hint:'独立探索'},
            {text:'给最近聊得最多的人发早安', effects:{personality:{dependent:1, emotional:1}}, reply:'（发出去三秒就收到回复。原来也有人醒着。）', hint:'主动联结'},
            {text:'再睡半小时，难得不用赶', effects:{personality:{passive:1}}, reply:'（你把闹钟按掉。十分钟后自然醒，窗外已经亮了。）', hint:'休息'}
          ]
        }}
      ]
    },

    // ===== v0.2.3: 独行线中后期日常（day11-14）——纯消息、soloOnly，部分带塔罗 hint 变体 =====
    'day11_susu_snack': {
      type:'message_batch', delay:0,
      trigger:{ day:11, hour:12, soloOnly:true },
      messages:[
        // v0.2.3: 塔罗 hint 文案变体——幸运/心动/回忆日语气不同
        {from:'susu', text:'霓城美食地图更新：城南巷子口新开一家糖水铺，祖传配方！午休走起！',
          flavors:{
            luck:'霓城美食地图更新：城南巷子口新开一家糖水铺，第一锅被我们赶上，好运！午休走起！',
            affection:'霓城美食地图更新：城南巷子口新开一家糖水铺，据说甜到心动那种！午休走起！',
            memory:'霓城美食地图更新：城南巷子口新开一家糖水铺，老板娘说手艺是跟咱们学校门口那家学的！午休走起！'
          }}
      ]
    },
    'day12_city_walk': {
      type:'message_batch', delay:0,
      trigger:{ day:12, hour:18, soloOnly:true },
      messages:[
        // v0.2.3: 塔罗 hint 文案变体——回忆/幸运/梦境日视角不同
        {from:'narrator', text:'（傍晚的霓城开始点灯。你在江边站了一会儿，身后的城市一点点亮起来。）',
          flavors:{
            memory:'（傍晚的霓城开始点灯。江面上浮着旧年的倒影，你忽然想起第一次来这里的那个黄昏。）',
            luck:'（傍晚的霓城开始点灯。今天运气不错，你看见江对面那栋楼，刚好亮出你的星座。）',
            dream:'（傍晚的霓城开始点灯。灯亮起来的样子，像极了你昨晚梦里的那片光。）'
          }}
      ]
    },
    'day13_art_news': {
      type:'message_batch', delay:0,
      trigger:{ day:13, hour:10, soloOnly:true },
      messages:[
        // v0.2.3: 塔罗 hint 文案变体——清醒/心动/回忆日情报侧重不同
        {from:'susu', text:'情报：砚美术馆下周办新展，主题「未完成」。沈老板这次亲自下场策展！',
          flavors:{
            rational:'情报：砚美术馆下周办新展，主题「未完成」。沈老板亲自策展，据说方案改到第 27 版。',
            affection:'情报：砚美术馆下周办新展，主题「未完成」。沈老板亲自策展——他上次这么上心，还是给你布展那次！',
            memory:'情报：砚美术馆下周办新展，主题「未完成」。像不像他那幅画了三年没画完的画？'
          }}
      ]
    },
    'day14_two_weeks': {
      type:'message_batch', delay:0,
      trigger:{ day:14, hour:9, soloOnly:true },
      messages:[
        // v0.2.3: 塔罗 hint 文案变体——回忆/幸运日开场不同
        {from:'narrator', text:'（来霓城第十四天。你已经能分辨每条街的灯牌，哪一盏先亮。）',
          flavors:{
            memory:'（来霓城第十四天。你已经能分辨每条街的灯牌，哪一盏先亮——像是认识了很久的老朋友。）',
            luck:'（来霓城第十四天。今天连红绿灯都在配合你，一路绿灯到公司。）'
          }},
        {from:'susu', text:'两周啦！本情报王宣布：你在霓城正式"混开了"！'}
      ]
    },

    // ===== v0.3.1 (M3.3): 男主线中后期日常（day15-17）——纯消息、inRoute（仅已进男主线）=====
    // 与独行线日常对称：三条男主线共用中性文案（不特指某男主），带塔罗 hint 变体
    // day15：工作日常（开幕筹备期，忙碌中的彼此留白）
    'day15_route_work': {
      type:'message_batch', delay:0,
      trigger:{ day:15, hour:10, inRoute:true },
      messages:[
        {from:'narrator', text:'（开幕在即，你在展厅忙到很晚。手机在口袋里安静了一整晚——没有人催你回。）',
          flavors:{
            rational:'（开幕在即，你在展厅忙到很晚。布展清单一条条划掉，效率意外地高。）',
            affection:'（开幕在即，你在展厅忙到很晚。中间他发来一句"记得吃饭"，你盯着看了几秒才继续干活。）',
            memory:'（开幕在即，你在展厅忙到很晚。挂画的姿势，让你想起第一次布展那天手忙脚乱的样子。）'
          }}
      ]
    },
    // day16：城市夜色（关系推进中的回味）
    'day16_route_city': {
      type:'message_batch', delay:0,
      trigger:{ day:16, hour:20, inRoute:true },
      messages:[
        {from:'narrator', text:'（霓城的夜。你走在回家的路上，忽然想起他最近说过的一句话。）',
          flavors:{
            memory:'（霓城的夜。你走在回家的路上，那句话像旧唱片一样，在心里转了一整天。）',
            affection:'（霓城的夜。你走在回家的路上，那句话让你的脚步不自觉地轻了一点。）',
            dream:'（霓城的夜。你走在回家的路上，路灯一盏盏亮起，像有人提前替你铺好了路。）'
          }}
      ]
    },
    // day17：三周小结（男主线版，关系比预想更近）
    'day17_route_three': {
      type:'message_batch', delay:0,
      trigger:{ day:17, hour:9, inRoute:true },
      messages:[
        {from:'narrator', text:'（来霓城三周。有些关系，比你以为的更近了一点。）',
          flavors:{
            affection:'（来霓城三周。你发现自己开始习惯，消息里那个人的名字总是在最上面。）',
            rational:'（来霓城三周。你把最近的相处在脑子里捋了捋——边界感还在，但心甘情愿让出了一格。）',
            luck:'（来霓城三周。回头看，遇见、重逢、并肩，好像都赶上了对的时辰。）'
          }}
      ]
    },

    // ===== v0.3.2 (M3.4): 男主线后期日常（day18-20）——纯消息、inRoute，与独行线 day18-21 对称 =====
    // day18：开幕当晚（工作线高潮，忙碌却充实）
    'day18_route_open': {
      type:'message_batch', delay:0,
      trigger:{ day:18, hour:21, inRoute:true },
      messages:[
        {from:'narrator', text:'（开幕当晚。展厅的灯一盏盏熄灭，你才发觉自己站了一整天，却一点都不累。）',
          flavors:{
            rational:'（开幕当晚。参观数据比预估的高，你把复盘记了下来，明天继续。）',
            affection:'（开幕当晚。他离场前回头看了你一眼——那一秒，比整晚的掌声都清楚。）',
            memory:'（开幕当晚。布展的每一步你都记得清，像把一整段日子折进了这个展厅。）'
          }}
      ]
    },
    // day19：深夜消息（关系推进中的回味）
    'day19_route_msg': {
      type:'message_batch', delay:0,
      trigger:{ day:11, hour:23, inRoute:true },
      messages:[
        {from:'narrator', text:'（深夜。手机里那几条没舍得删的对话，你又翻了一遍。）',
          flavors:{
            memory:'（深夜。那几条对话你翻了一遍，时间戳停在一个平常的下午，你却记得很清楚。）',
            affection:'（深夜。那几条对话你又翻了一遍，差点忍不住想再回一句。）',
            dream:'（深夜。那几条对话像会发光，你看着看着，做了一个很轻的梦。）'
          }}
      ]
    },
    // day20：城市夜色（距离渐近）
    'day20_route_city': {
      type:'message_batch', delay:0,
      trigger:{ day:12, hour:21, inRoute:true },
      messages:[
        {from:'narrator', text:'（霓城的夜。你和他的距离，好像又近了一杯咖啡的宽度。）',
          flavors:{
            affection:'（霓城的夜。你和他的距离，像又近了一杯咖啡的宽度——这一次你没有后退。）',
            rational:'（霓城的夜。你复盘最近的相处：边界还在，但你好像默许了一些模糊。）',
            luck:'（霓城的夜。今晚的霓虹，刚好是你们第一次遇见时的那两个颜色。）'
          }}
      ]
    },
    // day21：开幕之后的复盘（男主线版小结，三线共用中性文案）
    'day21_route_month': {
      type:'message_batch', delay:0,
      trigger:{ day:12, hour:10, inRoute:true },
      messages:[
        {from:'narrator', text:'（开幕过去了。你终于有空坐下来，把这几周的人和事，从头想了一遍。）',
          flavors:{
            affection:'（开幕过去了。你想的其实只有一件事：他上次说的那句话，到底算不算数。）',
            rational:'（开幕过去了。你把状态、关系、进度都复盘了一遍，唯独"他"那一栏空着。）',
            memory:'（开幕过去了。你想起这几周里，有好几个瞬间，你都差点脱口而出。）'
          }}
      ]
    },

    // ===== v0.2.9 (M3.1): 独行线后期日常（day15-18）——纯消息、soloOnly，带塔罗 hint 变体 =====
    // day15：半月小结（回望这段独自生活的节奏）
    'day15_half_month': {
      type:'message_batch', delay:0,
      trigger:{ day:15, hour:9, soloOnly:true },
      messages:[
        {from:'narrator', text:'（来霓城半个月。你开始习惯这座城的呼吸：地铁的风、天桥的灯、楼下便利店的关东煮。）',
          flavors:{
            memory:'（来霓城半个月。你已经分得清，哪句"有空吃饭"是真的，哪句只是客套——像很多年前就懂了一样。）',
            rational:'（来霓城半个月。你把这半个月在脑子里过了一遍：做了几件事，推掉几件事，账很清楚。）',
            luck:'（来霓城半个月。回头看，好几件事都赶在刚好那一刻——晚一步或早一步都不成。）'
          }},
        {from:'susu', text:'半月心得交一下！就一句：你现在走在霓城，像本地人了。'}
      ]
    },
    // day16：天气联动（梅雨季文案，随当日运势变体）
    'day16_rainy_city': {
      type:'message_batch', delay:0,
      trigger:{ day:10, hour:16, soloOnly:true },
      messages:[
        {from:'susu', text:'霓城进梅雨季了，出门记得带伞！顺便说，雨天的霓虹最好看，反光像满地碎钻。',
          flavors:{
            memory:'霓城进梅雨季了，记得带伞。雨天的霓虹你见过没有？反光在地上，像很多年前那场雨。',
            affection:'霓城进梅雨季了，记得带伞！听说下雨天最适合两个人挤一把伞……（暗示）',
            rational:'霓城进梅雨季了，记得带伞。雨天路滑，地铁比打车稳，别学我上次迟到。'
          }}
      ]
    },
    // day17：独行线心境（一个人也很好，夜景独处）
    'day17_solo_night': {
      type:'message_batch', delay:0,
      trigger:{ day:11, hour:22, soloOnly:true },
      messages:[
        {from:'narrator', text:'（夜里一个人在阳台站了会儿。楼下的霓虹灭了一半，城市终于安静下来。）',
          flavors:{
            memory:'（夜里一个人在阳台站了会儿。风里有点旧城区的味道，你忽然不太想挪动。）',
            dream:'（夜里一个人在阳台站了会儿。夜色深得像能一头扎进去，做一场好梦。）',
            luck:'（夜里一个人在阳台站了会儿。抬头看见一颗很亮的星——在霓城的灯里，居然还看得见。）'
          }},
        {from:'narrator', text:'（一个人也很好。你想。）'}
      ]
    },
    // day18：节令联动（灯河节，城市活动，一人可去可不去的从容）
    'day18_neon_festival': {
      type:'message_batch', delay:0,
      trigger:{ day:12, hour:17, soloOnly:true },
      messages:[
        {from:'susu', text:'情报：这周末霓城办「灯河节」，整条江边挂满灯串！一个人去也超好看，我作证！',
          flavors:{
            luck:'情报：这周末霓城办「灯河节」，据说今年风向刚好，灯串会一路亮到江心！我去踩过点了，超灵！',
            affection:'情报：这周末霓城办「灯河节」，整条江边挂满灯串——情侣扎堆，单身的去也不亏！',
            rational:'情报：这周末霓城办「灯河节」。人流量大，建议错峰，八点后去江对岸看更清楚。'
          }},
        {from:'narrator', text:'（灯河节。你可以去，也可以不去。霓城会一直亮着。）'}
      ]
    },

    // ===== v0.2.10 (M3.2): 独行线后期日常 day19-21——纯消息、soloOnly，带塔罗 hint 变体 =====
    // day19：工作/机会情报（夜场讲解，一人也能光明正大看展）
    'day19_susu_tip': {
      type:'message_batch', delay:0,
      trigger:{ day:10, hour:13, soloOnly:true },
      messages:[
        {from:'susu', text:'情报：城南那家美术馆在招夜场讲解，你要不要报个名？不赚钱，但能光明正大看展。',
          flavors:{
            rational:'情报：城南那家美术馆在招夜场讲解。时薪一般，但能光明正大看展，性价比你自己算。',
            affection:'情报：城南那家美术馆在招夜场讲解——据说沈老板偶尔去巡场，你懂的。',
            luck:'情报：城南那家美术馆在招夜场讲解，名额就剩一个，我先帮你问了，手快有！'
          }}
      ]
    },
    // day20：城市习惯（独处也自在的日常）
    'day20_city_habit': {
      type:'message_batch', delay:0,
      trigger:{ day:11, hour:10, soloOnly:true },
      messages:[
        {from:'narrator', text:'（你在霓城养成了新的习惯：下班绕远路，只为经过那家亮着暖灯的书店。）',
          flavors:{
            memory:'（你在霓城养成了新的习惯：下班绕远路，经过那家书店——像小时候会特意绕去的那条巷子。）',
            dream:'（你在霓城养成了新的习惯：下班绕远路。有时你会在那家书店的橱窗前，做一会儿白日梦。）',
            luck:'（你在霓城养成了新的习惯：下班绕远路——好几次刚好赶上老板关门前熄灭的最后一盏灯。）'
          }}
      ]
    },
    // day21：三周小结（一个人也把日子过得很像样）
    'day21_three_weeks': {
      type:'message_batch', delay:0,
      trigger:{ day:12, hour:9, soloOnly:true },
      messages:[
        {from:'narrator', text:'（来霓城三周。你不再需要导航就能穿过老城区，也不再需要借口才敢一个人吃饭。）',
          flavors:{
            memory:'（来霓城三周。有些事你以前觉得做不到，现在做起来，像早就习惯了。）',
            rational:'（来霓城三周。你把住的地方收拾利落，日程排得明白——一个人也把日子过得像样。）',
            luck:'（来霓城三周。回头看，当初那个"要不要留下来"的犹豫，好像是别人替你做的决定。）'
          }},
        {from:'susu', text:'三周！本情报王正式宣布：你已经是个合格的霓城人了。今晚奖励自己一顿好的！'}
      ]
    }
});
