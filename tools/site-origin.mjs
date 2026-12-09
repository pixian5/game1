#!/usr/bin/env node
/* ===== 站点地址读取（唯一来源：SITE_ORIGIN 环境变量 > 根目录 site.config.json） =====
 * 目的：让 tools/scripts 里的探针、监控、发布工具不再各自写死 8081 域名。
 * 用法（ESM）：
 *   import { getSiteOrigin } from './site-origin.mjs';
 *   const BASE = process.env.PUBLIC_BASE || getSiteOrigin();
 * 用法（shell / CLI）：
 *   BASE="$(node tools/site-origin.mjs)"      # 输出不带结尾斜杠的 origin
 * 规则：
 *   - SITE_ORIGIN 环境变量优先，便于临时指向预览/正式域名；
 *   - 未设置时读 site.config.json 的 origin；
 *   - 只返回 origin（协议+主机+端口），不带路径、查询、斜杠。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CONFIG_PATH = path.join(ROOT, 'site.config.json');

export function getSiteOrigin() {
  const fromEnv = String(process.env.SITE_ORIGIN || '').trim();
  if (fromEnv) return normalize(fromEnv, 'SITE_ORIGIN');
  let config;
  try {
    config = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
  } catch (err) {
    throw new Error(`读取 site.config.json 失败：${err.message}`);
  }
  const origin = config && typeof config.origin === 'string' ? config.origin.trim() : '';
  if (!origin) throw new Error('site.config.json 缺少 origin 字段');
  return normalize(origin, 'site.config.json');
}

function normalize(raw, label) {
  let url;
  try {
    url = new URL(String(raw));
  } catch (_) {
    throw new Error(`${label} 不是合法 URL：${raw}`);
  }
  if (!/^https?:$/.test(url.protocol)) throw new Error(`${label} 只支持 http/https：${raw}`);
  return url.origin;
}

// CLI 模式：node tools/site-origin.mjs
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.stdout.write(`${getSiteOrigin()}\n`);
}
