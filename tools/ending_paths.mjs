/* ===== v0.9.34：17 个结局的最短路径文档 =====
 * 目标：不是把状态直接写成某个 ending，而是从路线起点遍历真实剧情节点：
 *   - 只走 STORY.events 里的 then / thenEvent / messages[].then / options[].thenEvent；
 *   - 选项 effects 的 flags / affection / collectible 逐项累积；
 *   - 到 type=ending 时调用 _compute（或读取静态 ending），记录实际落点；
 *   - 同一结局保留「选择数最少、剧情节点最少」的一条，作为最短路径。
 *
 * 三个特殊结局：
 *   - *_hidden：主线图里没有隐藏收集品，前置条件用对应谜题奖励建模（只写文档，不改剧情）；
 *   - solo_hidden：前置为 10 件收集品；主线图只保留最终抉择；
 *   - true_ending：用 tools/lib/true_ending_path.mjs 实跑玩家路径（成就 ≥9 不能靠静态图伪造）。
 *   - solo_bad：v0.9.35 起由最终抉择第三条「那我先走了」写入 solo_bad；
 *     路径图应 17/17 全部可达，不再按技术债放行。
 *
 * 用法：node tools/ending_paths.mjs [--strict]
 *   默认：任何断链都退出码 1；--strict 保留为兼容参数。
 * 产物：docs/ending-paths.md、qa-shots/ending-paths/summary.json
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { STORY } from '../story/index.mjs';
import { runTrueEndingPath } from './lib/true_ending_path.mjs';

const require = createRequire(import.meta.url);
const ROOT = process.cwd();
const OUT_MD = path.join(ROOT, 'docs', 'ending-paths.md');
const OUT_JSON = path.join(ROOT, 'qa-shots', 'ending-paths', 'summary.json');

// 引擎只在 true_ending 实跑时用到；静态路径不需要启动浏览器/数据库。
globalThis.window = globalThis;
require('./fake_clock.js');
const clock = globalThis.FakeClock.create();
globalThis.Clock = clock.api;
globalThis.setTimeout = clock.setTimeout;
globalThis.clearTimeout = clock.clearTimeout;
const mem = new Map();
globalThis.localStorage = {
  getItem: k => mem.has(k) ? mem.get(k) : null,
  setItem: (k, v) => mem.set(k, String(v)),
  removeItem: k => mem.delete(k),
  clear: () => mem.clear(),
  key: i => [...mem.keys()][i] ?? null,
  get length(){ return mem.size; }
};
for(const f of ['engine_domains.js','interaction_queue.js','save_migrations.js','engine.js','engine_social.js','engine_content.js','engine_progress.js','engine_save.js']){
  require('../' + f);
}
const { PhoneEngine } = globalThis;

const ROUTES = {
  shenyan: { start:'route_shenyan_start', label:'回沈砚之', hiddenItem:'memento_pen', puzzle:'puzzle_shenyan_office' },
  luci:    { start:'route_luci_start',    label:'回陆辞',   hiddenItem:'evidence_letter', puzzle:'puzzle_luci_locker' },
  jiangyu: { start:'route_jiangyu_start', label:'回江屿',   hiddenItem:'evidence_lyrics', puzzle:'puzzle_jiangyu_song' },
  solo:    { start:'route_solo_start',    label:'谁都不回', hiddenItem:null, puzzle:null },
};
const ROUTE_TEXT = Object.fromEntries((STORY.routeChoice?.options || []).map(o => [o.route, o.text]));
const ALL_ENDINGS = Object.keys(STORY.endings || {});
const SOLO_HIDDEN_ITEMS = ['postcard_neon','stamp_first','stamp_route','ticket_gallery','ticket_bar','postcard_rain','memento_pen','evidence_letter','evidence_lyrics','stamp_bff'];

const clone = obj => JSON.parse(JSON.stringify(obj));
const addUnique = (list, value) => { if(value && !list.includes(value)) list.push(value); };

function makeState(route, extra = {}){
  return {
    route,
    flags: {},
    affection: { shenyan:0, luci:0, jiangyu:0 },
    collected: ['stamp_route'],
    achievements: {},
    personality: { independent:0, active:0, passive:0, emotional:0, rational:0, dependent:0 },
    ...extra,
  };
}

function applyEffects(state, effects){
  if(!effects || typeof effects !== 'object') return;
  for(const [key, value] of Object.entries(effects.flags || {})) state.flags[key] = value;
  for(const [key, value] of Object.entries(effects.affection || {})){
    const n = Number(value);
    if(Number.isFinite(n)) state.affection[key] = (state.affection[key] || 0) + n;
  }
  for(const [key, value] of Object.entries(effects.personality || {})){
    const n = Number(value);
    if(Number.isFinite(n)) state.personality[key] = (state.personality[key] || 0) + n;
  }
  if(effects.collectible) addUnique(state.collected, effects.collectible);
  if(Array.isArray(effects.collected)) effects.collected.forEach(id => addUnique(state.collected, id));
  if(effects.achievements && typeof effects.achievements === 'object'){
    for(const [key, value] of Object.entries(effects.achievements)) if(value) state.achievements[key] = true;
  }
}

const broken = [];
const allPaths = [];

function walkEvent(id, state, trail, choices, visited, route, source){
  if(!id){
    broken.push({ id: source || '?', from: trail[trail.length - 1] || '?', reason: '节点没有后继（then/thenEvent 为空）' });
    return;
  }
  const evt = STORY.events[id];
  if(!evt){
    broken.push({ id, from: trail[trail.length - 1] || '?', reason: '剧情节点不存在' });
    return;
  }
  if(visited.has(id)){
    broken.push({ id, from: trail[trail.length - 1] || '?', reason: '剧情节点成环' });
    return;
  }
  const nextVisited = new Set(visited); nextVisited.add(id);
  const nextTrail = [...trail, id];

  if(evt.type === 'ending'){
    let ending = evt.ending || null;
    if(typeof evt._compute === 'function'){
      try { ending = evt._compute({ ...state, route }); }
      catch(e){ broken.push({ id, from: id, reason: '结局计算抛错：' + e.message }); return; }
    }
    if(!ending){
      broken.push({ id, from: id, reason: 'ending 节点没有可计算的结局 id' });
      return;
    }
    allPaths.push({
      ending, route, source,
      choices: clone(choices),
      trail: nextTrail,
      state: clone(state),
    });
    return;
  }

  applyEffects(state, evt.effects);
  if(evt.collectible) addUnique(state.collected, evt.collectible);
  let next = evt.then || evt.thenEvent || null;
  const messages = Array.isArray(evt.messages) ? evt.messages : [];

  for(const msg of messages){
    applyEffects(state, msg.effects);
    if(msg.then) next = msg.then;
    if(msg.choice){
      const options = Array.isArray(msg.choice.options) ? msg.choice.options : [];
      for(const opt of options){
        const branch = clone(state);
        const effects = opt.effects || {};
        applyEffects(branch, effects);
        const optNext = effects.thenEvent || opt.thenEvent || next;
        const branchChoices = [...choices, { prompt: msg.choice.prompt || '', text: opt.text || '', event: id }];
        walkEvent(optNext, branch, nextTrail, branchChoices, nextVisited, route, source);
      }
      return;
    }
  }
  walkEvent(next, state, nextTrail, choices, nextVisited, route, source);
}

function explore(route, extraState = {}, source = 'route'){
  walkEvent(ROUTES[route].start, makeState(route, extraState), [], [], new Set(), route, source);
}

// 1) 三条男主线 + 独行线：正常状态
for(const route of ['shenyan','luci','jiangyu','solo']) explore(route);
// 2) 三条男主隐藏：只补隐藏收集品（来源在文档里单独标谜题）
for(const route of ['shenyan','luci','jiangyu']) explore(route, { collected:['stamp_route', ROUTES[route].hiddenItem] }, route + ':hidden');
// 3) 独行隐藏：补 10 件可取得的收集品；不补成就，避免被 true_ending 抢先
explore('solo', { collected:[...SOLO_HIDDEN_ITEMS] }, 'solo:hidden');

function rank(a, b){
  if(a.choices.length !== b.choices.length) return a.choices.length - b.choices.length;
  return a.trail.length - b.trail.length;
}

const best = new Map();
for(const p of allPaths){
  const prev = best.get(p.ending);
  if(!prev || rank(p, prev) < 0) best.set(p.ending, p);
}

// 4) 真结局：必须用真实玩家路径，不能只塞 9 个成就
let actualTrue = null;
try {
  const e = new PhoneEngine(STORY);
  const r = runTrueEndingPath(e, clock, STORY, { saveRoundTrip:false });
  if(r.endingId !== 'true_ending') throw new Error(`实跑落点 ${r.endingId || 'null'}，不是 true_ending`);
  actualTrue = {
    ending: 'true_ending',
    route: 'solo',
    source: 'actual:true_ending',
    choices: [{ prompt:'夜深了。你决定先回谁的消息？', text:'谁都不回', event:'route_choice' }, ...r.choices],
    trail: [],
    state: {
      flags: clone(e.state.flags || {}),
      affection: clone(e.state.affection || {}),
      collected: clone(e.state.collected || []),
      achievements: clone(e.state.achievements || {}),
      personality: clone(e.state.personality || {}),
    },
    actual: { day:r.day, achievementCount:r.achievementCount, achievements:r.achievements, trailCount:r.choices.length + 1 },
  };
  best.set('true_ending', actualTrue);
} catch(e) {
  broken.push({ id:'true_ending', from:'true_ending_path', reason:'实跑失败：' + e.message });
}

// 去重断链（同一节点可能被多条路径重复报告）
const uniqueBroken = [];
const brokenSeen = new Set();
for(const b of broken){
  const key = `${b.id}|${b.reason}`;
  if(brokenSeen.has(key)) continue;
  brokenSeen.add(key); uniqueBroken.push(b);
}

function decisionFlags(state, route){
  const read = new Set();
  const proxy = new Proxy(state.flags || {}, {
    get(target, key){ if(typeof key === 'string') read.add(key); return target[key]; },
    ownKeys(target){ return Reflect.ownKeys(target); },
    getOwnPropertyDescriptor(target, key){ return Object.getOwnPropertyDescriptor(target, key); },
  });
  try { STORY.computeEnding({ ...state, flags:proxy }, route); } catch(_) { /* 断链时忽略 */ }
  return [...read].sort().filter(k => state.flags?.[k] !== undefined)
    .map(k => ({ key:k, value:state.flags[k] }));
}

function requiredCollected(ending, state){
  if(ending === 'solo_hidden') return [...SOLO_HIDDEN_ITEMS];
  if(/_hidden$/.test(ending)){
    const route = ending.replace(/_hidden$/, '');
    return ROUTES[route]?.hiddenItem ? [ROUTES[route].hiddenItem] : [];
  }
  return [];
}

const rows = [];
for(const ending of ALL_ENDINGS){
  const p = best.get(ending);
  if(!p){
    rows.push({ ending, status:'broken', reason: uniqueBroken.find(b => b.id === ending)?.reason || '没有找到路径' });
    continue;
  }
  const required = requiredCollected(ending, p.state);
  const flags = p.actual ? [] : decisionFlags(p.state, p.route);
  rows.push({
    ending,
    status: 'reachable',
    route: p.route,
    routeText: ROUTE_TEXT[p.route] || ROUTES[p.route]?.label || p.route,
    choices: p.choices,
    choiceCount: p.choices.length,
    trailCount: p.actual ? p.actual.trailCount : p.trail.length,
    flags,
    collected: required,
    achievements: p.actual ? p.actual.achievements : [],
    actual: p.actual || null,
  });
}

const pathCount = rows.filter(r => r.status === 'reachable').length;
const brokenRows = rows.filter(r => r.status === 'broken');
const knownBroken = [];
const newBroken = brokenRows.filter(r => !knownBroken.includes(r.ending));

function mdEscape(s){
  return String(s == null ? '' : s).replace(/\|/g, '\\|').replace(/\n/g, ' ');
}
function code(v){ return '`' + mdEscape(v) + '`'; }

const lines = [];
lines.push('# 结局路径（17 结局）');
lines.push('');
lines.push('> 自动生成：`node tools/ending_paths.mjs`。修改 `story/` 后重跑；新增断链会让 CI 失败。');
lines.push('');
lines.push(`- 生成时间：${new Date().toISOString()}`);
lines.push(`- 结局总数：**${ALL_ENDINGS.length}**`);
lines.push(`- 可达路径：**${pathCount}**`);
lines.push(`- 断链：**${brokenRows.length}**${brokenRows.length ? '（' + brokenRows.map(r => '`' + r.ending + '`').join('、') + '）' : ''}`);
lines.push('');
lines.push('判定口径：路径从 `route_*_start` 起，只走真实 `then` / `thenEvent` / 选项分支；');
lines.push('「最短」按玩家选择数排序，其次按剧情节点数。隐藏收集品和真结局成就作为前置条件单列，不伪装成主线选项。');
lines.push('');
if(brokenRows.length){
  lines.push('## 断链摘要');
  lines.push('');
  for(const r of brokenRows){
    lines.push(`- \`${r.ending}\`：${mdEscape(r.reason)}`);
  }
  lines.push('');
}
lines.push('## 路径明细');
lines.push('');
for(const [idx, r] of rows.entries()){
  lines.push(`### ${idx + 1}. \`${r.ending}\``);
  lines.push('');
  if(r.status === 'broken'){
    lines.push('- 状态：**断链（没有正常可达路径）**');
    lines.push(`- 原因：${mdEscape(r.reason)}`);
    lines.push('');
    continue;
  }
  lines.push(`- 状态：可达`);
  lines.push(`- 路线：${mdEscape(r.routeText)}（\`${r.route}\`）`);
  if(r.actual){
    lines.push(`- 实跑路径：**${r.choiceCount} 个选择** / ${r.trailCount} 个步骤（真实玩家路径，非静态最短下界）`);
  } else {
    lines.push(`- 最短路径：**${r.choiceCount} 个选择** / ${r.trailCount} 个剧情节点`);
  }
  if(r.actual) lines.push(`- 实跑：第 ${r.actual.day} 天，成就 ${r.actual.achievementCount} 个（真实玩家路径，非静态拼状态）`);
  lines.push('- 选择链：');
  for(const [i, c] of r.choices.entries()){
    lines.push(`  ${i + 1}. ${mdEscape(c.prompt)} → **${mdEscape(c.text)}**`);
  }
  if(r.flags.length){
    lines.push('- 判定读取的 flag：' + r.flags.map(f => `${code(f.key)}=${code(JSON.stringify(f.value))}`).join('、'));
  } else {
    lines.push('- 判定读取的 flag：无');
  }
  if(r.collected.length){
    lines.push('- 必需收集品：' + r.collected.map(id => `${code(id)}`).join('、'));
  } else {
    lines.push('- 必需收集品：无');
  }
  if(r.ending === 'true_ending'){
    lines.push('- 必需成就：' + r.achievements.map(id => code(id)).join('、') + `（共 ${r.achievements.length} 个，阈值 9）`);
  }
  // 隐藏结局的前置说明
  if(/_hidden$/.test(r.ending) && r.ending !== 'solo_hidden'){
    const route = r.ending.replace(/_hidden$/, '');
    const puzzle = STORY.puzzles?.[ROUTES[route].puzzle];
    if(puzzle) lines.push(`- 前置：完成谜题《${mdEscape(puzzle.title)}》（答案 \`${puzzle.answer}\`，奖励 \`${ROUTES[route].hiddenItem}\`）`);
  }
  if(r.ending === 'solo_hidden'){
    lines.push(`- 主线只计最终抉择；另需先凑齐 ${SOLO_HIDDEN_ITEMS.length} 件收集品（下列来源）。`);
    lines.push('- 前置收集路线：');
    for(const id of SOLO_HIDDEN_ITEMS){
      lines.push(`  - \`${id}\`：${mdEscape(STORY.collectibles?.[id]?.how || '来源见收集品定义')}`);
    }
  }
  lines.push('');
}

// 幂等写入：正文没变就不重写文件，避免每次重跑都刷新时间戳弄脏工作区
function writeIfChanged(file, next, volatileRe){
  let prev = '';
  try { prev = fs.readFileSync(file, 'utf8'); } catch { prev = ''; }
  const norm = s => s.replace(volatileRe, '<VOLATILE>');
  if(prev && norm(prev) === norm(next)){
    console.log(`[结局路径] ${path.relative(ROOT, file)} 无变化，跳过写入`);
    return false;
  }
  fs.writeFileSync(file, next);
  return true;
}

fs.mkdirSync(path.dirname(OUT_MD), { recursive: true });
writeIfChanged(OUT_MD, lines.join('\n') + '\n', /^- 生成时间：.*$/m);
fs.mkdirSync(path.dirname(OUT_JSON), { recursive: true });
const summary = {
  generatedAt: new Date().toISOString(),
  totalEndings: ALL_ENDINGS.length,
  reachablePaths: pathCount,
  broken: brokenRows.length,
  brokenIds: brokenRows.map(r => r.ending),
  knownBroken,
  newBroken: newBroken.map(r => r.ending),
  brokenRows,
  rows,
};
writeIfChanged(OUT_JSON, JSON.stringify(summary, null, 2), /"generatedAt": "[^"]*"/);

console.log(`[结局路径] ${ALL_ENDINGS.length} 个结局；可达 ${pathCount} 条；断链 ${brokenRows.length} 条${brokenRows.length ? '（' + brokenRows.map(r => r.ending).join(', ') + '）' : ''}`);
if(brokenRows.length){
  for(const r of brokenRows) console.log(`  - ${r.ending}: ${r.reason}`);
}
if(brokenRows.length){
  console.error(`✗ 断链：${brokenRows.map(r => r.ending).join(', ')}`);
  process.exit(1);
}
console.log(`✓ ${ALL_ENDINGS.length}/${ALL_ENDINGS.length} 全部可达，断链 0`);
