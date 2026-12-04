#!/usr/bin/env node
/* global AbortSignal */
/* ===== 响应头一致性检查（Pages Functions vs /api/* 404）=====
 * 目的：不靠人眼看响应头，CI 直接断言：
 *   1) /api/health 与 /api/account/sessions 的 7 个安全头齐全且值一致；
 *   2) X-Robots-Tag 只出现一份，防止 _headers 与 Function 叠加成两份；
 *   3) /api/* 404 的正文仍逐字节等于 dist/404.html。
 *
 * 用法：
 *   node tools/check-headers-parity.mjs --base http://127.0.0.1:8788
 *   node tools/check-headers-parity.mjs --selftest
 * 说明：默认 base 是 pages dev 的 8788；`npm run check:static-preflight`
 * 会把预检服务器地址传进来，因此 CI 不需要启动 wrangler。
 */
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPT = fileURLToPath(import.meta.url);

export const PARITY_HEADERS = [
  'strict-transport-security',
  'x-content-type-options',
  'referrer-policy',
  'x-frame-options',
  'content-security-policy',
  'permissions-policy',
  'x-robots-tag',
];

const HEALTH_PATH = '/api/health';
const NOT_FOUND_PATH = '/api/account/sessions';

function headerValueCount(value) {
  if (!value) return 0;
  // X-Robots-Tag 的正常值只有 noindex；出现逗号即视为多份。
  return value.split(',').map(part => part.trim()).filter(Boolean).length;
}

/**
 * 纯校验函数：既给 CLI 用，也给负向自检用。
 * health/notFound 结构：{ status, headers: Headers, body: Buffer, path }
 */
export function evaluateHeadersParity(health, notFound, expected404Body) {
  const failures = [];

  if (health.status !== 200) failures.push(`/api/health 状态 ${health.status}，期望 200`);
  if (notFound.status !== 404) failures.push(`/api/account/sessions 状态 ${notFound.status}，期望 404`);

  for (const name of PARITY_HEADERS) {
    const healthValue = health.headers.get(name);
    const notFoundValue = notFound.headers.get(name);
    if (!healthValue) failures.push(`缺少头 ${name}：/api/health 缺失`);
    if (!notFoundValue) failures.push(`缺少头 ${name}：/api/account/sessions 缺失`);
    if (healthValue && notFoundValue && healthValue !== notFoundValue) {
      failures.push(`头值不一致 ${name}：/api/health="${healthValue}"，/api/account/sessions="${notFoundValue}"`);
    }
  }

  for (const [label, response] of [['/api/health', health], ['/api/account/sessions', notFound]]) {
    const value = response.headers.get('x-robots-tag');
    const count = headerValueCount(value);
    if (count > 1) failures.push(`X-Robots-Tag 重复 ${count} 份：${label}="${value}"`);
  }

  const expected = Buffer.isBuffer(expected404Body)
    ? expected404Body
    : Buffer.from(expected404Body || '');
  if (!notFound.body.equals(expected)) {
    const min = Math.min(notFound.body.length, expected.length);
    let firstDiff = -1;
    for (let i = 0; i < min; i += 1) {
      if (notFound.body[i] !== expected[i]) { firstDiff = i; break; }
    }
    if (firstDiff < 0) firstDiff = min;
    const diff = notFound.body.length - expected.length;
    failures.push(
      `404 正文与 dist/404.html 不一致：实际 ${notFound.body.length} 字节，期望 ${expected.length} 字节，` +
      `差 ${diff} 字节，首个差异偏移 ${firstDiff}`
    );
  }

  return failures;
}

function createResult(status, headers, body, pathName) {
  return { status, headers, body, path: pathName };
}

/**
 * 通过 HTTP 拉取两个端点并做一致性校验。
 */
export async function checkHeadersParity({ base, expected404Body, timeoutMs = 5000 }) {
  const healthRes = await fetch(`${base}${HEALTH_PATH}`, {
    redirect: 'manual',
    signal: AbortSignal.timeout(timeoutMs),
  });
  const healthBody = Buffer.from(await healthRes.arrayBuffer());

  const notFoundRes = await fetch(`${base}${NOT_FOUND_PATH}`, {
    redirect: 'manual',
    signal: AbortSignal.timeout(timeoutMs),
  });
  const notFoundBody = Buffer.from(await notFoundRes.arrayBuffer());

  const health = createResult(healthRes.status, healthRes.headers, healthBody, HEALTH_PATH);
  const notFound = createResult(notFoundRes.status, notFoundRes.headers, notFoundBody, NOT_FOUND_PATH);
  const failures = evaluateHeadersParity(health, notFound, expected404Body);

  return { health, notFound, failures };
}

function printResult(result) {
  if (result.failures.length) {
    for (const failure of result.failures) console.error(`✗ ${failure}`);
    console.error(`\n头一致性检查失败 ${result.failures.length} 项。`);
    return 1;
  }

  console.log('✓ /api/health 与 /api/account/sessions 的 7 个安全头齐全且值一致');
  console.log('✓ X-Robots-Tag 各 1 份，无重复');
  console.log(`✓ /api/* 404 正文与 dist/404.html 一致（${result.notFound.body.length} 字节）`);
  console.log('头一致性检查通过。');
  return 0;
}

function startFixtureServer(kind, expectedBody) {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      if (req.url === HEALTH_PATH) {
        const headers = Object.fromEntries(PARITY_HEADERS.map(name => [name, name === 'x-robots-tag' ? 'noindex' : ({
          'strict-transport-security': 'max-age=31536000',
          'x-content-type-options': 'nosniff',
          'referrer-policy': 'strict-origin-when-cross-origin',
          'x-frame-options': 'DENY',
          'content-security-policy': "frame-ancestors 'none'",
          'permissions-policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
        })[name]]));
        headers['Content-Type'] = 'application/json; charset=utf-8';
        if (kind === 'missing') delete headers['x-content-type-options'];
        if (kind === 'duplicate') headers['x-robots-tag'] = ['noindex', 'noindex'];
        res.writeHead(200, headers);
        res.end('{"service":"neon-static","mode":"static","version":"selftest"}');
        return;
      }
      if (req.url === NOT_FOUND_PATH) {
        const headers = Object.fromEntries(PARITY_HEADERS.map(name => [name, name === 'x-robots-tag' ? 'noindex' : ({
          'strict-transport-security': 'max-age=31536000',
          'x-content-type-options': 'nosniff',
          'referrer-policy': 'strict-origin-when-cross-origin',
          'x-frame-options': 'DENY',
          'content-security-policy': "frame-ancestors 'none'",
          'permissions-policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
        })[name]]));
        headers['Content-Type'] = 'text/html; charset=utf-8';
        if (kind === 'duplicate') headers['x-robots-tag'] = ['noindex', 'noindex'];
        res.writeHead(404, headers);
        res.end(expectedBody);
        return;
      }
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('not found');
    });
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      resolve({ server, base: `http://127.0.0.1:${server.address().port}` });
    });
  });
}

function runChild(base) {
  return new Promise(resolve => {
    const child = spawn(process.execPath, [SCRIPT, '--base', base], {
      cwd: ROOT,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', chunk => { stdout += chunk; });
    child.stderr.on('data', chunk => { stderr += chunk; });
    const timer = setTimeout(() => child.kill('SIGKILL'), 15000);
    child.on('close', status => {
      clearTimeout(timer);
      resolve({ status, stdout, stderr });
    });
  });
}

async function runSelfTest() {
  const expected = fs.readFileSync(path.join(ROOT, 'dist/404.html'));
  const cases = [
    {
      name: '删除 X-Content-Type-Options',
      kind: 'missing',
      expectText: '缺少头 x-content-type-options',
    },
    {
      name: '重复 X-Robots-Tag',
      kind: 'duplicate',
      expectText: 'X-Robots-Tag 重复 2 份',
    },
  ];
  let failed = 0;

  for (const item of cases) {
    const fixture = await startFixtureServer(item.kind, expected);
    try {
      const result = await runChild(fixture.base);
      const output = `${result.stdout || ''}${result.stderr || ''}`;
      const ok = result.status === 1 && output.includes(item.expectText);
      if (ok) {
        console.log(`✓ 负向自检「${item.name}」：退出码 1，输出命中「${item.expectText}」`);
      } else {
        failed += 1;
        console.error(`✗ 负向自检「${item.name}」失败：退出码=${result.status}，输出=${output.slice(0, 500)}`);
      }
    } finally {
      fixture.server.close();
    }
  }

  if (failed) {
    console.error(`\n负向自检失败 ${failed} 项。`);
    process.exitCode = 1;
    return;
  }
  console.log('\n负向自检全部通过。');
}

async function main() {
  const args = process.argv.slice(2);
  if (args.includes('--selftest')) {
    await runSelfTest();
    return;
  }

  const baseIndex = args.indexOf('--base');
  const base = baseIndex >= 0
    ? args[baseIndex + 1]
    : (process.env.NH_PARITY_BASE || 'http://127.0.0.1:8788');
  if (!base || !base.startsWith('http')) {
    console.error('✗ 必须提供 --base http://...，或设置 NH_PARITY_BASE');
    process.exitCode = 1;
    return;
  }

  const expected = fs.readFileSync(path.join(ROOT, 'dist/404.html'));
  try {
    const result = await checkHeadersParity({ base, expected404Body: expected });
    process.exitCode = printResult(result);
  } catch (err) {
    console.error(`✗ 头一致性检查无法完成：${err && err.message ? err.message : err}`);
    process.exitCode = 1;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === SCRIPT) {
  await main();
}
