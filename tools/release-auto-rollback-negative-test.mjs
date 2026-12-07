#!/usr/bin/env node
/**
 * RELEASE AUTO-ROLLBACK 负例测试（不碰线上）
 *
 * 覆盖发布链 uploadGo 的真实 catch 分支：
 * 1) 切换/重启失败 → 必须自动调用 rollbackGo 恢复上一版，不能直接退出；
 * 2) 切换失败且回滚也失败 → 必须 exitCode=3，交给人工介入；
 * 3) 正例控制：切换成功时不能误触发回滚。
 *
 * 测试通过注入假 sandbox / distInfo 执行同一份 uploadGo 逻辑，不复制业务代码。
 * 运行：node tools/release-auto-rollback-negative-test.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { uploadGo } from './release-chain.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TARGET = fs.readFileSync(path.join(ROOT, 'VERSION'), 'utf8').trim();
const PREVIOUS = process.env.PREVIOUS_VERSION || '0.9.89';
const BASE = 'https://example.invalid/';

function sha256(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

function ok(stdout = '') {
  return { exitCode: 0, stdout, stderr: '' };
}

function fail(stdout = '') {
  return { exitCode: 1, stdout, stderr: stdout };
}

function read(file) {
  return fs.readFileSync(file, 'utf8');
}

function write(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
}

function makeFixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'release-auto-rollback-'));
  const files = [];
  for (const [rel, content] of Object.entries({
    VERSION: TARGET,
    'index.html': '<!doctype html><title>fixture</title>',
  })) {
    const file = path.join(dir, rel);
    write(file, content);
    files.push({ rel, file });
  }

  const serverFile = path.join(ROOT, 'server/index.mjs');
  const expected = new Map(files.map((file) => [file.rel, sha256(fs.readFileSync(file.file))]));
  expected.set('server/index.mjs', sha256(fs.readFileSync(serverFile)));
  const hashes = [...expected].map(([rel, hash]) => `${hash}  ${rel}`).join('\n');
  return { dir, files, hashes };
}

function makeFakeSandbox({ switchExit, rollbackExit, served, hashes, backup }) {
  const stats = {
    switchCalls: 0,
    restoreCalls: 0,
    versionCalls: 0,
    healthCalls: 0,
  };
  const sb = {
    files: { write: async () => {} },
    commands: {
      run: async (command) => {
        if (command.includes('/api/health')) {
          stats.healthCalls += 1;
          return ok('200 {"ok":true}');
        }
        if (command.includes('tar czf')) {
          return ok(`backup=${backup} bytes=123`);
        }
        // 回滚命令里同时包含 tar -tzf 和 mkdir -p，必须先识别回滚。
        if (command.includes('tar -tzf')) {
          stats.restoreCalls += 1;
          return rollbackExit
            ? fail('restore boom')
            : ok('ROLLBACK STASH | .rollback-old-test | moved 4\nROLLBACK ENTRY | bundle.js unique y');
        }
        if (command.includes('mkdir -p')) return ok();
        if (command.includes('sha256sum')) return ok(hashes);
        if (command.includes('cp -a')) {
          stats.switchCalls += 1;
          return switchExit ? fail('switch boom') : ok();
        }
        if (command.includes('/VERSION?ts=')) {
          stats.versionCalls += 1;
          return ok(served);
        }
        if (command.includes('rm -rf')) return ok();
        return ok();
      },
    },
  };
  return { sb, stats };
}

async function capture(fn) {
  const logs = [];
  const oldLog = console.log;
  const oldError = console.error;
  console.log = (...args) => logs.push(args.join(' '));
  console.error = (...args) => logs.push(args.join(' '));
  try {
    return { value: await fn(), logs };
  } catch (error) {
    return { error, logs };
  } finally {
    console.log = oldLog;
    console.error = oldError;
  }
}

async function runCase({ switchExit, rollbackExit, served }) {
  const fixture = makeFixture();
  const backup = `/data/neon-heart/data/site-backup-before-v${TARGET}-20261207-test.tgz`;
  const fake = makeFakeSandbox({
    switchExit,
    rollbackExit,
    served,
    hashes: fixture.hashes,
    backup,
  });
  const result = await capture(() => uploadGo(BASE, {
    distInfo: () => ({ files: fixture.files }),
    connectSandbox: async () => fake.sb,
  }));
  fs.rmSync(fixture.dir, { recursive: true, force: true });
  return { ...result, stats: fake.stats, backup };
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function main() {
  // 负例 1：切换失败，必须自动回滚到上一版。
  const switchFail = await runCase({ switchExit: 1, rollbackExit: 0, served: PREVIOUS });
  if (process.env.DEBUG_NEG) {
    console.error(`DEBUG switch stats=${JSON.stringify(switchFail.stats)} error=${switchFail.error && switchFail.error.message}`);
    console.error(switchFail.logs.join('\n'));
  }
  assert(switchFail.error, 'switch-fail 应抛出原始上传错误');
  assert(switchFail.error.exitCode !== 3, `switch-fail 不应按回滚失败退出，实际 exitCode=${switchFail.error.exitCode}`);
  assert(switchFail.stats.switchCalls === 1, `switch-fail 切换应只调用 1 次，实际 ${switchFail.stats.switchCalls}`);
  assert(switchFail.stats.restoreCalls === 1, `switch-fail 应自动回滚 1 次，实际 ${switchFail.stats.restoreCalls}`);
  assert(switchFail.stats.versionCalls === 1, `switch-fail 回滚后应核对一次 /VERSION，实际 ${switchFail.stats.versionCalls}`);
  assert(
    switchFail.logs.some((line) => line.includes(`ROLLBACK OK | served ${PREVIOUS}`)),
    `switch-fail 缺少回滚成功证据：${switchFail.logs.join(' | ')}`,
  );
  assert(
    switchFail.logs.some((line) => line.includes('上传阶段失败，自动回滚已切换的线上文件')),
    'switch-fail 缺少自动回滚提示',
  );
  console.log(`RELEASE AUTO-ROLLBACK NEG TEST | switch-fail | auto-rollback y | served ${PREVIOUS} | fatal n | prod-touched n`);

  // 负例 2：切换失败且回滚失败，必须以 exitCode=3 退出并保留人工介入信号。
  const rollbackFail = await runCase({ switchExit: 1, rollbackExit: 1, served: PREVIOUS });
  assert(rollbackFail.error, 'rollback-fail 应抛出错误');
  assert(rollbackFail.error.exitCode === 3, `rollback-fail 应 exitCode=3，实际 ${rollbackFail.error.exitCode}`);
  assert(rollbackFail.stats.restoreCalls === 1, `rollback-fail 应尝试回滚 1 次，实际 ${rollbackFail.stats.restoreCalls}`);
  assert(
    rollbackFail.error.message.includes('上传失败且回滚失败'),
    `rollback-fail 错误文案不对：${rollbackFail.error.message}`,
  );
  console.log('RELEASE AUTO-ROLLBACK NEG TEST | switch-fail + rollback-fail | fatal exit 3 | prod-touched n');

  // 正例控制：切换成功时不能误触发回滚。
  const uploadOk = await runCase({ switchExit: 0, rollbackExit: 0, served: TARGET });
  assert(!uploadOk.error, `upload-success 不应抛错：${uploadOk.error && uploadOk.error.message}`);
  assert(uploadOk.stats.switchCalls === 1, `upload-success 切换应只调用 1 次，实际 ${uploadOk.stats.switchCalls}`);
  assert(uploadOk.stats.restoreCalls === 0, `upload-success 不应回滚，实际 ${uploadOk.stats.restoreCalls}`);
  assert(uploadOk.stats.versionCalls === 1, `upload-success 应核对一次 /VERSION，实际 ${uploadOk.stats.versionCalls}`);
  console.log(`RELEASE AUTO-ROLLBACK NEG TEST | upload-success | rollback n | version ${TARGET} | prod-touched n`);

  console.log('RELEASE AUTO-ROLLBACK NEG TEST | result pass | prod-touched n');
}

main().catch((error) => {
  console.error(`RELEASE AUTO-ROLLBACK NEG TEST | result fail | ${error.message}`);
  process.exit(1);
});
