#!/usr/bin/env node
/* ===== 霓虹心事 · 前端错误日报 =====
 * 用途：每天把 data/errors.log 里最近 N 小时的上报聚合成一份摘要，推送到 Bark（手机）。
 * 为什么需要：日志能看了（v0.9.15 的 /api/errors + errors:tail），但没人会天天主动去看；
 *             真正的线上报错应该自己找上门，而不是等人想起来去拉。
 *
 * 用法：
 *   node server/errors_report.mjs                # 最近 24 小时，有错误就推 Bark
 *   node server/errors_report.mjs --hours 72
 *   node server/errors_report.mjs --dry          # 只打印，不推送
 *   node server/errors_report.mjs --file /path/to/errors.log
 * 环境：
 *   NH_DB      账号库路径（默认取 config.mjs），日志就在同目录
 *   NH_BARK    覆盖通知地址（默认读同目录的 ../.backup-notify 首行）
 * 退出码：0 正常（无论有没有错误）；1 参数错误或推送失败。
 */
'use strict';
import fs from 'node:fs';
import path from 'node:path';
import { DB_PATH, ROOT } from './config.mjs';

const argv = process.argv.slice(2);
function argOf(name, fallback){
  const i = argv.indexOf(name);
  if(i < 0) return fallback;
  const v = argv[i + 1];
  return v === undefined ? fallback : v;
}
const HOURS = Math.min(Math.max(Number(argOf('--hours', 24)) || 24, 1), 24 * 14);
const TOP = Math.min(Math.max(Number(argOf('--top', 8)) || 8, 1), 30);
// 日志位置在三种跑法下不一样：主服务用 NH_DB 指到 data/game.db，
// 但独立跑日报（systemd oneshot）没有 NH_DB，config 会退回 server/data/game.db ——
// 所以这里按候选顺序找第一个真实存在的文件，而不是死信一个路径。
function resolveLogFile(){
  const explicit = argOf('--file', '');
  if(explicit) return path.resolve(explicit);
  const candidates = [
    path.join(path.dirname(DB_PATH), 'errors.log'),
    path.join(ROOT, 'data', 'errors.log'),
    path.join(ROOT, 'server', 'data', 'errors.log'),
  ];
  for(const c of candidates){ if(fs.existsSync(c)) return c; }
  return candidates[0];
}
const FILE = resolveLogFile();
const DRY = argv.includes('--dry');
const NO_PUSH = argv.includes('--no-push');   // 保存环比状态但不推送（测试/手检用）
const STATE_FILE = path.resolve(argOf('--state', path.join(path.dirname(FILE), 'errors-report-state.json')));

// 一行格式：`2026-11-28T13:47:27.858Z v=v0.9.15 e=xxx ua=curl/7.81.0`（e 里可能有空格）
// 行格式（v0.9.18）：`时间 [dup=N] [d=390x844@3,zh-CN,1] v=... e=... ua=...`
const LINE_RE = /^(\d{4}-\d{2}-\d{2}T[\d:.]+Z)\s+(?:dup=(\d+)\s+)?(?:d=([^ ]*)\s+)?v=([^\s]*)\s+e=(.*?)\s+ua=(.*)$/;

function readLines(file){
  if(!fs.existsSync(file)) return [];
  try { return fs.readFileSync(file, 'utf8').split('\n').filter(Boolean); } catch(_) { return []; }
}

function collect(file, sinceMs){
  const lines = readLines(file);
  const rows = [];
  for(const line of lines){
    const m = LINE_RE.exec(line);
    if(!m) continue;
    const at = Date.parse(m[1]);
    if(!Number.isFinite(at) || at < sinceMs) continue;
    // m[2] 是上一个窗口被压掉的次数（用于还原实际发生次数），m[3] 是设备摘要
    rows.push({ at, dup: Number(m[2] || 0), dev: m[3] || '', version: m[4], error: m[5].slice(0, 200), ua: m[6].slice(0, 80) });
  }
  return rows;
}

const since = Date.now() - HOURS * 3600_000;
// 轮转后的旧档也算进来（.1/.2），否则刚轮转完那天日报会显示「没有错误」
const rows = [];
for(let i = 0; i <= 2; i++){
  const f = i === 0 ? FILE : `${FILE}.${i}`;
  rows.push(...collect(f, since));
}
rows.sort((a, b) => a.at - b.at);

const groups = new Map();   // 错误摘要 → { count, versions:Set, lastAt }
for(const r of rows){
  const key = r.error;
  const g = groups.get(key) || { count: 0, dup: 0, versions: new Set(), lastAt: 0, dev: '' };
  g.count += 1;
  g.dup += r.dup;
  if(r.dev) g.dev = r.dev;          // 保留最近一次的设备摘要，便于按尺寸复现
  g.versions.add(r.version || '?');
  g.lastAt = Math.max(g.lastAt, r.at);
  groups.set(key, g);
}
const ranked = [...groups.entries()].sort((a, b) => b[1].count - a[1].count).slice(0, TOP);

/* ===== v0.9.19：设备分布（全局前 3，其余合并「其它」）=====
 * 单个错误行已有「最后一次设备」，但仍看不出「是不是集中在某一机型」。
 * 这里按整批上报统计尺寸占比；只统计带设备摘要的行，并在行首标「带摘要条数」，
 * 避免把老格式（无 d= 字段）的行算进去稀释比例。
 */
const devCounts = new Map();
let devTotal = 0;
for(const r of rows){
  if(!r.dev) continue;
  const size = r.dev.split(',')[0];   // 只取「宽x高@像素比」，语言/触屏不参与尺寸分布
  devCounts.set(size, (devCounts.get(size) || 0) + 1);
  devTotal++;
}
let devLine = '';
if(devTotal >= 5){
  const pct = n => Math.round(n / devTotal * 100);
  const top = [...devCounts.entries()].sort((a, b) => b[1] - a[1]);
  const parts = top.slice(0, 3).map(([k, c]) => `${k} ${c}次(${pct(c)}%)`);
  const rest = top.slice(3).reduce((sum, [, c]) => sum + c, 0);
  if(rest) parts.push(`其它 ${rest}次`);   // 其它只给次数：避免四项四舍五入后总和超过 100%
  const mark = devTotal < rows.length ? `设备 ${devTotal}/${rows.length} 条带摘要` : '设备';
  devLine = `${mark}：${parts.join('｜')}`;
}

function fmtTime(ms){
  // 统一按北京时间展示，读日报的人不换算 UTC
  return new Date(ms + 8 * 3600_000).toISOString().replace('T', ' ').slice(0, 16);
}

/* ===== v0.9.17/v0.9.18：环比 =====
 * 只报「今天有多少条」意义有限：同一个老错误每天都出现，数字一样，看不出变化。
 * v0.9.17 只留「上一次」；但手检、重跑会把参照点拉近，变成自己跟自己比。
 * v0.9.18 改为保留最近 14 次快照（v0.9.19 起扩到 30 次），对比对象选「savedAt 最接近现在 - HOURS」的那条（容差 ±35%），
 * 也就是真正的「昨天同一时段」；找不到就明说没有可比数据，不硬凑。
 */
function loadState(){
  try {
    const raw = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
    if(Array.isArray(raw)) return raw;
    if(raw && Array.isArray(raw.entries)) return raw.entries;
    if(raw && Number.isFinite(raw.savedAt)) return [raw];   // 兼容 v0.9.17 的单对象结构
  } catch(_) {}
  return [];
}
function saveState(payload){
  try { fs.writeFileSync(STATE_FILE, JSON.stringify(payload, null, 1), { mode: 0o600 }); } catch(_) {}
}

const nowMs = Date.now();
const entries = loadState();
const TARGET = nowMs - HOURS * 3600_000;
const TOL = Math.max(HOURS * 3600_000 * 0.35, 3600_000);
// 严格排除「十分钟内」的快照：那是手检/重跑产生的，不能当参照物
const prev = entries
  .filter(e => Number.isFinite(e.savedAt) && Number.isFinite(e.total) && e.groups &&
               Math.abs(e.savedAt - TARGET) <= TOL && nowMs - e.savedAt > 10 * 60_000)
  .sort((a, b) => Math.abs(a.savedAt - TARGET) - Math.abs(b.savedAt - TARGET))[0] || null;

let deltaText = '';
let freshText = '';
if(prev){
  const diff = rows.length - prev.total;
  const fresh = ranked.filter(([err]) => !prev.groups[err]).slice(0, 5);
  deltaText = `（较昨日同时段 ${diff >= 0 ? '+' : ''}${diff} 条${fresh.length ? `，新增 ${fresh.length} 类` : ''}）`;
  if(fresh.length) freshText = '\n新增：' + fresh.map(([err, g]) => `${err}(${g.count}次)`).join('；');
}

const headerShort = rows.length
  ? `最近 ${HOURS} 小时：${rows.length} 条上报 / ${groups.size} 类错误`
  : `最近 ${HOURS} 小时：没有前端报错`;
const header = headerShort + deltaText;

const detail = ranked.map(([err, g], i) => {
  const vs = [...g.versions].slice(0, 3).join(',');
  // 日志行数 != 实际发生次数：被去重压掉的部分记在 dup 里
  const total = g.count + g.dup;
  const times = g.dup > 0 ? `${total}次/${g.count}行` : `${g.count}次`;
  const dev = g.dev ? ` [${g.dev}]` : '';
  return `${i + 1}. (${times}, v=${vs}, 最后 ${fmtTime(g.lastAt)})${dev} ${err}`;
}).join('\n');

console.log(header);
if(devLine) console.log(devLine);
if(detail) console.log(detail);
if(freshText) console.log(freshText.trim());

// 非 dry 才推进状态：手检（--dry）不应该污染下一次的真实环比
if(!DRY){
  entries.push({
    savedAt: nowMs,
    hours: HOURS,
    total: rows.length,
    groups: Object.fromEntries([...groups.entries()].map(([k, v]) => [k, v.count])),
  });
  saveState(entries.slice(-30));   // v0.9.19 起只留最近 30 次，覆盖一个月的「昨天同段」
}

if(!DRY && !NO_PUSH && rows.length){
  const barkFile = path.join(path.dirname(DB_PATH), '..', '.backup-notify');
  let bark = String(process.env.NH_BARK || '').trim();
  if(!bark){
    try { if(fs.existsSync(barkFile)) bark = fs.readFileSync(barkFile, 'utf8').split('\n')[0].trim(); } catch(_) {}
  }
  if(!/^https?:\/\//.test(bark)){
    console.error('没有可用的 Bark 地址（NH_BARK 或 .backup-notify 首行），仅输出到终端');
    process.exit(0);
  }
  const body = `${header}\n${devLine ? devLine + '\n' : ''}${detail}`.slice(0, 1800);
  try {
    const res = await fetch(bark.replace(/\/+$/, ''), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: '霓虹心事 · 前端错误日报', body, group: 'neon-heart', level: 'active' }),
    });
    console.log('Bark 推送状态：', res.status);
    if(!res.ok) process.exit(1);
  } catch(e){
    console.error('Bark 推送失败：', e && e.message ? e.message : e);
    process.exit(1);
  }
}
