/* ===== 霓虹心事 · UI：主题壁纸合成（v0.9.57 拆分）=====
 * 从 ui/18_affection_theme_gallery_dates.js 抽出首屏启动需要的两个函数：
 * - applyThemeToBody：读档/换主题后写 CSS 变量；
 * - composeWallpaper：把氛围图层与主题壁纸叠到 --wallpaper-1。
 * 这两个函数被 afterLoadRefresh / applyAmbienceToBody 在首屏调用，
 * 所以必须留在 core；图鉴/统计/约会等 App 本体仍在 gallery chunk。
 */

  function composeWallpaper(){
    const t = engine.getCurrentTheme ? engine.getCurrentTheme() : null;
    const amb = engine.getCurrentAmbience ? engine.getCurrentAmbience() : null;
    const layers = [], blends = [];
    if(amb && amb.layerImage){
      layers.push(`url('${amb.layerImage}') center/cover no-repeat`);
      blends.push(amb.layerBlend || 'soft-light');
    }
    if(t && t.wallpaperImage){
      layers.push(`url('${t.wallpaperImage}') center/cover no-repeat`);
      blends.push('normal');
    }
    if(t && t.wallpaperVar){
      layers.push(t.wallpaperVar);
      blends.push('normal');
    }
    document.body.style.setProperty('--wallpaper-1', layers.length ? layers.join(', ') : 'none');
    document.body.style.setProperty('--wallpaper-blend', blends.length ? blends.join(', ') : 'normal');
  }

  // 把当前主题颜色变量写入 body，实现真实壁纸切换
  function applyThemeToBody(){
    const t = engine.getCurrentTheme ? engine.getCurrentTheme() : null;
    if(!t) return;
    if(t.bg) document.body.style.setProperty('--bg', t.bg);
    if(t.accent) document.body.style.setProperty('--accent', t.accent);
    composeWallpaper();  // v0.1.7: 图叠在渐变上层；v0.2.7: 再叠氛围纹理
    AudioSys.applyTheme(t.id);  // v0.1.7: 同步切换主题环境音
  }
