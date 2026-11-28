/* ===== 霓虹心事 · 剧情文本英译包（第 13 包：v0.9.13 day10–12 保底过渡内容）=====
 * 背景：finaleGate 改为「只压最终抉择」后新增 7 条 day5/day10–12 事件，
 * 再加上引擎里那句「最终抉择被压后」的旁白，共 43 条。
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
    "留一个余地": "Leave room"
  });
})();
