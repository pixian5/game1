/* ===== v0.9.32：结局可达性矩阵（纯引擎，零浏览器）=====
 * 目的：不是「把状态写成某个 ending」，而是对 computeEnding 的条件做穷举：
 *   - 每条路线枚举关键 flag / 收集品 / 好感阈值 / 成就数的组合；
 *   - 看目标结局有没有可写组合（不可达）；
 *   - 看是不是只有唯一有效组合（唯一路径）；
 *   - 看是否只有写不进去的快捷 flag（_route_hidden）才能触发（不可能 flag 组合）。
 *
 * 「最短路径长度」口径：route 选择计 1，之后每个有效 flag / 收集品 / 好感阈值 / 成就 / 独立值
 * 各计 1；这是触发条件的下界，不是实际天数。真结局另注明实跑 28 个选择。
 *
 * 6 个重点结局口径：4 条线的 GOOD + solo_hidden + true_ending。
 * 全量 17 个结局也一并算，报告里只列问题。
 */
import fs from 'node:fs';
import path from 'node:path';
import { STORY } from '../story/index.mjs';

const KEY_SIX = ['shenyan_good', 'luci_good', 'jiangyu_good', 'solo_good', 'solo_hidden', 'true_ending'];
const MALE = {
  shenyan: { good: 'confront', bad: 'endure', positives: ['shenyan_resist', 'shenyan_awaken'], negatives: ['shenyan_obey', 'shenyan_deny'], item: 'memento_pen' },
  luci:    { good: 'accept',  bad: 'miss',   positives: ['luci_confess', 'luci_stop', 'luci_chase'], negatives: ['luci_avoid', 'luci_letgo', 'luci_giveup'], item: 'evidence_letter' },
  jiangyu: { good: 'stay',    bad: 'leave',  positives: ['jiangyu_hold', 'jiangyu_stand'], negatives: ['jiangyu_leave', 'jiangyu_silent'], item: 'evidence_lyrics' },
};

const CONDITION = {
  shenyan_hidden: 'route=shenyan 且 [_shenyan_hidden（剧情无写入点）或 (shenyan_choice=confront 且（收集 memento_pen 或 affection.shenyan>=19）)]',
  shenyan_good: 'route=shenyan 且 shenyan_choice=confront 且 positives > negatives',
  shenyan_bad: 'route=shenyan 且 shenyan_choice=endure 且 negatives >= positives',
  shenyan_normal: 'route=shenyan 且其余分支',
  luci_hidden: 'route=luci 且 [_luci_hidden（剧情无写入点）或 (luci_choice=accept 且（收集 evidence_letter 或 affection.luci>=19）)]',
  luci_good: 'route=luci 且 luci_choice=accept 且 positives > negatives',
  luci_bad: 'route=luci 且 luci_choice=miss 且 negatives >= positives',
  luci_normal: 'route=luci 且其余分支',
  jiangyu_hidden: 'route=jiangyu 且 [_jiangyu_hidden（剧情无写入点）或 (jiangyu_choice=stay 且（收集 evidence_lyrics 或 affection.jiangyu>=19）)]',
  jiangyu_good: 'route=jiangyu 且 jiangyu_choice=stay 且 positives > negatives',
  jiangyu_bad: 'route=jiangyu 且 jiangyu_choice=leave 且 negatives >= positives',
  jiangyu_normal: 'route=jiangyu 且其余分支',
  true_ending: 'route=solo 且 achievements>=9（ceil(15*0.6)）',
  solo_hidden: 'route=solo 且 achievements<9 且（collected>=10 或 personality.independent>=12）',
  solo_good: 'route=solo 且 achievements<9 且 collected<10 且 independent<12 且 solo_independent',
  solo_normal: 'route=solo 且 achievements<9 且 collected<10 且 independent<12 且 !solo_independent 且 solo_accept',
  solo_bad: 'route=solo 且其余分支',
};

const bitCount = n => { let c = 0; while(n){ c += n & 1; n >>= 1; } return c; };
const matches = (state, route, target) => STORY.computeEnding(state, route) === target;

function enumerateMale(route, cfg){
  const targets = [route + '_hidden', route + '_good', route + '_bad', route + '_normal'];
  const rows = new Map(targets.map(id => [id, { all: 0, writable: 0, impossible: 0, combos: [] }]));
  for(const choice of [cfg.good, cfg.bad, null]){
    for(const hiddenShortcut of [false, true]){
      for(const hasItem of [false, true]){
        for(const affectionHigh of [false, true]){
          for(let pm = 0; pm < (1 << cfg.positives.length); pm++){
            for(let nm = 0; nm < (1 << cfg.negatives.length); nm++){
              const flags = {};
              if(choice) flags[route + '_choice'] = choice;
              if(hiddenShortcut) flags['_' + route + '_hidden'] = 1;
              cfg.positives.forEach((k, i) => { if(pm & (1 << i)) flags[k] = 1; });
              cfg.negatives.forEach((k, i) => { if(nm & (1 << i)) flags[k] = 1; });
              const state = {
                route,
                flags,
                collected: hasItem ? [cfg.item] : [],
                affection: { [route]: affectionHigh ? 19 : 0 },
              };
              const id = STORY.computeEnding(state, route);
              const row = rows.get(id);
              if(!row) continue;
              const cost = 1 + (choice ? 1 : 0) + (hiddenShortcut ? 1 : 0) + (hasItem ? 1 : 0)
                + (affectionHigh ? 1 : 0) + bitCount(pm) + bitCount(nm);
              const combo = { cost, choice, hiddenShortcut, hasItem, affectionHigh, pm, nm };
              row.all++;
              if(hiddenShortcut) row.impossible++;
              else { row.writable++; row.combos.push(combo); }
            }
          }
        }
      }
    }
  }
  return rows;
}

function enumerateSolo(){
  const targets = ['true_ending', 'solo_hidden', 'solo_good', 'solo_normal', 'solo_bad'];
  const rows = new Map(targets.map(id => [id, { all: 0, writable: 0, impossible: 0, combos: [] }]));
  const achNames = Object.keys(STORY.achievements);
  for(let ach = 0; ach <= achNames.length; ach++){
    for(const collected of [0, 10]){
      for(const independent of [0, 12]){
        for(const soloIndependent of [false, true]){
          for(const soloAccept of [false, true]){
            const flags = {};
            if(soloIndependent) flags.solo_independent = 1;
            if(soloAccept) flags.solo_accept = 1;
            const state = {
              route: 'solo',
              flags,
              collected: Array.from({length: collected}, (_, i) => 'item' + i),
              achievements: Object.fromEntries(achNames.slice(0, ach).map(k => [k, true])),
              personality: { independent },
            };
            const id = STORY.computeEnding(state, 'solo');
            const row = rows.get(id);
            if(!row) continue;
            const cost = 1 + ach + collected + independent + (soloIndependent ? 1 : 0) + (soloAccept ? 1 : 0);
            row.all++;
            row.writable++;
            row.combos.push({ cost, ach, collected, independent, soloIndependent, soloAccept });
          }
        }
      }
    }
  }
  return rows;
}

function summarize(id, row){
  const minCost = row.combos.length ? Math.min(...row.combos.map(c => c.cost)) : null;
  const cheapest = row.combos.filter(c => c.cost === minCost);
  return {
    id,
    condition: CONDITION[id] || '',
    reachable: row.writable > 0,
    writableCombos: row.writable,
    impossibleShortcutCombos: row.impossible,
    onlyOneValid: row.writable === 1,
    onlyOneShortest: cheapest.length === 1,
    minCost,
    cheapestCombos: cheapest.length,
    shortestSample: cheapest[0] || null,
  };
}

const writtenFlags = new Set();
{
  const seen = new Set();
  const walk = v => {
    if(!v || typeof v !== 'object' || seen.has(v)) return;
    seen.add(v);
    if(v.flags && typeof v.flags === 'object') Object.keys(v.flags).forEach(k => writtenFlags.add(k));
    Object.values(v).forEach(walk);
  };
  walk(STORY);
}

const results = [];
for(const [route, cfg] of Object.entries(MALE)){
  const rows = enumerateMale(route, cfg);
  for(const [id, row] of rows) results.push(summarize(id, row));
}
{
  const rows = enumerateSolo();
  for(const [id, row] of rows) results.push(summarize(id, row));
}

const unreachable = results.filter(r => !r.reachable);
const unique = results.filter(r => r.reachable && r.onlyOneValid);
const impossible = results.filter(r => {
  const route = r.id.replace(/_(hidden|good|bad|normal)$/, '');
  return r.reachable && r.impossibleShortcutCombos > 0 && r.writableCombos > 0 && !writtenFlags.has('_' + route + '_hidden');
});

const six = results.filter(r => KEY_SIX.includes(r.id));
const summary = {
  keySix: KEY_SIX,
  keySixReachable: six.filter(r => r.reachable).length,
  total: results.length,
  totalReachable: results.filter(r => r.reachable).length,
  unreachable: unreachable.map(r => r.id),
  unique: unique.map(r => r.id),
  impossibleShortcut: impossible.map(r => r.id),
  results,
};

const outDir = path.join(process.cwd(), 'qa-shots', 'ending-matrix');
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, 'summary.json'), JSON.stringify(summary, null, 2));

console.log(`[结局可达性矩阵] 重点 6 结局可达 ${summary.keySixReachable}/6；全量 ${summary.totalReachable}/${summary.total}`);
console.log(`不可达：${unreachable.length ? unreachable.map(r => r.id).join(', ') : '无'}`);
console.log(`只有唯一有效组合：${unique.length ? unique.map(r => `${r.id}(最短 ${r.minCost})`).join(', ') : '无'}`);
console.log(`存在不可能快捷 flag 组合：${impossible.length ? impossible.map(r => `${r.id}(${r.impossibleShortcutCombos} 组)`).join(', ') : '无'}`);
for(const r of six){
  console.log(`  ${r.id}: reachable=${r.reachable} 有效组合=${r.writableCombos} 最短=${r.minCost} 不可能快捷=${r.impossibleShortcutCombos} 条件=${r.condition}`);
}
