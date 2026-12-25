/* 设置屏必须待在 account 路由 chunk 里（v0.9.286）
 *
 * 背景：首屏 core 压到 511,973B / 上限 512,000B（余量 27B），再加一行首屏代码就撞性能门。
 * 处置：把 `ui/22_settings.js`（设置屏，只在点开「设置」时才需要）从 core 挪进 account chunk，
 *       core 降到 506,992B（余量 5,008B），account chunk 42KB → 46KB。
 *
 * 这条守卫钉两件事：
 * ① 有人把设置屏挪回 core（或 core 里又出现设置屏的 DOM 字符串）→ 首屏体积/请求数回涨，直接红；
 * ② 设置屏既不在 core、也不在 account chunk（文件被漏在构建清单外）→ 玩家点开设置会是空屏，直接红。
 *
 * 为什么不在浏览器里测：开发态（`/index.html` 直接跑源码）根本没有 chunk，`__neonIsAppChunkReady`
 * 不存在；真有 chunk 的只有 dist 产物。所以这里核对构建产物，运行期「点开设置能用」由既有 60 支
 * 用例（设置页 200% 字号、双语文案、音量滑块等）覆盖。
 */
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist');
const fails = [];

if (!existsSync(DIST)) {
  console.error('✗ 设置屏 chunk 守卫：dist 不存在，请先 node tools/build_bundle.mjs');
  process.exit(1);
}

// 1) 找到 core bundle 与 account chunk
const coreFile = readdirSync(DIST).find(n => /^bundle\.[0-9a-f]{8}\.js$/.test(n));
const accountFile = path.join('chunks', 'account.js');
if (!coreFile) fails.push('dist 里找不到 core bundle（bundle.<sha8>.js）');
if (!existsSync(path.join(DIST, accountFile))) fails.push(`找不到 ${accountFile}`);

if (!fails.length) {
  const core = readFileSync(path.join(DIST, coreFile), 'utf8');
  const account = readFileSync(path.join(DIST, accountFile), 'utf8');

  // 2) 设置屏专属标记（DOM id + localStorage 键），二者在源码里都只出现在 ui/22_settings.js
  const marks = ['set-vol-master', 'neon_reduce_motion', '设置即时生效并自动保存'];
  for (const m of marks) {
    if (core.includes(m)) fails.push(`core bundle 里仍有设置屏标记「${m}」——它不该回到首屏`);
    if (!account.includes(m)) fails.push(`account chunk 里没有设置屏标记「${m}」——设置屏没被构建进去（点开会是空屏）`);
  }

  // 3) 体积口径：core 必须真的比未拆分时小，且仍在性能门上限内
  const coreBytes = readFileSync(path.join(DIST, coreFile)).length;
  const budget = JSON.parse(readFileSync(path.join(ROOT, 'perf-budgets.json'), 'utf8')).firstScreenCoreMaxBytes;
  if (coreBytes > budget) fails.push(`core ${coreBytes}B 超过性能门上限 ${budget}B`);
  if (coreBytes > 509000) fails.push(`core ${coreBytes}B 偏高：拆分后应在 507KB 量级（回归说明设置屏又回到 core 了）`);

  // 4) index.html 的 core 预加载里不该点名设置屏
  const html = readFileSync(path.join(DIST, 'index.html'), 'utf8');
  if (/rel="modulepreload"[^>]*chunks\/account/.test(html)) fails.push('index.html 把 account chunk 放进了 modulepreload，等于把懒加载又拉回首屏');

  if (!fails.length) {
    console.log(`✓ 设置屏 chunk 守卫通过（core ${coreBytes}B / 上限 ${budget}B，余量 ${budget - coreBytes}B；设置屏在 account chunk）`);
  }
}

if (fails.length) {
  console.error(`✗ 设置屏 chunk 守卫失败：${fails.join('；')}`);
  process.exit(1);
}
