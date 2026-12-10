// ===== tools/ci-auto-deploy.sh 自测（不连真实 Instabox、不跑发布链）=====
// 覆盖：冷却后恢复发布、同版本跳过、等满超时退出 1、拒绝降级、等待期间 main 前进则让位、
//       200 但正文不是版本号（错误页）当作不可达继续等。
import http from 'node:http';
import { spawn } from 'node:child_process';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
let failures = 0;
let checks = 0;

function ok(cond, label){
  checks++;
  if(cond) console.log(`✓ ${label}`);
  else { failures++; console.error(`✗ ${label}`); }
}

// 起一个假正式站：/VERSION 按队列依次返回，队列空了重复最后一项
function startMock(sequence, mainVersion){
  return new Promise(resolve => {
    let i = 0;
    const server = http.createServer((req, res) => {
      const url = new URL(req.url, 'http://127.0.0.1');
      if(url.pathname === '/main-version'){
        res.writeHead(200, {'content-type': 'text/plain'});
        res.end(mainVersion ?? '');
        return;
      }
      const item = sequence[Math.min(i, sequence.length - 1)];
      i++;
      res.writeHead(item.status, {'content-type': item.status === 200 ? 'text/plain' : 'application/json'});
      res.end(item.body);
    });
    server.listen(0, '127.0.0.1', () => resolve({server, port: server.address().port}));
  });
}

function runScript(env){
  return new Promise(resolve => {
    const child = spawn('bash', ['tools/ci-auto-deploy.sh'], {
      cwd: root,
      env: {...process.env, ...env},
    });
    let out = '';
    child.stdout.on('data', d => { out += d; });
    child.stderr.on('data', d => { out += d; });
    child.on('close', code => resolve({code, out}));
  });
}

const COOL = {status: 409, body: JSON.stringify({error: 'machine_cooldown'})};
const HTML = {status: 200, body: '<!doctype html><html>edge error</html>'};
const ver = v => ({status: 200, body: v});

async function scenario(name, {sequence, mainVersion, local, waitSeconds = 0, maxWaitSeconds = null}, expect){
  const {server, port} = await startMock(sequence, mainVersion);
  try{
    const {code, out} = await runScript({
      PROD_BASE: `http://127.0.0.1:${port}`,
      PROBE_INTERVAL_SECONDS: '0',
      WAIT_SECONDS: String(waitSeconds),
      MAX_WAIT_SECONDS: String(maxWaitSeconds == null ? waitSeconds : maxWaitSeconds),
      LOCAL_VERSION: local,
      MAIN_VERSION_URL: `http://127.0.0.1:${port}/main-version`,
      AUTO_DEPLOY_DRY_RUN: '1',
      INSTABOX_API_KEY: '',
    });
    ok(code === expect.code, `${name}：退出码 ${code}（期望 ${expect.code}）`);
    if(expect.match) ok(expect.match.test(out), `${name}：输出包含 ${expect.match}`);
    if(process.env.SHOW_OUT) console.log(out);
  } finally {
    server.close();
  }
}

// 1) 冷却两次后恢复，线上仍是同版本 → 跳过
await scenario('冷却恢复·同版本跳过', {
  sequence: [COOL, COOL, ver('0.9.114')], local: '0.9.114', waitSeconds: 30,
}, {code: 0, match: /AUTO DEPLOY SKIP \| 线上已经是 0\.9\.114/});

// 2) 冷却后恢复且线上落后 → 进入发布（dry run 只打印）
await scenario('冷却恢复·线上落后即发布', {
  sequence: [COOL, COOL, ver('0.9.114')], local: '0.9.115', waitSeconds: 30,
}, {code: 0, match: /AUTO DEPLOY DRY RUN \| 将要发布 0\.9\.114 → 0\.9\.115/});

// 3) 一直冷却、等满 → 报错退出 1（不再绿色跳过）
await scenario('一直冷却·等满超时退出 1', {
  sequence: [COOL], local: '0.9.115', waitSeconds: 2,
}, {code: 1, match: /AUTO DEPLOY WAIT TIMEOUT/});

// 4) 线上版本更高 → 拒绝降级
await scenario('拒绝降级', {
  sequence: [ver('0.9.116')], local: '0.9.115', waitSeconds: 5,
}, {code: 1, match: /高于本地 0\.9\.115，拒绝降级发布/});

// 5) 等待期间 main 已前进 → 本次让位
await scenario('main 前进则让位', {
  sequence: [ver('0.9.114')], mainVersion: '0.9.116', local: '0.9.115', waitSeconds: 5,
}, {code: 0, match: /远端 main 已是 0\.9\.116，本次 0\.9\.115 让位/});

// 6) 200 但正文是错误页 → 当作不可达，等满后退出 1
await scenario('错误页不算版本', {
  sequence: [HTML], local: '0.9.115', waitSeconds: 2,
}, {code: 1, match: /WAIT TIMEOUT/});

// 7) 409 带 retryAfterSeconds：首次窗口已到，但按提示延长后恢复 → 不应超时
const COOL_HINT = (sec) => ({status: 409, body: JSON.stringify({error: 'machine_cooldown', retryAfterSeconds: sec})});
await scenario('冷却提示延长窗口后恢复', {
  sequence: [COOL_HINT(3), ver('0.9.114')], local: '0.9.114', waitSeconds: 1, maxWaitSeconds: 30,
}, {code: 0, match: /冷却提示 3s，等待窗口延长/});

// 8) 冷却提示超过总上限 → 按上限等待并超时报错，不能把 job 拖死
await scenario('冷却提示超过上限', {
  sequence: [COOL_HINT(600)], local: '0.9.115', waitSeconds: 1, maxWaitSeconds: 3,
}, {code: 1, match: /超过总上限 3s/});

console.log(failures ? `\n${failures}/${checks} 条断言失败` : `\n${checks} 条断言全过`);
process.exit(failures ? 1 : 0);
