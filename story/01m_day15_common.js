/* ===== 霓虹心事 · 剧情数据：第 15 天 · 共用收尾 =====
 * v0.9.29：从 01m_day15.js 拆出，内容逐字未改。
 * 四条线（沈砚 / 陆辞 / 江屿 / 独行）都汇到这里，引擎按 afterEndingDay === 15 分派 finishDay15()。
 */
// 共用收尾：引擎按 afterEndingDay 决定这一个是第 15 天
STORY.events['day15_finish'] = {
  type:'after_ending', delay:0
};
