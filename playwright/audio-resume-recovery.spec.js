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
      type: 'sine', buffer: null, loop: false, onended: null, _started: false, _loopActive: false,
      connect(t){ return t || n; },
      disconnect(){},
      // v0.9.346：统计循环噪声源（loop=true 的 BufferSource 就是雨声/夜晚底噪）的启停，用于音频底噪回归
      start(){
        if(this._started) return;
        this._started = true;
        // v0.9.347：统计振荡器启动数，用来判定主题 BGM 是否真的开始调度（只统计 oscillator，不含循环噪声源）
        if(this._isOsc) stats.startedOsc += 1;
        if(this.loop){
          this._loopActive = true;
          stats.startedLoops += 1;
          stats.activeLoops += 1;
        }
      },
      stop(){
        if(!this._started) return;
        this._started = false;
        if(this._loopActive){
          this._loopActive = false;
          stats.stoppedLoops += 1;
          stats.activeLoops -= 1;
        }
      },
    };
    return n;
  };
  const stats = { resumeCalls: 0, ctorCalls: 0, failCtorTimes: 0, startedLoops: 0, stoppedLoops: 0, activeLoops: 0, startedOsc: 0 };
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
    createOscillator(){ const n = node(); n._isOsc = true; return n; }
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

  /* v0.9.346：环境音开关 / 切主题 / 回前台后，雨声·夜晚底噪层必须仍在
   *
   * 缺陷：stopAmbience() 在停止节点时把闭包里的 ambience（当前场景期望的底噪档）清成 null。
   * 但 startMusic()（开启环境音乐、切主题、回前台重排）都会先 stopMusic() → stopAmbience()，
   * 随后再 startAmbience(ambience) 时参数已是 null，雨声/夜晚底噪被静默丢掉且不会恢复；
   * 实测：关掉环境音乐再开启后 activeLoops 停在 0，切主题/回前台也全部静音底噪。
   *
   * 断言口径：mock 只统计 loop=true 的 BufferSource（底噪噪声源）存活数；
   * 底噪应为「同一时刻最多 1 路」，且上述每条重排路径之后都必须仍有 1 路在播。
   */
  test('环境音乐开关/切主题/回前台后保留当前氛围底噪（雨声·夜晚底噪，v0.9.346）', async ({ page }) => {
    await page.addInitScript(mockScript);
    await page.goto('/index.html');
    await page.waitForFunction(() => !!window.AudioSys);

    const state = () => page.evaluate(() => ({ ...window.__audioMock }));
    // BGM 关闭时记下雨天氛围（此时不创建底噪，应只保存期望档）
    await page.evaluate(() => {
      window.AudioSys.setBgm(false);
      window.AudioSys.applyAmbience('rainy');
    });
    expect((await state()).activeLoops, 'BGM 关闭时不应启动底噪').toBe(0);

    // ① 开启环境音乐：主题音乐 + 雨声底噪同时启动
    await page.evaluate(() => window.AudioSys.setBgm(true));
    await page.waitForTimeout(120);
    expect((await state()).activeLoops, '开启环境音乐后应启动 1 路雨声底噪').toBe(1);

    // ② 关闭再开启：期望档必须保留，重新开启后底噪恢复 1 路
    await page.evaluate(() => window.AudioSys.setBgm(false));
    await page.waitForTimeout(60);
    expect((await state()).activeLoops, '关闭环境音乐后底噪应停止').toBe(0);
    await page.evaluate(() => window.AudioSys.setBgm(true));
    await page.waitForTimeout(120);
    expect((await state()).activeLoops, '重新开启环境音乐后雨声底噪必须恢复').toBe(1);

    // ③ 切换主题：重排 BGM 时底噪先停后起，仍保持 1 路且确实重启过
    const beforeTheme = await state();
    await page.evaluate(() => window.AudioSys.applyTheme('starry'));
    await page.waitForTimeout(120);
    const afterTheme = await state();
    expect(afterTheme.startedLoops, '切主题后底噪应重新启动').toBeGreaterThan(beforeTheme.startedLoops);
    expect(afterTheme.activeLoops, '切主题后仍应有 1 路雨声底噪').toBe(1);

    // ④ 切到白昼停雨，再切回雨天
    await page.evaluate(() => window.AudioSys.applyAmbience('day'));
    await page.waitForTimeout(80);
    expect((await state()).activeLoops, '切到无底噪氛围后雨声应停止').toBe(0);
    await page.evaluate(() => window.AudioSys.applyAmbience('rainy'));
    await page.waitForTimeout(80);
    expect((await state()).activeLoops, '切回雨天应启动 1 路雨声底噪').toBe(1);

    // ⑤ 切后台再回前台：重排 BGM 后底噪仍在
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
    expect((await state()).activeLoops, '回前台重排 BGM 后雨声底噪不得丢失').toBe(1);

    // ⑥ 环境音乐彻底关闭：底噪与音乐一起停
    await page.evaluate(() => window.AudioSys.setBgm(false));
    await page.waitForTimeout(60);
    expect((await state()).activeLoops, '关闭环境音乐后底噪应完全停止').toBe(0);
  });

  /* v0.9.347：环境音乐已开启（持久化）时，冷启动首次手势必须真正调度主题 BGM
   *
   * 缺陷：startMusic() 先 stopMusic() 清掉定时器，再直接 scheduleBar()；scheduleBar 里
   * `if(!ctx) return`。冷启动/先关提示音效后开环境音乐时 AudioContext 还不存在，
   * 于是谱面一拍都没调度、musicTimer 仍为 null；随后的 startAmbience 才把 ctx 建出来。
   * 表现：刷新后环境音乐开关是开、底噪/雨声有，主题 BGM 却永久静音（切主题也不重排），
   * 直到手动关开一次环境音乐或切后台回来。
   *
   * 断言口径：mock 统计 oscillator.start 次数（主题 BGM 每个小节都有和弦/低音/旋律振荡器）。
   */
  test('环境音乐已开启时冷启动首次手势真正调度主题 BGM，切主题能继续重排（v0.9.347）', async ({ page }) => {
    await page.addInitScript(mockScript);
    await page.goto('/index.html');
    await page.waitForFunction(() => !!window.AudioSys);
    // 模拟上次会话已开启环境音乐，刷新后 localStorage 保留开关
    await page.evaluate(() => { localStorage.setItem('neon_bgm', '1'); localStorage.setItem('neon_sound', '1'); });
    await page.reload();
    await page.waitForFunction(() => !!window.AudioSys && !!window.__audioMock);
    expect(await page.evaluate(() => window.AudioSys.isBgmEnabled()), '刷新后环境音乐开关应保持开启').toBe(true);
    // 首次真实手势解锁（pointerdown once），随后点击会走按键 tap 音效
    await page.mouse.click(210, 400);
    await page.waitForTimeout(250);
    const first = await page.evaluate(() => ({ ...window.__audioMock }));
    expect(first.startedOsc, '冷启动首次手势后主题 BGM 必须开始调度').toBeGreaterThan(0);

    // 切主题：已有 musicTimer 才会重排，振荡器启动数应继续增长
    await page.evaluate(() => window.AudioSys.applyTheme('starry'));
    await page.waitForTimeout(150);
    const second = await page.evaluate(() => ({ ...window.__audioMock }));
    expect(second.startedOsc, '切主题后应继续重排主题 BGM').toBeGreaterThan(first.startedOsc);

    // 另一条路径：提示音效关闭（无按键 tap 建 ctx）+ 首次开启环境音乐，同样必须调度 BGM
    await page.evaluate(() => { localStorage.setItem('neon_sound', '0'); localStorage.setItem('neon_bgm', '0'); });
    await page.reload();
    await page.waitForFunction(() => !!window.AudioSys && !!window.__audioMock);
    await page.evaluate(() => window.AudioSys.setBgm(true));
    await page.waitForTimeout(250);
    const third = await page.evaluate(() => ({ ...window.__audioMock }));
    expect(third.startedOsc, '先关音效再开环境音乐也必须调度主题 BGM').toBeGreaterThan(0);
  });
});
