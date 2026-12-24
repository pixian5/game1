/* 回滚脚本「不加 --go 不许写线上」的守卫（v0.9.282）
 *
 * 真实事故：2026-12-25 想用 `scripts/rollback-online.sh --target 0.9.280` 做「只打印」的回滚检查，
 * 结果脚本预览分支根本不看 --go，直接推 gh-pages，把当时**唯一可用的线上地址**（预览站）降级成 0.9.280。
 * 这条守卫钉住：不带 --go 时必须只打印计划、绝不出现任何推送动作。
 */
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const target = '0.9.280';
const started = Date.now();
const r = spawnSync('bash', [path.join(ROOT, 'scripts/rollback-online.sh'), '--target', target], {
  cwd: ROOT, encoding: 'utf8', timeout: 60000,
  env: { ...process.env, NO_PROXY: '127.0.0.1' },
});
const out = `${r.stdout || ''}${r.stderr || ''}`;
const cost = ((Date.now() - started) / 1000).toFixed(1);
const fails = [];
if (r.status !== 0) fails.push(`退出码 ${r.status}（应为 0）`);
if (!/touches-online n/.test(out)) fails.push('没有打出「touches-online n」');
if (/ROLLBACK PUSH|ROLLBACK DEPLOY/.test(out)) fails.push('不带 --go 却出现了推送/部署动作');
if (!new RegExp(target.replace(/\./g, '\\.')).test(out)) fails.push(`没回显目标版本 ${target}`);
if (cost > 30) fails.push(`耗时 ${cost}s 过长，可能真的去构建/推送了`);

if (fails.length) {
  console.error(`✗ 回滚 dry 守卫失败：${fails.join('；')}`);
  console.error('---- 实际输出 ----');
  console.error(out.trim());
  process.exit(1);
}
console.log(`✓ 回滚 dry 守卫通过（${cost}s，只打印计划，无任何推送）`);
