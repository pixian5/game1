/* ===== 霓虹心事 · 剧情文本英译包（第 14 包：v0.9.19 结局短后日谈）=====
 * 17 个结局各一段「之后」的短场景，共 17 条。命名沿用「中文原句 → 英文」扁平字典。
 * 译文取向：保留留白与生活细节，不补解释、不加形容词堆叠，语气比结局正文更淡。
 */
(function(){
  'use strict';
  if(typeof window === 'undefined') return;
  window.I18N_PACKS = window.I18N_PACKS || {};
  window.I18N_PACKS['en-US'] = window.I18N_PACKS['en-US'] || {};
  Object.assign(window.I18N_PACKS['en-US'], {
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
