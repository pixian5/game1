/* global AbortSignal, performance, getComputedStyle */
// 0.9.57 公网静态资源探针：只读，不部署。
// 目的：把“页面慢”拆成 index / bundle / chunk / style 各自的 TTFB、总耗时与字节；
// 公网测量统一在 19:20 CST 之后运行。
import fs from 'node:fs';
import path from 'node:path';
import { getSiteOrigin } from './site-origin.mjs';

const BASE = (process.env.PUBLIC_BASE || getSiteOrigin()).replace(/\/$/, '');
const OUT = path.join(process.cwd(), 'qa-shots/perf-public-0957');
fs.mkdirSync(OUT, { recursive: true });
const targets = [
  '/api/health',
  '/index.html',
  '/bundle.js?v=0.9.57',
  '/chunks/life.js?v=0.9.57',
  '/chunks/social.js?v=0.9.57',
  '/chunks/gallery.js?v=0.9.57',
  '/chunks/growth.js?v=0.9.57',
  '/chunks/account.js?v=0.9.57',
  '/style.css?v=0.9.57',
  '/sw.js',
];

const rows = [];
for (const target of targets) {
  for (let run = 1; run <= 3; run++) {
    const url = BASE + target;
    const started = performance.now();
    try {
      const res = await fetch(url, { cache: 'no-store', headers: { 'cache-control': 'no-cache' } });
      const buf = Buffer.from(await res.arrayBuffer());
      rows.push({
        target, run, status: res.status, ms: Math.round(performance.now() - started),
        bytes: buf.length,
        cacheControl: res.headers.get('cache-control'),
        contentEncoding: res.headers.get('content-encoding'),
        contentType: res.headers.get('content-type'),
      });
    } catch (error) {
      rows.push({ target, run, status: 0, error: String(error).slice(0, 200) });
    }
  }
}
const summary = targets.map(target => {
  const ok = rows.filter(r => r.target === target && r.status === 200);
  const times = ok.map(r => r.ms).sort((a, b) => a - b);
  return {
    target,
    samples: rows.filter(r => r.target === target),
    ok: ok.length,
    medianMs: times.length ? times[Math.floor(times.length / 2)] : null,
    bytes: ok[0]?.bytes ?? null,
  };
});
const report = { base: BASE, createdAt: new Date().toISOString(), summary };
fs.writeFileSync(path.join(OUT, 'static-probe.json'), JSON.stringify(report, null, 2) + '\n');
for (const s of summary) console.log(`${s.target} ok=${s.ok}/3 median=${s.medianMs}ms bytes=${s.bytes} cache=${s.samples.find(x => x.status === 200)?.cacheControl || '-'}`);
console.log(`报告：${OUT}/static-probe.json`);
