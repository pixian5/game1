/* ===== 第 15 天陆辞两条链的浏览器冒烟（v0.9.28 起走公共 boot）=====
 * 用例：陆辞 good / BAD，各 10 项 = 20 项。
 * 启动/收尾逻辑在 tools/lib/day15_smoke_core.mjs；用例在 tools/lib/day15_cases.mjs。
 * 用法：先起服务器（node test_server.js），再 node tools/day15_luci_smoke.mjs
 */
import { runDay15Smoke } from './lib/day15_smoke_core.mjs';
import { LUCI_CASES } from './lib/day15_cases.mjs';

await runDay15Smoke({ cases: LUCI_CASES });
