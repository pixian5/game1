/* ===== 霓虹心事 · 英文译包按需加载（v0.9.39）=====
 * 背景：英文 14 个译包约 312KB，此前与主 bundle 一起压缩，首屏所有中文玩家都要为英文付流量。
 * 方案：构建期把 14 个译包合并为 i18n/en-US.bundle.js；中文首屏不加载它。
 *   - 首次切英文：ensureEnglishPack() 注入单脚本，onload 后由 I18N.setLang 统一应用；
 *   - 已选英文的回归玩家：等页面空闲后再预取，预取期间仍显示中文，避免拖慢首屏；
 *   - 失败：Promise reject，由 setLang 回退中文，不把界面停在半英文。
 * 注意：本文件必须留在主 bundle（不能打进英文包），否则生产环境没有加载器。
 */
(function(){
  'use strict';
  if(typeof window === 'undefined' || typeof document === 'undefined') return;

  const BUNDLE_URL = 'i18n/en-US.bundle.js';
  let pending = null;

  function hasPack(){
    const pack = window.I18N_PACKS && window.I18N_PACKS['en-US'];
    return !!pack && Object.keys(pack).length > 0;
  }

  function load(){
    if(hasPack()) return Promise.resolve(true);
    if(pending) return pending;
    pending = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = BUNDLE_URL;
      script.async = true;
      script.onload = () => {
        pending = null;
        // 脚本 200 但内容为空/挂载失败时，不能假装成功让 setLang 切到英文。
        if(hasPack()) resolve(true);
        else reject(new Error('英文译包已加载但 I18N_PACKS["en-US"] 为空'));
      };
      script.onerror = () => {
        pending = null;
        reject(new Error('英文译包加载失败：' + BUNDLE_URL));
      };
      document.head.appendChild(script);
    });
    return pending;
  }

  // 空闲预取：不阻塞首屏；失败静默，真正切换时还会重试并给出错误。
  function prefetchEnglish(){
    if(hasPack()) return Promise.resolve(true);
    return new Promise(resolve => {
      const run = () => { load().then(() => resolve(true)).catch(() => resolve(false)); };
      if(typeof window.requestIdleCallback === 'function'){
        window.requestIdleCallback(run, { timeout: 2500 });
      } else {
        setTimeout(run, 1200);
      }
    });
  }

  window.ensureEnglishPack = load;
  window.prefetchEnglishPack = prefetchEnglish;
  if(window.I18N){
    window.I18N.ensureEnglishPack = load;
    window.I18N.prefetchEnglish = prefetchEnglish;
  }
})();
