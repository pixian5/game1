#!/usr/bin/env node
/* 首屏预算 CLI：正向检查 + --selftest 负例验证。 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkFirstScreenBudget, printFirstScreenBudget } from './lib/first-screen-budget.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SELFTEST = process.argv.includes('--selftest');
const OUT = path.join(ROOT, 'qa-shots', 'first-screen-budget');

const result = checkFirstScreenBudget();
printFirstScreenBudget(result);
fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(path.join(OUT, 'check.json'), JSON.stringify({ ...result, at: new Date().toISOString() }, null, 2) + '\n');
if(!result.pass) process.exit(1);

if(SELFTEST){
  const cases = [
    { name: 'core 超 1B', env: { FIRST_SCREEN_FORCE_CORE_BYTES: String(result.maxCoreBytes + 1) } },
    { name: '请求数超 1 个', env: { FIRST_SCREEN_FORCE_REQUESTS: String(result.maxRequests + 1) } },
  ];
  for(const test of cases){
    const child = spawnSync(process.execPath, [fileURLToPath(import.meta.url)], {
      cwd: ROOT,
      env: { ...process.env, ...test.env },
      encoding: 'utf8',
    });
    if(child.status === 0){
      console.error(`[首屏预算负例] FAIL：${test.name} 本应非 0 退出，实际为 0`);
      process.exit(1);
    }
    const line = String(child.stderr || child.stdout || '').split('\n').find(l => l.includes('超过上限')) || '';
    console.log(`[首屏预算负例] PASS：${test.name} 退出码 ${child.status}${line ? '；' + line.trim() : ''}`);
  }
  console.log('[首屏预算负例] PASS：两个超限用例均返回非 0');
}
