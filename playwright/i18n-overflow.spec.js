// v0.9.271 判据：中英双语下，窄屏不能有文字被撑破（overflow 出界）
//
// 背景：英文文案普遍比中文长（"Achievements" vs "成就"、"Send gift" vs "赠礼"），
// 窄屏（320/360）下按钮与卡片最容易被撑破：文字溢出容器、压到邻居、或者被裁一半。
// 这类缺陷在 390/桌面档看不出来，中文档也看不出来，只有英文 + 窄屏才现形。
//
// 做法：走真实入口——`?debug=1&lang=xx` 起档、点锁屏解锁、`appsUnlocked` 全开，
// 再用 `window.openApp(id)` 逐个打开 dock 上的 App（与 `tools/touch-target-scan.mjs`
// 同一套进入方式），在 `#<id>-app` 容器里量 `scrollWidth > clientWidth`。
//
// 口径（避免把"有意裁切"算成缺陷）：
//   - 跳过 `overflow:hidden` / `overflow-x:hidden` / `text-overflow:ellipsis` 的元素；
//   - 跳过文本长度 < 3（back 箭头 `‹`、emoji 图标这类单字符控件本来就会比盒子宽）；
//   - 只看 `clientWidth > 0` 且真实可见（按 display/visibility 判，**不用 offsetParent**——
//     `#phone` 在 position:fixed 里，子元素 offsetParent 恒为 null，用它判会全绿假通过）。
//
// 负例自检：往首页注入一个 80px 宽、内含长英文且 `overflow:visible` 的容器，
// 判据必须抓到它；抓不到就说明扫描本身失效（空扫描永远是绿的）。

const { test, expect } = require('@playwright/test');

const VIEWPORTS = [
  { width: 320, height: 660, lang: 'en-US', label: '320 英文（最容易撑破）' },
  { width: 320, height: 660, lang: 'zh-CN', label: '320 中文' },
  { width: 360, height: 700, lang: 'en-US', label: '360 英文' },
];

async function boot(page, lang){
  await page.goto(`/?debug=1&lang=${lang}`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine, null, { timeout: 30000 });
  await page.evaluate(() => { try { localStorage.clear(); } catch(_) {} });
  await page.click('#lock-screen');
  await page.evaluate(async () => {
    const e = window.__neonTest.engine;
    e.state.day = 30; e.state.minute = 1200;
    e.emit('stateChange', e.state);
    await new Promise(r => setTimeout(r, 500));
    e.state.appsUnlocked = Object.fromEntries(
      [...document.querySelectorAll('[data-app]')].map(el => [el.dataset.app, true])
    );
  });
}

// 在指定容器里量溢出；文案口径见文件头
async function scanRoot(page, rootId){
  return page.evaluate((id) => {
    document.querySelectorAll('.notif').forEach(n => n.remove());   // 通知横幅会自己消失，不算常驻布局
    const root = document.getElementById(id);
    if(!root) return { miss: 1 };
    const bad = [];
    root.querySelectorAll('button,a,.btn,[role=button],h1,h2,h3,h4,label,span,p,li').forEach(el => {
      const r = el.getBoundingClientRect();
      if(r.width < 1 || r.height < 1) return;
      const cs = getComputedStyle(el);
      if(cs.display === 'none' || cs.visibility === 'hidden') return;
      const txt = (el.textContent || '').trim();
      if(txt.length < 3 || txt.length > 90) return;
      if(cs.overflow === 'hidden' || cs.overflowX === 'hidden' || cs.textOverflow === 'ellipsis') return;
      if(el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 2){
        bad.push({
          cls: String(el.className || '').split(' ')[0].slice(0, 28),
          txt: txt.slice(0, 34),
          sw: el.scrollWidth,
          cw: el.clientWidth,
        });
      }
    });
    return { checked: root.querySelectorAll('*').length, bad };
  }, rootId);
}

test.describe('中英双语窄屏文字溢出', () => {
  test('负例自检：注入被撑破的容器必须被抓出', async ({ page }) => {
    await page.setViewportSize({ width: VIEWPORTS[0].width, height: VIEWPORTS[0].height });
    await boot(page, 'en-US');
    await page.evaluate(() => {
      const box = document.createElement('div');
      box.id = 'overflow-selftest';
      box.style.cssText = 'position:fixed;left:8px;top:8px;width:80px;height:40px;z-index:9999;';
      // 关键：子元素必须是 block（宽度被容器锁死、内容再长也不撑开盒子），
      // 才会出现 scrollWidth > clientWidth；用 inline-block 时盒子会自己长到内容宽度，永远量不出来。
      const span = document.createElement('span');
      span.textContent = 'Achievements unlocked forever';
      span.style.cssText = 'display:block;white-space:nowrap;';
      box.appendChild(span);
      document.body.appendChild(box);
    });
    const r = await scanRoot(page, 'overflow-selftest');
    await page.evaluate(() => document.getElementById('overflow-selftest')?.remove());
    expect(r.bad && r.bad.length, '负例没被抓出，说明溢出扫描失效（空扫描永远绿）').toBeGreaterThan(0);
  });

  for(const vp of VIEWPORTS){
    test(`${vp.label}：36 个 App 首层无文字溢出`, async ({ page }) => {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await boot(page, vp.lang);
      const apps = await page.evaluate(() =>
        [...document.querySelectorAll('[data-app]')].map(el => el.dataset.app)
      );
      expect(apps.length, 'dock 入口数异常，扫描会漏测').toBeGreaterThanOrEqual(30);

      const failures = [];
      for(const app of apps){
        await page.evaluate(async (id) => {
          try { window.openApp(id); } catch(_) {}
          await new Promise(r => setTimeout(r, 320));
        }, app);
        const r = await scanRoot(page, `${app}-app`);
        if(r.bad && r.bad.length){
          failures.push(`${app}: ` + r.bad.map(b => `${b.cls}「${b.txt}」${b.sw}>${b.cw}`).join(' / '));
        }
        await page.evaluate(async () => {
          try { if(typeof window.goHome === 'function') window.goHome(); } catch(_) {}
          await new Promise(r => setTimeout(r, 160));
        });
      }
      expect(failures, `文字被撑破 ${failures.length} 处：\n${failures.join('\n')}`).toEqual([]);
    });
  }
});
