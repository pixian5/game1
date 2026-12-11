#!/usr/bin/env node
/* ===== tools/pages-wait.mjs 自检（v0.9.140） =====
 * 用本地假 Pages 端点跑四种场景，确认发布 job 的「等 Pages → 重触发 → 再等」逻辑：
 *   A 陈旧 → 重触发后转绿：退出 0、重触发恰好 1 次
 *   B 一直陈旧：退出 1、::error::、重触发 1 次（硬失败）
 *   C 一开始就对齐：退出 0、零重触发
 *   D 一直陈旧且禁用重触发：退出 1、零重触发
 * 另锁 tools/pages-retrigger.sh 的关键动作（--allow-empty、HEAD:gh-pages），防止被改成推分支之外的东西。
 */
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let checks = 0;
const failures = [];
function ok(cond, label) {
  checks += 1;
  console.log(`${cond ? '✓' : '✗'} ${label}`);
  if (!cond) failures.push(label);
}

const EXPECT = { version: '0.9.140', commit: 'aaaaaaa' };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pages-wait-'));
const manifest = path.join(tmp, 'manifest.json');
fs.writeFileSync(manifest, JSON.stringify({ version: EXPECT.version, git_commit_short: EXPECT.commit }));

function startServer(initialMatch) {
  const state = { match: initialMatch, hits: 0 };
  const server = http.createServer((req, res) => {
    if (req.url.startsWith('/flip')) {
      state.match = true;
      res.end('ok');
      return;
    }
    state.hits += 1;
    const body = state.match
      ? { version: EXPECT.version, git_commit_short: EXPECT.commit, service: 'neon-static' }
      : { version: '0.9.139', git_commit_short: 'bbbbbbb', service: 'neon-static' };
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify(body));
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      resolve({ server, state, url: `http://127.0.0.1:${server.address().port}/health.json` });
    });
  });
}

/**
 * 用异步 spawn 跑被测脚本：本文件同时跑着假 Pages 服务器，
 * 若用 spawnSync 会阻塞事件循环、服务器无法响应，用例会全部超时。
 */
function runWait(url, extraArgs, env) {
  const args = [
    path.join(ROOT, 'tools', 'pages-wait.mjs'),
    '--manifest', manifest,
    '--url', url,
    '--attempts', '2',
    '--interval-ms', '120',
    '--timeout-ms', '2000',
    ...extraArgs,
  ];
  return new Promise((resolve) => {
    const child = spawn(process.execPath, args, { env: { ...process.env, ...env } });
    let out = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { out += d; });
    const timer = setTimeout(() => child.kill('SIGKILL'), 30000);
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ status: code, out });
    });
  });
}

async function main() {
  // A：陈旧 → 重触发（命中 /flip）→ 第二轮对齐
  {
    const { server, state, url } = await startServer(false);
    const log = path.join(tmp, 'trigger-a.log');
    const flipCmd = `node -e "fetch(process.env.MOCK_FLIP_URL).then(()=>require('fs').appendFileSync(process.env.MOCK_LOG,'x')).catch(()=>process.exit(1))"`;
    const r = await runWait(url, ['--retriggers', '1', '--retrigger-cmd', flipCmd], {
      MOCK_FLIP_URL: url.replace('/health.json', '/flip'),
      MOCK_LOG: log,
    });
    const triggers = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').length : 0;
    ok(r.status === 0, 'A 陈旧后重触发转绿：退出码 0');
    ok(triggers === 1, `A 重触发恰好 1 次（实际 ${triggers}）`);
    ok(r.out.includes('已对齐') && r.out.includes('重触发'), 'A 输出含「重触发」与「已对齐」');
    ok(state.hits === 3, `A 首轮 2 次未对齐 + 重触发后 1 次对齐，共 3 次（实际 ${state.hits}）`);
    server.close();
  }

  // B：一直陈旧，重触发后仍不齐 → 硬失败
  {
    const { server, url } = await startServer(false);
    const log = path.join(tmp, 'trigger-b.log');
    const noopCmd = `node -e "require('fs').appendFileSync(process.env.MOCK_LOG,'x')"`;
    const r = await runWait(url, ['--retriggers', '1', '--retrigger-cmd', noopCmd], { MOCK_LOG: log });
    const triggers = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').length : 0;
    ok(r.status === 1, 'B 两轮都不齐：退出码 1（硬失败）');
    ok(r.out.includes('::error::'), 'B 输出带 ::error::');
    ok(triggers === 1, `B 只重触发 1 次，不无限重试（实际 ${triggers}）`);
    ok(r.out.includes('仍未与发布包 manifest 对齐'), 'B 错误信息说明是 Pages 未对齐');
    server.close();
  }

  // C：一开始对齐 → 不重触发
  {
    const { server, state, url } = await startServer(true);
    const log = path.join(tmp, 'trigger-c.log');
    const r = await runWait(url, ['--retriggers', '1', '--retrigger-cmd', `node -e "require('fs').appendFileSync(process.env.MOCK_LOG,'x')"`], { MOCK_LOG: log });
    const triggers = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').length : 0;
    ok(r.status === 0 && state.hits === 1 && triggers === 0, 'C 首检对齐：退出 0、只读 1 次、零重触发');
    server.close();
  }

  // D：禁用重触发且一直陈旧
  {
    const { server, url } = await startServer(false);
    const r = await runWait(url, ['--retriggers', '0', '--retrigger-cmd', 'false'], {});
    ok(r.status === 1, 'D 禁用重触发时陈旧：退出码 1');
    ok(r.out.includes('重触发 0 次'), 'D 错误信息标明重触发 0 次');
    server.close();
  }

  // 契约：重触发脚本的动作
  const retrigger = fs.readFileSync(path.join(ROOT, 'tools', 'pages-retrigger.sh'), 'utf8');
  ok(retrigger.includes('--allow-empty'), 'pages-retrigger.sh 用空提交');
  ok(retrigger.includes('HEAD:gh-pages'), 'pages-retrigger.sh 推回 gh-pages');
  ok(retrigger.includes('PAGES_RETRIGGER_DRY_RUN'), 'pages-retrigger.sh 支持 dry-run');
  ok(fs.existsSync(path.join(ROOT, 'tools', 'pages-wait.mjs')), 'pages-wait.mjs 存在');

  console.log(`\nPages 等待/自愈自检：${checks - failures.length}/${checks} 通过`);
  if (failures.length) {
    console.error(`✗ 失败项：${failures.join('；')}`);
    process.exit(1);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
