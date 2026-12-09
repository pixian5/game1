#!/usr/bin/env node
/* ===== 霓虹心事 · 拉取线上错误日志 =====
 * 线上把前端报错写到沙箱的 data/errors.log（见 server/index.mjs 的 /api/collect-error），
 * 但日志在服务器上，人不会天天 ssh 进去看。这个脚本走只读端点 GET /api/errors 拉最近若干条。
 *
 * 前置：服务端进程必须设了 NH_ERRORS_TOKEN（≥16 字符），否则端点按 404 关闭。
 * 用法：
 *   BASE=https://<入口> NH_ERRORS_TOKEN=<令牌> node tools/errors_tail.mjs            # 最近 50 条
 *   BASE=... NH_ERRORS_TOKEN=... node tools/errors_tail.mjs --limit 200
 *   BASE=... NH_ERRORS_TOKEN=... node tools/errors_tail.mjs --json                   # 原样 JSON
 * 退出码：0 正常（哪怕 0 条）；1 参数/鉴权/网络错误。
 */
'use strict';
import fs from 'node:fs';
import path from 'node:path';
import { getSiteOrigin } from './site-origin.mjs';

// 优先用环境变量；没有则读项目根的 .env.local（该文件已在 .gitignore 里，令牌不进仓库）
function loadLocalEnv(){
  const file = path.join(process.cwd(), '.env.local');
  if(!fs.existsSync(file)) return;
  for(const line of fs.readFileSync(file, 'utf8').split('\n')){
    const m = /^([A-Z0-9_]+)\s*=\s*(.*)$/.exec(line.trim());
    if(!m) continue;
    if(process.env[m[1]] === undefined) process.env[m[1]] = m[2];
  }
}
loadLocalEnv();

const DEFAULT_BASE = getSiteOrigin();
const BASE = (process.env.BASE || DEFAULT_BASE).replace(/\/+$/, '');
const TOKEN = String(process.env.NH_ERRORS_TOKEN || '');
const argv = process.argv.slice(2);
const asJson = argv.includes('--json');
const limitArg = argv.indexOf('--limit');
const LIMIT = limitArg >= 0 ? Number(argv[limitArg + 1]) : 50;

if(!TOKEN || TOKEN.length < 16){
  console.error('缺少 NH_ERRORS_TOKEN（至少 16 字符，需与服务端环境变量一致）');
  process.exit(1);
}
if(!Number.isFinite(LIMIT) || LIMIT < 1 || LIMIT > 200){
  console.error('--limit 取值 1–200');
  process.exit(1);
}

const url = `${BASE}/api/errors?limit=${Math.floor(LIMIT)}&token=${encodeURIComponent(TOKEN)}`;
let res;
try {
  res = await fetch(url, { headers: { 'Cache-Control': 'no-store' } });
} catch(e){
  console.error('请求失败：', e && e.message ? e.message : e);
  process.exit(1);
}
if(res.status === 404){
  console.error('端点未启用（服务端没有设 NH_ERRORS_TOKEN，或入口不是账号服务）');
  process.exit(1);
}
if(res.status === 403){
  console.error('令牌不匹配（403）');
  process.exit(1);
}
if(res.status !== 200){
  console.error('意外状态码', res.status);
  process.exit(1);
}
const data = await res.json();
if(asJson){
  console.log(JSON.stringify(data, null, 2));
} else {
  console.log(`# ${BASE}  v=${data.version}  最近 ${data.count} 条`);
  if(!data.count) console.log('（暂无上报记录）');
  for(const line of data.lines) console.log(line);
}
