const {test, expect} = require('@playwright/test');

/* ===== PWA 清单随语言切换（v0.9.14）=====
 * 背景：manifest.json 写死了中文名称与描述，英文玩家「添加到主屏幕」后图标名仍是中文。
 * 做法：中英两份清单，切语言时改 <link rel="manifest"> 的 href（浏览器安装时读当前 href）。
 * 这条用例守住三件事：默认中文指向中文清单、切英文指向英文清单、两份清单的文件真能读到且字段正确。
 */
test('PWA 清单随语言切换（v0.9.14）', async ({page}) => {
  await page.goto('/?debug=1');
  await page.waitForFunction(() => window.I18N && window.I18N.setLang);

  const href = () => page.getAttribute('link[rel="manifest"]', 'href');
  expect(await href()).toBe('manifest.json');

  await page.evaluate(() => window.I18N.setLang('en-US'));
  expect(await href()).toBe('manifest-en.json');

  await page.evaluate(() => window.I18N.setLang('zh-CN'));
  expect(await href()).toBe('manifest.json');

  // 英文清单本身字段要对：名称是英文、lang 是 en-US、图标与中文清单一致
  const en = await page.evaluate(async () => (await fetch('manifest-en.json')).json());
  const zh = await page.evaluate(async () => (await fetch('manifest.json')).json());
  expect(en.name).toContain('Neon Heart');
  expect(en.lang).toBe('en-US');
  expect(en.icons.length).toBe(zh.icons.length);
  expect(en.start_url).toBe(zh.start_url);
});
