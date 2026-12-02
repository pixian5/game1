/* ===== v0.9.28：第 15 天冒烟用例清单 =====
 * 只放数据，不放启动逻辑；四份旧冒烟与合并跑共用同一份清单，
 * 避免「沈砚改了、陆辞忘了」这种复制粘贴不同步。
 */
export const SHENYAN_CASES = [
  { route: 'shenyan', ending: 'shenyan_good', startEvent: 'day15_shenyan', forbid: 'day15_shenyan_bad' },
  { route: 'shenyan', ending: 'shenyan_bad', startEvent: 'day15_shenyan_bad', forbid: 'day15_shenyan' },
];

export const LUCI_CASES = [
  { route: 'luci', ending: 'luci_good', startEvent: 'day15_luci', forbid: 'day15_luci_bad' },
  { route: 'luci', ending: 'luci_bad', startEvent: 'day15_luci_bad', forbid: 'day15_luci', expectEpi: '暗房的红灯后来没有再亮过' },
];

export const JIANGYU_CASES = [
  { route: 'jiangyu', ending: 'jiangyu_good', startEvent: 'day15_jiangyu', forbid: 'day15_jiangyu_bad' },
  { route: 'jiangyu', ending: 'jiangyu_bad', startEvent: 'day15_jiangyu_bad', forbid: 'day15_jiangyu', expectEpi: '新租客把灯箱擦得很亮' },
  // 独行线没有选项，单独标 noChoice，等两段消息自己走完
  { route: 'solo', ending: 'solo_good', startEvent: 'day15_solo', forbid: 'day15_jiangyu', noChoice: true },
];

// 合并跑：7 个场景、70 项，只起一次浏览器（v0.9.28）
export const ALL_DAY15_CASES = [...SHENYAN_CASES, ...LUCI_CASES, ...JIANGYU_CASES];
