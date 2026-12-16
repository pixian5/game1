const {test, expect} = require('@playwright/test');
const http = require('http');
const fs = require('fs');
const path = require('path');

/* ===== v0.9.168：PWA 离线用例的 WebKit 专用「真断网」源站 =====
 * 背景：Playwright WebKit 1.61.1 的 context.setOffline(true) 断网仿真与 Service Worker 不兼容——
 * 实测连一个只缓存 /a.js 的最小 SW，断网后 fetch('/a.js') 都报 TypeError: Load failed，
 * reload 直接 WebKit encountered an internal error（与本项目 sw.js 无关）。
 * 但把源站服务器真的关掉（真实 Connection refused）时，WebKit 的 SW 缓存能正常接管导航与资源。
 * 所以 WebKit 分支在随机端口另起一份只读静态源，SW 接管后关掉源站再 reload；
 * Chromium / Firefox 仍走原来的 context.setOffline 流程，不动。
 */
function startStaticServer(root){
  const MIME = {
    '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
    '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.ico': 'image/x-icon',
    '.mp3': 'audio/mpeg', '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf', '.txt': 'text/plain; charset=utf-8',
  };
  const base = path.resolve(root);
  return new Promise(resolve => {
    const srv = http.createServer((req, res) => {
      try {
        const url = new URL(req.url, 'http://127.0.0.1');
        let rel = decodeURIComponent(url.pathname);
        if(rel.endsWith('/')) rel += 'index.html';
        const file = path.resolve(base, '.' + rel);
        if(!file.startsWith(base + path.sep)){ res.writeHead(403); res.end(); return; }
        const data = fs.readFileSync(file);
        res.writeHead(200, { 'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-store' });
        res.end(data);
      } catch(_){
        res.writeHead(404); res.end('not found');
      }
    });
    srv.listen(0, '127.0.0.1', () => resolve({ srv, port: srv.address().port }));
  });
}

test('首页锁屏和主屏可达', async ({page}) => {
  await page.goto('/');
  await expect(page.locator('#lock-screen')).toHaveClass(/active/);
  await expect(page.locator('#lock-time')).toBeVisible();
  await page.locator('#lock-screen').click();
  await expect(page.locator('#home-screen')).toHaveClass(/active/);
  await expect(page.locator('#app-grid')).toBeVisible();
});

test('队列交互可在浏览器本地存档后恢复', async ({page}) => {
  await page.goto('/');
  const result = await page.evaluate(() => {
    const e = window.__neonTest.engine;
    const routeId = Object.entries(e.story.events).find(([, evt]) => evt.type === 'route_choice')[0];
    e.scheduleEvent(routeId);
    e.save('slot1');
    return {pending: e.getPendingInteractions(), raw: localStorage.getItem('neon_phone_saves')};
  });
  expect(result.pending[0].type).toBe('route_choice');
  expect(result.raw).toContain('pendingInteractions');

  await page.reload();
  await page.locator('#lock-screen').click();
  await expect(page.locator('#route-choice-modal')).toBeVisible();
});

test('关闭偶遇会清理待处理交互', async ({page}) => {
  await page.goto('/');
  const visible = await page.evaluate(() => {
    const e = window.__neonTest.engine;
    const eventId = 'inv_shenyan_studio_scene';
    e.scheduleEvent(eventId);
    const encounter = e.getPendingEncounter();
    window.__neonTest.showEncounter(encounter);
    window.__neonTest.closeEncounter();
    return {pending: e.getPendingInteractions(), screen: document.querySelector('#map-app').classList.contains('active')};
  });
  expect(visible.pending.some(item => item.type === 'encounter')).toBe(false);
  expect(visible.screen).toBe(true);
});

test('闪回按数据渲染时间标签与标题（v0.1.6）', async ({page}) => {
  await page.goto('/');
  await page.evaluate(() => {
    const e = window.__neonTest.engine;
    e.state.affection.shenyan = 5;
    e.state.flags.intel_shenyan_ex = true;
    e.checkFlashbacks();
  });
  await expect(page.locator('#flashback-screen')).toHaveClass(/active/);
  await expect(page.locator('#flashback-label')).toHaveText('五年前');
  await expect(page.locator('#flashback-title')).toContainText('五年前的美术馆');
});

// v0.1.13: PWA 离线能力验证——在线注册 Service Worker 后断网重载，游戏仍可进入
test('PWA 离线重载可玩（Service Worker 缓存生效）', async ({page, context, browserName}) => {
  if(browserName === 'webkit'){
    // v0.9.168：WebKit 用真断网源站（原因见文件顶部 startStaticServer 注释）
    const { srv, port } = await startStaticServer(path.resolve(__dirname, '..'));
    try {
      await page.goto(`http://127.0.0.1:${port}/`);
      await page.evaluate(async () => {
        await navigator.serviceWorker.ready;
        await navigator.serviceWorker.controller ? null : new Promise(res => {
          navigator.serviceWorker.addEventListener('controllerchange', res, {once:true});
        });
      });
      await page.waitForTimeout(500);   // 等缓存写入落盘
      // 真断网：关掉源站并断开空闲连接，后续请求得到真实 Connection refused
      if(typeof srv.closeAllConnections === 'function') srv.closeAllConnections();
      await new Promise(res => srv.close(res));
      await page.reload({ waitUntil: 'domcontentloaded' });
      await expect(page.locator('#lock-screen')).toHaveClass(/active/, {timeout: 15000});
      await expect(page.locator('#lock-time')).toBeVisible();
      await page.locator('#lock-screen').click();
      await expect(page.locator('#home-screen')).toHaveClass(/active/);
    } finally {
      try { if(typeof srv.closeAllConnections === 'function') srv.closeAllConnections(); srv.close(); } catch(_){}
    }
    return;
  }
  await page.goto('/');
  // 等待 SW 激活并完成预缓存
  await page.evaluate(async () => {
    const reg = await navigator.serviceWorker.ready;
    await navigator.serviceWorker.controller ? null : new Promise(res => {
      navigator.serviceWorker.addEventListener('controllerchange', res, {once:true});
    });
    // 确保预缓存写完（install 完成即 ready，cache.addAll 已在 install 中执行）
    void reg;
  });
  // 断网后重载
  await context.setOffline(true);
  await page.reload();
  await expect(page.locator('#lock-screen')).toHaveClass(/active/, {timeout: 15000});
  await expect(page.locator('#lock-time')).toBeVisible();
  // 离线状态下引擎照常初始化（主屏可达）
  await page.locator('#lock-screen').click();
  await expect(page.locator('#home-screen')).toHaveClass(/active/);
  await context.setOffline(false);
});

// v0.2.5: 相册由程序化照片替代 SVG 占位
test('相册照片全部加载并可查看大图（v0.2.5）', async ({page}) => {
  await page.goto('/');
  await page.locator('#lock-screen').click();
  await page.evaluate(() => {
    const e = window.__neonTest.engine;
    e.state.photos = Object.keys(e.story.photos).map(id => ({id, ...e.story.photos[id], unlocked:true}));
    renderAlbum();
  });
  await page.locator('#home-screen .home-dock [data-app="album"]').click();
  await expect(page.locator('#album-app')).toHaveClass(/active/);

  const imgs = page.locator('#album-grid img');
  await expect(imgs).toHaveCount(5);
  await page.waitForFunction(() =>
    [...document.querySelectorAll('#album-grid img')].every(i => i.complete && i.naturalWidth === 900)
  );
  await page.evaluate(() => { document.getElementById('notif-stack').innerHTML = ''; });

  await imgs.first().click();
  await expect(page.locator('#photo-view')).toHaveClass(/active/);
  const detail = page.locator('#photo-art img');
  await expect(detail).toHaveAttribute('src', 'assets/photos/city.jpg');
  expect(await detail.evaluate(i => i.naturalWidth)).toBe(900);

  await page.locator('.photo-close').click();
  await expect(page.locator('#album-app')).toHaveClass(/active/);
});

// v0.2.6: 4 张角色插画头像接入聊天与通讯录
test('角色头像在聊天/通讯录加载（v0.2.6）', async ({page}) => {
  await page.goto('/');
  await page.locator('#lock-screen').click();
  await page.evaluate(() => openConversation('susu'));
  await expect(page.locator('#chat-screen')).toHaveClass(/active/);
  const chatAvatar = page.locator('#chat-avatar img');
  await expect(chatAvatar).toHaveAttribute('src', 'assets/avatars/thumbs/susu.jpg');
  // v0.6.10：头像是 loading=lazy，必须等解码完成再读 naturalWidth（否则偶发 0）
  await page.waitForFunction(() => {
    const i = document.querySelector('#chat-avatar img');
    return i && i.complete && i.naturalWidth === 128;
  }, { timeout: 10000 });

  await page.evaluate(() => { renderContacts(); showScreen('contacts'); });
  await expect(page.locator('.contact-avatar img')).toHaveCount(4);
  await page.waitForFunction(() =>
    [...document.querySelectorAll('.contact-avatar img')].every(i => i.complete && i.naturalWidth === 128)
  );
  await page.locator('[data-contact="shenyan"]').click();
  await expect(page.locator('#char-profile-screen')).toHaveClass(/active/);
  const profileAvatar = page.locator('.char-profile-avatar img');
  await expect(profileAvatar).toHaveAttribute('src', 'assets/avatars/thumbs/shenyan.jpg');
  await page.waitForFunction(() => {
    const i = document.querySelector('.char-profile-avatar img');
    return i && i.complete && i.naturalWidth === 128;
  }, { timeout: 10000 });

  await page.evaluate(() => {
    engine.postMoment('moment_shenyan_opening');
    renderMoments();
    showScreen('moments');
  });
  const momentAvatar = page.locator('.moment-avatar img').first();
  await expect(momentAvatar).toHaveAttribute('src', 'assets/avatars/thumbs/shenyan.jpg');
  await page.waitForFunction(() => {
    const i = document.querySelector('.moment-avatar img');
    return i && i.complete && i.naturalWidth === 128;
  }, { timeout: 10000 });
});

// v0.2.7: 氛围纹理（雨天/夜晚/不安）随 ambience 合成进壁纸层（M1.3）
test('氛围壁纸随 ambience 切换（v0.2.7）', async ({page}) => {
  await page.goto('/');
  await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine);

  const probe = await page.evaluate(() => {
    const e = window.__neonTest.engine;
    e.state.flags = e.state.flags || {};
    const apply = () => {
      e.emit('ambienceChange', e.getCurrentAmbience());
      return {
        id: e.getCurrentAmbience()?.id || null,
        wp: document.body.style.getPropertyValue('--wallpaper-1'),
        blend: document.body.style.getPropertyValue('--wallpaper-blend'),
      };
    };
    // 先排除优先级更高的条件干扰
    e.state.flags._weather = 'sunny';
    e.state.mood = 'normal';
    e.state.todayFortune = null;

    e.state.minute = 21 * 60;            // 夜晚
    const night = apply();
    e.state.flags._weather = 'rainy';    // 雨天（优先于夜晚）
    const rainy = apply();
    e.state.flags._weather = 'sunny';
    e.state.mood = 'anxious';            // 不安（最高优先级）
    const anxious = apply();
    return {night, rainy, anxious};
  });

  expect(probe.night.id).toBe('night');
  expect(probe.night.wp).toContain('assets/ambiences/night.jpg');
  expect(probe.night.blend).toContain('soft-light');

  expect(probe.rainy.id).toBe('rainy');
  expect(probe.rainy.wp).toContain('assets/ambiences/rainy.jpg');

  expect(probe.anxious.id).toBe('anxious');
  expect(probe.anxious.wp).toContain('assets/ambiences/anxious.jpg');

  // 背景层真正带上了氛围图
  await expect(page.locator('.lock-bg')).toHaveCSS('background-image', /ambiences\/anxious\.jpg/);
});

// v0.3.7: 隐私与数据说明页（PWA / 合规）
test('隐私说明页可访问且声明关键信息（v0.3.7）', async ({page}) => {
  await page.goto('/privacy.html');
  await expect(page).toHaveTitle(/隐私/);
  const body = page.locator('body');
  await expect(body).toContainText('localStorage');
  await expect(body).toContainText('可选账号');
  await expect(body).toContainText('云存档');
  await expect(body).toContainText('注销账号');
  await expect(body).toContainText('不包含');
  await expect(body).toContainText('不经过任何第三方');
  await expect(page.locator('a[href="./index.html"]')).toBeVisible();
});

// v0.4.0: 键盘可玩基础（D1.1 无障碍）
test('键盘可解锁并返回（v0.4.0）', async ({page}) => {
  await page.goto('/');
  await expect(page.locator('#lock-screen')).toHaveClass(/active/);
  await page.keyboard.press('Enter');
  await expect(page.locator('#home-screen')).toHaveClass(/active/);
  // 打开消息 App，按 Esc 返回主屏
  await page.locator('#app-grid [data-app="messages"]').click();
  await expect(page.locator('#messages-app')).toHaveClass(/active/);
  await page.keyboard.press('Escape');
  await expect(page.locator('#home-screen')).toHaveClass(/active/);
});

// v0.4.4: 防御性转义——来自存档/状态的文本不允许注入 DOM
test('恶意存档文本不会注入 DOM（v0.4.4）', async ({page}) => {
  const errors = [];
  page.on('pageerror', err => errors.push(err.message));
  await page.goto('/');
  await page.locator('#lock-screen').click();

  // 构造一段会被浏览器当作 HTML 解析的文本，模拟篡改后的导入存档
  const payload = '<img src=x onerror="window.__xss=1">';
  await page.evaluate((text) => {
    const e = window.__neonTest.engine;
    // 关闭「正在输入」占位，确保预览渲染的是最后一条消息本身
    e.state.conversations.susu.typing = false;
    e.state.conversations.susu.messages.push({from: 'susu', text, time: '22:41', day: 1, ts: Date.now()});
    e.state.groups.bad = {
      name: text,
      members: ['me', 'susu'],
      messages: [{from: 'susu', text, time: '22:42', day: 1, ts: Date.now()}],
      unread: 1,
      typing: false
    };
    window.renderConvList();
    window.renderGroupList();
  }, payload);

  // 会话预览与群名都以字面量显示，且没有任何元素被创建
  await expect(page.locator('#conv-list .conv-item[data-conv="susu"] .conv-preview')).toContainText(payload);
  await expect(page.locator('#conv-list .conv-preview img')).toHaveCount(0);
  await expect(page.locator('#group-list .conv-item[data-group="bad"] .conv-name')).toContainText(payload);
  await expect(page.locator('#group-list img')).toHaveCount(0);

  // 注入没有执行，页面也没有脚本错误
  expect(await page.evaluate(() => window.__xss)).toBeUndefined();
  expect(errors).toEqual([]);
});

// v0.4.1: 语义与 ARIA（D1.2 无障碍）
test('主要控件具备可访问名与语义（v0.4.1）', async ({page}) => {
  await page.goto('/');
  await page.locator('#lock-screen').click();
  await page.locator('#app-grid [data-app="messages"]').click();
  // 返回键有可访问名
  await expect(page.getByRole('button', {name:'返回'}).first()).toBeVisible();
  // 消息记录容器为 log（可被读屏播报）
  await expect(page.locator('#chat-body')).toHaveAttribute('role', 'log');
  await expect(page.locator('#chat-body')).toHaveAttribute('aria-live', 'polite');
  // 会话列表为 list 语义
  await expect(page.locator('#conv-list')).toHaveAttribute('role', 'list');
});

// v0.7.3：语音信箱 UI 深化——详情抽屉（整条可点）、时长来自剧情文本、播放/暂停、未听计数
test('语音信箱详情抽屉与播放控制（v0.7.3）', async ({page}) => {
  await page.goto('/');
  await page.locator('#lock-screen').click();
  await page.evaluate(() => {
    // 造一条与剧情数据同形态的留言（文本自带秒数标记）
    window.__neonTest.engine.addVoicemail('shenyan', '（语音信箱 8"）：展签译名……算了。晚安。', '', null);
    openApp('phone');
  });
  await page.locator('[data-phone-tab="voicemail"]').click();
  const item = page.locator('.voicemail-item').first();
  await expect(item).toBeVisible();
  // 时长标签应当从剧情文本里解析出来，而不是把「（语音信箱 8"）」当正文
  await expect(item.locator('.vm-dur')).toHaveText('0:08');
  await expect(item.locator('.vm-text')).toHaveText('展签译名……算了。晚安。');
  // 未听：tab 红点 + App 徽标
  await expect(page.locator('#phone-vm-dot')).toBeVisible();
  await expect(page.locator('#badge-phone')).toHaveText('1');
  // 点整条可打开详情（此前这里是点击死区）
  await item.click();
  await expect(page.locator('.vm-sheet')).toBeVisible();
  await expect(page.locator('.vm-body')).toHaveText('展签译名……算了。晚安。');
  await expect(page.locator('#vm-total')).toHaveText('0:08');
  // 波形条已生成
  await expect(page.locator('#vm-wave .vm-wave-bar').first()).toBeVisible();
  // 播放：进度推进
  await expect(page.locator('#vm-elapsed')).toHaveText('0:00');
  await page.locator('.vm-play-toggle').click();
  await expect(page.locator('.vm-play-toggle')).toHaveText('❙❙');
  await page.waitForTimeout(1200);
  expect(await page.locator('#vm-elapsed').textContent()).not.toBe('0:00');
  await expect(page.locator('#vm-progress-fill')).not.toHaveJSProperty('style.width', '0%');
  // 起播即标记已听
  await expect(page.locator('#badge-phone')).toBeHidden();
  // 暂停：计时停在原地
  await page.locator('.vm-play-toggle').click();
  await expect(page.locator('.vm-play-toggle')).toHaveText('▶');
  const pausedAt = await page.locator('#vm-elapsed').textContent();
  await page.waitForTimeout(700);
  expect(await page.locator('#vm-elapsed').textContent()).toBe(pausedAt);
  // 关闭抽屉
  await page.locator('[data-vm-close]').click();
  await expect(page.locator('.vm-sheet')).toBeHidden();
});

// v0.7.3：未听筛选、批量已听、删除二次确认
test('语音信箱筛选与删除（v0.7.3）', async ({page}) => {
  await page.goto('/');
  await page.locator('#lock-screen').click();
  await page.evaluate(() => {
    const e = window.__neonTest.engine;
    e.addVoicemail('shenyan', '（语音信箱 8"）：第一条留言', '', null);
    e.addVoicemail('luci', '（语音信箱 15"）：第二条留言', '', null);
    openApp('phone');
  });
  await page.locator('[data-phone-tab="voicemail"]').click();
  await expect(page.locator('.voicemail-item')).toHaveCount(2);
  await expect(page.locator('#vm-filter-hint')).toContainText('未听 2');
  // 批量已听 → 计数清零
  await page.locator('#vm-read-all').click();
  await expect(page.locator('#badge-phone')).toBeHidden();
  await expect(page.locator('#vm-read-all')).toBeDisabled();
  // 切到未听筛选应为空态
  await page.locator('[data-vm-filter="unheard"]').click();
  await expect(page.locator('.vm-empty')).toBeVisible();
  await page.locator('[data-vm-filter="all"]').click();
  await expect(page.locator('.voicemail-item')).toHaveCount(2);
  // 删除需二次确认，误触不会立刻生效
  await page.locator('.voicemail-item').first().click();
  await page.locator('[data-vm-del]').click();
  await expect(page.locator('[data-vm-del]')).toHaveText('确认删除？');
  await expect(page.locator('.voicemail-item')).toHaveCount(2);
  await page.locator('[data-vm-del]').click();
  await expect(page.locator('.vm-sheet')).toBeHidden();
  await expect(page.locator('.voicemail-item')).toHaveCount(1);
});

// v0.5.9（F1）：英文模式序章链路——切换语言后开局，首条消息与选项为英文
test('英文模式序章可玩（F1 英化二期）', async ({page}) => {
  await page.goto('/');
  await page.locator('#lock-screen').click();
  await page.evaluate(() => { openApp('settings'); });
  await page.evaluate(() => { document.querySelector('input[name=set-lang][value=en-US]').click(); });
  await page.evaluate(() => { const e = window.__neonTest.engine; e.newGame(); });
  await page.waitForTimeout(600);
  // 序章：苏苏欢迎消息应为英文
  await page.waitForFunction(() => {
    const msgs = window.__neonTest.engine.state.conversations.susu.messages;
    return msgs.length > 0;
  }, {timeout: 15000});
  await page.evaluate(() => { openConversation('susu'); });
  const first = await page.locator('#chat-body .msg').first().textContent();
  expect(first).toContain('Lin Xia');
  // 回中文清理（localStorage 语言态不影响其他用例——各用例独立 context）
});

// v0.7.4：角色名 UI 标签英文化——英文模式下名字出口显示拼音（Lin Xia/Shen Yanzhi/…）
test('英文模式角色名标签为拼音（v0.7.4）', async ({page}) => {
  await page.goto('/');
  await page.locator('#lock-screen').click();
  await page.evaluate(() => { openApp('settings'); });
  await page.evaluate(() => { document.querySelector('input[name=set-lang][value=en-US]').click(); });
  await page.evaluate(() => { const e = window.__neonTest.engine; e.newGame(); });
  await page.waitForTimeout(600);
  // 消息列表：会话名走拼音
  await page.evaluate(() => { openApp('messages'); });
  const convNames = (await page.locator('#conv-list .conv-name').allTextContents()).join(',');
  expect(convNames).toContain('Su Su');
  expect(convNames).not.toContain('苏苏');
  // 通讯录：三位男主 + 闺蜜全部拼音（通讯录/主角档案有 day 门槛）
  // v0.9.19：不再写死 day=5，按真实解锁规则求所需最小天数（门槛改了用例自动跟随）
  const needDay = await page.evaluate(() => {
    const e = window.__neonTest.engine, U = window.__neonAppUnlock;
    const days = ['contacts', 'player'].map(a => U.minDayFor(a, e.state)).filter(d => typeof d === 'number');
    e.state.day = Math.max(e.state.day, ...(days.length ? days : [1]));
    return e.state.day;
  });
  expect(needDay).toBeGreaterThanOrEqual(2);
  await page.evaluate(() => { openApp('contacts'); });
  const contactNames = (await page.locator('#contacts-list .contact-name').allTextContents()).join(',');
  expect(contactNames).toContain('Shen Yanzhi');
  expect(contactNames).toContain('Lu Ci');
  expect(contactNames).toContain('Jiang Yu');
  expect(contactNames).toContain('Su Su');
  expect(contactNames).not.toContain('沈砚之');
  // 主角档案：默认名/昵称标签（映射内名称走拼音，模板 key 带变量替换）
  await page.evaluate(() => { openApp('player'); });
  await expect(page.locator('.player-hero-name')).toHaveText('Lin Xia');
  await expect(page.locator('.player-hero-nick')).toHaveText('Nickname · Xiaxia');
});

// v0.7.8：静态 HTML 文本英文化——英文模式下 data-i18n 标注的 App 名/标题/挂件/隐私链接显示英文
test('英文模式静态文本英文化（v0.7.8）', async ({page}) => {
  await page.goto('/');
  await page.locator('#lock-screen').click();
  await page.evaluate(() => { openApp('settings'); });
  await page.evaluate(() => { document.querySelector('input[name=set-lang][value=en-US]').click(); });
  await page.evaluate(() => { const e = window.__neonTest.engine; e.newGame(); });
  await page.waitForTimeout(600);
  // 主屏：App 名 + 天气挂件 + 锁屏提示
  const appNames = (await page.locator('#app-grid .app-name').allTextContents()).join(',');
  expect(appNames).toContain('Messages');
  expect(appNames).toContain('Gift Shop');
  expect(appNames).not.toContain('礼物商城');
  await expect(page.locator('.widget-weather')).toHaveText('Nicheng · 28°C Cloudy');
  // App 标题 h1 + tab 文案（含子元素包裹的 span）
  await page.evaluate(() => { openApp('shop'); });
  await expect(page.locator('#shop-app h1')).toHaveText('Gift Shop');
  const shopTabs = (await page.locator('.shop-tab').allTextContents()).join(',');
  expect(shopTabs).toContain('Store');
  expect(shopTabs).toContain('Sent');
  // 收集柜 tab + 隐藏彩蛋标题
  await page.evaluate(() => { openApp('collection'); });
  const collTabs = (await page.locator('.collection-tab').allTextContents()).join(',');
  expect(collTabs).toContain('Postcards');
  expect(collTabs).toContain('Mementos');
  // 隐私链接：data-i18n-href 切到英文页 + 文本英化
  const privacyLink = page.locator('a[data-i18n-href]');
  await expect(privacyLink).toHaveAttribute('href', 'privacy-en.html');
  await expect(privacyLink).toHaveText('Privacy & Data');
  // 日期显示层重拼：锁屏日期「7月15日 星期二」→「7/15 Tue」
  await expect(page.locator('#lock-date')).toHaveText(/^7\/1[56] (Mon|Tue|Wed|Thu|Fri|Sat|Sun)$/);
  await expect(page.locator('#widget-date')).toHaveText(/^7\/1[56]$/);
});
