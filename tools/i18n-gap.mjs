import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { launchBrowser } from './browser.mjs';

const BASE = process.env.BASE || 'http://127.0.0.1:4187';
const OUT = path.join(process.cwd(), 'qa-shots', 'i18n');
fs.mkdirSync(OUT, { recursive: true });

/* ===== v0.9.46：基线 / 缺多 key / 占位符门禁 =====
 * 旧版只打印「剧情数据里有多少条中文没有译文」，不检查基线，也不检查多余的 key。
 * 现在把三条硬门禁放在浏览器检查之前：
 *   1) en 包里属于当前 STORY 的 key 集合必须与 i18n-data-keys-baseline.json 完全相等；
 *   2) 每个 key 的 {占位符} 集合必须与译文一致（名字、数量都一致）；
 *   3) 原有的「数据字段有中文但没有译文」仍必须为 0。
 * 任何一条不满足都 exit 1，gate / gate:full 会直接红。
 */
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const enFiles = ['en-US.js', ...[...html.matchAll(/<script src="i18n\/(story-en-translations(?:-[0-9]+)?)\.js(?:\?[^"]*)?"><\/script>/g)].map(m => m[1] + '.js')];
globalThis.window = globalThis;
globalThis.I18N_PACKS = {'en-US': {}};
for(const file of enFiles){
  const code = fs.readFileSync(path.join(ROOT, 'i18n', file), 'utf8');
  // 译包是 IIFE，直接执行即可把条目合并到 I18N_PACKS['en-US']
  new Function('window', code)(globalThis);
}
const EN_PACK = globalThis.I18N_PACKS['en-US'] || {};
const { STORY } = await import(path.join(ROOT, 'story/index.mjs'));
const disp = s => String(s).trim().replace(/\s+/g, ' ');
const storyKeys = new Set();
(function walk(node){
  if(!node || typeof node !== 'object') return;
  if(Array.isArray(node)){ node.forEach(walk); return; }
  for(const value of Object.values(node)){
    if(typeof value === 'string'){
      if(/[\u4e00-\u9fff]/.test(value)) storyKeys.add(disp(value));
    } else if(value && typeof value === 'object') walk(value);
  }
})(STORY);
const baseline = new Set(JSON.parse(fs.readFileSync(path.join(ROOT, 'tools', 'i18n-data-keys-baseline.json'), 'utf8')).map(disp));
const enKeys = new Set(Object.keys(EN_PACK).map(disp));
const storyEnKeys = new Set([...enKeys].filter(k => storyKeys.has(k)));
const missingKeys = [...baseline].filter(k => !storyEnKeys.has(k));
const extraKeys = [...storyEnKeys].filter(k => !baseline.has(k));
const placeholders = value => new Set([...String(value).matchAll(/\{([A-Za-z0-9_]+)\}/g)].map(m => m[1]));
const samePlaceholders = (a, b) => [...a].sort().join(',') === [...b].sort().join(',');
const placeholderMismatches = [];
for(const [key, value] of Object.entries(EN_PACK)){
  const a = placeholders(key), b = placeholders(value);
  if(!samePlaceholders(a, b)) placeholderMismatches.push({key, value, keyPh:[...a], valuePh:[...b]});
}
const baselineReport = {
  storyKeys: storyKeys.size,
  baselineKeys: baseline.size,
  enKeys: enKeys.size,
  storyEnKeys: storyEnKeys.size,
  missing: missingKeys.length,
  extra: extraKeys.length,
  placeholderMismatches: placeholderMismatches.length,
  missingKeys,
  extraKeys,
  placeholderDetails: placeholderMismatches,
};
fs.writeFileSync(path.join(OUT, 'baseline.json'), JSON.stringify(baselineReport, null, 2));
console.log(`[基线] 剧情 key ${baselineReport.storyKeys} / 基线 ${baselineReport.baselineKeys} / en 包 ${baselineReport.enKeys} / 其中剧情 ${baselineReport.storyEnKeys}`);
console.log(`[基线] 缺 key ${baselineReport.missing} / 多 key ${baselineReport.extra} / 占位符不一致 ${baselineReport.placeholderMismatches}`);
if(missingKeys.length) console.log('  缺 key：' + missingKeys.slice(0, 20).map(k => JSON.stringify(k)).join('、'));
if(extraKeys.length) console.log('  多 key：' + extraKeys.slice(0, 20).map(k => JSON.stringify(k)).join('、'));
if(placeholderMismatches.length){
  console.log('  占位符不一致：');
  for(const row of placeholderMismatches.slice(0, 20)){
    console.log(`    ${JSON.stringify(row.key)} ${JSON.stringify(row.keyPh)} → ${JSON.stringify(row.valuePh)}`);
  }
}
let baselineFailed = missingKeys.length > 0 || extraKeys.length > 0 || placeholderMismatches.length > 0;

const browser = await launchBrowser({ headless: true });
const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
await page.goto(BASE + '/?debug=1', { waitUntil: 'domcontentloaded', timeout: 60000 });
await page.waitForFunction(() => window.__neonTest && window.STORY && window.I18N_PACKS);

const gaps = await page.evaluate(() => {
  const pack = window.I18N_PACKS['en-US'] || {};
  const has = s => typeof s === 'string' && Object.prototype.hasOwnProperty.call(pack, s);
  const cn = s => typeof s === 'string' && /[\u4e00-\u9fa5]{2,}/.test(s);
  const out = [];
  const add = (group, field, value) => {
    if (cn(value) && !has(value)) out.push({ group, field, value });
  };
  const S = window.STORY;
  const walk = (group, obj, fields) => Object.entries(obj || {}).forEach(([id, it]) => fields.forEach(f => add(group, id + '.' + f, it && it[f])));
  walk('location', S.locations, ['name', 'hint']);
  walk('character', S.characters, ['desc', 'bio']);
  walk('shopItem', (S.shop && S.shop.items) || {}, ['name', 'desc', 'cat']);
  walk('invitation', S.invitations, ['text', 'schedule', 'title']);
  walk('note', S.notes, ['title', 'preview']);
  walk('mood', S.moods, ['label', 'hint', 'name']);
  walk('achievement', S.achievements, ['name', 'desc']);
  walk('collectible', S.collectibles, ['name', 'desc']);
  walk('theme', S.themes, ['name']);
  walk('tarot', S.tarot, ['name', 'meaning', 'desc']);
  walk('profile', S.profiles, ['bio']);
  Object.entries(S.profiles || {}).forEach(([id, p]) => {
    (p.tags || []).forEach((tg, i) => add('profileTag', id + '.tags.' + i, tg));
    (p.relations || []).forEach((r, i) => add('profileRelation', id + '.rel.' + i, r.hint));
  });
  Object.entries(S.dateScenes || {}).forEach(([cid, scenes]) => (scenes || []).forEach((sc, i) => {
    add('dateScene', cid + '.' + i + '.name', sc.name);
    add('dateScene', cid + '.' + i + '.desc', sc.desc);
  }));
  return out;
});

const out = { base: BASE, total: gaps.length, gaps, baseline: baselineReport };
fs.writeFileSync(path.join(OUT, 'gaps.json'), JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, null, 2));
await browser.close();
if(gaps.length){
  console.error(`✗ 剧情字段仍有 ${gaps.length} 条中文没有英文译文`);
  process.exit(1);
}
if(baselineFailed){
  console.error('✗ i18n 基线/占位符门禁未通过');
  process.exit(1);
}
console.log('✓ i18n 基线、缺多 key、占位符与剧情缺口全部通过');