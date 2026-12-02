/* ===== 霓虹心事 · 剧情数据：第 15 天 · 独行线 =====
 * v0.9.29：从 01m_day15.js 按线拆出，内容逐字未改（行为零变化）。
 * 结构：专属 5 个事件（独行 2 个）→ 共用 day15_finish（见 01m_day15_common.js）
 * 约束：无 trigger（由引擎在 enterDay15 里手动调度）、只写 day15_* 叙述性 flag、不改好感、不碰 computeEnding。
 */
// —— 独行线：非真结局共用。展厅在布下一场展，你把储物柜里的纸箱拿走 ——
STORY.events['day15_solo'] = {
  type:'message_batch', delay:1,
  messages:[
    {from:'narrator', text:'（第 15 天。展厅在布下一场展，门口堆着别人拆下来的展板。）'},
    {from:'narrator', text:'（物业让你今天把储物柜里的纸箱拿走。）', then:'day15_solo_close'}
  ]
};

STORY.events['day15_solo_close'] = {
  type:'message_batch', delay:1,
  messages:[
    {from:'narrator', text:'（箱子里是旧展签、一卷胶带、半包名片。你把写着自己名字的那张留在柜子里。）'},
    {from:'narrator', text:'（出门时，新展的灯正好亮起来。你站在台阶下看了一会儿，走了。）', then:'day15_finish'}
  ]
};
