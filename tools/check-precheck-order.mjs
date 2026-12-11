#!/usr/bin/env node
/* ===== 发布 job 顺序契约（v0.9.138） =====
 * 背景：0.9.137 发布时 GitHub Pages 构建瞬时失败，release job 卡在「Pages 断言」，
 *       后面的「自动发布正式站」没执行 —— 预览站的问题把正式站的发布挡住了 20 多分钟。
 *       预览只是附属产物，正式站发布不该以它为前提。
 *
 * 这里用文本级断言锁住顺序，不依赖 YAML 解析库（本机/CI 都没有装）：
 *   1) gh-pages 推送在前
 *   2) 自动发布正式站早于 Pages 断言
 *   3) Pages 断言 / 预览资源 / release:accept 三个预览检查都是 continue-on-error
 *   4) ci-auto-deploy.sh 仍被调用
 * 只改 workflow 区域文本，不联网、不跑发布。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WORKFLOW = path.join(ROOT, '.github', 'workflows', 'precheck.yml');
const text = fs.readFileSync(WORKFLOW, 'utf8');

let checks = 0;
const failures = [];
function ok(cond, label) {
  checks += 1;
  if (cond) {
    console.log(`✓ ${label}`);
  } else {
    failures.push(label);
    console.log(`✗ ${label}`);
  }
}

/** 取某个 step 的文本块：从 `- name: X` 到下一个 `- name:` 之前。 */
function stepBlock(name) {
  const marker = `- name: ${name}`;
  const i = text.indexOf(marker);
  if (i < 0) return '';
  const next = text.indexOf('\n      - name:', i);
  return text.slice(i, next >= 0 ? next : text.length);
}

const posGhPages = text.indexOf('- name: 自动发布到 gh-pages');
const posProdDeploy = text.indexOf('- name: 自动发布正式站');
const posPagesAssert = text.indexOf('- name: 断言 Pages 线上 health.json');

ok(posGhPages > 0, 'release job 里有 gh-pages 发布步骤');
ok(posProdDeploy > 0, 'release job 里有自动发布正式站步骤');
ok(posPagesAssert > 0, 'release job 里有 Pages 断言步骤');
ok(posGhPages < posProdDeploy, 'gh-pages 推送在正式站发布之前（预览先上，不等冷却）');
ok(posProdDeploy < posPagesAssert, '正式站发布早于 Pages 断言（预览失败不再挡住正式站）');

const pagesAssertBlock = stepBlock('断言 Pages 线上 health.json 与发布包 manifest 一致（预览，不阻塞正式站）');
ok(pagesAssertBlock.includes('continue-on-error: true'), 'Pages 断言为 continue-on-error');
const previewAssets = stepBlock('断言预览站入口资源全部 200（预览，不阻塞正式站）');
ok(previewAssets.includes('continue-on-error: true'), '预览资源断言为 continue-on-error');
const previewAccept = stepBlock('发布后验收（release:accept，预览，不阻塞正式站）');
ok(previewAccept.includes('continue-on-error: true'), '预览验收为 continue-on-error');
ok(text.includes('bash tools/ci-auto-deploy.sh'), '正式站发布仍调用 tools/ci-auto-deploy.sh');
ok(!text.includes('echo "::error::Pages health.json'), 'Pages 断言失败降级为 warning，不再当作发布失败');
ok(fs.existsSync(path.join(ROOT, 'tools', 'ci-auto-deploy.sh')), 'tools/ci-auto-deploy.sh 存在');

console.log(`\n发布顺序契约：${checks - failures.length}/${checks} 通过`);
if (failures.length) {
  console.error(`✗ 失败项：${failures.join('；')}`);
  process.exit(1);
}
