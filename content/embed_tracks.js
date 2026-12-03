/**
 * content/embed_tracks.js — عالم MAIN داخل مشغّلات مضمّنة عامة (Vimeo وغيره).
 * يقرأ فقط مسارات الترجمة التي يعلنها المشغّل نفسه عبر <track> / video.textTracks
 * (الصفحات المسموح بها فقط: embeds) ويرسل نصها لقناة الالتقاط. لا تنزيل فيديو ولا
 * فك تشفير. غير مُختبر حيًا على Vimeo: يعتمد على أن المشغّل يعرض مسارات نصية للصفحة.
 */
(() => {
  'use strict';
  if (window.__SUBEX_TRACKS__) return;
  window.__SUBEX_TRACKS__ = true;
  const sent = new Set();
  const post = (detail) => {
    try {
      window.dispatchEvent(new CustomEvent('subex-net', { detail: JSON.stringify(detail) }));
    } catch {
      /* لا شيء */
    }
  };
  const ts = (s) => {
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = (s % 60).toFixed(3).padStart(6, '0');
    return String(h).padStart(2, '0') + ':' + String(m).padStart(2, '0') + ':' + x;
  };
  function scan() {
    if (document.hidden) return;
    for (const v of document.querySelectorAll('video')) {
      let i = 0;
      for (const t of v.textTracks || []) {
        i++;
        if (t.kind !== 'subtitles' && t.kind !== 'captions') continue;
        try {
          if (t.mode === 'disabled') t.mode = 'hidden';
        } catch { /* لا شيء */ }
        const cues = t.cues ? [...t.cues] : [];
        if (!cues.length) continue;
        const key = location.pathname + ':' + (t.language || i) + ':' + (t.label || '') + ':' + cues.length;
        if (sent.has(key)) continue;
        sent.add(key);
        const body = 'WEBVTT\n\n' + cues.map((c) => ts(c.startTime) + ' --> ' + ts(c.endTime) + '\n' + String(c.text || '').trim()).join('\n\n') + '\n';
        post({ kind: 'fetch', url: location.origin + '/__textTrack/' + encodeURIComponent(t.language || 'und') + '.' + i + '.vtt', status: 200, ct: 'text/vtt', body });
      }
    }
  }
  const iv = setInterval(scan, 2000);
  window.addEventListener('pagehide', () => clearInterval(iv));
})();
