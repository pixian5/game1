#!/usr/bin/env node
/* ===== 冒烟允许清单单测（0.9.122） =====
 * 锁两件事：路径必须按边界匹配（/api/health 不能放过 /api/healthy），
 * 以及只传了 --allow-path 才放行、放行项不参与失败判定。
 */
import assert from 'node:assert/strict';
import { normalizeAllowPaths, isAllowlistedUrl } from './tools/smoke-allow.mjs';

let checks = 0;
function ok(cond, label) {
  checks += 1;
  assert.ok(cond, label);
  console.log(`✓ ${label}`);
}

// 1) 规范化：去空白、URL 取 pathname、去 query/hash、补前导斜杠、去尾斜杠、去重
const normalized = normalizeAllowPaths([
  ' /api/health ',
  'https://example.com/api/health?ts=1#x',
  '/api/health/',
  'api/health',
  '',
  null,
]);
ok(JSON.stringify(normalized) === JSON.stringify(['/api/health']), `规范化去重 → ${JSON.stringify(normalized)}`);

// 2) 精确命中
ok(isAllowlistedUrl('https://a.test/api/health', ['/api/health']), '/api/health 命中');
ok(isAllowlistedUrl('https://a.test/api/health?ts=123', ['/api/health']), '带 query 命中');
ok(isAllowlistedUrl('https://a.test/api/health/deep', ['/api/health']), '子路径命中');

// 3) 边界：/api/healthy、/api/healthz 不能被 /api/health 放过
ok(!isAllowlistedUrl('https://a.test/api/healthy', ['/api/health']), '/api/healthy 不命中');
ok(!isAllowlistedUrl('https://a.test/api/healthz', ['/api/health']), '/api/healthz 不命中');
ok(!isAllowlistedUrl('https://a.test/api/saves', ['/api/health']), '其它路径不命中');

// 4) 空清单 = 完全严格；非法 URL 不命中也别抛
ok(!isAllowlistedUrl('https://a.test/api/health', []), '空清单不放行');
ok(!isAllowlistedUrl('::::', ['/api/health']), '非法 URL 不抛错也不放行');

console.log(`\nSMOKE ALLOW TEST | checks ${checks} | result PASS`);
