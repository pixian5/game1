#!/usr/bin/env node
/**
 * GHOST FIX 负例测试（不碰线上）：
 * 1) tar 解包失败后，旧入口文件必须从 .rollback-old-<ts>/ 恢复到站点根；
 * 2) 解包后出现两个 bundle*.js 时，唯一入口检查必须失败，并同样恢复旧入口。
 *
 * 测试直接 import release-chain.mjs 的 rollbackRestoreCommand()，
 * 用临时目录 + 假 tar/systemctl 执行同一段 shell，不复制业务逻辑。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { rollbackRestoreCommand } from './release-chain.mjs';

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'ghost-fix-neg-'));
const OLD_INDEX = 'OLD_INDEX';
const OLD_SW = 'OLD_SW';
const OLD_CSS = 'OLD_CSS';
const OLD_HASH = 'OLD_HASH';

function write(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
}

function read(file) {
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '<missing>';
}

function makeCase(name, tarMode, fixtureFiles) {
  const base = path.join(ROOT, name);
  const site = path.join(base, 'site');
  const bin = path.join(base, 'bin');
  const fixture = path.join(base, 'fixture');
  const systemctlLog = path.join(base, 'systemctl.log');
  fs.mkdirSync(site, { recursive: true });
  fs.mkdirSync(bin, { recursive: true });
  fs.mkdirSync(fixture, { recursive: true });

  write(path.join(site, 'index.html'), OLD_INDEX);
  write(path.join(site, 'sw.js'), OLD_SW);
  write(path.join(site, 'style.css'), OLD_CSS);
  write(path.join(site, 'bundle.77c61e10.js'), OLD_HASH);

  for (const [rel, content] of Object.entries(fixtureFiles)) write(path.join(fixture, rel), content);

  write(path.join(bin, 'tar'), `#!/usr/bin/env bash
if [ "$1" = "-tzf" ]; then exit 0; fi
if [ "$1" = "xzf" ]; then
  if [ "$GHOST_TAR_MODE" = "fail" ]; then exit 1; fi
  cp -a "$GHOST_FIXTURE"/. .
  exit 0
fi
exit 0
`);
  fs.chmodSync(path.join(bin, 'tar'), 0o755);

  write(path.join(bin, 'systemctl'), `#!/usr/bin/env bash
echo "$*" >> "$GHOST_SYSTEMCTL_LOG"
exit 0
`);
  fs.chmodSync(path.join(bin, 'systemctl'), 0o755);

  return { base, site, bin, fixture, systemctlLog, tarMode };
}

function runCase(c) {
  const command = rollbackRestoreCommand('dummy.tgz', '', c.site);
  const result = spawnSync('bash', ['-c', command], {
    cwd: c.site,
    encoding: 'utf8',
    env: {
      ...process.env,
      PATH: `${c.bin}:${process.env.PATH || ''}`,
      GHOST_TAR_MODE: c.tarMode,
      GHOST_FIXTURE: c.fixture,
      GHOST_SYSTEMCTL_LOG: c.systemctlLog,
    },
  });
  return {
    status: result.status,
    stdout: result.stdout.trim(),
    stderr: result.stderr.trim(),
    index: read(path.join(c.site, 'index.html')),
    sw: read(path.join(c.site, 'sw.js')),
    css: read(path.join(c.site, 'style.css')),
    oldHash: read(path.join(c.site, 'bundle.77c61e10.js')),
    rootBundles: fs.readdirSync(c.site).filter((name) => /^bundle.*\.js$/.test(name)).sort(),
    systemctl: fs.existsSync(c.systemctlLog) ? fs.readFileSync(c.systemctlLog, 'utf8').trim() : '',
    stashDirs: fs.readdirSync(c.site).filter((name) => name.startsWith('.rollback-old-')),
  };
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

let failed = false;
try {
  // 负例 1：tar 解包失败，旧入口必须恢复，systemctl 不能调用
  const failCase = makeCase('tar-fail', 'fail', {});
  const fail = runCase(failCase);
  assert(fail.status !== 0, `tar-fail 应失败，实际 exit ${fail.status}`);
  assert(fail.index === OLD_INDEX && fail.sw === OLD_SW && fail.css === OLD_CSS, 'tar-fail 未恢复旧入口文件');
  assert(fail.oldHash === OLD_HASH, 'tar-fail 未恢复旧 hash');
  assert(fail.systemctl === '', 'tar-fail 不应调用 systemctl');
  console.log(`GHOST NEG TEST | tar-fail exit ${fail.status} | old-entries restored y | systemctl n`);

  // 负例 2：解包后同时有 bundle.js + bundle.extra.js，唯一入口检查必须拒绝并恢复旧入口
  const uniqueCase = makeCase('unique-fail', 'ok', {
    'bundle.js': 'NEW_BUNDLE',
    'bundle.extra.js': 'EXTRA_BUNDLE',
  });
  const unique = runCase(uniqueCase);
  assert(unique.status !== 0, `unique-fail 应失败，实际 exit ${unique.status}`);
  assert(unique.index === OLD_INDEX && unique.sw === OLD_SW && unique.css === OLD_CSS, 'unique-fail 未恢复旧入口文件');
  assert(unique.oldHash === OLD_HASH, 'unique-fail 未恢复旧 hash');
  assert(unique.systemctl === '', 'unique-fail 不应调用 systemctl');
  assert(unique.rootBundles.length > 1, `unique-fail 应检测到多个 bundle，实际 ${unique.rootBundles.join(',')}`);
  console.log(`GHOST NEG TEST | unique-fail exit ${unique.status} | old-entries restored y | systemctl n | bundles ${unique.rootBundles.join(',')}`);

  // 正例控制：只有 bundle.js 时应成功、调用 systemctl，旧 hash 留在 stash
  const okCase = makeCase('unique-ok', 'ok', { 'bundle.js': 'NEW_BUNDLE' });
  const ok = runCase(okCase);
  assert(ok.status === 0, `unique-ok 应成功，实际 exit ${ok.status}`);
  assert(ok.oldHash === '<missing>', 'unique-ok 旧 hash 不应留在站点根');
  assert(ok.rootBundles.length === 1 && ok.rootBundles[0] === 'bundle.js', `unique-ok 根目录只应有 bundle.js，实际 ${ok.rootBundles.join(',')}`);
  assert(ok.systemctl.includes('restart neon-heart.service'), 'unique-ok 应调用 systemctl restart');
  assert(ok.stashDirs.length === 1, 'unique-ok 应保留 .rollback-old-* 证据目录');
  const stashFiles = fs.readdirSync(path.join(okCase.site, ok.stashDirs[0]));
  assert(stashFiles.includes('bundle.77c61e10.js'), 'unique-ok 证据目录应保留旧 hash');
  console.log(`GHOST NEG TEST | unique-ok exit 0 | root ${ok.rootBundles.join(',')} | stash ${stashFiles.join(',')} | systemctl y`);

  // 正例 2：0.9.78+ 的 hashed bundle，index.html 引用同一文件名，应允许恢复。
  const hashedCase = makeCase('hashed-ok', 'ok', {
    'index.html': '<script src="bundle.abc12345.js?v=0.9.89"></script>',
    'bundle.abc12345.js': 'NEW_HASHED',
    VERSION: '0.9.89',
  });
  const hashed = runCase(hashedCase);
  assert(hashed.status === 0, `hashed-ok 应成功，实际 exit ${hashed.status}`);
  assert(hashed.index.includes('bundle.abc12345.js'), 'hashed-ok index 应引用新 hashed bundle');
  assert(hashed.oldHash === '<missing>', 'hashed-ok 旧 hash 不应留在站点根');
  assert(hashed.rootBundles.length === 1 && hashed.rootBundles[0] === 'bundle.abc12345.js', `hashed-ok 根目录只应有新 hashed bundle，实际 ${hashed.rootBundles.join(',')}`);
  assert(hashed.systemctl.includes('restart neon-heart.service'), 'hashed-ok 应调用 systemctl restart');
  const hashedStash = fs.readdirSync(path.join(hashedCase.site, hashed.stashDirs[0]));
  assert(hashedStash.includes('bundle.77c61e10.js'), 'hashed-ok 证据目录应保留旧 hash');
  console.log(`GHOST NEG TEST | hashed-ok exit 0 | root ${hashed.rootBundles.join(',')} | stash ${hashedStash.join(',')} | systemctl y`);

  // 负例 3：hashed bundle 与 index.html 引用不一致，必须拒绝并恢复旧入口。
  const mismatchCase = makeCase('hashed-mismatch', 'ok', {
    'index.html': '<script src="bundle.other.js"></script>',
    'bundle.abc12345.js': 'NEW_HASHED',
  });
  const mismatch = runCase(mismatchCase);
  assert(mismatch.status !== 0, `hashed-mismatch 应失败，实际 exit ${mismatch.status}`);
  assert(mismatch.index === OLD_INDEX, 'hashed-mismatch 应恢复旧 index.html');
  assert(mismatch.oldHash === OLD_HASH, 'hashed-mismatch 应恢复旧 hash');
  assert(mismatch.systemctl === '', 'hashed-mismatch 不应调用 systemctl');
  console.log(`GHOST NEG TEST | hashed-mismatch exit ${mismatch.status} | old-index restored y | systemctl n`);

  console.log('GHOST NEG TEST | result pass | prod-touched n');
} catch (error) {
  failed = true;
  console.error(`GHOST NEG TEST | result fail | ${error.message}`);
} finally {
  if (!failed) fs.rmSync(ROOT, { recursive: true, force: true });
  else console.error(`GHOST NEG TEST | temp kept ${ROOT}`);
}
if (failed) process.exit(1);
