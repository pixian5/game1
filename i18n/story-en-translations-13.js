/* ===== 霓虹心事 · 剧情文本英译包（第 13 包：day10–12 保底过渡 + 结局短后日谈）=====
 * v0.9.19 合并：原第 14 包（17 个结局的短后日谈，18 条）并入本包。
 * 两包 key 零重叠（43 + 18 = 61），合并后内容与加载顺序都不变。
 * 合并理由：第 14 包只有 18 条，却要多一个 <script> 请求 + 一个 sw 预缓存项，
 * 且分包维护要同步改 index.html、sw.js、经验文档三处，容易漏。
 *
 * 第一部分（原 13 包）：finaleGate 改为「只压最终抉择」后新增的 7 条 day5/day10–12 事件，
 * 加上引擎里那句「最终抉择被压后」的旁白，共 43 条。
 * 第二部分（原 14 包）：17 个结局各一段「之后」的短场景，共 18 条（含「后日谈」界面标签）。
 * 命名沿用现有「中文原句 → 英文」扁平字典，未收录的 key 会回退中文。
 */
(function(){
  'use strict';
  if(typeof window === 'undefined') return;
  window.I18N_PACKS = window.I18N_PACKS || {};
  window.I18N_PACKS['en-US'] = window.I18N_PACKS['en-US'] || {};
  Object.assign(window.I18N_PACKS['en-US'], {

    // 引擎旁白：最终抉择被保底日压后时的叙事衔接
    "（有些话，还要再等几天才说得出口。）": "(Some things still need a few more days before they can be said.)",

    // v0.9.205 引擎旁白：没去过天台的玩家到 finaleGate 时，选线重新递到面前
    "（夜又深了。有些事总得先做个决定——回谁的消息？）": "(The night has deepened. Some things have to be decided first — whose message do you answer?)",

    // day5 通用：便利店暖光
    "楼下便利店关东煮半价，去不去？我十分钟后到，过时不候。": "Oden at the convenience store downstairs is half price. Coming? I'll be there in ten minutes — latecomers get nothing.",
    "晚上八点，便利店的热气把玻璃糊白了。": "Eight at night. The convenience store's steam has fogged the glass white.",
    "去，顺便买瓶热牛奶": "Sure — and grab a bottle of warm milk",
    "出门": "Step out",
    "今晚算了，我想早点睡": "Not tonight. I want to turn in early",
    "留在屋里": "Stay in",

    // 沈砚之线：行程表
    "下周的行程我排好了，发你。周三晚上那栏我空着——留给你自己填。": "I've laid out next week's schedule and sent it to you. I left Wednesday evening blank — for you to fill in yourself.",
    "表格做得漂亮，连你没说出口的安排都替你想好了。": "The table is beautifully made. It even accounts for plans you never said out loud.",
    "谢谢，但周三我自己安排": "Thank you, but I'll plan Wednesday myself",
    "划一条线": "Draw a line",
    "你排得比我好，就按这个来": "You plan better than I do. Let's go with it",
    "顺着他": "Go along",

    // 沈砚之线：开幕前夜的空展厅
    "展厅明天开幕。现在里面只有灯，和我。要不要来看看没有观众的样子？": "The gallery opens tomorrow. Right now it's just the lights and me. Want to see what it looks like with no audience?",
    "开幕前夜，空展厅。": "The night before the opening. An empty gallery.",
    "去。我想看看没有观众的你": "Yes. I want to see you with no audience",
    "走进空的展厅": "Walk into the empty hall",
    "明天开幕再见吧": "See you at the opening tomorrow",
    "留到明天": "Leave it for tomorrow",

    // 陆辞线：接触印样
    "洗了一整卷。三十六张，三十五张是你。最后一张是空的，我留着。": "Developed a whole roll. Thirty-six frames — thirty-five are you. The last one is empty. I kept it.",
    "接触印样摊在桌上，像一段不敢说出口的话。": "Contact sheets spread across the table, like something too afraid to be said.",
    "那最后一格，留给我来拍": "Then let me shoot the last frame",
    "接过相机": "Take the camera",
    "别浪费胶卷": "Don't waste film",
    "把话岔开": "Change the subject",

    // 陆辞线：不拍照的夜路
    "今晚不拍照。就走路。你走多慢，我就走多慢。": "No photos tonight. Just walking. However slow you go, I'll go that slow.",
    "他把相机留在家里了。": "He left the camera at home.",
    "那就走到天亮": "Then let's walk till dawn",
    "不设终点": "No destination",
    "走一圈就回去": "One lap, then back",
    "按点回家": "Home on schedule",

    // 江屿线：没有名字的酒
    "新调了一杯，没名字。你给起一个，我就写进菜单。": "Mixed something new. It has no name. You name it, and I'll put it on the menu.",
    "杯口浮着一层很薄的盐。": "A thin layer of salt floats on the rim.",
    "叫「还没想好」": "Call it \"Haven't Decided\"",
    "留白": "Leave it blank",
    "叫「等一个人」": "Call it \"Waiting for Someone\"",
    "把话说破": "Say it outright",

    // 江屿线：被撕下的最后一页
    "歌词本给你。最后一页我撕下来了——那句还没写完，等你想听的时候我再补。": "The lyric book is yours. I tore out the last page — that line isn't finished. When you want to hear it, I'll fill it in.",
    "本子边缘有反复擦写的痕迹。": "The edges of the notebook are worn from erasing and rewriting.",
    "现在就补": "Fill it in now",
    "要一个答案": "Ask for an answer",
    "留着，等一个更好的时机": "Keep it for a better moment",
    "留一个余地": "Leave room",

    /* ===== 以下为原第 14 包（v0.9.19 结局短后日谈）===== */

    // 沈砚之
    "三个月后，库房那幅画重新挂了出来，标签上写《未完成》。\n他没再让你摆姿势，只在旁边放了把椅子。\n你坐下时才发现，画里的光和窗外的光是同一束。":
      "Three months later the painting came back out of storage, relabeled \"Unfinished\".\nHe never asked you to pose again — he just set a chair beside it.\nOnly when you sat down did you notice: the light in the painting was the same light at the window.",
    "后来你很少再去那间画室。\n他把你的画像挂在最显眼的位置，逢人就说「这是我的作品」。\n只有你知道，从画框里面看出去，玻璃是磨砂的。":
      "You rarely went back to that studio afterward.\nHe hung your portrait where everyone could see it and told each visitor: \"This is my work.\"\nOnly you knew that from inside the frame, the glass was frosted.",
    "展览结束后，你们还是每周三在咖啡馆碰一次。\n他照旧把咖啡放在你桌上，不多说一句。\n有一天下雨，他把伞留给你，自己走进雨里——你第一次没喊住他。":
      "After the exhibition you still met at the café every Wednesday.\nHe kept setting the coffee on your table without a word.\nOne rainy day he left you his umbrella and walked out into the rain — and for the first time, you didn't call him back.",
    "那张习作你收进了自己的文件夹，没有挂出来。\n他问过一次，你说还没想好放哪儿。\n其实你想说的是：过去不必展给谁看，它自己会亮。":
      "You filed the old sketch away in your own folder and never hung it.\nHe asked once; you said you hadn't decided where it belonged.\nWhat you meant was: the past doesn't need an audience. It shines on its own.",

    // 陆辞
    "烟火散场那天，他把相机递给你，说以后换你拍他。\n第一卷洗出来，全是他被你抓拍的侧脸。\n他在每张背面写日期，写到第十年那格停了笔：剩下的，慢慢来。":
      "The night the fireworks ended, he handed you the camera and said you should be the one taking his picture from now on.\nThe first roll came back full of his profile, caught off guard.\nHe wrote the date on the back of each one, and at the tenth year he stopped: the rest can wait.",
    "那卷底片你一直没扔。\n搬家时翻出来，对着灯看了一遍，又放回箱底。\n后来你换了号码，他也再没打来过——有些告别不用反复确认。":
      "You never threw that roll of film away.\nWhile moving, you held it up to the light, looked through it once, and put it back at the bottom of the box.\nThen you changed your number and he never called again — some goodbyes don't need confirming twice.",
    "合作又接了两次，你们的合照始终只有工作群里那几张。\n有次拍完夜景，他问要不要吃碗面。\n你说好。面端上来，谁都没提这算不算约会。":
      "You took two more jobs together; your only photos as a pair stayed in the work group chat.\nAfter one night shoot he asked if you wanted noodles.\nYou said yes. The bowls arrived, and neither of you brought up whether it counted as a date.",
    "他后来把那首歌录了出来，只发给你一个人。\n你听完删了聊天记录，又去回收站找回来。\n有些东西不适合留着，也不适合真的丢掉。":
      "Later he recorded that song and sent it to you alone.\nYou deleted the message after listening, then dug it out of the trash.\nSome things are wrong to keep, and just as wrong to lose.",

    // 江屿
    "雾散的第二天，雾港换了新招牌，字是他自己写的。\n他还是每晚唱，只是最后一句不再留白。\n你在吧台最角落坐到收工，他问：走不走？":
      "The day after the fog lifted, the Fog Harbor got a new sign, painted in his own hand.\nHe still sang every night, except the last line was no longer left unfinished.\nYou stayed at the far end of the bar until closing, and he asked: coming?",
    "酒吧改成了便利店，你路过时总会慢半步。\n有一次听见店里放的歌，副歌到一半就切了。\n你站在货架前，忽然想不起自己原本要买什么。":
      "The bar became a convenience store; you always slowed half a step passing it.\nOnce a song played inside and cut off halfway through the chorus.\nYou stood in front of the shelves and suddenly couldn't remember what you came to buy.",
    "你成了雾港的常客，老板给你留了个固定的位子。\n他有时唱到那段副歌会停一下，你也不追问。\n空白留在那儿，反倒比填满更让人安心。":
      "You became a regular at the Fog Harbor; the owner kept a seat for you.\nSometimes he paused at that chorus, and you never pressed him.\nThe blank was left where it was, and somehow that was easier than filling it.",
    "天亮之后，他把妹妹的照片摆上了吧台。\n没解释，也没哭，只给你倒了杯热的。\n你听见他说：以后这首歌，可以点给别人听了。":
      "After dawn he set his sister's photo on the bar.\nNo explanation, no tears — just a hot drink poured for you.\nYou heard him say: from now on, anyone can request that song.",

    // ===== v0.9.28：江屿 / 陆辞 BAD 的第 15 天专属后日谈 =====
    "暗房的红灯后来没有再亮过。\n显影盘里的药水干成一层白印，谁也没有去洗。\n你偶尔路过那条街，会想起他说「留着，总比冲坏了强」。":
      "The red light in the darkroom never came on again.\nThe developer dried to a white ring in the tray, and no one washed it out.\nSometimes you pass that street and remember him saying: keep it, better than ruining it.",
    "新租客把灯箱擦得很亮，夜里整条街都能看见。\n卷帘门换成了自动的，不再需要人托一下。\n你有时会想，那串钥匙最后到底留没留一把——但你没有问。":
      "The new tenant polished the light box until the whole street could see it at night.\nThe shutter is automatic now; no one has to lift it for it.\nSometimes you wonder whether he kept one key in the end — but you never ask.",
    // 真结局
    "闭展那天，你把展厅的灯一盏盏关掉。\n没有谁在门外等，手机也很安静。\n你锁上门，走进霓城的夜里，第一次觉得「一个人」不是句坏话。":
      "On closing day you turned off the gallery lights one by one.\nNo one waited outside; the phone stayed quiet.\nYou locked the door and walked into the Nicheng night, and for the first time \"alone\" didn't sound like an insult.",

    // 独行线
    "展览之后，你接了两个小项目，都是自己谈的。\n有人问要不要合伙，你说再想想。\n霓城的灯还是那么亮，你不再急着找谁一起看。":
      "After the exhibition you took on two small projects, both negotiated on your own.\nSomeone offered a partnership; you said you'd think about it.\nNicheng's lights were as bright as ever, and you no longer rushed to find someone to watch them with.",
    "作品落地后，你把复盘写成文档，存在桌面。\n下一个项目的邀约来了，你还没答应。\n生活没有因此变轻松，但每一步都算数。":
      "Once the work was installed, you wrote the post-mortem into a file and left it on the desktop.\nThe next invitation came; you hadn't answered yet.\nLife didn't get easier, but every step counted.",
    "展厅撤空后，你在里面坐了很久。\n手机里存着几个没回的号码，你没再拨。\n后来你打开窗，让霓城的夜风进来——房间还是空的，但不再封死。":
      "After the gallery was emptied you sat inside for a long time.\nA few unanswered numbers sat in your phone; you didn't dial them.\nThen you opened the window and let the Nicheng night in — the room was still empty, but no longer sealed.",
    "线索贴满了整面墙，你终于把它们连成一条线。\n线的尽头不是谁的名字，是一个问句：接下来想去哪。\n你拿起外套，出门。":
      "The clues covered the whole wall, and at last you connected them into a single line.\nAt the end of it was no one's name, only a question: where next?\nYou picked up your coat and went out.",

    // v0.9.20：江屿线身份摊牌（route_jiangyu_name_*，6 个事件 / 21 条文案）
    "（下山的路他走在前面，一次也没回头。到了墓园门口，他忽然停下来。）":
      "(He walked ahead the whole way down and never once looked back. At the cemetery gate he stopped.)",
    "……刚才在里面，我喊了你好几次。":
      "…I called your name a few times in there.",
    "你自己也数过了。":
      "You counted them yourself.",
    "你叫我的时候，叫的是谁？":
      "When you call me, who are you calling?",
    "把话挑明":
      "Say it plainly",
    "（把外套披到他肩上，不问）":
      "(Drape your coat over his shoulders and don't ask)",
    "……我不知道。":
      "…I don't know.",
    "你进门那天，门口有人喊林夏。我回头比谁都快。":
      "The day you walked in, someone called \"Lin Xia\" at the door. I turned faster than anyone.",
    "后来我喊你，是因为你在。这句我没骗过你。":
      "Later I called you because you were there. That part I never lied about.",
    "（他没有辩解，也没有求你原谅。雾从街口漫过来，把两个人的影子接在一起。）":
      "(He didn't argue and didn't ask to be forgiven. Fog rolled in from the corner and joined the two shadows.)",
    "你要说的那句，已经在嘴边了。":
      "The sentence you wanted to say is already at your lips.",
    "那就把名字还给她。叫我林夏的时候，看着我的脸。":
      "Then give the name back to her. When you call me Lin Xia, look at my face.",
    "把边界说清楚":
      "Draw the line",
    "我知道。我不介意。":
      "I know. I don't mind.",
    "先接住他":
      "Catch him first",
    "林夏。":
      "Lin Xia.",
    "（他叫得很慢，像第一次念这两个字。你听见他把「她」留在了身后。）":
      "(He said it slowly, as if reading the two characters for the first time. You heard him leave \"her\" behind.)",
    "你越是这样说，我越不敢叫。":
      "The more you say that, the less I dare to say it.",
    "（他把手插回兜里。这句话没说完，也不用说完。）":
      "(He pushed his hands back into his pockets. The sentence wasn't finished, and didn't need to be.)",
    "谢谢。":
      "Thank you.",
    "（外套他披了一半，另一半还给你留着。有些问题不问，它不会消失，只会换个地方待着。）":
      "(He wore half the coat and left the other half for you. Some questions don't vanish if you don't ask — they just move somewhere else.)",

    // v0.9.20：day10–12 密度补齐（四线各 1 条日常）
    "展厅空调坏了，维修要下午才来。现在我一个人坐在三十度的房间里，等一幅画干。":
      "The gallery AC died and the repair guy won't come until afternoon. So I'm sitting alone in a 30-degree room, waiting for a painting to dry.",
    "他说得很平，但这条消息是发给你的。":
      "He says it flatly, but the message was sent to you.",
    "我带两瓶冰水过去":
      "I'll bring two bottles of ice water",
    "过去陪他":
      "Go keep him company",
    "热就开窗，别硬撑":
      "Open a window. Don't just endure it",
    "（你到的时候，他正把衬衫袖子卷到手肘。冰水递过去，他先贴在脸上，才说了句谢谢。）":
      "(When you arrive he's rolling his sleeves to the elbow. You hand him the ice water; he presses it to his face first, and only then says thank you.)",
    "（他回了个「好」。半小时后发来一张照片：窗开着，画前面摆了一把椅子。）":
      "(He replies \"okay\". Half an hour later he sends a photo: the window open, a chair set in front of the painting.)",
    "中午不吃了。暗房的红灯亮着，我进去就忘了时间。":
      "Skipping lunch. The darkroom light is on, and once I go in I lose track of time.",
    "他大概又是一夜没睡。":
      "He probably didn't sleep again.",
    "把饭放在暗房门口，敲两下就走":
      "Leave the food at the darkroom door, knock twice, and go",
    "不打扰":
      "Don't intrude",
    "拉着人先出来吃饭":
      "Drag him out to eat first",
    "把人拽出来":
      "Pull him out",
    "（晚上他发来一张空饭盒的照片，配一句：米粒有点硬。你没回，他又补了一句：但我吃完了。）":
      "(That night he sends a photo of the empty lunchbox with one line: the rice was a bit hard. You don't reply, so he adds: but I finished it.)",
    "（他出来时眼睛还没适应光，眯着看你。在面馆坐下，他说的第一句话是：你刚才站在门口的样子，我想拍。）":
      "(He comes out squinting, eyes not yet used to the light. Sitting down at the noodle shop, the first thing he says is: the way you stood at the door just now — I want to shoot that.)",
    "醒了没。我在楼下，买了两个包子，其中一个凉了。":
      "You up? I'm downstairs. Bought two buns, one of them's cold.",
    "他很少这个点出现。":
      "He rarely shows up at this hour.",
    "下来，凉的我也吃":
      "Coming down. I'll eat the cold one",
    "下楼":
      "Go down",
    "你先吃，我再睡会儿":
      "You eat first, I'll sleep a bit more",
    "（他坐在花坛边上，把还热的那个递给你，自己咬凉的。你说换一下，他摇头：凉的也行。）":
      "(He sits on the edge of the planter and hands you the warm one, biting into the cold one himself. You offer to swap; he shakes his head: cold is fine.)",
    "（他把两个都吃了，纸袋捏成一团。中午发来一句：下次买三个。）":
      "(He eats both and crumples the paper bag. At noon he texts: next time I'll buy three.)",
    "中午吃啥？我猜你又没吃。":
      "What's for lunch? I bet you haven't eaten.",
    "冰箱里只剩半盒酸奶。":
      "There's only half a cup of yogurt left in the fridge.",
    "下楼买菜，自己做一顿":
      "Go down and cook myself a real meal",
    "给自己做饭":
      "Cook for yourself",
    "便利店随便对付":
      "Grab something at the convenience store",
    "（你买了番茄和鸡蛋。锅是新的，油热过了头。吃完把碗洗了，忽然觉得这个房间像自己的了。）":
      "(You buy tomatoes and eggs. The pan is new and the oil gets too hot. After eating you wash the bowl, and the room suddenly feels like yours.)",
    "（关东煮的汤有点咸。你站在便利店门口吃完，把签子丢进垃圾桶，回去继续改方案。）":
      "(The oden broth is a little salty. You finish it standing outside the store, drop the skewer in the bin, and go back to revising the proposal.)",
    // ===== v0.9.21：第 14 天（结局之后的第二天）=====
    "（第 14 天的雨停在窗沿上。画室比平时早开了半小时——他在裱一张不大的纸。）":
      "(The rain on day 14 stops against the windowsill. The studio opened half an hour early — he is mounting a small sheet of paper.)",
    "醒了？水在那个箱子上，凉了。":
      "Awake? Water's on that box. It's gone cold.",
    "（他没抬头。纸边被他一点点压平，像在收拾昨天没说完的话。）":
      "(He doesn't look up. He presses the edge of the paper flat, bit by bit, as if tidying the words he left unsaid yesterday.)",
    "你要不要让他再说一次。":
      "Do you want him to say it again.",
    "刚才那句不算。你看着我说。":
      "That one doesn't count. Say it looking at me.",
    "让他重复一遍":
      "Make him repeat it",
    "不用了。我记住了。":
      "No need. I remembered it.",
    "把话留在昨天":
      "Leave the words in yesterday",
    "这张纸昨天夜里返潮了。今天再裱一次。":
      "This sheet took damp overnight. I'll mount it again today.",
    "（他说的是纸。你听懂了，也没拆穿。）":
      "(He means the paper. You understand, and you don't call it out.)",
    "明天送去装框。你要是有空，一起来。":
      "It goes to the framer tomorrow. Come along, if you're free.",
    "（第 14 天，暗房的红灯亮得比往常久。门开了一条缝，他在里面换药水。）":
      "(Day 14. The darkroom's red light stays on longer than usual. The door is ajar; he is changing the developer inside.)",
    "进来记得把门关严。光会坏底片。":
      "Shut the door tight when you come in. Light ruins negatives.",
    "（显影盘里浮着一张还没定影的相纸，人影模糊得只剩轮廓。）":
      "(A sheet floats in the tray, not yet fixed. The figure on it has blurred down to an outline.)",
    "这张要不要现在冲完。":
      "Do you finish this one now.",
    "我看看。":
      "Let me see.",
    "蹲下去看":
      "Crouch down and look",
    "先别冲，等我一起。":
      "Not yet. Wait for me.",
    "把这一张留到下午":
      "Keep this one for the afternoon",
    "昨天那卷，我只冲出来三张。剩下的……先留着。":
      "From yesterday's roll I developed three. The rest... I'll keep them for now.",
    "（他把相纸夹起来，水顺着边角滴回盘里，一滴一滴。）":
      "(He clips the print up. Water runs down the corner and drips back into the tray, one drop at a time.)",
    "留着，总比冲坏了强。":
      "Keeping them beats ruining them.",
    "（第 14 天早上，雾港没开门。卷帘门拉了一半，他蹲在门口擦杯子。）":
      "(Morning of day 14. Fog Harbor isn't open. The shutter is half down and he is crouched at the door, wiping glasses.)",
    "这么早。椅子还在里面，自己搬。":
      "This early. Chairs are still inside. Get your own.",
    "（吧台上放着两个杯子，一个已经倒好了，还冒着热气。）":
      "(Two cups sit on the bar. One is already poured and still steaming.)",
    "昨晚那句话，你要怎么算。":
      "What do we do with what you said last night.",
    "那就是真的。":
      "Then it was real.",
    "不给他退路":
      "Leave him no way back",
    "我当没听见。":
      "I'll pretend I didn't hear it.",
    "先把今天过完":
      "Get through today first",
    "今天不开门。就我们俩。":
      "Closed today. Just us.",
    "（他把擦干的杯子倒扣在架子上，动作比平时慢。）":
      "(He sets the dried glass upside down on the rack, slower than usual.)",
    "明天开。你还会来吗。":
      "Open tomorrow. Will you still come.",
    "（第 14 天，展厅开始撤。纸箱堆在门口，墙上还留着没撕干净的胶带。）":
      "(Day 14. The gallery is coming down. Boxes pile by the door and tape still clings to the walls.)",
    "我来帮你。别一个人弄，上次你弄到凌晨三点。":
      "I'll help. Don't do it alone — last time you were at it till three.",
    "（她把手套戴上，站在梯子下面，等你决定先拆哪面墙。）":
      "(She pulls on gloves and stands under the ladder, waiting for you to pick the first wall.)",
    "先拆哪一面。":
      "Which wall first.",
    "从最里面那面开始。":
      "Start with the far wall.",
    "按顺序来":
      "Go in order",
    "先留着主墙，等我想好。":
      "Leave the main wall. I need to think.",
    "再拖一天":
      "Stall one more day",
    "其实……你要是不想拆，也可以再放两天。":
      "Actually... if you don't want to take it down, it can stay a couple more days.",
    "（你把胶带撕下来，卷成一团，扔进纸箱。）":
      "(You peel the tape off, roll it into a ball, and toss it in the box.)",
    "（墙上留下一块比周围浅的方形。光从那里照进来。）":
      "(A paler square is left on the wall. The light comes in through it.)",
    // ===== v0.9.22：沈砚 BAD END 的第二场早晨 =====
    "（第 14 天。你在一张不是床的沙发上醒过来，身上盖着他的外套，领口有松节油的味道。）":
      "(Day 14. You wake on a sofa that isn't a bed, his coat over you, the collar smelling of turpentine.)",
    "（画室没开灯。那幅画已经挂在最里侧的墙上，灯是单独打的，玻璃擦得很干净。）":
      "(The studio lights are off. The painting already hangs on the far wall, lit on its own, the glass wiped clean.)",
    "醒了。水在桌上，温的。":
      "Awake. Water's on the table. Still warm.",
    "（他站在梯子上，正把标签钉平。标签上是两个印刷体：林夏。下面是他的名字。）":
      "(He is on the ladder, pressing a label flat. Two printed characters on it: Lin Xia. His name below.)",
    "今天不用摆姿势。你坐那儿就行。":
      "No posing today. Just sit there.",
    "你要不要开口。":
      "Do you say something.",
    "把标签改了。写我的名字。":
      "Change the label. Put my name on it.",
    "要一个署名":
      "Ask for a credit",
    "我要走了。":
      "I'm leaving.",
    "把门推开":
      "Push the door open",
    "标签是我写的。":
      "I wrote the label.",
    "字是我的，画是我的，模特也是我的。":
      "The words are mine, the painting is mine, and the model is mine.",
    "（他说这些的时候没有提高声音，像在讲一幅画的材质。）":
      "(He says it without raising his voice, the way he'd describe the texture of a canvas.)",
    "你要是想改，等你有一天画得比我好。":
      "Change it when you can paint better than I do.",
    "（你把外套叠好放在扶手上。他没拦，只是从梯子上下来，站到门口。）":
      "(You fold the coat and leave it on the armrest. He doesn't stop you — just comes down from the ladder and stands in the doorway.)",
    "外面在下雨。":
      "It's raining outside.",
    "你走出去，这画就永远是现在这样。磨砂的。":
      "Walk out, and the painting stays exactly like this. Frosted.",
    "（他把门让开半步，又停住。你们之间隔着一整个画框的距离。）":
      "(He steps half aside, then stops. Between you is the width of a whole frame.)",
    "（最后他转身，取下一块罩布，把画盖上。动作很轻，像在盖一件易碎的东西。）":
      "(In the end he turns, takes a dust sheet, and covers the painting. Gently, as if covering something breakable.)",
    "明天我还在这里。":
      "I'll still be here tomorrow.",
    "（你走到楼下，回头看了一眼。那扇窗的灯还亮着，磨砂的，什么也看不见。）":
      "(Downstairs you look back once. The window is still lit, frosted, showing nothing.)",
    "（第 14 天的雨停得很晚。）":
      "(The rain on day 14 stops very late.)",

    // ===== v0.9.23：陆辞 / 江屿 / 独行线 BAD END 的第二场早晨 =====
    "（第 14 天。暗房的门锁着，钥匙还在脚垫下面，位置一点没变。）":
      "(Day 14. The darkroom door is locked. The key is still under the mat, in exactly the same spot.)",
    "（红灯没开。显影盘是干的，盘底留着一圈药水干掉的白印。）":
      "(The red light is off. The developing trays are dry, each with a pale ring where the chemicals dried.)",
    "（工作台上压着一个牛皮纸袋。上面是他的字：这一卷，我没冲。）":
      "(A brown paper envelope lies on the workbench. His handwriting on it: This roll, I didn't develop.)",
    "这条是昨天设的定时。你看到的时候，我大概已经在车上了。":
      "This was scheduled yesterday. By the time you read it, I'm probably already on the bus.",
    "（你的杯子在旁边，洗干净的，倒扣着。杯底的水还没干。）":
      "(Your cup is beside it, washed, upside down. The water underneath hasn't dried yet.)",
    "你要不要冲这一卷。":
      "Do you develop this roll.",
    "冲。我想看看他拍了什么。":
      "Develop it. I want to see what he shot.",
    "把红灯打开":
      "Turn on the red light",
    "不冲。原样收进抽屉。":
      "Don't. Put it away as it is.",
    "让它保持没发生":
      "Let it stay undeveloped",
    "（你锁上门，关了灯。红灯亮起来的时候，暗房里只剩下你一个人的影子。）":
      "(You lock the door and kill the lights. When the red light comes on, yours is the only shadow in the darkroom.)",
    "（药水是新配的。他连这个都替你想好了。）":
      "(The chemicals are freshly mixed. He thought even this through for you.)",
    "（第一张浮出来，你就知道不用再往下看了——每一张都是你。等公交的、低着头的、没睡醒的。）":
      "(The first print surfaces and you know there's no need to look further — every frame is you. Waiting for a bus. Head down. Not yet awake.)",
    "（最后一张的背面有铅笔字，很轻：我练了九年的告白，最终输给了一句再见。）":
      "(On the back of the last one, faint pencil: Nine years of rehearsing a confession, lost to a single goodbye.)",
    "（你把纸袋放进抽屉最里面，压在一叠旧相纸下面，推到推不动为止。）":
      "(You put the envelope at the back of the drawer, under a stack of old paper, and push it until it won't go further.)",
    "（外面有人敲门。是隔壁的住户，问你有没有看见他搬走。）":
      "(A knock. The neighbor, asking if you saw him move out.)",
    "（你说没有。门关上以后，暗房里安静得能听见冰箱的压缩机。）":
      "(You say no. After the door closes, the darkroom is quiet enough to hear the fridge compressor.)",
    "（你把杯子拿起来，看了看，又倒扣回原来的位置。）":
      "(You pick up the cup, look at it, and set it back upside down where it was.)",
    "（中午，你拨了一次他的号码。听筒里说：您拨打的号码是空号。）":
      "(At noon you dial his number once. The line says: the number you have dialed is no longer in service.)",
    "（你没有拨第二次。）":
      "(You don't dial twice.)",
    "（走之前，你把钥匙放回脚垫下面，和昨天一样的位置。）":
      "(Before leaving, you put the key back under the mat, in the same spot as yesterday.)",
    "（第 14 天，暗房的红灯一次也没有亮过。）":
      "(On day 14, the red light in the darkroom never came on.)",
    "（第 14 天，雾港的卷帘门拉到底。招牌卸下来了，靠在墙边，字朝里。）":
      "(Day 14. The shutter at Fog Harbor is all the way down. The sign is off, leaning against the wall, its letters facing in.)",
    "（台阶上的烟灰缸还在，烟头被雨泡开了，浮着一层黄。）":
      "(The ashtray is still on the step, the butts soaked open by rain, a yellow film on top.)",
    "（门没锁。里面有人在量尺寸——新租客准备开一家便利店。）":
      "(The door isn't locked. Someone inside is measuring — the new tenant is opening a convenience store.)",
    "（吧台上的酒全没了，杯垫收进一个纸箱，箱子上写着「杂物」。）":
      "(The bottles are gone from the bar. The coasters are in a cardboard box marked Misc.)",
    "来拿杯子？在纸箱里，自己翻。":
      "Here for your cup? It's in the box. Dig it out yourself.",
    "那台点唱机，你要带走吗。":
      "That jukebox — are you taking it?",
    "问一句多的":
      "Ask one question too many",
    "嗯。拿完就走。":
      "Yeah. I'll take it and go.",
    "只拿自己的东西":
      "Take only what's yours",
    "（他直起腰，看了一眼墙角那台点唱机。）":
      "(He straightens up and glances at the jukebox in the corner.)",
    "老板的。你要，跟他说。":
      "The owner's. You want it, ask him.",
    "（他说完就往后面走，走到一半停住，没有回头。）":
      "(He heads for the back, stops halfway, doesn't turn around.)",
    "林夏。那天那句，不是气话。":
      "Lin Xia. What I said that night — it wasn't said in anger.",
    "（你在纸箱里翻到自己的杯子。杯底有一圈洗不掉的茶渍。）":
      "(You find your cup in the box. A tea stain at the bottom that won't wash out.)",
    "拿走吧。放这儿也是扔。":
      "Take it. Leaving it here is the same as throwing it out.",
    "（你用纸巾把杯子包起来，放进包里。）":
      "(You wrap the cup in a napkin and put it in your bag.)",
    "以后别来了。这儿的歌，唱完了。":
      "Don't come here anymore. The songs here are done.",
    "（你走到门外。招牌上的「雾港」被拆成两半，靠在垃圾桶边上。）":
      "(You step outside. The name Fog Harbor has been split in two and leans against the trash bin.)",
    "（你在对话框里打了一行字，看了很久，删掉了。）":
      "(You type a line into the chat, look at it a long time, and delete it.)",
    "（新租客把卷帘门拉下来，锁上。你在门外站了一会儿，雨停了。）":
      "(The new tenant pulls the shutter down and locks it. You stand outside a while. The rain has stopped.)",
    "（第 14 天，雾港的灯没有再亮。）":
      "(On day 14, the lights at Fog Harbor didn't come on again.)",
    "（第 14 天。展厅只开了应急的那排灯，地板上留着展台压出来的四个方块。）":
      "(Day 14. Only the emergency row of lights is on in the gallery; four squares pressed into the floor where the plinths stood.)",
    "（你把最后一箱画册封上，胶带的声音在空房间里很响。）":
      "(You seal the last box of catalogs. The tape sounds very loud in the empty room.)",
    "（手机在口袋里震了三次。苏苏一条，陆辞一条，江屿一条，都是昨夜发的。）":
      "(Your phone buzzes three times in your pocket. One from Su Su, one from Lu Ci, one from Jiang Yu — all sent last night.)",
    "（苏苏：撤完跟我说一声。陆辞：一张照片，空展厅的窗外。江屿：一段十七秒的语音。）":
      "(Su Su: tell me when the takedown's done. Lu Ci: a photo, out the window of the empty gallery. Jiang Yu: a seventeen-second voice message.)",
    "（你没有点开语音。屏幕自己暗下去。）":
      "(You don't open the voice message. The screen dims on its own.)",
    "你要不要回一条。":
      "Do you answer one.",
    "回苏苏：我没事。":
      "Reply to Su Su: I'm fine.",
    "至少回一个人":
      "Answer at least one person",
    "一条都不回，先把钥匙交了。":
      "Answer none. Hand in the keys first.",
    "先把事情做完":
      "Finish the job first",
    "（你打了「我没事」三个字，看了很久，才按发送。）":
      "(You type I'm fine, look at it for a long time, then hit send.)",
    "（苏苏几乎立刻回：你在展厅？我过来。）":
      "(Su Su answers almost at once: You're at the gallery? I'm coming.)",
    "（你说不用。她回了一个「好」，后面跟着三个点，没有下文。）":
      "(You say there's no need. She replies okay, then three dots, and nothing more.)",
    "（你把手机扣在箱子上，屏幕朝下。）":
      "(You set the phone face down on the box.)",
    "（你把三个对话框都划掉了，语音没有点开。）":
      "(You swipe all three chats away. The voice message stays unopened.)",
    "（物业的人在门口等钥匙，手里的登记表被风吹得翻页。）":
      "(The building manager waits at the door for the keys, the sign-out sheet flapping in the wind.)",
    "（你把钥匙交出去，签了字。他说，你脸色不太好。你说没事，昨晚没睡。）":
      "(You hand over the keys and sign. He says you look pale. You say it's nothing, you didn't sleep.)",
    "（门在身后合上，锁舌落下去的声音很干脆。）":
      "(The door closes behind you, the bolt dropping with a clean click.)",
    "（你在大厅的台阶上坐了一会儿。玻璃门里映着你自己，后面是一整片空展厅。）":
      "(You sit on the steps of the lobby for a while. The glass door holds your reflection, and behind it the whole empty gallery.)",
    "（霓城的灯一盏一盏亮起来，没有一盏是为这个展厅亮的。）":
      "(The lights of Neon City come on one by one. Not one of them is for this gallery.)",
    "（你站起来，拍掉裤子上的灰。手机还剩百分之九的电。）":
      "(You stand and brush the dust off your trousers. The phone has nine percent left.)",
    "（第 14 天，你一个人走完了回住处的那条路。）":
      "(On day 14, you walk the road home alone.)",

    // ===== v0.9.25：第 15 天（沈砚 good/normal/hidden 合用 + BAD 专属）=====
    "（第 15 天。装框店在巷子最里面，卷帘门刚开一半，老板蹲在门口抽烟。）":
      "(Day 15. The frame shop is at the back of an alley. The shutter is half up and the owner is squatting at the door, smoking.)",
    "（画用毯子包着，靠在墙边。他站在旁边，没有催。）":
      "(The painting is wrapped in a blanket, leaning against the wall. He stands beside it, not rushing you.)",
    "（老板把毯子掀开一角，看了很久，烟忘了弹。）":
      "(The owner lifts a corner of the blanket and looks for a long time, forgetting to flick his ash.)",
    "（「这画的是谁？」他问。）":
      "(Who is this? he asks.)",
    "（沈砚看了你一眼，没有立刻回答。）":
      "(Shen Yanzhi glances at you and doesn't answer at once.)",
    "你要不要先开口。":
      "Do you speak first.",
    "让他说。":
      "Let him say it.",
    "把这句话交给他":
      "Leave this line to him",
    "我自己说。":
      "I'll say it myself.",
    "先报自己的名字":
      "Say your own name first",
    "这是林夏。":
      "This is Lin Xia.",
    "（老板点点头，说画得好，人也站在旁边呢。他没有再补一句「我的模特」。）":
      "(The owner nods and says it's well painted — and the person is standing right here. He doesn't add my model.)",
    "（「是我。」你说。）":
      "(It's me, you say.)",
    "她叫林夏。":
      "Her name is Lin Xia.",
    "（老板量了尺寸，问挂在哪面墙。沈砚说，她自己决定。）":
      "(The owner measures it and asks which wall it will hang on. Shen Yanzhi says, she decides.)",
    "（你接过单子，在落款那一栏签了自己的名字。）":
      "(You take the slip and sign your own name on the line for the client.)",
    "（第 15 天。画室空出一面墙，钉子还留在上面，画昨天被取走了。）":
      "(Day 15. A wall in the studio stands empty, the nail still in it. The painting was taken away yesterday.)",
    "（买家的地址压在桌上。他把车钥匙放在地址旁边，没有拦你。）":
      "(The buyer's address is held down on the desk. He sets the car keys beside it and doesn't stop you.)",
    "（买家的客厅很大，画挂在壁炉上方，灯打得比画室里还讲究。）":
      "(The buyer's living room is large. The painting hangs above the fireplace, lit more carefully than in the studio.)",
    "（标签是一块铜牌，刻着他的名字和年份。没有你。）":
      "(The label is a brass plate engraved with his name and the year. Not yours.)",
    "（他站在旁边，像在等你说点什么。）":
      "(He stands beside you, as if waiting for you to say something.)",
    "你要不要看完。":
      "Do you look your fill.",
    "看完再走。":
      "Look, then leave.",
    "在画前多站一会儿":
      "Stand before it a little longer",
    "现在就走。":
      "Leave now.",
    "不在别人家里停":
      "Don't linger in someone else's house",
    "（你在画前站了很久。画里的你比现在年轻，眼睛看着画外的某个地方。）":
      "(You stand before it for a long time. The you in the painting is younger, eyes on something outside the frame.)",
    "（收藏家过来握手，说沈先生很少画人。你说，我知道。）":
      "(The collector comes over to shake hands, saying Mr. Shen rarely paints people. You say, I know.)",
    "（你转身往外走。他在门口叫了一声你的名字，你没有回头。）":
      "(You turn and walk out. He calls your name at the door. You don't look back.)",
    "（门厅的镜子照出你，也照出客厅里那幅画的一角。）":
      "(The hallway mirror holds you, and a corner of the painting in the living room.)",
    "标签可以改。":
      "The label can be changed.",
    "（你看着那行字，看了一会儿，把对话框删掉了。）":
      "(You look at the line for a while, then delete the conversation.)",
    // ===== v0.9.26：第 15 天（陆辞 good/normal/hidden 合用 + BAD 专属）=====
    "（第 15 天。照相馆十点开门，他在台阶上等，衬衫上没有药水味。）":
      "(Day 15. The photo studio opens at ten. He is waiting on the steps, and his shirt doesn't smell of chemicals.)",
    "（手里捏着一张纸条，上面写着要拍几寸、蓝底、两个人。）":
      "(A slip of paper in his hand: what size, blue background, two people.)",
    "（背景是一块洗得发白的蓝布。摄影师让你们坐近一点，说肩膀要挨着。）":
      "(The backdrop is a blue cloth washed pale. The photographer tells you to sit closer, shoulders touching.)",
    "（快门响的时候，他没有看镜头。他在看你。）":
      "(When the shutter clicks, he isn't looking at the camera. He's looking at you.)",
    "（摄影师说这张废了，重来。他说，不用，就这张。店员把取片单推过来，问加洗几张。）":
      "(The photographer says it's ruined, again. He says no need, this one. The clerk slides the order slip over and asks how many copies.)",
    "取片单上要写几张。":
      "How many copies on the slip.",
    "加洗两张。":
      "Two extra copies.",
    "一张给他，一张留着":
      "One for him, one to keep",
    "只要一张。":
      "Just one.",
    "一张就够了":
      "One is enough",
    "一张放钱包。另一张放暗房。":
      "One for my wallet. The other for the darkroom.",
    "（你想说暗房会受潮。他已经把两张都写进单子里了。）":
      "(You want to say the darkroom will ruin it. He has already written both on the slip.)",
    "一张就够了。":
      "One is enough.",
    "（你把单子接过来，在背面写了日期。他看了一眼，没有问为什么。）":
      "(You take the slip and write the date on the back. He glances at it and doesn't ask why.)",
    "（取片要三天。出门的时候，他把回执折好，放进衬衫口袋。）":
      "(The prints take three days. On the way out, he folds the receipt into his shirt pocket.)",
    "十年。第一天。":
      "Ten years. Day one.",
    "（第 15 天。你把那卷底片送到照相馆，店员接过去，对着光看了看。）":
      "(Day 15. You bring the roll to the photo studio. The clerk takes it and holds it up to the light.)",
    "（「这卷放很久了吧。」她说，「要不要加急？」）":
      "(\"This roll's been sitting a while,\" she says. \"Do you want it rushed?\")",
    "（价目表贴在柜台上，加急那一栏用红笔圈过。她等着你回答。）":
      "(The price list is taped to the counter, the rush fee circled in red. She waits for your answer.)",
    "（玻璃柜里摆着别人取走的照片，一张张朝外。）":
      "(The glass case holds photos other people have collected, all facing out.)",
    "这卷要不要加急。":
      "Do you rush this roll.",
    "加急。":
      "Rush it.",
    "两个小时后来取":
      "Pick it up in two hours",
    "不急，放着。":
      "No rush. Leave it.",
    "让它再放一阵":
      "Let it sit a while longer",
    "（加急要两个小时。你在对面的快餐店坐了两个小时，可乐的冰化完了。）":
      "(Rushing takes two hours. You sit in the fast-food place across the street for both of them, the ice in your cola gone.)",
    "（取片的时候，店员说，这卷大部分是空的。只有一张有人。）":
      "(When you pick it up, the clerk says most of the roll is blank. Only one frame has someone in it.)",
    "（你说不急。她给你开了一张单子，说一个月不来取，就处理掉。）":
      "(You say there's no rush. She writes you a slip: if it isn't collected in a month, it gets discarded.)",
    "（你把单子夹进书里。回家的路上，你想起他洗杯子时倒扣的样子。）":
      "(You tuck the slip into a book. On the way home, you think of the way he set his cup upside down to dry.)",
    "（晚上，手机响了一声。是照相馆的取片提醒：您有一卷胶片尚未取件。）":
      "(That night, your phone buzzes. It's the studio's pickup reminder: You have one roll of film waiting.)",
    "（你看着那行字，没有回复。）":
      "(You look at the line for a while, and don't reply.)",
    // ===== v0.9.27：第 15 天（江屿 good/normal/hidden 合用 + BAD 专属 + 独行线）=====
    "（第 15 天。雾港的卷帘门拉到一半，门口堆着拆下来的吧台板。）":
      "(Day 15. The shutter at Fog Harbor is half up, and the dismantled bar counter lies in pieces by the door.)",
    "（隔壁便利店今天开业，花篮一直摆到台阶上。他蹲在门口，往一块新木牌上拧螺丝。）":
      "(The convenience store next door opens today, its flower baskets spilling down the steps. He squats at the door, driving screws into a new wooden sign.)",
    "（木牌上刻着「雾港·排练室」，漆还没干。他让你帮忙扶一下。）":
      "(The sign reads \"Fog Harbor · Rehearsal Room.\" The paint is still wet. He asks you to hold it steady.)",
    "（便利店店员端来两杯试喝的咖啡，说以后就是邻居了。）":
      "(The store clerk brings over two sample coffees and says you'll be neighbors from now on.)",
    "（他接过咖啡，问你要不要加糖。）":
      "(He takes the coffee and asks if you want sugar.)",
    "先做哪一件。":
      "Which comes first.",
    "先挂牌子。":
      "Hang the sign first.",
    "把牌子扶正":
      "Hold the sign straight",
    "先喝咖啡。":
      "Drink the coffee first.",
    "接过来喝一口":
      "Take it and have a sip",
    "（你把牌子扶正，他拧上最后一颗螺丝。卷帘门被推上去，里面空了，但灯全亮着。）":
      "(You hold the sign straight while he drives the last screw. The shutter goes up. The room is empty, but every light is on.)",
    "以后不卖酒了。排练，谁来都行。":
      "No more liquor. Rehearsals. Anyone's welcome.",
    "（你接过咖啡，烫得换了一只手。他笑了一下，把螺丝先放下。）":
      "(You take the coffee, hot enough to make you switch hands. He smiles and sets the screwdriver down.)",
    "（店员问牌子要不要挂在门口。他说，挂，今天就挂。）":
      "(The clerk asks if the sign should go up outside. He says yes, today.)",
    "（中午，便利店的开业广播响了三遍。他站在门口，没有把卷帘门拉下来。）":
      "(At noon the store's opening announcement plays three times. He stands in the doorway and doesn't pull the shutter down.)",
    "明天也开。":
      "Open tomorrow too.",
    "（第 15 天。雾港的招牌靠在墙边，字朝里。点唱机昨天被拉走了。）":
      "(Day 15. The Fog Harbor sign leans against the wall, its lettering turned inward. The jukebox was hauled away yesterday.)",
    "（新租客在量门宽，准备装便利店的灯箱。他站在台阶上，手里是一串钥匙。）":
      "(The new tenant measures the doorway for a convenience-store light box. He stands on the steps with a ring of keys.)",
    "（钥匙一把一把从环上卸下来：卷帘门、后门、仓库。卸到最后一把，他停了一下。）":
      "(He takes the keys off the ring one by one: shutter, back door, storeroom. At the last one, he pauses.)",
    "（店员问他要不要留一把。）":
      "(The clerk asks if he wants to keep one.)",
    "最后一把怎么办。":
      "What about the last one.",
    "留着。":
      "Keep it.",
    "万一还有东西没拿":
      "In case something's still inside",
    "都交了吧。":
      "Hand them all over.",
    "一把也不留":
      "Not a single one",
    "（他把最后一把放回口袋，说万一还有东西没拿。其实仓库昨天就清空了。）":
      "(He puts the last key back in his pocket, saying he might have left something. The storeroom was cleared out yesterday.)",
    "（新租客给灯箱通上电，白光落在他脸上，他眯了一下眼。）":
      "(The new tenant powers up the light box. White light falls across his face, and he squints.)",
    "（他把整串钥匙放进新租客手里，说卷帘门有点卡，往上抬的时候要托一下。）":
      "(He puts the whole ring in the new tenant's hand, says the shutter sticks and needs a lift when you raise it.)",
    "（新租客说谢谢。他说不客气，像在说别人的事。）":
      "(The new tenant thanks him. He says you're welcome, as if talking about someone else.)",
    "（你走出两条街，手机响了一声。是他发来的：钥匙交了。）":
      "(Two streets away, your phone buzzes. A message from him: Keys handed over.)",
    "（你站在便利店门口，听见里面在放一首很吵的歌。）":
      "(You stand outside the convenience store and hear a very loud song playing inside.)",
    "（第 15 天。展厅在布下一场展，门口堆着别人拆下来的展板。）":
      "(Day 15. The gallery is setting up its next show, other people's dismantled panels stacked by the door.)",
    "（物业让你今天把储物柜里的纸箱拿走。）":
      "(Building management tells you to clear the box out of your locker today.)",
    "（箱子里是旧展签、一卷胶带、半包名片。你把写着自己名字的那张留在柜子里。）":
      "(Inside: old exhibition labels, a roll of tape, half a box of business cards. You leave the one with your name in the locker.)",
    "（出门时，新展的灯正好亮起来。你站在台阶下看了一会儿，走了。）":
      "(On your way out, the new show's lights come on. You stand below the steps for a while, then go.)",
  });
})();
