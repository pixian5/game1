#!/usr/bin/env node
/**
 * RELEASE RETRY 测试（不碰线上）
 *
 * 覆盖发布链 upload 重试的四个边界：
 * 1) 瞬时网络错误（fetch failed / UND_ERR_CONNECT_TIMEOUT）按次数重试后成功；
 * 2) 非瞬时错误（invalid API key）立即失败，不浪费重试；
 * 3) exitCode=3（上传失败且回滚失败）绝不重试；
 * 4) attempts=1 时不重试；
 * 5) 默认 5 次（0.9.141 起）；
 * 6) 退避指数增长并 30 秒封顶（5/10/20/30 秒）。
 *
 * 通过注入假 upload 函数执行同一份 uploadWithRetry 逻辑，不复制业务代码。
 * 运行：node tools/release-retry-test.mjs
 */
import assert from 'node:assert/strict';
import { uploadWithRetry, isRetryableReleaseError } from './release-chain.mjs';

function transientError(message = 'POST /v1/machines/m_test/exec failed: fetch failed') {
  return Object.assign(new Error(message), {
    cause: { code: 'UND_ERR_CONNECT_TIMEOUT', message: 'Connect Timeout Error' },
  });
}

function capture() {
  const logs = [];
  return { logs, log: (...args) => logs.push(args.join(' ')) };
}

async function run() {
  // 1) 前两次瞬时失败，第三次成功。
  {
    const { logs, log } = capture();
    let calls = 0;
    const result = await uploadWithRetry('https://example.invalid/', {
      attempts: 3,
      delayMs: 1,
      sleep: async () => {},
      log,
      uploadGo: async () => {
        calls += 1;
        if (calls < 3) throw transientError();
        return { backup: 'backup.tgz', stage: 'stage', remote: {} };
      },
    });
    assert.equal(calls, 3, `瞬时错误应调用 3 次，实际 ${calls}`);
    assert.equal(result.backup, 'backup.tgz');
    assert.ok(logs.some(line => line.includes('RELEASE RETRY | upload v')), '缺少重试设置行');
    assert.ok(logs.some(line => line.includes('attempt 3/3 success')), '缺少重试成功行');
    assert.ok(logs.some(line => line.includes('UND_ERR_CONNECT_TIMEOUT')), '错误日志缺少 cause');
    console.log('RELEASE RETRY TEST | transient | calls 3 | success y | cause-logged y');
  }

  // 2) 鉴权错误不可重试。
  {
    const { logs, log } = capture();
    let calls = 0;
    await assert.rejects(
      () => uploadWithRetry('https://example.invalid/', {
        attempts: 3,
        delayMs: 1,
        sleep: async () => {},
        log,
        uploadGo: async () => {
          calls += 1;
          throw new Error('invalid API key: no key has this secret');
        },
      }),
      /invalid API key/,
    );
    assert.equal(calls, 1, `鉴权错误应只调用 1 次，实际 ${calls}`);
    assert.ok(!logs.some(line => line.includes('next in')), '鉴权错误不应安排重试');
    console.log('RELEASE RETRY TEST | auth-error | calls 1 | retry n');
  }

  // 3) 回滚失败必须立即交人工，不允许再发一次。
  {
    const { log } = capture();
    let calls = 0;
    const fatal = Object.assign(transientError('上传失败且回滚失败：restore boom'), { exitCode: 3 });
    await assert.rejects(
      () => uploadWithRetry('https://example.invalid/', {
        attempts: 3,
        delayMs: 1,
        sleep: async () => {},
        log,
        uploadGo: async () => {
          calls += 1;
          throw fatal;
        },
      }),
      /上传失败且回滚失败/,
    );
    assert.equal(calls, 1, `exitCode=3 应只调用 1 次，实际 ${calls}`);
    console.log('RELEASE RETRY TEST | fatal-exit-3 | calls 1 | retry n');
  }

  // 4) attempts=1 不重试。
  {
    const { log } = capture();
    let calls = 0;
    await assert.rejects(
      () => uploadWithRetry('https://example.invalid/', {
        attempts: 1,
        delayMs: 1,
        sleep: async () => {},
        log,
        uploadGo: async () => {
          calls += 1;
          throw transientError();
        },
      }),
      /fetch failed/,
    );
    assert.equal(calls, 1, `attempts=1 应只调用 1 次，实际 ${calls}`);
    console.log('RELEASE RETRY TEST | attempts-1 | calls 1 | retry n');
  }

  // 5) 默认次数：0.9.141 起是 5 次（不传 attempts，delayMs=1 避免等 5 秒）。
  {
    const { log } = capture();
    let calls = 0;
    await assert.rejects(
      () => uploadWithRetry('https://example.invalid/', {
        delayMs: 1,
        sleep: async () => {},
        log,
        uploadGo: async () => {
          calls += 1;
          throw transientError();
        },
      }),
      /fetch failed/,
    );
    assert.equal(calls, 5, `默认应重试到 5 次，实际 ${calls}`);
    console.log('RELEASE RETRY TEST | default-attempts | calls 5 | retry y');
  }

  // 6) 退避：指数增长、30 秒封顶。
  {
    const { log } = capture();
    let calls = 0;
    const sleeps = [];
    await assert.rejects(
      () => uploadWithRetry('https://example.invalid/', {
        attempts: 5,
        delayMs: 5000,
        sleep: async (ms) => { sleeps.push(ms); },
        log,
        uploadGo: async () => {
          calls += 1;
          throw transientError();
        },
      }),
      /fetch failed/,
    );
    assert.equal(calls, 5, `应尝试 5 次，实际 ${calls}`);
    assert.deepEqual(sleeps, [5000, 10000, 20000, 30000], `退避序列应为 5/10/20/30 秒，实际 ${sleeps.join('/')}`);
    console.log('RELEASE RETRY TEST | backoff | waits 5/10/20/30 | cap 30s');
  }

  // 7) 分类函数本身的边界。
  assert.equal(isRetryableReleaseError(transientError()), true);
  assert.equal(isRetryableReleaseError(Object.assign(new Error('HTTP 503'), {})), true);
  assert.equal(isRetryableReleaseError(Object.assign(new Error('machine has an active suspend operation'), {})), true);
  assert.equal(isRetryableReleaseError(Object.assign(new Error('invalid API key'), {})), false);
  assert.equal(isRetryableReleaseError(Object.assign(transientError(), { exitCode: 3 })), false);
  console.log('RELEASE RETRY TEST | classifier | 502/503/suspend y | auth n | exit-3 n');

  console.log('RELEASE RETRY TEST | result pass | cases 7 | prod-touched n');
}

run().catch((error) => {
  console.error(`RELEASE RETRY TEST | result fail | ${error.message}`);
  process.exit(1);
});
