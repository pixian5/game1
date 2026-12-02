/* ===== v0.9.28：第 15 天冒烟合并跑（7 个场景，只起一次浏览器）=====
 * 沈砚 good/BAD + 陆辞 good/BAD + 江屿 good/BAD + 独行 good，共 70 项。
 * 与四份单独脚本共用 tools/lib/day15_smoke_core.mjs 与 day15_cases.mjs，
 * 断言逐条不变；区别只是不再为每条线各起一次 Chromium。
 * 用法：先起服务器（node test_server.js），再 node tools/day15_all_smoke.mjs
 */
import { runDay15Smoke } from './lib/day15_smoke_core.mjs';
import { ALL_DAY15_CASES } from './lib/day15_cases.mjs';

await runDay15Smoke({ cases: ALL_DAY15_CASES });
