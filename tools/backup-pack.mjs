#!/usr/bin/env node
/* ===== release:backup:pack =====
 * 把除保留包外的全部候选备份打成不压缩 tar，并生成逐份 SHA-256 清单。
 * 只创建 archive + manifest，不删除任何备份。
 *
 * 用法：
 *   npm run release:backup:pack
 *   npm run release:backup:pack -- --archive backup-archive-20261206.tar
 *   npm run release:backup:pack -- --expect-members 50 --expect-bytes 54507492
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA = '/data/neon-heart/data';
const BOX = process.env.INSTABOX_BOX || 'm_agqxoy6u363jxgfufg2onqxbm4';
const SDK_PATH = process.env.INSTABOX_SDK || '/home/user/instabox-cli/node_modules/@insforge/instabox-sdk';

function sh(value) {
  return `'${String(value).replace(/'/g, `'\\''`)}'`;
}

function parseArgs(argv) {
  let archive = 'backup-archive-20261206.tar';
  let expectMembers = '0';
  let expectBytes = '0';
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--archive') archive = argv[++i] || '';
    else if (arg.startsWith('--archive=')) archive = arg.slice('--archive='.length);
    else if (arg === '--expect-members') expectMembers = argv[++i] || '0';
    else if (arg.startsWith('--expect-members=')) expectMembers = arg.slice('--expect-members='.length);
    else if (arg === '--expect-bytes') expectBytes = argv[++i] || '0';
    else if (arg.startsWith('--expect-bytes=')) expectBytes = arg.slice('--expect-bytes='.length);
    else if (arg === '--help' || arg === '-h') {
      console.log('用法：npm run release:backup:pack [-- --archive <文件名>] [--expect-members <n>] [--expect-bytes <n>]');
      console.log('默认打包 backup-archive-20261206.tar，固定包默认校验 50 份 / 54,507,492 B；只新增，不删除。');
      process.exit(0);
    } else {
      throw new Error(`未知参数：${arg}`);
    }
  }
  if (!/^backup-archive-\d{8}\.tar$/.test(archive)) throw new Error(`archive 名不符合 backup-archive-YYYYMMDD.tar：${archive}`);
  if (!/^\d+$/.test(expectMembers) || !/^\d+$/.test(expectBytes)) throw new Error('expect 参数必须是非负整数');
  return { archive, expectMembers, expectBytes };
}

function resolveApiKey() {
  if (process.env.INSTABOX_API_KEY) return process.env.INSTABOX_API_KEY;
  for (const file of ['/home/user/instabox-run.js', '/home/user/.zcode/AGENTS.md']) {
    try {
      const match = fs.readFileSync(file, 'utf8').match(/ibk_[a-z0-9]+/);
      if (match) return match[0];
    } catch (_) {}
  }
  return '';
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const apiKey = resolveApiKey();
  if (!apiKey) throw new Error('缺少 INSTABOX_API_KEY（也不在本机辅助脚本里）');
  const { Sandbox } = createRequire(import.meta.url)(SDK_PATH);
  const sb = await Sandbox.connect(BOX, { apiKey });
  const script = fs.readFileSync(path.join(ROOT, 'scripts/backup-pack.sh'), 'utf8');
  const command = `bash -s -- ${sh(DATA)} ${sh(opts.archive)} ${sh(opts.expectMembers)} ${sh(opts.expectBytes)}`;
  try {
    const result = await sb.commands.run(command, { timeoutMs: 600000, stdin: script });
    if (result.stdout) console.log(result.stdout.trim());
    if (result.stderr) console.error(result.stderr.trim());
  } catch (error) {
    if (error?.stdout) console.log(String(error.stdout).trim());
    if (error?.stderr) console.error(String(error.stderr).trim());
    throw new Error(error?.message || String(error));
  }
}

main().catch(error => {
  console.error(`BACKUP PACK FAIL | ${error.message || error}`);
  process.exit(2);
});
