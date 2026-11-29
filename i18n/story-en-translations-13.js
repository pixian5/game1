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
// 界面标签
    "后日谈": "Epilogue",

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
  });
})();
