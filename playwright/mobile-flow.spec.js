const { test, expect } = require('@playwright/test');

// v0.9.39：390×844 移动端全流程回归。
// 每条路线固定 6 步：新游戏 → 选路线 → 最终关键选择 → 结局 → 手动存档 → 刷新后读档。
// 前三条路线只锁结局前缀，随后十六条锁具体 GOOD/BAD/HIDDEN/NORMAL/TRUE：
// - 沈砚之 GOOD：预置 shenyan_resist / shenyan_awaken，清掉负面 flag 与隐藏收集品；
// - 陆辞 GOOD：预置 luci_confess / luci_stop，清掉负面 flag、隐藏收集品与好感；
// - 江屿 GOOD：预置 jiangyu_hold / jiangyu_stand，清掉负面 flag、隐藏收集品与好感；
// - 沈砚之 BAD：预置 shenyan_deny，清掉正面 flag、隐藏收集品与好感，最终选「默默忍受」；
// - 陆辞 BAD：预置 luci_giveup，清掉正面 flag、隐藏收集品与好感，最终选「错过时机」；
// - 沈砚之 HIDDEN：预置正常游玩可得的好感分支 flag，并带上隐藏收集品 memento_pen；
// - 陆辞 NORMAL：预置两条正面 flag，但最终选「错过时机」，正负相抵落到 NORMAL；
// - 沈砚之 NORMAL：预置正常游玩可得的 shenyan_obey，最终仍选「confront」，正负相抵落到 NORMAL；
// - 陆辞 HIDDEN：预置好结局两条 flag 并带上隐藏收集品 evidence_letter；
// - 江屿 NORMAL：预置正常游玩可得的 jiangyu_leave，最终仍选「留下」，正负相抵落到 NORMAL；
// - 江屿 BAD：预置 jiangyu_leave，最终选「离开」，负面 flag 直接落到 BAD；
// - 江屿 HIDDEN：好结局 flag + 真实隐藏收集品 evidence_lyrics，不写任何 hidden 标记；
// - 独行 GOOD：清空成就，最终选「感谢，但婉拒所有暧昧」，由真实选项写入 solo_independent；
// - 独行 NORMAL：同样清空成就，最终选「接受帮助，保持距离」，写入 solo_accept；
// - 独行 BAD：同样清空成就，最终选「那我先走了」，写入 solo_bad；
// - 真结局 TRUE：预置 9 个成就（15 个的 60% 向上取整），路线 solo。
// 只预置「玩家正常游玩也能拿到的前置状态」，不改剧情正文、不改结局阈值。
// 读档后可能还有路线遗留的来电，且来电可能晚于结局屏出现。
// 等到「结局屏 active 且连续 3 秒没有来电」再断言，避免被后续来电盖住。
async function waitForStableEnding(page){
  const deadline = Date.now() + 25000;
  let stableMs = 0;
  while(Date.now() < deadline){
    const call = page.locator('#incoming-call.active');
    if(await call.isVisible().catch(() => false)){
      await page.locator('[data-call="decline"]').click().catch(() => {});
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
  throw new Error('读档后结局屏未稳定，可能仍有来电覆盖');
}

const SCENARIOS = [
  { name: '沈砚之线', id: 'shenyan', finalEvent: 'route_shenyan_end_check', prefix: 'shenyan_' },
  { name: '陆辞线', id: 'luci', finalEvent: 'route_luci_end_check', prefix: 'luci_' },
  { name: '江屿线', id: 'jiangyu', finalEvent: 'route_jiangyu_end_check', prefix: 'jiangyu_' },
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

// 用户口径 16/16：17 个结局中排除 solo_hidden（需 10 件收集品），其余 16 条都必须有具体断言。
const SPECIFIC_ENDINGS = SCENARIOS.filter(s => s.ending).map(s => s.ending);
const UNIQUE_SPECIFIC_ENDINGS = [...new Set(SPECIFIC_ENDINGS)];
if(UNIQUE_SPECIFIC_ENDINGS.length !== 16){
  throw new Error(`具体结局断言应为 16 条，实际 ${UNIQUE_SPECIFIC_ENDINGS.length}：${UNIQUE_SPECIFIC_ENDINGS.join(',')}`);
}

test.describe('移动端全流程（390×844）', () => {
  test.setTimeout(60000);
  // 只在 Chromium 项目运行；Firefox/WebKit 由 playwright.config.js 的 testIgnore 排除。
  test.use({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
  });

  for (const scenario of SCENARIOS) {
    test(`${scenario.name}：新游戏→选路线→关键选择→结局→存档→读档`, async ({ page }) => {
      const pageErrors = [];
      page.on('pageerror', error => pageErrors.push(String(error).slice(0, 300)));
      let passed = 0;

      await page.goto('/');
      await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine, null, { timeout: 20000 });
      await expect(page.locator('#lock-screen')).toHaveClass(/active/);
      await page.locator('#lock-screen').click();
      await expect(page.locator('#home-screen')).toHaveClass(/active/);
      passed++;

      // 选路线：调度真实 route_choice_trigger，点击路线弹窗按钮。
      await page.evaluate(() => window.__neonTest.engine.scheduleEvent('route_choice_trigger'));
      await expect(page.locator('#route-choice-modal')).toBeVisible({ timeout: 5000 });
      await page.locator(`#route-choice-modal [data-route="${scenario.id}"]`).click();
      await expect.poll(() => page.evaluate(() => window.__neonTest.engine.state.route)).toBe(scenario.id);
      passed++;

      // 具体结局的前置状态：只补正常玩法可获得的 flag / 成就，不改正文。
      if(scenario.seed === 'shenyan_good'){
        await page.evaluate(() => {
          const s = window.__neonTest.engine.state;
          s.flags.shenyan_resist = 1;
          s.flags.shenyan_awaken = 1;
          delete s.flags.shenyan_obey;
          delete s.flags.shenyan_deny;
          s.affection.shenyan = 0;
          s.collected = (s.collected || []).filter(id => id !== 'memento_pen');
        });
      }
      if(scenario.seed === 'luci_good'){
        await page.evaluate(() => {
          const s = window.__neonTest.engine.state;
          s.flags.luci_confess = 1;
          s.flags.luci_stop = 1;
          delete s.flags.luci_avoid;
          delete s.flags.luci_letgo;
          delete s.flags.luci_giveup;
          s.affection.luci = 0;
          s.collected = (s.collected || []).filter(id => id !== 'evidence_letter');
        });
      }
      if(scenario.seed === 'jiangyu_good'){
        await page.evaluate(() => {
          const s = window.__neonTest.engine.state;
          s.flags.jiangyu_hold = 1;
          s.flags.jiangyu_stand = 1;
          delete s.flags.jiangyu_leave;
          delete s.flags.jiangyu_silent;
          s.affection.jiangyu = 0;
          s.collected = (s.collected || []).filter(id => id !== 'evidence_lyrics');
        });
      }
      if(scenario.seed === 'shenyan_bad'){
        await page.evaluate(() => {
          const s = window.__neonTest.engine.state;
          // 正常游玩可达的负面 flag：替沈砚之解释后进入 BAD 分支。
          s.flags.shenyan_deny = 1;
          delete s.flags.shenyan_resist;
          delete s.flags.shenyan_awaken;
          delete s.flags.shenyan_obey;
          s.affection.shenyan = 0;
          s.collected = (s.collected || []).filter(id => id !== 'memento_pen');
        });
      }
      if(scenario.seed === 'luci_bad'){
        await page.evaluate(() => {
          const s = window.__neonTest.engine.state;
          // 正常游玩可达的负面 flag：在雨里等到天亮后错过时机。
          s.flags.luci_giveup = 1;
          delete s.flags.luci_confess;
          delete s.flags.luci_stop;
          delete s.flags.luci_chase;
          delete s.flags.luci_avoid;
          delete s.flags.luci_letgo;
          s.affection.luci = 0;
          s.collected = (s.collected || []).filter(id => id !== 'evidence_letter');
        });
      }
      if(scenario.seed === 'shenyan_hidden'){
        await page.evaluate(() => {
          const s = window.__neonTest.engine.state;
          // 正常游玩可达：走好结局分支，并拿到沈砚之线的隐藏收集品「钢笔」。
          s.flags.shenyan_resist = 1;
          s.flags.shenyan_awaken = 1;
          delete s.flags.shenyan_obey;
          delete s.flags.shenyan_deny;
          s.affection.shenyan = 0;
          s.collected = s.collected || [];
          if(!s.collected.includes('memento_pen')) s.collected.push('memento_pen');
        });
      }
      if(scenario.seed === 'luci_normal'){
        await page.evaluate(() => {
          const s = window.__neonTest.engine.state;
          // 正常游玩可达：两条正面 flag 都在，但最终错过时机，正负相抵落到 NORMAL。
          s.flags.luci_confess = 1;
          s.flags.luci_stop = 1;
          delete s.flags.luci_chase;
          delete s.flags.luci_avoid;
          delete s.flags.luci_letgo;
          delete s.flags.luci_giveup;
          s.affection.luci = 0;
          s.collected = (s.collected || []).filter(id => id !== 'evidence_letter');
        });
      }
      if(scenario.seed === 'shenyan_normal'){
        await page.evaluate(() => {
          const s = window.__neonTest.engine.state;
          // 正常游玩可达：先在雨里配合他（obey），最后仍选择 confront；
          // 一正一负相抵且没有钢笔，按 computeEnding 落到 NORMAL。
          s.flags.shenyan_obey = 1;
          delete s.flags.shenyan_resist;
          delete s.flags.shenyan_awaken;
          delete s.flags.shenyan_deny;
          s.affection.shenyan = 0;
          s.collected = (s.collected || []).filter(id => id !== 'memento_pen');
        });
      }
      if(scenario.seed === 'luci_hidden'){
        await page.evaluate(() => {
          const s = window.__neonTest.engine.state;
          // 正常游玩可达：走好结局分支，并拿到陆辞线的隐藏收集品「未寄出的信」。
          s.flags.luci_confess = 1;
          s.flags.luci_stop = 1;
          delete s.flags.luci_chase;
          delete s.flags.luci_avoid;
          delete s.flags.luci_letgo;
          delete s.flags.luci_giveup;
          s.affection.luci = 0;
          s.collected = s.collected || [];
          if(!s.collected.includes('evidence_letter')) s.collected.push('evidence_letter');
        });
      }
      if(scenario.seed === 'jiangyu_normal'){
        await page.evaluate(() => {
          const s = window.__neonTest.engine.state;
          // 正常游玩可达：先在排练室让他一个人静一静（leave），最后仍选择留下；
          // 一正一负相抵且没有歌词手稿，按 computeEnding 落到 NORMAL。
          s.flags.jiangyu_leave = 1;
          delete s.flags.jiangyu_hold;
          delete s.flags.jiangyu_stand;
          delete s.flags.jiangyu_silent;
          s.affection.jiangyu = 0;
          s.collected = (s.collected || []).filter(id => id !== 'evidence_lyrics');
        });
      }
      if(scenario.seed === 'jiangyu_bad'){
        await page.evaluate(() => {
          const s = window.__neonTest.engine.state;
          // 正常游玩可达：同一条负面 flag，最终选择离开，badCount >= goodCount 落到 BAD。
          s.flags.jiangyu_leave = 1;
          delete s.flags.jiangyu_hold;
          delete s.flags.jiangyu_stand;
          delete s.flags.jiangyu_silent;
          s.affection.jiangyu = 0;
          s.collected = (s.collected || []).filter(id => id !== 'evidence_lyrics');
        });
      }
      if(scenario.seed === 'jiangyu_hidden'){
        await page.evaluate(() => {
          const s = window.__neonTest.engine.state;
          // 正常游玩可达：好结局两条正面 flag + 真实隐藏收集品「《夏》的歌词手稿」。
          // 不写 jiangyu_hidden 之类的标记；隐藏判定只走 collected/好感 19 这条真实路径。
          s.flags.jiangyu_hold = 1;
          s.flags.jiangyu_stand = 1;
          delete s.flags.jiangyu_leave;
          delete s.flags.jiangyu_silent;
          s.affection.jiangyu = 0;
          s.collected = s.collected || [];
          if(!s.collected.includes('evidence_lyrics')) s.collected.push('evidence_lyrics');
        });
      }
      if(scenario.seed === 'solo_good'){
        await page.evaluate(() => {
          const s = window.__neonTest.engine.state;
          // 独行 GOOD 不是真结局：清空成就（<9），也不要有 10 件收集品 / 独立 12。
          // 最终选「感谢，但婉拒所有暧昧」，由真实选项写入 solo_independent。
          s.achievements = {};
          s.collected = (s.collected || []).filter(() => false);
          s.personality = s.personality || {};
          s.personality.independent = 0;
          delete s.flags.solo_accept;
          delete s.flags.solo_bad;
        });
      }
      if(scenario.seed === 'solo_normal'){
        await page.evaluate(() => {
          const s = window.__neonTest.engine.state;
          // 独行 NORMAL：清空成就/收集品，避免 true_ending 与 solo_hidden 抢先命中。
          s.achievements = {};
          s.collected = [];
          s.personality = s.personality || {};
          s.personality.independent = 0;
          delete s.flags.solo_independent;
          delete s.flags.solo_accept;
          delete s.flags.solo_bad;
        });
      }
      if(scenario.seed === 'solo_bad'){
        await page.evaluate(() => {
          const s = window.__neonTest.engine.state;
          // 独行 BAD：同样清空成就/收集品，最终选「那我先走了」写入 solo_bad。
          s.achievements = {};
          s.collected = [];
          s.personality = s.personality || {};
          s.personality.independent = 0;
          delete s.flags.solo_independent;
          delete s.flags.solo_accept;
          delete s.flags.solo_bad;
        });
      }
      if(scenario.seed === 'true_ending'){
        await page.evaluate(() => {
          const engine = window.__neonTest.engine;
          const keys = Object.keys(engine.story.achievements).slice(0, 9);
          const achievements = {};
          keys.forEach(key => { achievements[key] = true; });
          engine.state.achievements = achievements;
        });
      }

      // 关键选择：把日期拨到 finaleGate，再调度真实最终抉择事件；点击第一项。
      await page.evaluate(({ eventId }) => {
        const engine = window.__neonTest.engine;
        engine.state.day = Number(engine.story.finaleGate) || 13;
        engine.scheduleEvent(eventId);
      }, { eventId: scenario.finalEvent });
      const narratorModal = page.locator('#narrator-choice-modal');
      await expect(narratorModal).toBeVisible({ timeout: 10000 });
      await expect(narratorModal).toContainText('你的最后抉择');
      await narratorModal.locator(`[data-narrator-choice="${scenario.choiceIndex ?? 0}"]`).click();
      passed++;

      // 结局：前缀场景锁前缀；具体场景锁 ending id 与关键 flag。
      await expect(page.locator('#ending-screen')).toHaveClass(/active/, { timeout: 10000 });
      const endingId = await page.evaluate(() => window.__neonTest.engine.state.lastEndingId);
      if(scenario.ending) expect(endingId).toBe(scenario.ending);
      else expect(endingId).toMatch(new RegExp(`^${scenario.prefix}`));

      const assertKeyState = async () => {
        const state = await page.evaluate(() => ({
          route: window.__neonTest.engine.state.route,
          ending: window.__neonTest.engine.state.lastEndingId,
          flags: { ...window.__neonTest.engine.state.flags },
          collected: [...(window.__neonTest.engine.state.collected || [])],
          achievementCount: Object.keys(window.__neonTest.engine.state.achievements || {}).length,
        }));
        expect(state.ending).toBe(endingId);
        if(scenario.seed === 'shenyan_good'){
          expect(state.flags.shenyan_choice).toBe('confront');
          expect(state.flags.shenyan_resist).toBe(1);
          expect(state.flags.shenyan_awaken).toBe(1);
        }
        if(scenario.seed === 'luci_good'){
          expect(state.flags.luci_choice).toBe('accept');
          expect(state.flags.luci_confess).toBe(1);
          expect(state.flags.luci_stop).toBe(1);
        }
        if(scenario.seed === 'jiangyu_good'){
          expect(state.flags.jiangyu_choice).toBe('stay');
          expect(state.flags.jiangyu_hold).toBe(1);
          expect(state.flags.jiangyu_stand).toBe(1);
        }
        if(scenario.seed === 'shenyan_bad'){
          expect(state.flags.shenyan_choice).toBe('endure');
          expect(state.flags.shenyan_deny).toBe(1);
          expect(state.flags.shenyan_resist).toBeUndefined();
        }
        if(scenario.seed === 'luci_bad'){
          expect(state.flags.luci_choice).toBe('miss');
          expect(state.flags.luci_giveup).toBe(1);
          expect(state.flags.luci_confess).toBeUndefined();
        }
        if(scenario.seed === 'shenyan_hidden'){
          expect(state.flags.shenyan_choice).toBe('confront');
          expect(state.flags.shenyan_resist).toBe(1);
          expect(state.flags.shenyan_awaken).toBe(1);
          expect(state.collected).toContain('memento_pen');
        }
        if(scenario.seed === 'luci_normal'){
          expect(state.flags.luci_choice).toBe('miss');
          expect(state.flags.luci_confess).toBe(1);
          expect(state.flags.luci_stop).toBe(1);
          expect(state.flags.luci_avoid).toBeUndefined();
          expect(state.flags.luci_letgo).toBeUndefined();
          expect(state.flags.luci_giveup).toBeUndefined();
        }
        if(scenario.seed === 'shenyan_normal'){
          expect(state.flags.shenyan_choice).toBe('confront');
          expect(state.flags.shenyan_obey).toBe(1);
          expect(state.flags.shenyan_resist).toBeUndefined();
          expect(state.flags.shenyan_awaken).toBeUndefined();
          expect(state.collected).not.toContain('memento_pen');
        }
        if(scenario.seed === 'luci_hidden'){
          expect(state.flags.luci_choice).toBe('accept');
          expect(state.flags.luci_confess).toBe(1);
          expect(state.flags.luci_stop).toBe(1);
          expect(state.collected).toContain('evidence_letter');
        }
        if(scenario.seed === 'jiangyu_normal'){
          expect(state.flags.jiangyu_choice).toBe('stay');
          expect(state.flags.jiangyu_leave).toBe(1);
          expect(state.flags.jiangyu_hold).toBeUndefined();
          expect(state.flags.jiangyu_stand).toBeUndefined();
          expect(state.collected).not.toContain('evidence_lyrics');
        }
        if(scenario.seed === 'jiangyu_bad'){
          expect(state.flags.jiangyu_choice).toBe('leave');
          expect(state.flags.jiangyu_leave).toBe(1);
          expect(state.flags.jiangyu_hold).toBeUndefined();
          expect(state.flags.jiangyu_stand).toBeUndefined();
        }
        if(scenario.seed === 'jiangyu_hidden'){
          expect(state.flags.jiangyu_choice).toBe('stay');
          expect(state.flags.jiangyu_hold).toBe(1);
          expect(state.flags.jiangyu_stand).toBe(1);
          expect(state.collected).toContain('evidence_lyrics');
          expect(state.flags.jiangyu_hidden).toBeUndefined();
        }
        if(scenario.seed === 'solo_good'){
          expect(state.flags.solo_independent).toBe(1);
          expect(state.flags.solo_accept).toBeUndefined();
          expect(state.flags.solo_bad).toBeUndefined();
          expect(state.achievementCount).toBeLessThan(9);
        }
        if(scenario.seed === 'solo_normal'){
          expect(state.flags.solo_accept).toBe(1);
          expect(state.flags.solo_independent).toBeUndefined();
          expect(state.flags.solo_bad).toBeUndefined();
          expect(state.achievementCount).toBeLessThan(9);
        }
        if(scenario.seed === 'solo_bad'){
          expect(state.flags.solo_bad).toBe(1);
          expect(state.flags.solo_independent).toBeUndefined();
          expect(state.flags.solo_accept).toBeUndefined();
          expect(state.achievementCount).toBeLessThan(9);
        }
        if(scenario.seed === 'true_ending'){
          expect(state.route).toBe('solo');
          expect(state.flags.solo_independent).toBe(1);
          expect(state.achievementCount).toBeGreaterThanOrEqual(9);
        }
        return state;
      };
      await assertKeyState();
      passed++;

      // 存档：从结局屏回主屏，用存档 App 的「写入」按钮写 slot1。
      await page.evaluate(() => window.showScreen('home'));
      // 结局落地时可能正播「时间推进」遮罩，等它退场再点图标；真实玩家同样要等。
      await expect(page.locator('#time-adv')).toBeHidden({ timeout: 6000 }).catch(() => {});
      await page.locator('#app-grid [data-app="saves"]').click();
      await expect(page.locator('#saves-app')).toHaveClass(/active/);
      await page.locator('[data-save-action="write"][data-slot="slot1"]').click();
      await expect(page.locator('#toast')).toContainText('已保存到');
      await expect.poll(() => page.evaluate(() => window.__neonTest.engine.hasSave('slot1'))).toBe(true);
      passed++;

      // 读档：刷新后从存档 App 读取 slot1，应恢复同一路线、同一结局与关键 flag。
      await page.reload();
      await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine, null, { timeout: 20000 });
      // 存档发生在结局后，读回时可能还有路线遗留的来电。这里只做「有就挂断」，
      // 不把出现来电当成读档前置条件：三项目并发时恢复较慢，硬等会让用例假失败。
      await page.waitForFunction(() => document.querySelector('#incoming-call.active') || document.querySelector('#ending-screen.active'), null, { timeout: 2000 }).catch(() => {});
      if(await page.locator('#incoming-call.active').isVisible().catch(() => false)){
        await page.locator('[data-call="decline"]').click();
      }
      // 来电挂断后不保证回到锁屏；读档入口在存档 App，直接回主屏打开。
      await page.evaluate(() => window.showScreen('home'));
      await expect(page.locator('#home-screen')).toHaveClass(/active/);
      await page.locator('#app-grid [data-app="saves"]').click();
      await page.locator('[data-save-action="load"][data-slot="slot1"]').click();
      // 读档恢复的 pending interactions 里可能还有来电；来电可能晚于结局屏出现。
      await waitForStableEnding(page);
      await expect(page.locator('#ending-screen')).toHaveClass(/active/, { timeout: 10000 });
      const loaded = await assertKeyState();
      expect(loaded.route).toBe(scenario.id);
      passed++;

      expect(pageErrors, `pageerror: ${pageErrors.join(' | ')}`).toEqual([]);
      console.log(`[mobile-flow] ${scenario.name} 通过 ${passed}/6，ending=${endingId}，pageerror=${pageErrors.length}`);
    });
  }
});
