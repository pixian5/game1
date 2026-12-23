/* 静态巡检：flex 子项既当滚动容器、又没声明 min-height —— 这是「看着能滚、实际滚不动」的通用坑（v0.9.245）。
 *
 * 背景（v0.9.244 抓到的真实缺陷）：
 *   .puzzle-detail-content{flex:1;overflow-y:auto} 在小屏 200% 字号下滚不动，
 *   因为 flex 子项的 min-height 默认是 auto，内容一多就把容器撑到内容高度，
 *   overflow-y:auto 形同虚设，超出部分被外层裁掉 —— 提交按钮 top=1300（vh=568）点不到。
 *
 * 判定：同一条规则里 `flex` 简写含 1（或 flex-grow:1）+ `overflow(-y):auto|scroll`，
 *       却没有任何 `min-height` 声明 → 报错。
 *       写了 min-height 的（如 .music-playlist 的 160px）视为有意为之，放过。
 *
 * 用法：node tools/check-flex-scroll-minheight.mjs      # 通过 exit 0，失败 exit 1
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const FILES = ['style.css'];

/** 去掉 CSS 注释，避免注释里的花括号/关键词干扰 */
const stripComments = (css) => css.replace(/\/\*[\s\S]*?\*\//g, '');

/** 粗粒度拆分规则：选择器 { 声明 }，够用且不引入依赖 */
function parseRules(css){
  const rules = [];
  const re = /([^{}]+)\{([^{}]*)\}/g;
  let m;
  while((m = re.exec(css))) rules.push({ selector: m[1].trim().replace(/\s+/g, ' '), body: m[2] });
  return rules;
}

const hasFlexGrow1 = (body) =>
  /flex\s*:\s*[^;]*\b1\b/.test(body) || /flex-grow\s*:\s*1\b/.test(body);
const hasScrollY = (body) => /overflow(?:-y)?\s*:\s*(auto|scroll)\b/.test(body);
const hasMinHeight = (body) => /min-height\s*:/.test(body);

const problems = [];
let scanned = 0;
for(const file of FILES){
  const css = stripComments(readFileSync(join(root, file), 'utf8'));
  for(const rule of parseRules(css)){
    scanned++;
    if(hasFlexGrow1(rule.body) && hasScrollY(rule.body) && !hasMinHeight(rule.body)){
      problems.push(`${file} | ${rule.selector} | flex:1 + overflow 可滚但没有 min-height（flex 子项默认 min-height:auto，会被内容撑满、滚不动）`);
    }
  }
}

if(problems.length){
  console.error(`FLEX SCROLL MIN-HEIGHT | FAIL | 规则 ${scanned} 条 | 问题 ${problems.length} 条`);
  for(const p of problems) console.error('  - ' + p);
  console.error('修法：给该规则补 min-height:0（确实需要最小高度的写具体值，例如 min-height:160px）');
  process.exit(1);
}
console.log(`FLEX SCROLL MIN-HEIGHT | PASS | 规则 ${scanned} 条 | 全部 flex 滚动子项都声明了 min-height`);
