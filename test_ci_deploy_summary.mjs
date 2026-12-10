#!/usr/bin/env node
/* ===== 自动发布失败摘要单测（0.9.122） =====
 * 目的：CI 页面上只看得到「release:deploy 退出码 1」时，摘要必须能说出
 * 是哪一步、什么原因、重试了几次——这份测试锁住日志解析，不真的跑发布。
 */
import assert from 'node:assert/strict';
import { summarizeDeployLog, renderDeploySummary } from './tools/ci-deploy-summary.mjs';

let checks = 0;
function ok(cond, label) {
  checks += 1;
  assert.ok(cond, label);
  console.log(`✓ ${label}`);
}

const UPLOAD_FAIL = `
RELEASE CHAIN | mode go | target https://box/ | preview https://pages/ | ready 0.9.121
▶ [1/6] drift 版本漂移闸门
  ✓ drift 版本漂移闸门 OK
▶ [2/6] gate 本地发布门禁
  ✓ gate 本地发布门禁 OK
▶ [3/6] accept 预览候选验收
  ✓ accept 预览候选验收 OK
▶ [4/6] upload 正式站上传
RELEASE RETRY | upload v0.9.121 | attempts 2 | base-delay 5000ms
RELEASE RETRY | upload v0.9.121 | attempt 1/2 failed | fetch failed | next in 5000ms
RELEASE RETRY | upload v0.9.121 | attempt 2/2 failed | fetch failed | next in 10000ms
✗ RELEASE CHAIN ABORT | 上传失败：fetch failed
RELEASE CHAIN | steps 3/6 | dryrun no | abort-on-fail y | rollback-auto y | blocked 0.9.121
`;

const s1 = summarizeDeployLog(UPLOAD_FAIL, 1);
ok(s1.step === '[4/6] upload 正式站上传', `失败步骤定位到 upload：${s1.step}`);
ok(/上传失败：fetch failed/.test(s1.message), `失败原因提取：${s1.message}`);
ok(/attempt 2\/2 failed/.test(s1.retry), `最后一次重试提取：${s1.retry}`);
ok(/steps 3\/6/.test(s1.chain), `发布链收尾行提取：${s1.chain}`);
ok(s1.tail.split('\n').length <= 40 && /RELEASE CHAIN \| steps 3\/6/.test(s1.tail), '日志尾部含收尾行');
const md1 = renderDeploySummary(s1);
ok(/### 自动发布正式站：失败（release:deploy 退出码 1）/.test(md1), '标题带退出码');
ok(/- 失败步骤：`\[4\/6\] upload 正式站上传`/.test(md1), 'markdown 写出失败步骤');
ok(/<details><summary>日志尾部<\/summary>/.test(md1), '尾部折叠进 details');

// die() 路径：没有 ▶ 行时至少把原因说出来
const dieLog = '✗ RELEASE CHAIN FAIL: 找不到 Instabox SDK（/x）：not found';
const s2 = summarizeDeployLog(dieLog, 2);
ok(s2.step === '', 'die 场景没有步骤行');
ok(/找不到 Instabox SDK/.test(s2.message), `die 原因提取：${s2.message}`);

// 空日志/无关键行：不抛错，给出可读占位
const s3 = summarizeDeployLog('', 1);
const md3 = renderDeploySummary(s3);
ok(/未定位/.test(md3) && /日志为空/.test(md3), '空日志给出占位文案');

// 尾部裁剪：超过 40 行只留最后 40 行
const longLog = Array.from({ length: 60 }, (_, i) => `line ${i + 1}`).join('\n');
const s4 = summarizeDeployLog(longLog, 1, 40);
ok(s4.tail.split('\n').length === 40 && /line 60$/.test(s4.tail), `尾部裁剪到 40 行（实际 ${s4.tail.split('\n').length}）`);

console.log(`\nCI DEPLOY SUMMARY TEST | checks ${checks} | result PASS`);
