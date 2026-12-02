/* ===== 第 15 天沈砚两条链的浏览器冒烟（v0.9.28 起走公共 boot）=====
 * 用例：沈砚 good / BAD，各 10 项 = 20 项。
 * 启动/收尾逻辑在 tools/lib/day15_smoke_core.mjs；用例在 tools/lib/day15_cases.mjs。
 * 用法：先起服务器（node test_server.js），再 node tools/day15_smoke.mjs
 *      容器里 headless-shell 缺失时：PW_EXECUTABLE_PATH=$HOME/.cache/ms-playwright/chromium-1243/chrome-linux64/chrome
 */
import { runDay15Smoke } from './lib/day15_smoke_core.mjs';
import { SHENYAN_CASES } from './lib/day15_cases.mjs';

await runDay15Smoke({ cases: SHENYAN_CASES });
