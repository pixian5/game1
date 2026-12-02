/* ===== v0.9.28：第 15 天冒烟公共启动/收尾 =====
 * 沈砚 / 陆辞 / 江屿+独行四份冒烟原本各复制一遍「起浏览器、等到引擎就绪、
 * 落结局屏、点按钮、走消息、收尾」的逻辑。这里抽成一份，行为与 v0.9.27 完全一致：
 * 每个用例仍 10 项断言、文案不变、失败仍以非 0 退出。
 * 调用方只传 cases（见 tools/lib/day15_cases.mjs）：
 *   await runDay15Smoke({ cases: SHENYAN_CASES });
 * 合并跑（7 个场景只起一次浏览器）见 tools/day15_all_smoke.mjs。
 */
import pw from '@playwright/test';
const { chromium } = pw;

export async function runDay15Smoke({ cases }){
  const BASE = process.env.TEST_BASE || 'http://127.0.0.1:4187';
  // 容器里的 Playwright 默认 headless-shell 常常缺；按 PW_EXECUTABLE_PATH 兜底（与 README 的跑法一致）
  const EXE = process.env.PW_EXECUTABLE_PATH || process.env.CHROME_PATH || '';
  const browser = await chromium.launch(EXE ? { headless: true, executablePath: EXE } : { headless: true });
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const errs = [];
  page.on('pageerror', e => errs.push('pageerror: ' + String(e).slice(0, 160)));
  page.on('console', m => { if(m.type() === 'error' && !/favicon|net::|Failed|quota/.test(m.text())) errs.push('console: ' + m.text().slice(0, 140)); });

  let pass = 0;
  const fails = [];
  function check(name, ok, detail=''){
    if(ok){ pass++; console.log('  ok  ' + name); }
    else { fails.push(name + (detail ? ' :: ' + detail : '')); console.log('FAIL  ' + name + (detail ? ' :: ' + detail : '')); }
  }
  const wait = ms => page.waitForTimeout(ms);
  // 角色发来的选择会落在会话里（narrator 的才弹模态框），所以要像真人一样先打开那个聊天
  const clickChoice = async () => {
    const modal = '#narrator-choice-modal button:not([data-back])';
    if(await page.locator(modal).count()){
      await page.locator(modal).first().click({ timeout: 3000 }).catch(() => {});
      return 'modal';
    }
    if(await page.locator('.chat-opt').count()){
      await page.locator('.chat-opt').first().click({ timeout: 3000 }).catch(() => {});
      return 'chat';
    }
    const conv = await page.evaluate(() => {
      const st = window.__neonTest.engine.state;
      const hit = Object.entries(st.conversations || {}).find(([, c]) => c && c.pendingChoice);
      return hit ? hit[0] : null;
    });
    if(conv){
      await page.click('[data-app="messages"]').catch(() => {});
      await wait(250);
      const sel = `[data-conv="${conv}"]`;
      if(await page.locator(sel).count()) await page.locator(sel).first().click().catch(() => {});
      await wait(250);
      if(await page.locator('.chat-opt').count()){
        await page.locator('.chat-opt').first().click({ timeout: 3000 }).catch(() => {});
        return 'conv';
      }
    }
    return null;
  };

  await page.goto(BASE + '/index.html', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => !!(window.__neonTest && window.__neonTest.engine), null, { timeout: 15000 });

  for(const { route, ending, startEvent, forbid, noChoice, expectEpi } of cases){
    const tag = `[${route}/${ending}]`;
    // 先把第 14 天标记成“已过完”，再落一次结局屏——这就是玩家过完第 14 天后的真实状态
    await page.evaluate(({ route, ending }) => {
      const e = window.__neonTest.engine;
      e.newGame();
      e.state.route = route;
      e.state.ended = false;
      e.state.day14Done = true;
      e.state.day15Done = false;
      e.state.afterEnding = false;
      e.state.afterEndingDay = 0;
      e.triggerEnding(ending);
    }, { route, ending });
    await wait(600);

    check(`${tag} 结局屏出现`, await page.locator('#ending-screen.active').count() > 0);
    check(`${tag} 「再往后一天」可见`, await page.locator('#btn-day14:not([hidden])').count() === 1);
    const label = await page.locator('#btn-day14 span').innerText();
    check(`${tag} 按钮文案变成「再往后一天」`, label.includes('再往后一天'), label);

    await page.click('#btn-day14');
    await wait(800);
    const after = await page.evaluate(() => ({
      screen: [...document.querySelectorAll('.screen.active')].map(s => s.id),
      day: window.__neonTest.engine.state.day,
      minute: window.__neonTest.engine.state.minute,
      ended: window.__neonTest.engine.state.ended,
      afterEnding: window.__neonTest.engine.state.afterEnding,
      afterEndingDay: window.__neonTest.engine.state.afterEndingDay,
    }));
    check(`${tag} 回到主屏 + 第 15 天 09:00`, after.screen.includes('home-screen') && after.day === 15 && after.minute === 540, JSON.stringify(after));
    check(`${tag} ended 关 / afterEnding 开 / 记在第 15 天`, after.ended === false && after.afterEnding === true && after.afterEndingDay === 15, JSON.stringify(after));
    const fired = await page.evaluate(({ startEvent, forbid }) => ({
      start: !!window.__neonTest.engine.state.firedEvents[startEvent],
      forbid: !!window.__neonTest.engine.state.firedEvents[forbid],
    }), { startEvent, forbid });
    check(`${tag} 走了第 15 天的正确开场`, fired.start && !fired.forbid, JSON.stringify(fired));

    let clicked = 0;
    for(let i = 0; i < 90; i++){
      if(await page.locator('#ending-screen.active').count()) break;
      if(noChoice) await wait(400);
      else if(await clickChoice()) clicked++;
      else await wait(400);
    }
    if(!clicked && !noChoice){
      const dbg = await page.evaluate(() => {
        const e = window.__neonTest.engine.state;
        return { pending: e.pendingMessages.length, fired: Object.keys(e.firedEvents).filter(k => k.startsWith('day15_')) };
      });
      console.log('    诊断：' + JSON.stringify(dbg));
    }
    const reached = await page.locator('#ending-screen.active').count() > 0;
    check(noChoice ? `${tag} 两段消息走完并收尾` : `${tag} 点到了选项并收尾`, noChoice ? reached : (clicked >= 1 && reached), 'clicked=' + clicked);
    const epi = await page.locator('#ending-epilogue-text').innerText();
    check(`${tag} 后日谈多出「第 15 天也已经过去」`, /第 15 天也已经过去/.test(epi), epi.slice(-40));
    if(expectEpi){
      check(`${tag} BAD 专属后日谈出现`, epi.includes(expectEpi), epi.slice(0, 60));
    }
    const st = await page.evaluate(() => ({ done: window.__neonTest.engine.state.day15Done, ended: window.__neonTest.engine.state.ended, id: window.__neonTest.engine.state.lastEndingId }));
    check(`${tag} 状态落定且结局 id 未被改`, st.done === true && st.ended === true && st.id === ending, JSON.stringify(st));
    check(`${tag} 过完第 15 天后按钮消失`, await page.locator('#btn-day14:not([hidden])').count() === 0);
  }

  await browser.close();
  console.log(`\n${pass} 项通过 / ${fails.length} 项失败`);
  if(errs.length) console.log('控制台异常：\n  ' + errs.slice(0, 6).join('\n  '));
  process.exit(fails.length || errs.length ? 1 : 0);
}
