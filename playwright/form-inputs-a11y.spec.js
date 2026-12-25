const { test, expect } = require('@playwright/test');

/* ===== v0.9.178：表单控件的可访问名称 =====
 * 运行时无障碍树扫描发现两组控件只有「角色」没有「名称」：
 * ① 设置页三个音量 range 滑块只有相邻的 span 文字，未与 input 关联，读屏只读「slider」；
 * ② 主角档案编辑弹窗的姓名/昵称/年龄输入框用 div 当标签，读屏只读「textbox / spinbutton」。
 * 修法：滑块与输入框的可见标签改为原生 <label for> 显式关联。
 * 本用例用 getByRole(role, { name })（三内核通用，按浏览器可访问性树计算名称）锁定中英文两种语言，
 * Chromium 另用 CDP Accessibility.getPartialAXTree 核对 role + name。
 */

async function boot(page) {
  await page.goto('/?debug=1');
  await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine, null, { timeout: 20000 });
  await page.click('#lock-screen');
  await page.evaluate(() => {
    const e = window.__neonTest.engine;
    e.state.day = 12;
    e.state.minute = 20 * 60;
    e.state.appsUnlocked = Object.fromEntries([...document.querySelectorAll('[data-app]')].map(el => [el.dataset.app, true]));
  });
}

async function expectFormNamesZh(page) {
  await page.evaluate(() => window.openApp('settings'));
  await expect(page.locator('#settings-app')).toHaveClass(/active/);
  await expect(page.getByRole('slider', { name: '总音量' })).toBeVisible();
  await expect(page.getByRole('slider', { name: '音乐' })).toBeVisible();
  await expect(page.getByRole('slider', { name: '音效' })).toBeVisible();

  // 标签可点击聚焦对应滑块（原生 label[for] 语义确实生效）
  const labelFor = await page.evaluate(() => [...document.querySelectorAll('#set-vol-master')].map(el => (el.labels && el.labels[0] ? el.labels[0].textContent.trim() : ''))[0]);
  expect(labelFor).toBe('总音量');

  await page.evaluate(() => window.openApp('player'));
  await expect(page.locator('#player-app')).toHaveClass(/active/);
  await page.locator('#player-edit-btn').click();
  await expect(page.locator('#player-edit-screen')).toHaveClass(/active/);
  await expect(page.getByRole('textbox', { name: '姓名' })).toHaveValue('林夏');
  await expect(page.getByRole('textbox', { name: /昵称（闺蜜\/男主称呼你的小名基础）/ })).toBeVisible();
  await expect(page.getByRole('spinbutton', { name: '年龄' })).toHaveValue('24');
  const labels = await page.evaluate(() => [...document.querySelectorAll('#pe-name, #pe-nick, #pe-age')].map(el => el.labels && el.labels[0] ? el.labels[0].textContent.trim() : ''));
  expect(labels).toEqual(['姓名', '昵称（闺蜜/男主称呼你的小名基础）', '年龄']);
  await page.keyboard.press('Escape');
  await expect(page.locator('#player-edit-screen')).not.toHaveClass(/active/);
}

async function expectFormNamesEn(page) {
  await page.evaluate(() => window.I18N.setLang('en-US'));
  await page.evaluate(() => window.openApp('settings'));
  await expect(page.locator('#settings-app')).toHaveClass(/active/);
  await expect(page.getByRole('slider', { name: 'Master' })).toBeVisible();
  await expect(page.getByRole('slider', { name: 'Music' })).toBeVisible();
  await expect(page.getByRole('slider', { name: 'Sound FX' })).toBeVisible();
  await page.evaluate(() => window.openApp('player'));
  await expect(page.locator('#player-app')).toHaveClass(/active/);
  await page.locator('#player-edit-btn').click();
  await expect(page.locator('#player-edit-screen')).toHaveClass(/active/);
  await expect(page.getByRole('textbox', { name: 'Name', exact: true })).toBeVisible();
  await expect(page.getByRole('textbox', { name: /^Nickname/ })).toBeVisible();
  await expect(page.getByRole('spinbutton', { name: 'Age' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('#player-edit-screen')).not.toHaveClass(/active/);
}

test('表单控件读屏语义（三内核·中英文）：音量滑块与档案输入框都有名称（v0.9.178）', async ({ page }) => {
  await boot(page);
  await expectFormNamesZh(page);
  await expectFormNamesEn(page);
});

test('Chromium 可访问性树：音量滑块与档案输入框 role+name 成对暴露（v0.9.178）', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'CDP Accessibility 仅 Chromium 可用');
  await boot(page);
  await page.evaluate(() => window.openApp('settings'));
  await expect(page.locator('#settings-app')).toHaveClass(/active/);

  const client = await page.context().newCDPSession(page);
  await client.send('DOM.enable');
  await client.send('Accessibility.enable');
  const { root } = await client.send('DOM.getDocument', { depth: -1 });
  const axNode = async (selector) => {
    const { nodeId } = await client.send('DOM.querySelector', { nodeId: root.nodeId, selector });
    const { node } = await client.send('DOM.describeNode', { nodeId });
    const nodes = (await client.send('Accessibility.getPartialAXTree', { backendNodeId: node.backendNodeId, fetchRelatives: false })).nodes;
    return nodes[0];
  };

  const volumeAx = await axNode('#set-vol-master');
  expect(volumeAx.role && volumeAx.role.value).toBe('slider');
  expect(volumeAx.name && volumeAx.name.value).toBe('总音量');

  await page.evaluate(() => window.openApp('player'));
  await page.locator('#player-edit-btn').click();
  await expect(page.locator('#player-edit-screen')).toHaveClass(/active/);
  const nameAx = await axNode('#pe-name');
  expect(nameAx.role && nameAx.role.value).toBe('textbox');
  expect(nameAx.name && nameAx.name.value).toBe('姓名');
  const ageAx = await axNode('#pe-age');
  expect(ageAx.role && ageAx.role.value).toBe('spinbutton');
  expect(ageAx.name && ageAx.name.value).toBe('年龄');
});

/* ===== v0.9.290：设置屏触控区 ≥44×44 =====
 * 现状（修前）：`.set-row` 行高 32、复选框 13×13、滑块 16 高——项目自己定的 44×44 下限
 * 此前只在「会话内新消息胶囊」一条用例里被断言过，设置屏这里一直是漏的。
 * 判据：每个 input 的**有效点击宿主**（label / .set-row / 自身）在 320 宽下高度与宽度都 ≥44。
 * 320×568 是最窄档，同时验 200% 字号不把行高缩回去。
 */
async function expectSettingsTargetsAt(page, width) {
  await page.setViewportSize({ width, height: 568 });
  await page.evaluate(() => window.openApp('settings'));
  await expect(page.locator('#settings-app')).toHaveClass(/active/);
  const bad = await page.evaluate(() => {
    const out = [];
    document.querySelectorAll('#settings-app input').forEach(el => {
      const host = el.closest('label') || el.closest('.set-row') || el.parentElement;
      const r = host.getBoundingClientRect();
      const id = el.id || el.name || el.type;
      if (r.height < 44 || r.width < 44) out.push(`${id} ${Math.round(r.width)}×${Math.round(r.height)}`);
    });
    return out;
  });
  expect(bad, `${width} 宽下设置屏可点区域必须 ≥44×44`).toEqual([]);
}

test('设置屏可点区域 ≥44×44（390 宽 / 320 宽 / 320 宽 + 200% 字号）', async ({ page }) => {
  await boot(page);
  await expectSettingsTargetsAt(page, 390);
  await expectSettingsTargetsAt(page, 320);
  await page.evaluate(() => { document.documentElement.style.fontSize = '200%'; });
  await page.waitForTimeout(200);
  await page.evaluate(() => window.openApp('settings'));
  const badBig = await page.evaluate(() => {
    const out = [];
    document.querySelectorAll('#settings-app input').forEach(el => {
      const host = el.closest('label') || el.closest('.set-row') || el.parentElement;
      const r = host.getBoundingClientRect();
      if (r.height < 44 || r.width < 44) out.push(`${el.id || el.name || el.type} ${Math.round(r.width)}×${Math.round(r.height)}`);
    });
    return out;
  });
  expect(badBig, '200% 字号下也不许缩到 44 以下').toEqual([]);
});
