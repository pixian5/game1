#!/usr/bin/env node
/* global AbortSignal */
/* ===== 部署后冒烟测试 =====
 * 对已经部署的站点做最小可玩性检查：
 *   首页 200 / VERSION 与本地一致 / health.json 可读 /
 *   SW 缓存版本一致 / CSS 与哈希 bundle 均 200 且 content-type 正确。
 *
 * 用法：npm run smoke -- --base https://example.com/game1/
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LOCAL_VERSION = fs.readFileSync(path.join(ROOT, 'VERSION'), 'utf8').trim();
const REQUEST_TIMEOUT_MS = 20000;

function fail(message) {
  console.error(`SMOKE FAIL: ${message}`);
  process.exit(1);
}

function parseArgs(argv) {
  let base = '';
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--base') {
      if (!argv[i + 1]) throw new Error('--base 缺少 URL');
      base = argv[i + 1];
      i += 1;
    } else if (arg.startsWith('--base=')) {
      base = arg.slice('--base='.length);
    } else if (arg === '--help' || arg === '-h') {
      console.log('用法：npm run smoke -- --base <url>');
      process.exit(0);
    } else {
      throw new Error(`未知参数：${arg}`);
    }
  }
  if (!base) throw new Error('缺少 --base <url>');

  let url;
  try {
    url = new URL(base);
  } catch (_) {
    throw new Error(`--base 不是合法 URL：${base}`);
  }
  if (!/^https?:$/.test(url.protocol)) throw new Error('--base 只支持 http/https');
  if (url.username || url.password) throw new Error('--base 不允许包含账号密码');
  url.hash = '';
  url.search = '';
  if (!url.pathname.endsWith('/')) url.pathname += '/';
  return url;
}

function bust(url) {
  const next = new URL(url.href);
  next.searchParams.set('smoke', String(Date.now()));
  return next;
}

async function fetchText(url) {
  return fetchResource(url, 'GET');
}

async function fetchResource(url, method) {
  const requestUrl = bust(url);
  let response;
  try {
    response = await fetch(requestUrl, {
      method,
      redirect: 'follow',
      cache: 'no-store',
      headers: { 'cache-control': 'no-cache' },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (err) {
    throw new Error(`请求失败 ${requestUrl.href}：${err.message || err}`);
  }
  const text = method === 'HEAD' ? '' : await response.text();
  if (!response.ok) throw new Error(`HTTP ${response.status} ${requestUrl.href}`);
  return { response, text, url: requestUrl };
}

function contentType(response) {
  return (response.headers.get('content-type') || '').toLowerCase();
}

function expectType(response, predicate, expectedUrl) {
  const type = contentType(response);
  if (!predicate(type)) {
    throw new Error(`${expectedUrl} content-type=${type || '（空）'}`);
  }
}

function main(base) {
  const checks = [];
  let homepage = null;

  checks.push({
    name: '首页 200 + text/html',
    async run() {
      homepage = await fetchText(base);
      expectType(homepage.response, type => type.startsWith('text/html'), homepage.url.href);
    },
  });

  checks.push({
    name: 'VERSION 与本地一致',
    async run() {
      const { text, url } = await fetchText(new URL('VERSION', base));
      const remote = text.trim();
      if (remote !== LOCAL_VERSION) throw new Error(`${url.href} 返回 ${remote}，本地 ${LOCAL_VERSION}`);
    },
  });

  checks.push({
    name: 'health.json 可读且版本一致',
    async run() {
      const { text, url } = await fetchText(new URL('health.json', base));
      let health;
      try {
        health = JSON.parse(text);
      } catch (_) {
        throw new Error(`${url.href} 不是合法 JSON`);
      }
      if (!health || typeof health !== 'object') throw new Error(`${url.href} 不是 JSON 对象`);
      if (health.version !== LOCAL_VERSION) {
        throw new Error(`${url.href} version=${health.version}，本地 ${LOCAL_VERSION}`);
      }
      if (health.service !== 'neon-static' || health.mode !== 'static') {
        throw new Error(`${url.href} service=${health.service} mode=${health.mode}`);
      }
    },
  });

  checks.push({
    name: 'SW 缓存版本一致',
    async run() {
      const { text, url } = await fetchText(new URL('sw.js', base));
      const match = text.match(/CACHE_VERSION\s*=\s*['"]neon-heart-v([^'"]+)['"]/);
      if (!match) throw new Error(`${url.href} 找不到 CACHE_VERSION`);
      if (match[1] !== LOCAL_VERSION) throw new Error(`${url.href} CACHE_VERSION=${match[1]}，本地 ${LOCAL_VERSION}`);
    },
  });

  checks.push({
    name: 'style.css 200 + text/css',
    async run() {
      const { response, url } = await fetchResource(new URL('style.css', base), 'HEAD');
      expectType(response, type => type.startsWith('text/css'), url.href);
    },
  });

  checks.push({
    name: '哈希 bundle 200 + JavaScript content-type',
    async run() {
      if (!homepage) homepage = await fetchText(base);
      const names = [...homepage.text.matchAll(/bundle\.([0-9a-f]{8})\.js/g)].map(match => match[1]);
      const unique = [...new Set(names)];
      if (unique.length !== 1) throw new Error(`首页找到 ${unique.length} 个哈希 bundle`);
      const name = `bundle.${unique[0]}.js`;
      const { response, url } = await fetchResource(new URL(name, base), 'HEAD');
      expectType(response, type => /^(application|text)\/(javascript|x-javascript)/.test(type), url.href);
    },
  });

  return checks.reduce(async (previous, check) => {
    const result = await previous;
    try {
      await check.run();
      result.passed += 1;
    } catch (err) {
      result.failures.push({ name: check.name, message: err.message || String(err) });
    }
    return result;
  }, Promise.resolve({ passed: 0, failures: [] })).then(result => {
    if (result.failures.length) {
      console.error(`SMOKE FAIL ${result.passed}/${checks.length} | base ${base.href} | version ${LOCAL_VERSION}`);
      for (const failure of result.failures) console.error(`  - ${failure.name}: ${failure.message}`);
      process.exit(1);
    }
    console.log(`SMOKE OK ${checks.length}/${checks.length} | base ${base.href} | version ${LOCAL_VERSION}`);
  });
}

try {
  const base = parseArgs(process.argv.slice(2));
  main(base).catch(err => fail(err.stack || err.message || String(err)));
} catch (err) {
  fail(err.message || String(err));
}
