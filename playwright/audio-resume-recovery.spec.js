// v0.9.269 判据：音频"一次偶发就永久静音"回归护栏
//
// 背景（真机可见）：
//   iOS 切后台会把 AudioContext 挂起，回到前台首次 `resume()` 可能因为"没有用户手势"被系统拒绝。
//   0.9.244 把**任意一次** resume 拒绝记成永久损坏（audioBroken），此后 ensure() 永远返回 null——
//   玩家切出去回个微信，回来游戏就再也没声音，设置里开关还都是开的，只能刷新页面。
//
// 本文件用 mock AudioContext 在本机复现两条路径（不依赖真实声卡）：
//   1) resume 一直被拒 → 不能永久静音，下一次播放必须再次尝试 resume；
//   2) 结构性失败（AudioContext 构造抛错）→ 允许暂时静音，但页面重新可见时必须给一次重试机会，
//      之后能正常出声。
//
// 断言口径：只看 mock 计数器与"是否重新构造"，不判断实际波形（CI 无声卡）。

const { test, expect } = require('@playwright/test');

// 注入 mock：resume() 永远 reject，并统计调用次数；构造次数也统计，供路径 2 使用。
// 说明：`window.__audioMock.failCtorTimes` 控制前 N 次构造抛错，模拟"设备起不来"。
function mockScript(){
  const param = () => ({
    value: 0,
    setValueAtTime(){}, linearRampToValueAtTime(){}, exponentialRampToValueAtTime(){},
    setTargetAtTime(){}, cancelScheduledValues(){},
  });
  const node = () => {
    const n = {
      gain: param(), frequency: param(), detune: param(), Q: param(), playbackRate: param(),
      type: 'sine', buffer: null, loop: false, onended: null,
      connect(t){ return t || n; },
      disconnect(){}, start(){}, stop(){},
    };
    return n;
  };
  const stats = { resumeCalls: 0, ctorCalls: 0, failCtorTimes: 0 };
  window.__audioMock = stats;

  class MockAudioContext {
    constructor(){
      stats.ctorCalls += 1;
      if(stats.failCtorTimes > 0){
        stats.failCtorTimes -= 1;
        throw new Error('NotSupportedError: mock audio device unavailable');
      }
      this.state = 'suspended';
      this.currentTime = 0;
      this.sampleRate = 44100;
      this.destination = node();
    }
    createGain(){ return node(); }
    createOscillator(){ return node(); }
    createBufferSource(){ return node(); }
    createBiquadFilter(){ return node(); }
    createDynamicsCompressor(){ return node(); }
    createBuffer(ch, len){ return { getChannelData(){ return new Float32Array(len || 1); } }; }
    resume(){
      stats.resumeCalls += 1;
      // 永远拒绝：模拟 iOS 后台挂起后"无手势 resume"持续失败
      return Promise.reject(new Error('NotAllowedError: resume blocked'));
    }
    suspend(){ this.state = 'suspended'; return Promise.resolve(); }
    close(){ return Promise.resolve(); }
  }

  window.AudioContext = MockAudioContext;
  window.webkitAudioContext = MockAudioContext;

  // visibilityState 可写，便于测试里切换 hidden/visible
  window.__visState = 'visible';
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    get(){ return window.__visState || 'visible'; },
  });
  Object.defineProperty(document, 'hidden', {
    configurable: true,
    get(){ return (window.__visState || 'visible') !== 'visible'; },
  });
}

// 让页面跑到可以出声的状态：点一下解锁（pointerdown once），再开 BGM
async function unlockAndEnableBgm(page){
  await page.mouse.click(210, 400);
  await page.waitForTimeout(120);
  await page.evaluate(() => window.AudioSys.setBgm(true));
  await page.waitForTimeout(150);
}

test.describe('音频切后台恢复', () => {
  test.use({ ignoreHTTPSErrors: true });

  test('resume 被拒不能永久静音：下一次播放仍会重试', async ({ page }) => {
    await page.addInitScript(mockScript);
    await page.goto('/index.html');
    await page.waitForFunction(() => !!window.AudioSys);

    await unlockAndEnableBgm(page);
    const first = await page.evaluate(() => window.__audioMock.resumeCalls);
    expect(first, '开启 BGM 后应至少尝试一次 resume').toBeGreaterThanOrEqual(1);

    // 再触发一次播放路径（关掉再开 BGM → startMusic → ensure）
    await page.evaluate(() => { window.AudioSys.setBgm(false); window.AudioSys.setBgm(true); });
    await page.waitForTimeout(150);
    const second = await page.evaluate(() => window.__audioMock.resumeCalls);

    expect(second, '一次 resume 被拒之后不能再走"永久静音"分支，必须重试').toBeGreaterThan(first);
  });

  test('结构性失败后页面重新可见要给重试机会', async ({ page }) => {
    await page.addInitScript(mockScript);
    // 只让**第一次**构造抛错 → audioBroken 置位、ctx 仍是 null，之后 ensure 直接返回 null（永久静音态）
    await page.addInitScript(() => { window.__audioMock && (window.__audioMock.failCtorTimes = 1); });
    await page.goto('/index.html');
    await page.waitForFunction(() => !!window.AudioSys);

    await unlockAndEnableBgm(page);
    const brokenCtor = await page.evaluate(() => window.__audioMock.ctorCalls);
    expect(brokenCtor, '构造失败路径应被真实触发').toBeGreaterThanOrEqual(1);

    // 切后台再回前台
    await page.evaluate(() => {
      window.__visState = 'hidden';
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await page.waitForTimeout(60);
    await page.evaluate(() => {
      window.__visState = 'visible';
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await page.waitForTimeout(120);

    // 回前台后必须重新尝试出声（重新构造 + resume）
    await page.evaluate(() => { window.AudioSys.setBgm(false); window.AudioSys.setBgm(true); });
    await page.waitForTimeout(150);

    const stats = await page.evaluate(() => ({ ...window.__audioMock }));
    expect(stats.ctorCalls, '回前台后应重新构造 AudioContext').toBeGreaterThanOrEqual(2);
    expect(stats.resumeCalls, '回前台后应重新尝试 resume（不再永久静音）').toBeGreaterThanOrEqual(1);
  });
});
