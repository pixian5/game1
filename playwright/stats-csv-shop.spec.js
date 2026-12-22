const { test, expect } = require('@playwright/test');

/* ===== 统计页「导出 CSV」真下载（v0.9.235）=====
 * 背景：命中巡检只证明这个按钮「点得到」，从来没证明它「点下去真的产出文件」。
 * 该按钮走的是 Blob + a[download] 的老路，浏览器差异（尤其 WebKit 的下载策略、CSP）容易一言不合就静默失效：
 * 点了没反应、或者生成一个空文件，功能用例与命中巡检都发现不了。
 * 本用例真点按钮、真等 download 事件、真读文件内容：
 *   ① 文件名符合 neon-heart-endings-YYYYMMDD-HHMM.csv；
 *   ② 内容含 BOM + 表头「结局,时间,选择路径,次数」；
 *   ③ 每行字段数与表头一致（csvEscape 漏引号会在这里暴露）。
 */

test('统计页导出 CSV：产生真实文件且表头/列数正确', async ({ page }) => {
  await page.goto('/?debug=1');
  await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine, null, { timeout: 20000 });
  await page.evaluate(() => { try { localStorage.clear(); } catch (_) {} });
  await page.click('#lock-screen');
  await page.waitForSelector('#home-screen.active', { timeout: 10000 });

  // 造两个已解锁结局，保证 CSV 里有真实数据行（全未解锁时会全是 ??? 行）
  await page.evaluate(() => {
    const e = window.__neonTest.engine;
    e.state.appsUnlocked = Object.assign({}, e.state.appsUnlocked, { stats: true, endings: true });
    const ids = Object.keys(e.story.endingGallery || {});
    e.state.endingGallerySeen = Object.fromEntries(ids.slice(0, 2).map((id) => [id, true]));
    e.state.endingGalleryMeta = Object.fromEntries(ids.slice(0, 2).map((id) => [id, { unlockedAt: new Date().toISOString(), routeId: 'shenyan' }]));
    renderStats();
    showScreen('stats');
  });
  await page.waitForSelector('#stats-export-csv', { timeout: 10000 });

  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 15000 }),
    page.click('#stats-export-csv'),
  ]);

  const name = download.suggestedFilename();
  expect(name, `下载文件名：${name}`).toMatch(/^neon-heart-endings-\d{8}-\d{4}\.csv$/);

  const path = await download.path();
  expect(path, '下载必须落盘').toBeTruthy();
  const fs = require('fs');
  const raw = fs.readFileSync(path, 'utf8');

  expect(raw.charCodeAt(0), 'CSV 必须以 UTF-8 BOM 开头（Excel 打开不乱码）').toBe(0xfeff);
  const body = raw.replace(/^\uFEFF/, '');
  const lines = body.split(/\r\n/).filter(Boolean);
  expect(lines[0], `表头：${lines[0]}`).toBe('结局,时间,选择路径,次数');
  expect(lines.length, '至少有表头 + 数据行').toBeGreaterThan(1);

  // 列数一致：按引号规则拆字段（csvEscape 会把含逗号的字段包成 "..."）
  const splitCsv = (line) => {
    const out = [];
    let cur = '';
    let quoted = false;
    for (let i = 0; i < line.length; i += 1) {
      const ch = line[i];
      if (quoted) {
        if (ch === '"') {
          if (line[i + 1] === '"') { cur += '"'; i += 1; } else { quoted = false; }
        } else cur += ch;
      } else if (ch === '"') quoted = true;
      else if (ch === ',') { out.push(cur); cur = ''; } else cur += ch;
    }
    out.push(cur);
    return out;
  };
  const headerCols = splitCsv(lines[0]).length;
  expect(headerCols, '表头应有 4 列').toBe(4);
  lines.forEach((line, i) => {
    expect(splitCsv(line).length, `第 ${i + 1} 行列数：${line}`).toBe(headerCols);
  });
});

test('金币不足时购买按钮为 disabled，且不因点击扣款', async ({ page }) => {
  await page.goto('/?debug=1');
  await page.waitForFunction(() => window.__neonTest && window.__neonTest.engine, null, { timeout: 20000 });
  await page.evaluate(() => { try { localStorage.clear(); } catch (_) {} });
  await page.click('#lock-screen');
  await page.waitForSelector('#home-screen.active', { timeout: 10000 });

  const res = await page.evaluate(async () => {
    const e = window.__neonTest.engine;
    e.state.coins = 0;
    e.state.appsUnlocked = Object.assign({}, e.state.appsUnlocked, { shop: true });
    e.state.day = 3;
    renderShop('store');
    showScreen('shop');
    await new Promise((r) => setTimeout(r, 200));
    const btns = [...document.querySelectorAll('#shop-content [data-buy], #shop-app [data-buy]')];
    const first = btns[0];
    const before = e.state.coins;
    if (first) first.click();
    await new Promise((r) => setTimeout(r, 150));
    return {
      total: btns.length,
      disabled: btns.filter((b) => b.disabled).length,
      coinsBefore: before,
      coinsAfter: e.state.coins,
    };
  });

  expect(res.total, '商城至少有一个可购项').toBeGreaterThan(0);
  expect(res.disabled, '金币为 0 时全部购买按钮应 disabled').toBe(res.total);
  expect(res.coinsAfter, '点 disabled 按钮不能扣款').toBe(res.coinsBefore);
});
