/* ===== 第 15 天江屿两条链 + 独行线的浏览器冒烟（v0.9.28 起走公共 boot）=====
 * 用例：江屿 good / BAD / 独行 good，各 10 项 = 30 项（独行无选项，noChoice）。
 * 启动/收尾逻辑在 tools/lib/day15_smoke_core.mjs；用例在 tools/lib/day15_cases.mjs。
 * 用法：先起服务器（node test_server.js），再 node tools/day15_jiangyu_smoke.mjs
 */
import { runDay15Smoke } from './lib/day15_smoke_core.mjs';
import { JIANGYU_CASES } from './lib/day15_cases.mjs';

await runDay15Smoke({ cases: JIANGYU_CASES });
