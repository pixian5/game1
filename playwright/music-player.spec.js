const { test, expect } = require('@playwright/test');

/* ===== 音乐 App 播放控制（v0.9.213）=====
 * 修复前的真实用户可见问题（三个叠在一起，表现为「点了完全没反应」）：
 *   1. index.html 里 ⏮ / ▶ / ⏭ 三个按钮没有任何事件处理器；
 *   2. 点歌只改引擎状态，界面不重渲染：正在播放区仍是「未播放」、列表不出 ▶ 标记；
 *   3. 点未解锁的歌：引擎拒绝但 AudioSys 照样起播——声音在响、界面什么都没变。
 * 这条用例把「界面 ↔ 引擎 ↔ 音频」三方绑在一起断言，避免以后再只改一边。
 */

async function openMusic(page){
  await page.goto('/?debug=1');
  await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine, null, { timeout: 20000 });
  await page.evaluate(() => { try { localStorage.clear(); } catch (_) {} });
  await page.click('#lock-screen');
  await page.evaluate(async () => {
    const sleep = ms => new Promise(r => setTimeout(r, ms));
    const e = window.__neonTest.engine;
    window.confirm = () => false; window.alert = () => {}; window.prompt = () => null;
    e.state.day = 12;
    e.emit('stateChange', e.state);
    await sleep(300);
    e.state.appsUnlocked = Object.fromEntries([...document.querySelectorAll('[data-app]')].map(el => [el.dataset.app, true]));
    window.openApp('music');
  });
  await page.waitForTimeout(400);
  return page.evaluate(() => Object.keys(window.STORY.music));
}

function snapshot(page){
  return page.evaluate(() => ({
    playing: window.__neonTest.engine.state.music.playing,
    np: (document.getElementById('np-title') || {}).textContent,
    icon: (document.getElementById('mc-play') || {}).textContent,
    audio: window.AudioSys && typeof AudioSys.playingTrack === 'function' ? AudioSys.playingTrack() : null,
    toast: (document.getElementById('toast') || {}).hidden === false ? document.getElementById('toast').textContent : '',
    playingRows: [...document.querySelectorAll('.music-item.playing')].map(el => el.dataset.music),
  }));
}

test('未解锁的歌：点了给提示、不起播（v0.9.213）', async ({ page }) => {
  const ids = await openMusic(page);
  await page.evaluate(id => document.querySelector(`[data-music="${id}"]`).click(), ids[1]);
  await page.waitForTimeout(250);
  const s = await snapshot(page);
  expect(s.playing).toBe(null);
  expect(s.audio).toBe(null);          // 修复前这里会是曲目 id（引擎拒绝但音频照样起播）
  expect(s.np).toBe('未播放');           // 修复前中文模式下就是「未播放」
  expect(s.toast).toContain('还没解锁');
});

test('点歌：界面、引擎、音频三方同步；同一首再点=停止（v0.9.213）', async ({ page }) => {
  const ids = await openMusic(page);
  // 解锁第一首和第三首（中间留一首没解锁，验证切歌只在已解锁里循环）
  await page.evaluate(({ a, b }) => {
    const e = window.__neonTest.engine;
    e.state.music.unlocked = [a, b];
    e.emit('stateChange', e.state);
    window.openApp('music');
  }, { a: ids[0], b: ids[2] });
  await page.waitForTimeout(300);

  await page.evaluate(id => document.querySelector(`[data-music="${id}"]`).click(), ids[0]);
  await page.waitForTimeout(250);
  let s = await snapshot(page);
  expect(s.playing).toBe(ids[0]);
  expect(s.audio).toBe(ids[0]);
  expect(s.np).not.toBe('未播放');
  expect(s.icon).toBe('❙❙');
  expect(s.playingRows).toEqual([ids[0]]);

  await page.evaluate(id => document.querySelector(`[data-music="${id}"]`).click(), ids[0]);
  await page.waitForTimeout(250);
  s = await snapshot(page);
  expect(s.playing).toBe(null);
  expect(s.audio).toBe(null);
  expect(s.np).toBe('未播放');
  expect(s.icon).toBe('▶');
});

test('⏮ / ▶ / ⏭ 三个控制键都有反应（v0.9.213）', async ({ page }) => {
  const ids = await openMusic(page);
  await page.evaluate(lst => {
    const e = window.__neonTest.engine;
    e.state.music.unlocked = lst;
    e.emit('stateChange', e.state);
    window.openApp('music');
  }, [ids[0], ids[2]]);
  await page.waitForTimeout(300);

  // ▶ 空态起播：从第一首开始
  await page.click('#mc-play');
  await page.waitForTimeout(250);
  let s = await snapshot(page);
  expect(s.playing).toBe(ids[0]);
  expect(s.audio).toBe(ids[0]);

  // ⏭ 只跳到已解锁的下一首（ids[1] 未解锁，必须被跳过）
  await page.click('#mc-next');
  await page.waitForTimeout(250);
  s = await snapshot(page);
  expect(s.playing).toBe(ids[2]);
  expect(s.audio).toBe(ids[2]);

  // ⏭ 到底后循环回第一首
  await page.click('#mc-next');
  await page.waitForTimeout(250);
  s = await snapshot(page);
  expect(s.playing).toBe(ids[0]);

  // ⏮ 反向循环到最后一首
  await page.click('#mc-prev');
  await page.waitForTimeout(250);
  s = await snapshot(page);
  expect(s.playing).toBe(ids[2]);

  // ▶ 播放中=停止
  await page.click('#mc-play');
  await page.waitForTimeout(250);
  s = await snapshot(page);
  expect(s.playing).toBe(null);
  expect(s.audio).toBe(null);
  expect(s.icon).toBe('▶');
});

/* ===== 音频模块懒加载窗口（v0.9.214）=====
 * audio.js 是首帧后才异步加载的，在它到位前 window.AudioSys 是空实现桩（__stub=true）。
 * 修复前：这 2 秒内点歌 → 引擎与界面显示在播，但完全没有声音，补载完成后也不会自动补起播。
 * 线上实测：加载后 2.5s 内点「夏」playingTrack 仍为 null；等补载完成再点就正常。
 */
test('音频模块还在懒加载时点歌：不误判为已播，等模块到位后自动补起播（v0.9.214）', async ({ page }) => {
  const ids = await openMusic(page);

  // 造一个「桩 + 稍后才就绪」的现场：记录谁收到了 playTrack
  const stubResult = await page.evaluate(async (id) => {
    const log = [];
    window.AudioSys = {
      __stub: true,
      play(){}, startVoicemail(){}, stopVoicemail(){},
      playTrack(t){ log.push('stub:' + t); },
      playingTrack(){ return null; },
      isEnabled(){ return true; }, setVolume(){}, getVolumes(){ return {}; },
      isBgmEnabled(){ return false; }, setSound(){}, setBgm(){}, applyTheme(){}, applyAmbience(){},
    };
    window.__neonLoadLazy = (key) => new Promise(resolve => {
      setTimeout(() => {
        window.AudioSys = {
          playTrack(t){ log.push('real:' + t); window.__realTrack = t; },
          playingTrack(){ return window.__realTrack || null; },
          __stub: false,
        };
        resolve({ key });
      }, 300);
    });
    const e = window.__neonTest.engine;
    e.state.music.unlocked = [id];
    e.emit('stateChange', e.state);
    window.openApp('music');
    await new Promise(r => setTimeout(r, 200));
    document.querySelector(`[data-music="${id}"]`).click();
    const immediate = { playing: e.state.music.playing, np: document.getElementById('np-title').textContent };
    await new Promise(r => setTimeout(r, 900));
    return { log, immediate, realTrack: window.__realTrack || null };
  }, ids[0]);

  // 引擎与界面立刻响应（不是「点了没反应」）
  expect(stubResult.immediate.playing).toBe(ids[0]);
  expect(stubResult.immediate.np).not.toBe('未播放');
  // 桩期间不能假报已起播；补载完成后必须真的把这首交给音频模块
  expect(stubResult.log).toContain('real:' + ids[0]);
  expect(stubResult.log.filter(x => x.startsWith('stub:'))).toEqual([]);
  expect(stubResult.realTrack).toBe(ids[0]);
});
