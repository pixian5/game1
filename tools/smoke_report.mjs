/* ===== v0.9.29：冒烟分组汇总（day14 / day15）=====
 * 分别跑 day14_smoke（61 项）与 day15_all_smoke（72 项），每组只打印一行汇总；
 * 只有失败的那一组才展开完整输出，避免 130 多行把真正的失败淹掉。
 * 断言数量不变：day14 必须 61、day15 必须 72；数字对不上也算该组失败。
 * 用法：先起服务器（node test_server.js），再 node tools/smoke_report.mjs
 */
import { spawnSync } from 'node:child_process';

const GROUPS = [
  { id: 'day14', script: 'tools/day14_smoke.mjs', expected: 61 },
  { id: 'day15', script: 'tools/day15_all_smoke.mjs', expected: 72 },
];

let failedGroups = 0;
for(const g of GROUPS){
  const r = spawnSync(process.execPath, [g.script], { encoding: 'utf8', env: process.env });
  const out = `${r.stdout || ''}${r.stderr || ''}`;
  const m = out.match(/(\d+) 项通过 \/ (\d+) 项失败/);
  const passed = m ? Number(m[1]) : 0;
  const failed = m ? Number(m[2]) : (r.status === 0 ? 0 : 1);
  const ok = r.status === 0 && failed === 0 && passed === g.expected;
  console.log(`[${g.id}] ${ok ? '✓' : '✗'} ${passed} 项通过 / ${failed} 项失败（期望 ${g.expected} 项）`);
  if(!ok){
    failedGroups++;
    console.log(`--- ${g.id} 详情 ---`);
    console.log(out.trim());
  }
}
console.log(`\n分组结果：${GROUPS.length - failedGroups} / ${GROUPS.length} 组通过`);
process.exit(failedGroups ? 1 : 0);
