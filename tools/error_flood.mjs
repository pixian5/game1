#!/usr/bin/env node
/* ===== 霓虹心事 · 错误上报压测（v0.9.20，配合全站兜底限流）=====
 * 目的：验证 NH_ERROR_GLOBAL_LIMIT（全站每分钟上限）在并发下真的守得住，
 *       并且确认「被拒绝的请求不会把 errorHits 撑爆、不会把日志写爆」。
 *
 * 做法：起一个**独立实例**（临时端口 + 临时数据目录，绝不碰线上或 data/），
 *       用 N 个各不相同的 X-Forwarded-For（模拟伪造首段换 IP 的洪水）
 *       发 N 条摘要各不相同的上报（绕开 60 秒去重），然后数 errors.log 的行数。
 *
 * 判定：
 *   - 全部请求都返回 204（端点对超限也是静默 204，这是刻意设计，不能让刷子看出被限）
 *   - 落盘行数 = min(N, 全站上限)
 *   - 打印 p50 / p95 / 最大延迟与吞吐，供和上一轮对比
 *
 * 用法：node tools/error_flood.mjs [--n 3000] [--concurrency 50] [--global 300]
 * 退出码：0 通过 / 1 不通过
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

function arg(name, dflt){
  const i = process.argv.indexOf('--' + name);
  if(i < 0) return dflt;
  const v = Number(process.argv[i + 1]);
  return Number.isFinite(v) ? v : dflt;
}

const N = Math.max(1, arg('n', 3000));
const CONC = Math.max(1, arg('concurrency', 50));
const GLOBAL_LIMIT = Math.max(0, arg('global', 300));

function freePort(){
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const p = srv.address().port;
      srv.close(() => resolve(p));
    });
  });
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function main(){
  const port = await freePort();
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nh-flood-'));
  const base = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ['--no-warnings', 'server/index.mjs'], {
    cwd: ROOT,
    env: {
      ...process.env,
      NH_PORT: String(port),
      NH_DB: path.join(tmp, 'game.db'),
      NH_HOST: '127.0.0.1',
      NH_ERRORS_TOKEN: '',
      NH_ERROR_GLOBAL_LIMIT: String(GLOBAL_LIMIT),
      // 压测要数「限流后的落盘行数」，不能被 1MB 轮转引导误判，这里放大到 64MB
      NH_ERROR_LOG_MAX: String(64 * 1024 * 1024),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let up = false;
  for(let i = 0; i < 100; i++){
    try { const r = await fetch(base + '/api/health'); if(r.status === 200){ up = true; break; } } catch(_){}
    await sleep(100);
  }
  if(!up){
    child.kill('SIGTERM');
    throw new Error('被测实例没起来');
  }
  console.log(`[压测] 实例 ${base}  N=${N}  并发=${CONC}  全站上限=${GLOBAL_LIMIT}/分钟`);

  const lat = [];
  const codes = new Map();
  let next = 0;

  const t0 = Date.now();
  async function worker(){
    while(true){
      const i = next++;
      if(i >= N) return;
      const started = Date.now();
      let status = 0;
      try {
        const r = await fetch(`${base}/api/collect-error?e=${encodeURIComponent('flood-' + i)}&v=v0.9.20&d=${encodeURIComponent('390x844@3,zh-CN,1')}`, {
          method: 'POST',
          // 每条换一个「IP」，模拟伪造 X-Forwarded-For 首段
          headers: { 'X-Forwarded-For': `10.${(i >> 16) & 255}.${(i >> 8) & 255}.${i & 255}` },
        });
        status = r.status;
        await r.arrayBuffer();          // 必须读完响应体，否则连接不释放
      } catch(e){
        status = -1;
      }
      lat.push(Date.now() - started);
      codes.set(status, (codes.get(status) || 0) + 1);
    }
  }
  await Promise.all(Array.from({ length: CONC }, worker));
  const elapsed = Date.now() - t0;

  const logPath = path.join(tmp, 'errors.log');
  const text = fs.existsSync(logPath) ? fs.readFileSync(logPath, 'utf8') : '';
  const lines = text.split('\n').filter(l => l.includes('e=flood-'));

  lat.sort((a, b) => a - b);
  const pct = p => lat.length ? lat[Math.min(lat.length - 1, Math.floor(lat.length * p))] : 0;
  const expect = GLOBAL_LIMIT > 0 ? Math.min(N, GLOBAL_LIMIT) : N;

  console.log(`[压测] 耗时 ${elapsed}ms  吞吐 ${(N / (elapsed / 1000)).toFixed(0)} req/s`);
  console.log(`[压测] 延迟 p50=${pct(0.5)}ms p95=${pct(0.95)}ms max=${lat[lat.length - 1]}ms`);
  console.log(`[压测] 状态码 ${[...codes.entries()].map(([k, v]) => k + ':' + v).join(' ')}`);
  console.log(`[压测] 落盘 ${lines.length} 行，期望 ${expect} 行`);
  console.log(`[压测] 日志体积 ${(text.length / 1024).toFixed(1)}KB`);

  const fails = [];
  if([...codes.keys()].some(k => k !== 204)) fails.push('有请求没返回 204：' + [...codes.entries()].map(([k, v]) => k + ':' + v).join(' '));
  if(lines.length !== expect) fails.push(`落盘行数 ${lines.length} ≠ 期望 ${expect}`);
  if(GLOBAL_LIMIT > 0 && lines.length >= N && N > GLOBAL_LIMIT) fails.push('全站上限没起作用');

  child.kill('SIGTERM');
  await sleep(200);
  fs.rmSync(tmp, { recursive: true, force: true });

  if(fails.length){
    console.error('[压测] ✗ 不通过');
    fails.forEach(f => console.error('  - ' + f));
    process.exit(1);
  }
  if(GLOBAL_LIMIT > 0) console.log('[压测] ✓ 通过：全站上限守住了，超限请求静默丢弃且不写盘');
  else console.log('[压测] ✓ 通过：全站兜底已关闭（对照组），N 条全部落盘——这正是加固前的行为');
}

main().catch(e => { console.error('[压测] 异常：', e); process.exit(1); });
