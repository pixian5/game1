import { chromium } from 'playwright';
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 360, height: 640 } });
await page.goto('http://127.0.0.1:4187/?debug=1&lang=zh', { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(900);
const out = await page.evaluate(async () => {
  // 复现 touch-target-scan 的前置：先开照片查看器、赠礼弹窗，再开决策弹窗
  const e = window.__neonTest.engine;
  if (e && e.story && e.story.photos) {
    e.state.photos = Object.keys(e.story.photos).map((id) => ({ id, ...e.story.photos[id], unlocked: true }));
    if (typeof renderAlbum === 'function') renderAlbum();
    window.openApp('album');
    await new Promise((r) => setTimeout(r, 400));
    const first = document.querySelector('#album-grid [data-photo]');
    if (first && typeof viewPhoto === 'function') viewPhoto(first.dataset.photo);
    await new Promise((r) => setTimeout(r, 500));
  }
  const giftId = Object.keys(STORY.shop.items)[0];
  if (typeof openGiftSendModal === 'function') openGiftSendModal(giftId);
  await new Promise((r) => setTimeout(r, 500));
  const gm = document.getElementById('gift-send-modal');
  if (gm) gm.remove();
  showNarratorChoice({ prompt: '探针', options: [{ text: '选项一' }, { text: '选项二' }, { text: '选项三' }] });
  await new Promise((r) => setTimeout(r, 1200));
  const modal = document.getElementById('narrator-choice-modal');
  const btn = modal && modal.querySelector('.chat-opt');
  if (!btn) return { miss: true, modal: !!modal };
  const r = btn.getBoundingClientRect();
  const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
  const hit = document.elementFromPoint(cx, cy);
  const chain = [];
  for (let el = modal; el && el !== document.documentElement; el = el.parentElement) {
    const cs = getComputedStyle(el);
    const rr = el.getBoundingClientRect();
    chain.push(`${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''}.${String(el.className || '').split(' ')[0]} [rect=${Math.round(rr.left)},${Math.round(rr.top)},${Math.round(rr.width)}x${Math.round(rr.height)} overflow=${cs.overflow} display=${cs.display} pos=${cs.position} z=${cs.zIndex} tf=${cs.transform === 'none' ? '-' : cs.transform}]`);
  }
  const stack = document.elementsFromPoint(cx, cy).map((el) => `${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''}.${String(el.className || '').split(' ')[0]}`);
  const modalCs = getComputedStyle(modal);
  const btnCs = getComputedStyle(btn);
  return {
    box: `${Math.round(r.width)}x${Math.round(r.height)}`, at: `(${Math.round(cx)},${Math.round(cy)})`,
    hit: hit ? `${hit.tagName}.${String(hit.className || '').split(' ')[0]}` : 'null',
    stack,
    modal: { pe: modalCs.pointerEvents, vis: modalCs.visibility, op: modalCs.opacity, clip: modalCs.clipPath, contain: modalCs.contain, isolation: modalCs.isolation, filter: modalCs.filter },
    btn: { pe: btnCs.pointerEvents, vis: btnCs.visibility, op: btnCs.opacity, dis: btnCs.display },
    bodyClass: document.body.className,
    phoneClass: document.getElementById('phone') ? document.getElementById('phone').className : '',
    scrollTop: { modal: modal.scrollTop, phone: document.getElementById('phone').scrollTop, doc: document.documentElement.scrollTop },
    chain,
  };
});
console.log(JSON.stringify(out, null, 1));
// 用 Playwright 的 actionability 判断真实可点性（visible + receives events）
try {
  await page.click('#narrator-choice-modal .chat-opt', { timeout: 5000 });
  console.log('PLAYWRIGHT CLICK: OK');
} catch (e) {
  console.log('PLAYWRIGHT CLICK FAIL:', String(e.message).split('\n').slice(0, 4).join(' | '));
}
await page.screenshot({ path: '/tmp/nar-360.png' });
console.log('screenshot saved');
await browser.close();
