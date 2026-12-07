// release-chain 回滚 --force 预检测试（本地，不连线上）
// 目的：证明默认路径仍会探活 /api/health；--force 只跳过这一步，恢复后仍验 /VERSION。
// 不注入真实 SDK：connect/makeRemote/findBackup/rollbackGo 全部用假依赖。
import assert from 'node:assert/strict';
import { rollbackApply, rollbackGo } from './release-chain.mjs';

const TARGET = '0.9.91';
const BASE = 'https://example.test/';

function makeDeps({ force = false, health = '503', served = TARGET } = {}) {
  const calls = [];
  const remote = async command => {
    calls.push(command);
    if (command.includes('/api/health')) return { code: 0, output: health };
    return { code: 0, output: '' };
  };
  const deps = { calls, findBackupCalled: 0 };
  deps.options = {
    force,
    connectSandbox: async () => ({ fake: true }),
    makeRemote: () => remote,
    findRollbackBackup: async () => {
      deps.findBackupCalled += 1;
      return '/fake/site-backup-before-v0.9.92.tgz';
    },
    rollbackGo: async () => served,
  };
  return deps;
}

// 1) 默认：health=503 必须在探活阶段失败，不能碰备份/恢复。
const normal = makeDeps();
let errorMessage = '';
try {
  await rollbackApply(TARGET, BASE, normal.options);
} catch (error) {
  errorMessage = error.message || String(error);
}
assert.match(errorMessage, /回滚前探活不是 200/);
assert.equal(normal.calls.some(command => command.includes('/api/health')), true, '默认路径应探活');
assert.equal(normal.findBackupCalled, 0, '探活失败后不应找备份');

// 2) --force：health=503 也应跳过探活，直接找备份并恢复；恢复后 /VERSION 仍由 rollbackGo 验。
const forced = makeDeps({ force: true });
const served = await rollbackApply(TARGET, BASE, forced.options);
assert.equal(served, TARGET);
assert.equal(forced.calls.some(command => command.includes('/api/health')), false, '--force 不应探活');
assert.equal(forced.findBackupCalled, 1, '--force 仍应找备份');

// 3) --force 不能掩盖回滚后的版本错误：rollbackGo 返回错版本时仍要失败。
const wrong = makeDeps({ force: true, served: '0.9.90' });
let wrongMessage = '';
try {
  await rollbackApply(TARGET, BASE, wrong.options);
} catch (error) {
  wrongMessage = error.message || String(error);
}
assert.match(wrongMessage, /回滚后 \/VERSION=0.9\.90，期望 0\.9\.91/);

// 4) rollbackGo：--force 下恢复后健康超时只告警，仍以 /VERSION 判定成功；非 --force 仍失败。
function makeGoRemote(served = TARGET) {
  return async command => {
    if (command.includes('/VERSION')) return { code: 0, output: served };
    return { code: 0, output: '' };
  };
}
const forcedGo = await rollbackGo('/fake/backup.tgz', '', makeGoRemote(), BASE, {
  force: true,
  waitHealth: async () => { throw new Error('服务健康检查超时（测试注入）'); },
});
assert.equal(forcedGo, TARGET);

let goErrorMessage = '';
try {
  await rollbackGo('/fake/backup.tgz', '', makeGoRemote(), BASE, {
    force: false,
    waitHealth: async () => { throw new Error('服务健康检查超时（测试注入）'); },
  });
} catch (error) {
  goErrorMessage = error.message || String(error);
}
assert.match(goErrorMessage, /服务健康检查超时/);

console.log('RELEASE FORCE TEST | no-force blocked y | force skip-health y | force still-verify-version y | force health-warn y | result pass');
