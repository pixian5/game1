const { test, expect } = require('@playwright/test');

/* ===== 无障碍：主角档案编辑弹窗模态 + 选项按钮化 + 通知横幅按钮化（v0.9.174）=====
 * 扫描 ui/*.js 全部 closest 委托与直接 click 监听后，发现两处遗漏：
 * ① 主角档案编辑弹窗的颜色/称谓/性格问答仍是可点击 div，且遮罩屏无 dialog 语义、无焦点圈定、Esc 会误跳主屏；
 * ② 顶部通知横幅 .notif 是可点击 div（5 秒后自动消失），键盘无法聚焦打开会话。
 */

async function bootZh(page){
  await page.goto('/?debug=1');
  await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine, null, { timeout: 20000 });
  await page.click('#lock-screen');
  await page.evaluate(() => {
    const e = window.__neonTest.engine;
    e.state.day = 12;
    e.state.minute = 20 * 60;
    e.state.appsUnlocked = Object.fromEntries([...document.querySelectorAll('[data-app]')].map(el => [el.dataset.app, true]));
    document.getElementById('notif-stack').innerHTML = '';
    if(typeof muteNotifs === 'function') muteNotifs(0);
  });
  await page.evaluate(() => window.openApp('player'));
  await expect(page.locator('#player-app')).toHaveClass(/active/);
}

async function active(page){
  return page.evaluate(() => {
    const a = document.activeElement;
    return {
      tag: a ? a.tagName : null,
      id: a ? a.id : null,
      action: a && a.dataset ? (a.dataset.action || null) : null,
      peColor: a && a.dataset ? (a.dataset.peColor || null) : null,
      pePronoun: a && a.dataset ? (a.dataset.pePronoun || null) : null,
      peQuiz: a && a.dataset ? (a.dataset.peQuiz || null) : null,
      peIdx: a && a.dataset ? (a.dataset.peIdx || null) : null,
    };
  });
}

test('主角档案编辑弹窗：dialog 语义/背景 inert/焦点圈定/Esc 取消归还焦点（v0.9.174）', async ({ page }) => {
  await bootZh(page);

  await page.locator('#player-edit-btn').focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#player-edit-screen')).toHaveClass(/active/);
  const modal = page.locator('#player-edit-screen');
  await expect(modal).toHaveAttribute('role', 'dialog');
  await expect(modal).toHaveAttribute('aria-modal', 'true');
  await expect(modal).toHaveAttribute('aria-labelledby', 'player-edit-title');
  await expect(page.locator('#player-edit-title')).toHaveText('编辑主角档案');
  expect(await page.evaluate(() => document.getElementById('player-app').inert)).toBe(true);
  expect((await active(page)).id).toBe('pe-name');

  // Shift+Tab 从首个输入框回绕到最后一个按钮（保存），Tab 再回到首个输入框
  await page.keyboard.press('Shift+Tab');
  let a = await active(page);
  expect(a.tag).toBe('BUTTON');
  expect(a.action).toBe('save-player');
  await page.keyboard.press('Tab');
  expect((await active(page)).id).toBe('pe-name');

  // Esc 等同取消：回档案页，撤销背景 inert，焦点回编辑按钮
  await page.keyboard.press('Escape');
  await expect(page.locator('#player-app')).toHaveClass(/active/);
  await expect(page.locator('#player-edit-screen')).not.toHaveClass(/active/);
  expect(await page.evaluate(() => document.getElementById('player-app').inert)).toBe(false);
  expect((await active(page)).id).toBe('player-edit-btn');
});

test('档案编辑颜色/称谓/性格问答为按钮：Enter 切换、aria-pressed 同步、重绘后保焦点并保存生效（v0.9.174）', async ({ page }) => {
  await bootZh(page);
  await page.locator('#player-edit-btn').focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#player-edit-screen')).toHaveClass(/active/);

  // 头像底色
  const colorInfo = await page.evaluate(() => {
    const btns = [...document.querySelectorAll('#pe-colors [data-pe-color]')];
    return {
      allButtons: btns.every(b => b.tagName === 'BUTTON' && b.type === 'button' && !!b.getAttribute('aria-label') && b.getAttribute('aria-pressed') !== null),
      colors: btns.map(b => b.dataset.peColor),
      selected: btns.filter(b => b.getAttribute('aria-pressed') === 'true').map(b => b.dataset.peColor),
    };
  });
  expect(colorInfo.allButtons).toBe(true);
  const colorId = colorInfo.colors.find(c => c !== colorInfo.selected[0]);
  const colorSel = `#pe-colors [data-pe-color="${colorId}"]`;
  await page.locator(colorSel).focus();
  await page.keyboard.press('Enter');
  expect(await page.locator(colorSel).getAttribute('aria-pressed')).toBe('true');
  expect((await active(page)).peColor).toBe(colorId);

  // 称谓
  const pronounSel = await page.evaluate(() => {
    const btns = [...document.querySelectorAll('#pe-pronouns [data-pe-pronoun]')];
    return btns.map(b => b.dataset.pePronoun).find(p => p !== '她') || null;
  });
  const pSel = `#pe-pronouns [data-pe-pronoun="${pronounSel}"]`;
  expect((await page.locator(pSel).evaluate(el => el.tagName + ':' + el.type)).toLowerCase()).toBe('button:button');
  await page.locator(pSel).focus();
  await page.keyboard.press('Enter');
  expect(await page.locator(pSel).getAttribute('aria-pressed')).toBe('true');
  expect((await active(page)).pePronoun).toBe(pronounSel);

  // 性格问答第 1 题选非当前项
  const quizTarget = await page.evaluate(() => {
    const btns = [...document.querySelectorAll('#player-edit-content [data-pe-quiz]')];
    const firstQ = btns.length ? btns[0].dataset.peQuiz : null;
    const sameQ = btns.filter(b => b.dataset.peQuiz === firstQ);
    const cur = sameQ.find(b => b.getAttribute('aria-pressed') === 'true');
    const pick = sameQ.find(b => b !== cur) || sameQ[0];
    return {
      allButtons: btns.every(b => b.tagName === 'BUTTON' && b.type === 'button' && b.getAttribute('aria-pressed') !== null),
      q: pick.dataset.peQuiz,
      idx: pick.dataset.peIdx,
    };
  });
  expect(quizTarget.allButtons).toBe(true);
  const qSel = `#player-edit-content [data-pe-quiz="${quizTarget.q}"][data-pe-idx="${quizTarget.idx}"]`;
  await page.locator(qSel).focus();
  await page.keyboard.press('Enter');
  expect(await page.locator(qSel).getAttribute('aria-pressed')).toBe('true');
  let a = await active(page);
  expect(a.peQuiz).toBe(quizTarget.q);
  expect(a.peIdx).toBe(quizTarget.idx);

  // 保存：档案生效、弹窗关闭、焦点归还编辑按钮
  await page.locator('[data-action="save-player"]').focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#player-app')).toHaveClass(/active/);
  expect((await active(page)).id).toBe('player-edit-btn');
  expect(await page.evaluate(() => document.getElementById('player-app').inert)).toBe(false);
  const saved = await page.evaluate(() => {
    const p = window.__neonTest.engine.getPlayer();
    return { bg: p.bg, pronoun: p.pronoun, answers: p.answers };
  });
  expect(saved.bg).toBe(colorId);
  expect(saved.pronoun).toBe(pronounSel);
  expect(saved.answers[quizTarget.q]).toBe(Number(quizTarget.idx));
});

test('顶部通知横幅为原生按钮：Enter 可打开会话并移除横幅（v0.9.174）', async ({ page }) => {
  await bootZh(page);
  await page.evaluate(() => {
    window.__notifEnter = 0;
    showNotif('susu', '键盘通知测试', () => { window.__notifEnter++; });
  });
  const notif = page.locator('#notif-stack .notif');
  await expect(notif).toHaveCount(1);
  const info = await notif.evaluate(el => ({ tag: el.tagName, type: el.type, text: el.textContent }));
  expect(info.tag).toBe('BUTTON');
  expect(info.type).toBe('button');
  expect(info.text).toContain('键盘通知测试');
  await notif.focus();
  await page.keyboard.press('Enter');
  expect(await page.evaluate(() => window.__notifEnter)).toBe(1);
  await expect(notif).toHaveCount(0);

  // Space 同样触发原生按钮 click
  await page.evaluate(() => {
    window.__notifSpace = 0;
    showNotif('susu', '空格通知测试', () => { window.__notifSpace++; });
  });
  const notif2 = page.locator('#notif-stack .notif');
  await expect(notif2).toHaveCount(1);
  await notif2.focus();
  await page.keyboard.press('Space');
  expect(await page.evaluate(() => window.__notifSpace)).toBe(1);
  await expect(notif2).toHaveCount(0);
});

/* ===== v0.9.176：通知横幅自动消失不再吞掉键盘焦点 =====
 * 旧行为：5 秒到点无条件 n.remove()，键盘用户聚焦在横幅上时被删 → 焦点掉回 body；
 * 鼠标悬停时也会突然消失，且淡出动画不等用户。
 * 新行为：悬停/聚焦暂停计时与淡出动画，离开后按剩余时间继续消失；栈满挤掉最旧一条时焦点交给下一条。
 */
test('通知横幅悬停或聚焦时暂停自动消失，离开后继续消失（v0.9.176）', async ({ page }) => {
  await bootZh(page);
  // 页面里的剧情推送会定时冒出来占满 3 条栈并挤掉本条，先只放行本用例自己的横幅、随后立刻静默
  await page.evaluate(() => { muteNotifs(0); document.getElementById('notif-stack').innerHTML = ''; showNotif('susu', '聚焦暂停测试'); muteNotifs(60000); });
  // 页面里可能另有剧情推送横幅，这里只按文案追踪本用例创建的那一条
  const notif = page.locator('#notif-stack .notif', { hasText: '聚焦暂停测试' });
  await expect(notif).toHaveCount(1);

  // 键盘聚焦：超过 5 秒仍保留，焦点还在此按钮上
  await notif.focus();
  await page.waitForTimeout(5300);
  await expect(notif).toHaveCount(1);
  const focused = await page.evaluate(() => {
    const a = document.activeElement;
    return { isNotif: !!(a && a.classList && a.classList.contains('notif')), text: a ? a.textContent : '' };
  });
  expect(focused.isNotif).toBe(true);
  expect(focused.text).toContain('聚焦暂停测试');

  // 失焦后按剩余时间（约 5 秒）继续倒计时并消失
  await page.evaluate(() => document.activeElement.blur());
  await expect(notif).toHaveCount(0, { timeout: 6500 });

  // 鼠标悬停：同样超过 5 秒不消失，且淡出动画被暂停（透明度保持为 1）
  await page.evaluate(() => { muteNotifs(0); showNotif('susu', '悬停暂停测试'); muteNotifs(60000); });
  const hoverNotif = page.locator('#notif-stack .notif', { hasText: '悬停暂停测试' });
  await expect(hoverNotif).toHaveCount(1);
  const box = await hoverNotif.boundingBox();
  expect(box).toBeTruthy();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.waitForTimeout(5300);
  await expect(hoverNotif).toHaveCount(1);
  const opacityWhileHover = await hoverNotif.evaluate(el => Number(getComputedStyle(el).opacity));
  expect(opacityWhileHover).toBeGreaterThan(0.9);

  // 移开鼠标后按剩余时间消失
  await page.mouse.move(5, 420);
  await expect(hoverNotif).toHaveCount(0, { timeout: 6500 });
});

test('通知栈满挤掉最旧一条时，若焦点在其上则先转交下一条（v0.9.176）', async ({ page }) => {
  await bootZh(page);
  await page.evaluate(() => {
    muteNotifs(0);
    const stack = document.getElementById('notif-stack');
    stack.innerHTML = '';
    showNotif('susu', '第一条');
    showNotif('shenyan', '第二条');
    showNotif('luci', '第三条');
    muteNotifs(60000);
  });
  const items = page.locator('#notif-stack .notif');
  await expect(items).toHaveCount(3);
  await items.nth(0).focus();
  await page.evaluate(() => { muteNotifs(0); showNotif('jiangyu', '第四条'); muteNotifs(60000); });
  await expect(items).toHaveCount(3);
  const after = await page.evaluate(() => {
    const n = document.activeElement;
    const list = [...document.querySelectorAll('#notif-stack .notif')].map(x => x.textContent);
    return { isNotif: !!(n && n.classList && n.classList.contains('notif')), activeText: n ? n.textContent : '', list };
  });
  expect(after.list.length).toBe(3);
  expect(after.list.some(x => x.includes('第一条'))).toBe(false);
  expect(after.list.some(x => x.includes('第四条'))).toBe(true);
  expect(after.isNotif).toBe(true);
  expect(after.activeText).toContain('第二条');
});
