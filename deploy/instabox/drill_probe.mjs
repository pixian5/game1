// 恢复演练用的最小客户端（沙箱端）：注册 → 写云存档 → 读回校验
// 由 tools/drill_restore.mjs 上传到 /data/home/drill 并调用。
// 用法：node drill_probe.mjs write|verify
// 状态写在同目录 .drill.json（仅演练实例使用，演练结束随目录一起删除）
import { readFileSync, writeFileSync } from 'node:fs';
const BASE = process.env.DRILL_BASE || 'http://127.0.0.1:8099';
const STATE = new URL('./.drill.json', import.meta.url).pathname;
const PASSWORD = 'abc12345';

async function call(path, { method = 'GET', body = null, cookie = '' } = {}) {
  const h = {};
  if (body != null) h['Content-Type'] = 'application/json';
  if (method !== 'GET') h['X-Requested-With'] = 'neon-account';
  if (cookie) h.Cookie = cookie;
  const res = await fetch(BASE + path, { method, headers: h, body: body == null ? undefined : JSON.stringify(body) });
  let data = null;
  try { data = await res.json(); } catch (_) {}
  const setCookie = res.headers.get('set-cookie') || '';
  return { status: res.status, data, cookie: setCookie.split(';')[0] };
}

const mode = process.argv[2] || 'write';
if (mode === 'write') {
  const username = 'drill_' + Math.random().toString(36).slice(2, 10);
  const marker = username + '-第3天';
  const reg = await call('/api/auth/register', { method: 'POST', body: { username, password: PASSWORD, nickname: '演练账号' } });
  if (reg.status !== 200 && reg.status !== 201) {
    console.log(JSON.stringify({ ok: false, step: 'register', status: reg.status, data: reg.data }));
    process.exit(2);
  }
  // 与真实客户端同构的存档：auto + slot1 两个槽，marker 写在 state 里
  const saves = {
    auto: { v: 3, slot: 'auto', state: { day: 3, marker }, time: new Date().toISOString() },
    slot1: { v: 3, slot: 'slot1', state: { day: 2, marker: marker + '-slot1' }, time: new Date().toISOString() },
  };
  const put = await call('/api/saves', { method: 'PUT', cookie: reg.cookie, body: { saves, baseRevision: 0, clientUpdatedAt: new Date().toISOString() } });
  if (put.status !== 200) {
    console.log(JSON.stringify({ ok: false, step: 'save', status: put.status, data: put.data }));
    process.exit(2);
  }
  const revision = put.data?.save?.revision;
  writeFileSync(STATE, JSON.stringify({ username, cookie: reg.cookie, marker, revision }));
  console.log(JSON.stringify({ ok: true, mode: 'write', username, revision, marker }));
} else {
  const st = JSON.parse(readFileSync(STATE, 'utf8'));
  const me = await call('/api/auth/me', { cookie: st.cookie });
  const got = await call('/api/saves', { cookie: st.cookie });
  const saves = got.data?.saves;
  const revision = got.data?.save?.revision;
  const marker = saves?.auto?.state?.marker;
  const slotMarker = saves?.slot1?.state?.marker;
  const ok = me.status === 200 && revision === st.revision && marker === st.marker && slotMarker === st.marker + '-slot1';
  console.log(JSON.stringify({ ok, mode: 'verify', meStatus: me.status, revision, expectedRevision: st.revision, marker, expectedMarker: st.marker, slotMarker }));
}
