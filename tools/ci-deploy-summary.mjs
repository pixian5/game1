#!/usr/bin/env node
/* ===== 自动发布失败摘要（0.9.122） =====
 * 背景：0.9.121 的 CI `release` job 红了，但匿名看不到 job 日志，页面上只有
 * 「自动发布失败，release:deploy 退出码 1」，事后只能猜是哪一步挂的（drift？upload？smoke？）。
 * 这里把发布链日志解析成一小段 markdown 写进 GitHub Step Summary，
 * 以后不用登录也能在 Actions 页面直接看到失败步骤、原因、重试记录和日志尾部。
 *
 * 用法：node tools/ci-deploy-summary.mjs <日志文件> <退出码>
 * 退出码：0=已输出摘要；1=日志文件读不到（调用方仍应按发布链原退出码收尾）。
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const STEP_RE = /▶\s*\[(\d+)\/(\d+)\]\s*(.+?)\s*$/;
const ABORT_RE = /✗\s*RELEASE CHAIN (?:ABORT|FAIL)\s*[|:]\s*(.+?)\s*$/;
const RETRY_RE = /RELEASE RETRY \|.+/;
const CHAIN_RE = /RELEASE CHAIN \| steps .+/;

/** 纯函数：从发布链日志里抽出失败步骤/原因/重试与日志尾部。 */
export function summarizeDeployLog(text, exitCode = 1, tailLines = 40) {
  const lines = String(text || '').split(/\r?\n/);
  let step = '';
  let message = '';
  let retry = '';
  let chain = '';
  for (const line of lines) {
    const cleanLine = line.replace(/\x1b\[[0-9;]*m/g, '').trimEnd();
    const stepMatch = cleanLine.match(STEP_RE);
    if (stepMatch) step = `[${stepMatch[1]}/${stepMatch[2]}] ${stepMatch[3]}`;
    const abortMatch = cleanLine.match(ABORT_RE);
    if (abortMatch) message = abortMatch[1];
    if (RETRY_RE.test(cleanLine)) retry = cleanLine.trim();
    if (CHAIN_RE.test(cleanLine)) chain = cleanLine.trim();
  }
  const tail = lines.slice(-tailLines).join('\n').trimEnd();
  return { exitCode, step, message, retry, chain, tail };
}

/** 纯函数：把摘要渲染成 markdown。 */
export function renderDeploySummary(summary) {
  const { exitCode, step, message, retry, chain, tail } = summary;
  const out = [`### 自动发布正式站：失败（release:deploy 退出码 ${exitCode}）`, ''];
  out.push(`- 失败步骤：${step ? `\`${step}\`` : '未定位（日志里没有 ▶ [n/6] 行）'}`);
  out.push(`- 失败原因：${message || '日志里没有 RELEASE CHAIN ABORT/FAIL 行'}`);
  if (retry) out.push(`- 最后一条重试：\`${retry}\``);
  if (chain) out.push(`- 发布链收尾：\`${chain}\``);
  out.push('', '<details><summary>日志尾部</summary>', '', '```text', tail || '（日志为空）', '```', '', '</details>');
  return out.join('\n');
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isMain) {
  const [logPath, rcText] = process.argv.slice(2);
  const exitCode = Number(rcText) || 1;
  if (!logPath) {
    console.error('用法：node tools/ci-deploy-summary.mjs <日志文件> <退出码>');
    process.exit(1);
  }
  let text = '';
  try {
    text = fs.readFileSync(logPath, 'utf8');
  } catch (error) {
    console.error(`读不到发布日志 ${logPath}：${error.message}`);
    process.exit(1);
  }
  const summary = summarizeDeployLog(text, exitCode);
  console.log(renderDeploySummary(summary));
  // 给 shell 一行可直接塞进 ::error:: 的结论。
  const where = summary.step || '未定位步骤';
  const why = summary.message || '未找到失败原因';
  process.stderr.write(`FAILED STEP | ${where} | ${why}\n`);
}
