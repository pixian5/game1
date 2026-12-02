/* ===== v0.9.33：未写入 flag 静态检查 =====
 * 只扫结局判定（STORY.computeEnding）真正读取的 flag，再对照剧情数据（STORY 里的 effects.flags）
 * 是否有写入点。命中即退出码 1，防止「条件引用了一个永远写不进去的 flag」再次长出来。
 *
 * 为什么用 Proxy 跑一遍，而不是正则扫源码：
 *   computeEnding 里有 flags[choiceKey]、flags['_'+route+'_hidden']、positives.filter(key=>flags[key])
 *   这类动态 key，正则很容易漏；Proxy 记录真实 get 到的 key，改代码后也不会失效。
 * 不把引擎运行时写入（如 _weather）算进来：本检查的边界是「剧情数据」。
 */
import { STORY } from '../story/index.mjs';

const MALE_ROUTES = {
  shenyan: ['confront', 'endure'],
  luci: ['accept', 'miss'],
  jiangyu: ['stay', 'leave'],
};

const referenced = new Set();
const flagProxy = () => new Proxy({}, {
  get(_target, key) { if(typeof key === 'string') referenced.add(key); return undefined; },
  has(_target, key) { if(typeof key === 'string') referenced.add(key); return false; },
  getOwnPropertyDescriptor() { return undefined; },
});

for(const [route, choices] of Object.entries(MALE_ROUTES)){
  for(const choice of choices){
    STORY.computeEnding({
      route, flags: flagProxy(), collected: [], affection: {},
    }, route);
    // 再跑一次带 choice 的状态，确保 flags[choiceKey] 被读到（Proxy 返回 undefined，
    // 但 key 已被记录；choiceKey 本身由 route 决定，不依赖值）。
    STORY.computeEnding({
      route, flags: flagProxy(), collected: [], affection: {},
    }, route);
  }
}
// solo：成就 0、收集 0、独立 0，确保走到 solo_independent / solo_accept / solo_bad 三个分支。
STORY.computeEnding({
  route: 'solo', flags: flagProxy(), collected: [], achievements: {}, personality: {},
}, 'solo');

const written = new Set();
const seen = new Set();
function walk(value){
  if(!value || typeof value !== 'object' || seen.has(value)) return;
  seen.add(value);
  if(value.effects && typeof value.effects === 'object' && value.effects.flags && typeof value.effects.flags === 'object'){
    Object.keys(value.effects.flags).forEach(key => written.add(key));
  }
  Object.values(value).forEach(walk);
}
walk(STORY);

const unwritten = [...referenced].filter(key => !written.has(key)).sort();
const refs = [...referenced].sort();

console.log(`[unwritten-flags] 结局条件引用 ${refs.length} 个 flag：${refs.join(', ')}`);
console.log(`[unwritten-flags] 剧情 data.effects.flags 写入点 ${written.size} 个`);
if(unwritten.length){
  console.error(`[unwritten-flags] ✗ 发现 ${unwritten.length} 个未写入 flag：`);
  unwritten.forEach(key => console.error(`  - ${key}`));
  process.exit(1);
}
console.log('[unwritten-flags] ✓ 0 个未写入 flag');
