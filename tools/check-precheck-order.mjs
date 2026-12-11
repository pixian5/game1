#!/usr/bin/env node
/* ===== 发布 job 顺序/自愈契约（v0.9.139） =====
 * 背景：0.9.137 发布时 GitHub Pages 构建瞬时失败，release job 卡在「Pages 断言」，后面的
 *       「自动发布正式站」没执行，正式站晚了 20 多分钟。
 *       0.9.138 曾把正式站发布挪到断言之前，结果 release:deploy 内部的 drift 门禁要求
 *       「preview 版本必须等于目标版本」，Pages 还没构建完 → 直接失败，正式站反而没发出去
 *       （0.9.138 未上线）。0.9.139 把顺序改回来，并让 Pages 断言自己重触发一次构建。
 *
 * 这里用文本级断言锁住：
 *   1) gh-pages 推送 → Pages 断言 → 预览资源 → release:accept → 自动发布正式站（顺序不乱）
 *   2) Pages 断言保留硬失败（::error:: + exit 1），不能降级成 warning
 *   3) Pages 断言里带「空提交重触发 gh-pages 构建」的自愈代码
 *   4) ci-auto-deploy.sh 仍被调用
 * 只读 workflow 文本，不联网、不跑发布。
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
const posPagesAssert = text.indexOf('- name: 断言 Pages 线上 health.json');
const posPreviewAssets = text.indexOf('- name: 断言预览站入口资源全部 200');
const posPreviewAccept = text.indexOf('- name: 发布后验收（release:accept');
const posProdDeploy = text.indexOf('- name: 自动发布正式站');

ok(posGhPages > 0 && posPagesAssert > 0 && posPreviewAssets > 0 && posPreviewAccept > 0 && posProdDeploy > 0,
  'release job 五个关键步骤都存在');
ok(posGhPages < posPagesAssert, 'gh-pages 推送先于 Pages 断言');
ok(posPagesAssert < posPreviewAssets, 'Pages 断言先于预览资源检查');
ok(posPreviewAssets < posPreviewAccept, '预览资源检查先于 release:accept');
ok(posPreviewAccept < posProdDeploy, '预览验收先于正式站发布（drift 门禁要求 preview 已就绪）');

const pagesAssertBlock = stepBlock('断言 Pages 线上 health.json 与发布包 manifest 一致');
ok(pagesAssertBlock.includes('::error::') && pagesAssertBlock.includes('exit 1'), 'Pages 断言仍是硬失败（不降级 warning）');
ok(!pagesAssertBlock.includes('continue-on-error: true'), 'Pages 断言没有被 continue-on-error 放行');
ok(pagesAssertBlock.includes('commit --allow-empty'), 'Pages 断言带空提交重触发构建');
ok(pagesAssertBlock.includes('HEAD:gh-pages'), '重触发推回 gh-pages 分支');
ok(pagesAssertBlock.includes('RETRIGGERS'), '重触发只做有限次（有 RETRIGGERS 计数）');

const previewAssetsBlock = stepBlock('断言预览站入口资源全部 200');
ok(!previewAssetsBlock.includes('continue-on-error: true'), '预览资源断言保持严格');
const previewAcceptBlock = stepBlock('发布后验收（release:accept，预览）');
ok(!previewAcceptBlock.includes('continue-on-error: true'), '预览验收保持严格');

ok(text.includes('bash tools/ci-auto-deploy.sh'), '正式站发布仍调用 tools/ci-auto-deploy.sh');
ok(fs.existsSync(path.join(ROOT, 'tools', 'ci-auto-deploy.sh')), 'tools/ci-auto-deploy.sh 存在');

console.log(`\n发布顺序/自愈契约：${checks - failures.length}/${checks} 通过`);
if (failures.length) {
  console.error(`✗ 失败项：${failures.join('；')}`);
  process.exit(1);
}
