#!/usr/bin/env node
/* ===== neon-entry Worker 部署器 / 线上契约体检（v0.9.137） =====
 * 背景：0.9.136 的单飞 + 1 秒缓存进了仓库，却因为本机没有 CLOUDFLARE_API_TOKEN 而没上线，
 *       线上 go.sbbz.tech 一直是 0.9.135 行为，而且没人会发现这种「代码在仓库、线上是旧版」的漂移。
 *
 * 这里把两件事做成一条命令：
 *   1) 部署：直接调 Cloudflare Workers Scripts 上传接口（multipart，不依赖 wrangler，
 *      也不会碰 route / DNS —— 路由是独立对象，刷新同名脚本不会改它）；
 *   2) 体检：读 /__gateway 与 /__status，核对「单飞 + 1 秒缓存」这版契约是否真的在线上生效。
 *
 * 用法：
 *   CLOUDFLARE_API_TOKEN=xxx node deploy/cloudflare/neon-entry/deploy.mjs --verify
 *   node deploy/cloudflare/neon-entry/deploy.mjs --dry-run          # 只打印将要发的请求，不联网
 *   node deploy/cloudflare/neon-entry/deploy.mjs --verify-only      # 只核对线上契约（不需要 token）
 *   node deploy/cloudflare/neon-entry/deploy.mjs --verify-only --warn-only   # 漂移只告警，退出码 0
 *
 * 退出码：0 成功/无漂移；1 部署失败或线上契约不符；2 参数/环境不对。
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SOURCE_FILE = path.join(HERE, 'worker.mjs');

/** Cloudflare 账号与脚本名（route go.sbbz.tech/* 就挂在这个账号的同名脚本上）。 */
export const DEFAULT_ACCOUNT_ID = 'e16771787e0f6f85e8976ba3befb0c1b';
export const SCRIPT_NAME = 'neon-entry';
export const COMPATIBILITY_DATE = '2026-12-11';
export const API_BASE = 'https://api.cloudflare.com/client/v4';
export const LIVE_BASE = 'https://go.sbbz.tech';
/** 这版线上契约的唯一硬标志：/__gateway.statusCacheMs。缺了就是旧版 Worker。 */
export const EXPECTED_STATUS_CACHE_MS = 2000;
/** 0.9.144 起的硬标志：探针结果进 Cache API，同机房跨实例共享；没有就是只做了进程内单飞。 */
export const EXPECTED_PROBE_CACHE_SCOPE = 'edge';

/** 组装 Cloudflare 要求的 multipart：metadata（JSON）+ 模块本体（application/javascript+module）。 */
export function buildForm(source) {
  const form = new FormData();
  const metadata = {
    main_module: 'worker.mjs',
    compatibility_date: COMPATIBILITY_DATE,
  };
  form.append('metadata', new Blob([JSON.stringify(metadata)], { type: 'application/json' }), 'metadata.json');
  form.append('worker.mjs', new Blob([source], { type: 'application/javascript+module' }), 'worker.mjs');
  return form;
}

/** 上传脚本。成功返回 { id, etag, bytes, sha256 }；失败抛带 Cloudflare code/message 的错误。 */
export async function upload({
  token,
  account = DEFAULT_ACCOUNT_ID,
  source,
  fetcher = fetch,
} = {}) {
  if (!token) throw new Error('缺少 CLOUDFLARE_API_TOKEN（环境变量没设，部署无法继续）');
  if (!source) throw new Error('Worker 源码为空，拒绝上传');

  const url = `${API_BASE}/accounts/${account}/workers/scripts/${SCRIPT_NAME}`;
  const body = buildForm(source);
  const res = await fetcher(url, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${token}` },
    body,
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch (_) {
    // 非 JSON（网关 502 HTML 之类）走下面的统一报错
  }
  if (!res.ok || !json || json.success !== true) {
    const errors = json && Array.isArray(json.errors) && json.errors.length
      ? json.errors.map((e) => `${e.code || '?'} ${e.message || ''}`.trim()).join('; ')
      : `HTTP ${res.status}`;
    throw new Error(`Cloudflare 上传失败：${errors}`);
  }
  const result = json.result || {};
  return {
    id: result.id || SCRIPT_NAME,
    etag: result.etag || '',
    bytes: Buffer.byteLength(source),
    sha256: crypto.createHash('sha256').update(source).digest('hex').slice(0, 12),
  };
}

/** 读线上 /__gateway 与 /__status，核对「单飞 + 1 秒缓存」契约是否生效。 */
export async function verifyLive({
  base = LIVE_BASE,
  fetcher = fetch,
  expectedStatusCacheMs = EXPECTED_STATUS_CACHE_MS,
  expectedProbeCacheScope = EXPECTED_PROBE_CACHE_SCOPE,
} = {}) {
  const gatewayRes = await fetcher(`${base}/__gateway`, {
    headers: { 'cache-control': 'no-cache' },
    redirect: 'manual',
  });
  const gatewayText = await gatewayRes.text();
  let gateway = null;
  try {
    gateway = JSON.parse(gatewayText);
  } catch (_) {
    throw new Error(`/__gateway 不是 JSON（HTTP ${gatewayRes.status}）：${gatewayText.slice(0, 80)}`);
  }
  if (!gatewayRes.ok) throw new Error(`/__gateway 返回 HTTP ${gatewayRes.status}`);
  if (typeof gateway.statusCacheMs !== 'number') {
    throw new Error('线上 /__gateway 没有 statusCacheMs —— Worker 是 0.9.135 或更旧，仓库改动尚未部署');
  }
  if (gateway.statusCacheMs !== expectedStatusCacheMs) {
    throw new Error(`/__gateway.statusCacheMs=${gateway.statusCacheMs}，期望 ${expectedStatusCacheMs}`);
  }
  if (gateway.probeCacheScope !== expectedProbeCacheScope) {
    throw new Error(`/__gateway.probeCacheScope=${gateway.probeCacheScope || '缺失'}，期望 ${expectedProbeCacheScope} —— 线上只有进程内单飞，跨实例共享缓存未部署`);
  }

  const statusRes = await fetcher(`${base}/__status`, {
    headers: { 'cache-control': 'no-cache' },
    redirect: 'manual',
  });
  const statusText = await statusRes.text();
  let status = null;
  try {
    status = JSON.parse(statusText);
  } catch (_) {
    throw new Error(`/__status 不是 JSON（HTTP ${statusRes.status}）：${statusText.slice(0, 80)}`);
  }
  if (![200, 503].includes(statusRes.status)) throw new Error(`/__status 返回意外状态 HTTP ${statusRes.status}`);
  if (typeof status.cached !== 'boolean') {
    throw new Error('/__status 没有 cached 字段 —— 线上仍是旧版探针逻辑（每次请求都打上游）');
  }
  if (status.cached !== false) {
    throw new Error(`/__status.cached=${status.cached}，期望首探为 false（疑似缓存没生效或命中别人的结果）`);
  }
  return {
    base,
    statusCacheMs: gateway.statusCacheMs,
    probeCacheScope: gateway.probeCacheScope,
    probeMs: status.probeMs,
    reason: status.reason,
    upstreamStatus: status.upstreamStatus,
    checkedAt: status.checkedAt,
  };
}

/* ---------- 命令行 ---------- */
function parseArgs(argv) {
  const flag = (name) => argv.includes(name);
  const value = (name, fallback = '') => {
    const hit = argv.find((a) => a.startsWith(`${name}=`));
    return hit ? hit.slice(name.length + 1) : fallback;
  };
  return {
    dryRun: flag('--dry-run'),
    verifyOnly: flag('--verify-only'),
    verify: flag('--verify'),
    warnOnly: flag('--warn-only'),
    json: flag('--json'),
    account: value('--account', DEFAULT_ACCOUNT_ID),
    base: value('--base', LIVE_BASE),
  };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const source = fs.existsSync(SOURCE_FILE) ? fs.readFileSync(SOURCE_FILE, 'utf8') : '';

  if (args.verifyOnly || args.dryRun) {
    if (args.dryRun) {
      const info = {
        endpoint: `${API_BASE}/accounts/${args.account}/workers/scripts/${SCRIPT_NAME}`,
        script: SCRIPT_NAME,
        compatibility_date: COMPATIBILITY_DATE,
        bytes: Buffer.byteLength(source),
        parts: ['metadata(application/json)', 'worker.mjs(application/javascript+module)'],
      };
      if (args.json) console.log(JSON.stringify(info, null, 2));
      else {
        console.log('[dry-run] 将要发送的请求：');
        for (const [k, v] of Object.entries(info)) console.log(`  ${k}: ${Array.isArray(v) ? v.join(', ') : v}`);
      }
    }
    if (!args.verifyOnly) return 0;
  }

  if (args.verifyOnly) {
    try {
      const summary = await verifyLive({ base: args.base });
      if (args.json) console.log(JSON.stringify(summary, null, 2));
      else {
        console.log('✓ 线上契约符合仓库版本：');
        console.log(`  statusCacheMs=${summary.statusCacheMs}  probeCacheScope=${summary.probeCacheScope}  probeMs=${summary.probeMs}  reason=${summary.reason}`);
      }
      return 0;
    } catch (err) {
      const msg = err && err.message ? err.message : String(err);
      if (args.warnOnly) {
        console.error(`::warning::线上契约不符：${msg}`);
        return 0;
      }
      console.error(`✗ 线上契约不符：${msg}`);
      return 1;
    }
  }

  const token = (process.env.CLOUDFLARE_API_TOKEN || '').trim();
  if (!token) {
    console.error('✗ 缺少 CLOUDFLARE_API_TOKEN。');
    console.error('  在仓库 Settings → Secrets 配好，或本机临时执行：');
    console.error('  CLOUDFLARE_API_TOKEN=*** node deploy/cloudflare/neon-entry/deploy.mjs --verify');
    return 2;
  }

  try {
    const result = await upload({ token, account: args.account, source });
    console.log(`✓ 已上传 ${result.id}  ${result.bytes} B  sha256:${result.sha256}`);
  } catch (err) {
    console.error(`✗ 部署失败：${err && err.message ? err.message : err}`);
    return 1;
  }

  if (!args.verify) return 0;

  // Cloudflare 边缘生效有几十秒延迟，最多重试 5 次、每次隔 2 秒
  let lastErr = null;
  for (let i = 0; i < 5; i += 1) {
    try {
      const summary = await verifyLive({ base: args.base });
      console.log(`✓ 线上契约已生效：statusCacheMs=${summary.statusCacheMs}  probeCacheScope=${summary.probeCacheScope}  reason=${summary.reason}`);
      return 0;
    } catch (err) {
      lastErr = err;
      await new Promise((r) => setTimeout(r, 2000));
    }
  }
  console.error(`✗ 部署后线上契约仍未生效：${lastErr && lastErr.message ? lastErr.message : lastErr}`);
  return 1;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  main()
    .then((code) => process.exit(code))
    .catch((err) => {
      console.error(`✗ 未捕获错误：${err && err.message ? err.message : err}`);
      process.exit(1);
    });
}
