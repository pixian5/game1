/* ===== v0.9.31：真结局路径的固定选项与剧情数据静态比对 =====
 * 目的：`tools/lib/true_ending_path.mjs` 里的 CHOICE_TEXT 是测试脚本写死的「玩家选择」。
 * 剧情文案一改，运行时才抛错太晚；本脚本在 CI/离线档直接比对：
 *   1) 每个 prompt + 选中 option 必须能在 STORY.events / STORY.criticalEvents 的 choice 里找到；
 *   2) 三条「XX 在等你回复：」是引擎按角色名动态生成的邀约 prompt，单独按 STORY.invitations
 *      + STORY.characters + engine_content.js 的固定接受按钮做模板校验。
 * 退出码：0 全部命中；1 有缺失或文案漂移。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { STORY } from '../story/index.mjs';
import { CHOICE_TEXT } from './lib/true_ending_path.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const INVITE_PROMPT_RE = /^(.+)在等你回复：$/;
const INVITE_ACCEPT_TEXT = '好，我去';

// 递归收集剧情数据里所有 {prompt, options:[{text}]} 的选择；同一对象只扫一次。
function collectChoices(root){
  const out = [];
  const seen = new Set();
  function walk(v, at){
    if(!v || typeof v !== 'object' || seen.has(v)) return;
    seen.add(v);
    if(v.prompt && Array.isArray(v.options) && v.options.every(o => o && typeof o.text === 'string')){
      out.push({ at, prompt:v.prompt, options:v.options.map(o => o.text) });
    }
    for(const [k, x] of Object.entries(v)) walk(x, at + '.' + k);
  }
  walk(root, 'STORY');
  return out;
}

const choices = collectChoices(STORY);
const byPrompt = new Map();
for(const c of choices){
  if(!byPrompt.has(c.prompt)) byPrompt.set(c.prompt, []);
  byPrompt.get(c.prompt).push(c);
}

// 动态邀约模板：角色名 + STORY.invitations 里的 from；接受按钮必须仍是引擎里的「好，我去」。
const engineContent = fs.readFileSync(path.join(ROOT, 'engine_content.js'), 'utf8');
const inviteAcceptInEngine = /text\s*:\s*['"]好，我去['"]/.test(engineContent);
const inviteNames = new Set(
  Object.values(STORY.invitations || {})
    .map(inv => STORY.characters?.[inv.from]?.name)
    .filter(Boolean)
);

const failures = [];
let direct = 0, dynamic = 0;
for(const [prompt, option] of Object.entries(CHOICE_TEXT)){
  const hits = byPrompt.get(prompt) || [];
  if(hits.some(h => h.options.includes(option))){
    direct++;
    continue;
  }
  const m = prompt.match(INVITE_PROMPT_RE);
  if(m && inviteNames.has(m[1])){
    if(option !== INVITE_ACCEPT_TEXT){
      failures.push(`${prompt}：动态邀约的接受文案应为「${INVITE_ACCEPT_TEXT}」，实际「${option}」`);
    } else if(!inviteAcceptInEngine){
      failures.push(`${prompt}：engine_content.js 里找不到邀约接受按钮「${INVITE_ACCEPT_TEXT}」`);
    } else {
      dynamic++;
    }
    continue;
  }
  if(hits.length === 0){
    failures.push(`${prompt}：剧情数据里没有这个提示词（选中「${option}」）`);
  } else {
    failures.push(`${prompt}：剧情数据里没有选项「${option}」，现有：${[...new Set(hits.flatMap(h => h.options))].join(' | ')}`);
  }
}

const total = Object.keys(CHOICE_TEXT).length;
const covered = direct + dynamic;
console.log(`[真结局选项静态比对] 剧情直接命中 ${direct} 条；动态邀约模板 ${dynamic} 条；合计 ${covered}/${total} 条`);
if(failures.length){
  console.error(`✗ 有 ${failures.length} 条不匹配：`);
  for(const f of failures) console.error('  - ' + f);
  process.exit(1);
}
console.log('✓ 真结局路径的所有固定选项都能在剧情数据/邀约模板里找到，文案未漂移');
