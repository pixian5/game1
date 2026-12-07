#!/usr/bin/env node
/**
 * 上一版回滚预检（previous-online）。
 *
 * 目的：release:ready 不再只验 0.9.62 救命包，而是真的拿“发布前线上版本”的产物，
 * 在临时目录执行与线上相同的 rollbackRestoreCommand()，验证：
 *   - 包内 VERSION 等于目标版本；
 *   - 解包后只有一个 bundle 入口；
 *   - legacy bundle.js 或 index.html 引用的 bundle.<hash>.js 与入口一致；
 *   - 恢复后会调用 systemctl restart，且旧入口进入 .rollback-old-* 证据目录。
 *
 * 注意：这里用的是本地快照/回滚包，不是 Instabox 远程备份；远程备份由发布链在
 * uploadGo() 上传前创建，真正自动回滚也使用那份远程包。本工具只证明“上一版产物
 * 能被同一段恢复命令正确还原”，不冒充远程备份存在。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { rollbackRestoreCommand } from './release-chain.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OLD_INDEX = '<old-index>';
const OLD_SW = '<old-sw>';
const OLD_CSS = '<old-css>';
const OLD_HASH = '<old-hash>';

function write(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
}

function read(file) {
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
}

function run(command, args, options = {}) {
  return spawnSync(command, args, {
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
    ...options,
  });
}

function extractSource(source, dest) {
  const ext = path.extname(source).toLowerCase();
  if (ext === '.zip') {
    const result = run('unzip', ['-q', source, '-d', dest]);
    if (result.status !== 0) throw new Error(`unzip 失败：${result.stderr || result.stdout}`);
    return 'zip';
  }
  if (ext === '.gz' || ext === '.tgz') {
    const result = run('tar', ['-xzf', source, '-C', dest]);
    if (result.status !== 0) throw new Error(`tar 解包失败：${result.stderr || result.stdout}`);
    return 'tar';
  }
  throw new Error(`不支持的上一版产物格式：${path.basename(source)}`);
}

function listFiles(dir) {
  const out = [];
  const walk = (current) => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) walk(full);
      else out.push(path.relative(dir, full));
    }
  };
  walk(dir);
  return out;
}

function makeTarget(site) {
  write(path.join(site, 'index.html'), OLD_INDEX);
  write(path.join(site, 'sw.js'), OLD_SW);
  write(path.join(site, 'style.css'), OLD_CSS);
  write(path.join(site, 'bundle.77c61e10.js'), OLD_HASH);
}

/**
 * 校验一份上一版产物能否被真实恢复命令还原。
 *
 * @param {object} input
 * @param {string} input.version 目标版本，例如 0.9.89
 * @param {string} [input.snapshot] 本地快照 zip，默认 release/snapshot-<version>.zip
 * @param {string} [input.packagePath] 本地回滚包，默认 release/<version>/site.tar.gz
 * @param {boolean} [input.keepTemp] 失败时保留临时目录，便于排查
 * @returns {{ok:boolean,version:string,source:string,bytes:number,files:number,entry?:string,mode?:string,reason?:string,detail?:string}}
 */
export function verifyPreviousArtifact({ version, snapshot, packagePath, keepTemp = false }) {
  if (!/^\d+\.\d+\.\d+$/.test(String(version || ''))) {
    return { ok: false, version: String(version || ''), source: '', bytes: 0, files: 0, reason: `版本号不合法：${version}` };
  }

  const snapshotAbs = path.resolve(ROOT, snapshot || path.join('release', `snapshot-${version}.zip`));
  const packageAbs = path.resolve(ROOT, packagePath || path.join('release', version, 'site.tar.gz'));
  let source = '';
  if (fs.existsSync(snapshotAbs)) source = snapshotAbs;
  else if (fs.existsSync(packageAbs)) source = packageAbs;
  else {
    return {
      ok: false,
      version,
      source: '',
      bytes: 0,
      files: 0,
      reason: `找不到 v${version} 的上一版产物（${path.relative(ROOT, snapshotAbs)} 或 ${path.relative(ROOT, packageAbs)}）`,
    };
  }

  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'previous-rollback-'));
  const site = path.join(work, 'site');
  const target = path.join(work, 'target');
  const bin = path.join(work, 'bin');
  const systemctlLog = path.join(work, 'systemctl.log');
  fs.mkdirSync(site, { recursive: true });
  fs.mkdirSync(target, { recursive: true });
  fs.mkdirSync(bin, { recursive: true });

  try {
    const sourceType = extractSource(source, site);
    const gotVersion = read(path.join(site, 'VERSION')).trim();
    if (gotVersion !== version) {
      return {
        ok: false,
        version,
        source: path.relative(ROOT, source),
        bytes: fs.statSync(source).size,
        files: 0,
        reason: `包内 VERSION=${gotVersion || '<missing>'}，期望 ${version}`,
      };
    }

    const files = listFiles(site);
    if (!files.length) {
      return { ok: false, version, source: path.relative(ROOT, source), bytes: fs.statSync(source).size, files: 0, reason: '包内没有文件' };
    }

    // zip 快照先打成与线上备份同结构的 tar.gz；tar 包直接复用。
    let pkg = source;
    if (sourceType === 'zip') {
      pkg = path.join(work, 'previous.tgz');
      const tar = run('tar', ['czf', pkg, '-C', site, '.']);
      if (tar.status !== 0) throw new Error(`tar 打包失败：${tar.stderr || tar.stdout}`);
    }

    makeTarget(target);
    write(path.join(bin, 'systemctl'), `#!/usr/bin/env bash\necho "$*" >> "$PREV_SYSTEMCTL_LOG"\nexit 0\n`);
    fs.chmodSync(path.join(bin, 'systemctl'), 0o755);

    const command = rollbackRestoreCommand(pkg, '', target);
    const restore = run('bash', ['-c', command], {
      cwd: target,
      env: {
        ...process.env,
        PATH: `${bin}:${process.env.PATH || ''}`,
        PREV_SYSTEMCTL_LOG: systemctlLog,
      },
    });
    const log = `${restore.stdout || ''}\n${restore.stderr || ''}`.trim();
    if (restore.status !== 0) {
      return {
        ok: false,
        version,
        source: path.relative(ROOT, source),
        bytes: fs.statSync(source).size,
        files: files.length,
        reason: `恢复命令退出码 ${restore.status}`,
        detail: log.slice(-2000),
      };
    }

    const servedVersion = read(path.join(target, 'VERSION')).trim();
    if (servedVersion !== version) {
      return { ok: false, version, source: path.relative(ROOT, source), bytes: fs.statSync(source).size, files: files.length, reason: `恢复后 VERSION=${servedVersion || '<missing>'}` };
    }

    const bundles = fs.readdirSync(target).filter(name => /^bundle.*\.js$/.test(name)).sort();
    if (bundles.length !== 1) {
      return { ok: false, version, source: path.relative(ROOT, source), bytes: fs.statSync(source).size, files: files.length, reason: `恢复后入口不唯一：${bundles.join(',') || '<none>'}` };
    }
    const entry = bundles[0];
    if (entry !== 'bundle.js' && !read(path.join(target, 'index.html')).includes(entry)) {
      return { ok: false, version, source: path.relative(ROOT, source), bytes: fs.statSync(source).size, files: files.length, reason: `index.html 未引用入口 ${entry}` };
    }

    const systemctl = read(systemctlLog).trim();
    if (!systemctl.includes('restart neon-heart.service')) {
      return { ok: false, version, source: path.relative(ROOT, source), bytes: fs.statSync(source).size, files: files.length, reason: '恢复后未调用 systemctl restart' };
    }

    return {
      ok: true,
      version,
      source: path.relative(ROOT, source),
      bytes: fs.statSync(source).size,
      files: files.length,
      entry,
      mode: entry === 'bundle.js' ? 'legacy' : 'hashed',
      detail: log.slice(-2000),
    };
  } catch (err) {
    return {
      ok: false,
      version,
      source: path.relative(ROOT, source),
      bytes: fs.existsSync(source) ? fs.statSync(source).size : 0,
      files: 0,
      reason: err.message || String(err),
    };
  } finally {
    const failed = !fs.existsSync(path.join(target, 'VERSION'));
    if (!keepTemp && !failed) fs.rmSync(work, { recursive: true, force: true });
    else if (keepTemp) console.error(`PREVIOUS ROLLBACK TEMP | ${work}`);
  }
}

function makeFixture(root, name, version, indexHtml, bundleName, extra = {}) {
  const site = path.join(root, name);
  write(path.join(site, 'VERSION'), `${version}\n`);
  write(path.join(site, 'index.html'), indexHtml);
  write(path.join(site, bundleName), 'BUNDLE');
  write(path.join(site, 'sw.js'), 'SW');
  write(path.join(site, 'style.css'), 'CSS');
  for (const [rel, content] of Object.entries(extra)) write(path.join(site, rel), content);
  const zip = path.join(root, `${name}.zip`);
  const result = run('zip', ['-qr', zip, '.'], { cwd: site });
  if (result.status !== 0) throw new Error(`zip 失败：${result.stderr || result.stdout}`);
  return zip;
}

function selfTest() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'previous-rollback-selftest-'));
  let failed = false;
  try {
    const goodHashed = makeFixture(root, 'hashed-ok', '0.9.89', '<script src="bundle.abc12345.js?v=0.9.89"></script>', 'bundle.abc12345.js');
    const hashed = verifyPreviousArtifact({ version: '0.9.89', snapshot: goodHashed });
    if (!hashed.ok) throw new Error(`hashed-ok 应通过：${hashed.reason}\n${hashed.detail || ''}`);
    console.log(`PREVIOUS ROLLBACK TEST | hashed-ok | entry ${hashed.entry} | mode ${hashed.mode} | files ${hashed.files}`);

    const badHashed = makeFixture(root, 'hashed-bad', '0.9.89', '<script src="bundle.other.js"></script>', 'bundle.abc12345.js');
    const bad = verifyPreviousArtifact({ version: '0.9.89', snapshot: badHashed });
    if (bad.ok) throw new Error('hashed-bad 应失败，实际通过');
    if (!/entry invalid|index\.html 未引用/.test(`${bad.reason}\n${bad.detail || ''}`)) throw new Error(`hashed-bad 失败原因不符：${bad.reason}`);
    console.log(`PREVIOUS ROLLBACK TEST | hashed-bad fail | ${bad.reason}`);

    const goodLegacy = makeFixture(root, 'legacy-ok', '0.9.62', '<script src="bundle.js?v=0.9.62"></script>', 'bundle.js');
    const legacy = verifyPreviousArtifact({ version: '0.9.62', snapshot: goodLegacy });
    if (!legacy.ok) throw new Error(`legacy-ok 应通过：${legacy.reason}\n${legacy.detail || ''}`);
    console.log(`PREVIOUS ROLLBACK TEST | legacy-ok | entry ${legacy.entry} | mode ${legacy.mode} | files ${legacy.files}`);

    console.log('PREVIOUS ROLLBACK TEST | result pass | prod-touched n');
  } catch (err) {
    failed = true;
    console.error(`PREVIOUS ROLLBACK TEST | result fail | ${err.message}`);
    console.error(`PREVIOUS ROLLBACK TEST | temp ${root}`);
  } finally {
    if (!failed) fs.rmSync(root, { recursive: true, force: true });
  }
  if (failed) process.exit(1);
}

function main() {
  const argv = process.argv.slice(2);
  if (argv.includes('--self-test')) {
    selfTest();
    return;
  }

  let version = '';
  let snapshot = '';
  let packagePath = '';
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--version') version = argv[++i] || '';
    else if (arg.startsWith('--version=')) version = arg.slice('--version='.length);
    else if (arg === '--snapshot') snapshot = argv[++i] || '';
    else if (arg.startsWith('--snapshot=')) snapshot = arg.slice('--snapshot='.length);
    else if (arg === '--package') packagePath = argv[++i] || '';
    else if (arg.startsWith('--package=')) packagePath = arg.slice('--package='.length);
    else if (arg === '--help' || arg === '-h') {
      console.log('用法：node tools/previous-rollback-check.mjs --version 0.9.89 [--snapshot release/snapshot-0.9.89.zip] [--package release/0.9.89/site.tar.gz]');
      console.log('      node tools/previous-rollback-check.mjs --self-test');
      process.exit(0);
    } else {
      console.error(`未知参数：${arg}`);
      process.exit(2);
    }
  }

  if (!version) {
    console.error('缺少 --version');
    process.exit(2);
  }

  const result = verifyPreviousArtifact({ version, snapshot, packagePath });
  if (!result.ok) {
    console.error(`PREVIOUS ROLLBACK | fail | v${version} | ${result.reason}`);
    if (result.detail) console.error(result.detail);
    process.exit(1);
  }
  console.log(`PREVIOUS ROLLBACK OK | v${result.version} | source ${result.source} | files ${result.files} | bytes ${result.bytes} | entry ${result.entry} | mode ${result.mode} | prod-touched n`);
}

const IS_MAIN = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (IS_MAIN) main();
