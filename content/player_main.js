/**
 * content/player_main.js — عالم MAIN على YouTube فقط: جسر لواجهة المشغّل الرسمية (movie_player)
 * لقراءة مستويات الجودة المتاحة وطلب جودة محددة. لا يستخدم chrome.*، ولا يلمس الشبكة.
 * YouTube قد يتجاهل الطلب؛ تُعرض الجودة الفعلية بعده.
 */
(() => {
  'use strict';
  if (window.__SUBEX_PCM__) return;
  window.__SUBEX_PCM__ = true;
  const player = () => document.getElementById('movie_player');
  const send = () => {
    const p = player();
    if (!p || typeof p.getAvailableQualityLevels !== 'function') return;
    try {
      window.dispatchEvent(new CustomEvent('subex-pc-state', { detail: JSON.stringify({
        available: p.getAvailableQualityLevels() || [], current: p.getPlaybackQuality ? p.getPlaybackQuality() : '',
      }) }));
    } catch { /* لا شيء */ }
  };
  window.addEventListener('subex-pc-cmd', (e) => {
    let d; try { d = JSON.parse(e.detail); } catch { return; }
    const p = player();
    if (!p || d.cmd !== 'quality') return;
    try {
      const av = p.getAvailableQualityLevels ? p.getAvailableQualityLevels() : [];
      if (d.q === 'auto') p.setPlaybackQualityRange && p.setPlaybackQualityRange('', '');
      else if (av.includes(d.q)) {
        p.setPlaybackQualityRange && p.setPlaybackQualityRange(d.q, d.q);
        p.setPlaybackQuality && p.setPlaybackQuality(d.q);
      }
    } catch { /* لا شيء */ }
    setTimeout(send, 800);
  });
  setInterval(send, 3000);
})();
