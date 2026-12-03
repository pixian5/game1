const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');

/* ===== 英文模式 16 个具体结局 + DOM 中文扫描 + 200% 字号布局（v0.9.46）=====
 * 用户口径：16 个具体结局各跑一次英文；DOM 可见文本中文必须为 0（专有名词白名单）；
 * 最终抉择对话框与结局屏按钮在 200% 字号下不溢出。
 *
 * 本文件只覆盖 16 条「具体结局」路径（与 mobile-flow 的 SPECIFIC_ENDINGS 同源），
 * 不重复做存档/读档；每条用例都从新游戏开始，切英文后走真实路线选择、真实最终事件和真实选项。
 * 白名单在 tools/i18n-dom-allow.txt，默认空；只有确认必须保留中文的专有名词才可加入。
 */
test.describe.configure({ mode: 'parallel' });

const SCENARIOS = [
  { name: '沈砚之 GOOD', id: 'shenyan', finalEvent: 'route_shenyan_end_check', ending: 'shenyan_good', seed: 'shenyan_good' },
  { name: '陆辞 GOOD', id: 'luci', finalEvent: 'route_luci_end_check', ending: 'luci_good', seed: 'luci_good' },
  { name: '江屿 GOOD', id: 'jiangyu', finalEvent: 'route_jiangyu_end_check', ending: 'jiangyu_good', seed: 'jiangyu_good' },
  { name: '沈砚之 BAD', id: 'shenyan', finalEvent: 'route_shenyan_end_check', ending: 'shenyan_bad', seed: 'shenyan_bad', choiceIndex: 1 },
  { name: '陆辞 BAD', id: 'luci', finalEvent: 'route_luci_end_check', ending: 'luci_bad', seed: 'luci_bad', choiceIndex: 1 },
  { name: '沈砚之 HIDDEN', id: 'shenyan', finalEvent: 'route_shenyan_end_check', ending: 'shenyan_hidden', seed: 'shenyan_hidden', choiceIndex: 0 },
  { name: '陆辞 NORMAL', id: 'luci', finalEvent: 'route_luci_end_check', ending: 'luci_normal', seed: 'luci_normal', choiceIndex: 1 },
  { name: '沈砚之 NORMAL', id: 'shenyan', finalEvent: 'route_shenyan_end_check', ending: 'shenyan_normal', seed: 'shenyan_normal', choiceIndex: 0 },
  { name: '陆辞 HIDDEN', id: 'luci', finalEvent: 'route_luci_end_check', ending: 'luci_hidden', seed: 'luci_hidden', choiceIndex: 0 },
  { name: '江屿 NORMAL', id: 'jiangyu', finalEvent: 'route_jiangyu_end_check', ending: 'jiangyu_normal', seed: 'jiangyu_normal', choiceIndex: 0 },
  { name: '江屿 BAD', id: 'jiangyu', finalEvent: 'route_jiangyu_end_check', ending: 'jiangyu_bad', seed: 'jiangyu_bad', choiceIndex: 1 },
  { name: '江屿 HIDDEN', id: 'jiangyu', finalEvent: 'route_jiangyu_end_check', ending: 'jiangyu_hidden', seed: 'jiangyu_hidden', choiceIndex: 0 },
  { name: '独行 GOOD', id: 'solo', finalEvent: 'route_solo_end_choice', ending: 'solo_good', seed: 'solo_good', choiceIndex: 0 },
  { name: '独行 NORMAL', id: 'solo', finalEvent: 'route_solo_end_choice', ending: 'solo_normal', seed: 'solo_normal', choiceIndex: 1 },
  { name: '独行 BAD', id: 'solo', finalEvent: 'route_solo_end_choice', ending: 'solo_bad', seed: 'solo_bad', choiceIndex: 2 },
  { name: '真结局 TRUE', id: 'solo', finalEvent: 'route_solo_end_choice', ending: 'true_ending', seed: 'true_ending' },
];
if(SCENARIOS.length !== 16) throw new Error(`英文结局路径应为 16 条，实际 ${SCENARIOS.length}`);

// 专有名词白名单：一行一条，只做「原文包含」过滤；保留中文的专有名词才写进来。
const ALLOW_FILE = path.join(__dirname, '..', 'tools', 'i18n-dom-allow.txt');
const ALLOW = fs.existsSync(ALLOW_FILE)
  ? fs.readFileSync(ALLOW_FILE, 'utf8').split(/\r?\n/).map(line => line.replace(/\s+#.*$/, '').trim()).filter(line => line && !line.startsWith('#'))
  : [];
function residualChinese(text){
  let out = String(text);
  for(const allow of ALLOW) out = out.split(allow).join('');
  return out.replace(/[^\u4e00-\u9fff]/g, '').length > 0;
}

async function waitForStableEnding(page){
  const deadline = Date.now() + 25000;
  let stableMs = 0;
  while(Date.now() < deadline){
    const call = page.locator('#incoming-call.active');
    if(await call.isVisible().catch(() => false)){
      // v0.9.50：只给 1.5s 点击窗口；结局屏盖在上面时 Playwright 的可操作性等待会拖满
      // 默认 30s，两个来电就能把 70s 用例拖死（实测独行 GOOD 超时）。失败再走 DOM 点击兜底。
      await page.locator('[data-call="decline"]').click({ timeout: 1500 }).catch(() => {});
      if(await call.isVisible().catch(() => false)){
        await page.evaluate(() => document.querySelector('#incoming-call.active [data-call="decline"]')?.click()).catch(() => {});
      }
      stableMs = 0;
      await page.waitForTimeout(200);
      continue;
    }
    const active = await page.locator('#ending-screen').evaluate(el => el.classList.contains('active')).catch(() => false);
    if(active){
      stableMs += 200;
      if(stableMs >= 3000) return;
    } else {
      stableMs = 0;
    }
    await page.waitForTimeout(200);
  }
  throw new Error('结局屏未稳定，可能仍有来电覆盖');
}

// 收集整个页面里「可见且没有子元素」的中文文本；返回去重后的数组
async function collectVisibleChinese(page, scope){
  return page.evaluate(({ scope, allow }) => {
    const strip = text => {
      let out = String(text);
      for(const item of allow) out = out.split(item).join('');
      return out;
    };
    const root = scope ? document.querySelector(scope) : document.body;
    if(!root) return [];
    const found = new Set();
    for(const el of root.querySelectorAll('*')){
      if(el.closest('script, style, [data-i18n-skip]')) continue;
      if(el.childElementCount !== 0 || el.offsetParent === null) continue;
      const text = (el.textContent || '').trim();
      if(!text) continue;
      if(/[\u4e00-\u9fff]/.test(strip(text))) found.add(text);
    }
    return [...found];
  }, { scope, allow: ALLOW });
}

// 把所有可见元素的字号按「当前计算值」整体放大一倍（等价浏览器 200% 文字缩放）
async function applyTextScale200(page){
  await page.evaluate(() => {
    const items = [];
    for(const el of document.body.querySelectorAll('*')){
      if(el.dataset && el.dataset.font200 === '1') continue;   // 同一条用例只放大一次，避免隐藏屏先放大、显示后再放大成 400%
      const style = getComputedStyle(el);
      if(style.display === 'none' || style.visibility === 'hidden') continue;
      const size = parseFloat(style.fontSize);
      if(Number.isFinite(size) && size > 0) items.push([el, size]);
    }
    // 先全部取完再写，避免父元素先放大导致子元素被重复翻倍
    for(const [el, size] of items){ el.style.fontSize = (size * 2) + 'px'; if(el.dataset) el.dataset.font200 = '1'; }
  });
  await page.waitForTimeout(250);
}

// 检查按钮/对话框是否横向溢出、是否跑出视口；返回可读问题列表
async function layoutIssues(page, selectors){
  return page.evaluate(({ selectors }) => {
    const issues = [];
    const vw = window.innerWidth, vh = window.innerHeight;
    const visible = el => el && el.offsetParent !== null && el.getBoundingClientRect().width > 0;
    const labelOf = el => (el.id ? '#' + el.id : el.tagName.toLowerCase() + (el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\s+/).join('.') : ''));
    // 可滚动祖先（例如结局屏本身 overflow-y:auto）：只要内容能滚到，就不算「跑出视口」
    const inScrollable = el => {
      for(let p = el.parentElement; p && p !== document.body; p = p.parentElement){
        const st = getComputedStyle(p);
        if(/(auto|scroll)/.test(st.overflowY + ' ' + st.overflowX) && (p.scrollHeight > p.clientHeight + 2 || p.scrollWidth > p.clientWidth + 2)) return true;
      }
      return false;
    };
    for(const selector of selectors){
      for(const el of document.querySelectorAll(selector)){
        if(!visible(el)) continue;
        const box = el.getBoundingClientRect();
        const label = labelOf(el);
        const scrollable = inScrollable(el);
        if(box.left < -1 || box.right > vw + 1) issues.push(`${label} 横向跑出视口 left=${box.left.toFixed(1)} right=${box.right.toFixed(1)} vw=${vw}`);
        if(!scrollable && (box.top < -1 || box.bottom > vh + 1)) issues.push(`${label} 纵向跑出视口 top=${box.top.toFixed(1)} bottom=${box.bottom.toFixed(1)} vh=${vh}`);
        if(el.scrollWidth > el.clientWidth + 2 && getComputedStyle(el).overflowX === 'visible'){
          issues.push(`${label} 内容横向溢出 scrollWidth=${el.scrollWidth} clientWidth=${el.clientWidth}`);
        }
        // 按钮里的文字节点不能超出按钮边框
        if(el.matches('button, [data-narrator-choice], .chat-opt')){
          for(const child of el.querySelectorAll('*')){
            if(child.childElementCount !== 0) continue;
            const c = child.getBoundingClientRect();
            if(c.width > 0 && (c.left < box.left - 1 || c.right > box.right + 1)) issues.push(`${label} 内文字溢出文字框`);
          }
        }
      }
    }
    return [...new Set(issues)];
  }, { selectors });
}

async function seedScenario(page, seed){
  await page.evaluate((seed) => {
    const s = window.__neonTest.engine.state;
    const resetAffection = who => { s.affection[who] = 0; };
    switch(seed){
      case 'shenyan_good':
        s.flags.shenyan_resist = 1; s.flags.shenyan_awaken = 1;
        delete s.flags.shenyan_obey; delete s.flags.shenyan_deny;
        resetAffection('shenyan');
        s.collected = (s.collected || []).filter(id => id !== 'memento_pen');
        break;
      case 'luci_good':
        s.flags.luci_confess = 1; s.flags.luci_stop = 1;
        delete s.flags.luci_avoid; delete s.flags.luci_letgo; delete s.flags.luci_giveup;
        resetAffection('luci');
        s.collected = (s.collected || []).filter(id => id !== 'evidence_letter');
        break;
      case 'jiangyu_good':
        s.flags.jiangyu_hold = 1; s.flags.jiangyu_stand = 1;
        delete s.flags.jiangyu_leave; delete s.flags.jiangyu_silent;
        resetAffection('jiangyu');
        s.collected = (s.collected || []).filter(id => id !== 'evidence_lyrics');
        break;
      case 'shenyan_bad':
        s.flags.shenyan_deny = 1;
        delete s.flags.shenyan_resist; delete s.flags.shenyan_awaken; delete s.flags.shenyan_obey;
        resetAffection('shenyan');
        s.collected = (s.collected || []).filter(id => id !== 'memento_pen');
        break;
      case 'luci_bad':
        s.flags.luci_giveup = 1;
        delete s.flags.luci_confess; delete s.flags.luci_stop; delete s.flags.luci_chase; delete s.flags.luci_avoid; delete s.flags.luci_letgo;
        resetAffection('luci');
        s.collected = (s.collected || []).filter(id => id !== 'evidence_letter');
        break;
      case 'shenyan_hidden':
        s.flags.shenyan_resist = 1; s.flags.shenyan_awaken = 1;
        delete s.flags.shenyan_obey; delete s.flags.shenyan_deny;
        resetAffection('shenyan');
        s.collected = s.collected || [];
        if(!s.collected.includes('memento_pen')) s.collected.push('memento_pen');
        break;
      case 'luci_normal':
        s.flags.luci_confess = 1; s.flags.luci_stop = 1;
        delete s.flags.luci_chase; delete s.flags.luci_avoid; delete s.flags.luci_letgo; delete s.flags.luci_giveup;
        resetAffection('luci');
        s.collected = (s.collected || []).filter(id => id !== 'evidence_letter');
        break;
      case 'shenyan_normal':
        s.flags.shenyan_obey = 1;
        delete s.flags.shenyan_resist; delete s.flags.shenyan_awaken; delete s.flags.shenyan_deny;
        resetAffection('shenyan');
        s.collected = (s.collected || []).filter(id => id !== 'memento_pen');
        break;
      case 'luci_hidden':
        s.flags.luci_confess = 1; s.flags.luci_stop = 1;
        delete s.flags.luci_chase; delete s.flags.luci_avoid; delete s.flags.luci_letgo; delete s.flags.luci_giveup;
        resetAffection('luci');
        s.collected = s.collected || [];
        if(!s.collected.includes('evidence_letter')) s.collected.push('evidence_letter');
        break;
      case 'jiangyu_normal':
        s.flags.jiangyu_leave = 1;
        delete s.flags.jiangyu_hold; delete s.flags.jiangyu_stand; delete s.flags.jiangyu_silent;
        resetAffection('jiangyu');
        s.collected = (s.collected || []).filter(id => id !== 'evidence_lyrics');
        break;
      case 'jiangyu_bad':
        s.flags.jiangyu_leave = 1;
        delete s.flags.jiangyu_hold; delete s.flags.jiangyu_stand; delete s.flags.jiangyu_silent;
        resetAffection('jiangyu');
        s.collected = (s.collected || []).filter(id => id !== 'evidence_lyrics');
        break;
      case 'jiangyu_hidden':
        s.flags.jiangyu_hold = 1; s.flags.jiangyu_stand = 1;
        delete s.flags.jiangyu_leave; delete s.flags.jiangyu_silent;
        resetAffection('jiangyu');
        s.collected = s.collected || [];
        if(!s.collected.includes('evidence_lyrics')) s.collected.push('evidence_lyrics');
        break;
      case 'solo_good':
        s.achievements = {};
        s.collected = [];
        s.personality = s.personality || {}; s.personality.independent = 0;
        delete s.flags.solo_accept; delete s.flags.solo_bad; delete s.flags.solo_independent;
        break;
      case 'solo_normal':
        s.achievements = {}; s.collected = [];
        s.personality = s.personality || {}; s.personality.independent = 0;
        delete s.flags.solo_independent; delete s.flags.solo_accept; delete s.flags.solo_bad;
        break;
      case 'solo_bad':
        s.achievements = {}; s.collected = [];
        s.personality = s.personality || {}; s.personality.independent = 0;
        delete s.flags.solo_independent; delete s.flags.solo_accept; delete s.flags.solo_bad;
        break;
      case 'true_ending': {
        const keys = Object.keys(window.__neonTest.engine.story.achievements).slice(0, 9);
        s.achievements = Object.fromEntries(keys.map(key => [key, true]));
        break;
      }
      default:
        throw new Error('未知 seed: ' + seed);
    }
  }, seed);
}

test.describe('英文模式 16 个具体结局 + 中文残留 + 200% 字号', () => {
  test.setTimeout(70000);
  test.use({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });

  for(const scenario of SCENARIOS){
    test(`${scenario.name}（${scenario.ending}）：英文 DOM 无中文 + 200% 不溢出`, async ({ page }) => {
      const pageErrors = [];
      page.on('pageerror', error => pageErrors.push(String(error).slice(0, 300)));
      await page.goto('/?debug=1');
      await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine, null, { timeout: 20000 });
      await page.evaluate(() => { try { localStorage.clear(); } catch(_) {} });
      await page.locator('#lock-screen').click();
      await expect(page.locator('#home-screen')).toHaveClass(/active/);

      // 切英文：源码页会同步加载 14 个译包，evaluate 会等待 setLang 返回的 Promise
      await page.evaluate(() => window.I18N.setLang('en-US'));
      await page.waitForFunction(() => window.I18N.getLang() === 'en-US', null, { timeout: 15000 });

      // 真实路线选择
      await page.evaluate(() => window.__neonTest.engine.scheduleEvent('route_choice_trigger'));
      await expect(page.locator('#route-choice-modal')).toBeVisible({ timeout: 5000 });
      await page.locator(`#route-choice-modal [data-route="${scenario.id}"]`).click();
      await expect.poll(() => page.evaluate(() => window.__neonTest.engine.state.route)).toBe(scenario.id);

      // 只补正常游玩可达的前置状态
      await seedScenario(page, scenario.seed);

      // 最终事件 → 真实最终抉择
      await page.evaluate(({ eventId }) => {
        const engine = window.__neonTest.engine;
        engine.state.day = Number(engine.story.finaleGate) || 13;
        engine.scheduleEvent(eventId);
      }, { eventId: scenario.finalEvent });
      const modal = page.locator('#narrator-choice-modal');
      await expect(modal).toBeVisible({ timeout: 10000 });
      await expect(modal).toContainText('Your final choice');

      // 对话框内不允许中文
      const dialogLeaks = await collectVisibleChinese(page, '#narrator-choice-modal');
      expect(dialogLeaks, `最终抉择对话框中文残留：${dialogLeaks.join(' ｜ ')}`).toEqual([]);

      // 200% 字号：对话框和按钮
      await applyTextScale200(page);
      const dialogIssues = await layoutIssues(page, ['#narrator-choice-modal', '#narrator-choice-modal button', '#narrator-choice-modal [data-narrator-choice]']);
      expect(dialogIssues, `200% 字号对话框溢出：\n${dialogIssues.join('\n')}`).toEqual([]);

      // 点击真实选项，等结局稳定
      await modal.locator(`[data-narrator-choice="${scenario.choiceIndex ?? 0}"]`).click();
      await waitForStableEnding(page);
      await expect(page.locator('#ending-screen')).toHaveClass(/active/, { timeout: 10000 });
      expect(await page.evaluate(() => window.__neonTest.engine.state.lastEndingId)).toBe(scenario.ending);

      // 结局屏 200% 字号：按钮/正文
      await applyTextScale200(page);
      const endingLeaks = await collectVisibleChinese(page, '#ending-screen');
      expect(endingLeaks, `结局屏中文残留：${endingLeaks.join(' ｜ ')}`).toEqual([]);
      const endingIssues = await layoutIssues(page, ['#ending-screen .ending-content', '#ending-screen button', '#ending-screen .ending-title', '#ending-screen .ending-text']);
      expect(endingIssues, `200% 字号结局屏溢出：\n${endingIssues.join('\n')}`).toEqual([]);

      expect(pageErrors, `pageerror: ${pageErrors.join(' | ')}`).toEqual([]);
      console.log(`[en-all-endings] ${scenario.name} OK ending=${scenario.ending} CJK=${endingLeaks.length} overflow=${endingIssues.length}`);
    });
  }
});
