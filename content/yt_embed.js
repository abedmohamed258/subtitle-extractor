/**
 * content/yt_embed.js — عالم MAIN داخل مشغّل YouTube المضمّن (embed) فقط.
 * بعض المنصات تعرض درسك عبر iframe من YouTube. هنا نقرأ مسارات الترجمة التي
 * يعلنها المشغّل نفسه لهذا الفيديو (captionTracks) ونحمّل ترجمتها بصيغة VTT من
 * نقطة timedtext الرسمية، ثم نرسلها لنفس قناة الالتقاط (subex-net).
 * لا تنزيل فيديو ولا تجاوز حماية: الترجمة المتاحة علنًا للمشغّل فقط.
 */
(() => {
  'use strict';
  if (window.__SUBEX_YT__) return;
  window.__SUBEX_YT__ = true;
  const EV_NET = 'subex-net';
  const seen = new Set();
  const post = (detail) => {
    try {
      window.dispatchEvent(new CustomEvent(EV_NET, { detail: JSON.stringify(detail) }));
    } catch {
      /* لا شيء */
    }
  };
  const origFetch = window.fetch ? window.fetch.bind(window) : null;

  async function handlePlayerResponse(pr) {
    try {
      const vid = pr && pr.videoDetails && pr.videoDetails.videoId;
      const tracks = pr && pr.captions && pr.captions.playerCaptionsTracklistRenderer && pr.captions.playerCaptionsTracklistRenderer.captionTracks;
      if (!vid || !origFetch) return;
      const vtitle = String((pr.videoDetails && pr.videoDetails.title) || '').slice(0, 120);
      if (!Array.isArray(tracks) || !tracks.length) {
        if (!seen.has(vid + ':none')) {
          seen.add(vid + ':none');
          try {
            window.dispatchEvent(new CustomEvent('subex-yt-status', { detail: JSON.stringify({ videoId: vid, captions: 0 }) }));
          } catch {
            /* لا شيء */
          }
        }
        return;
      }
      for (const t of tracks) {
        if (!t || typeof t.baseUrl !== 'string') continue;
        let u;
        try {
          u = new URL(t.baseUrl, location.origin);
        } catch {
          continue;
        }
        if (!/(^|\.)youtube\.com$/.test(u.hostname)) continue;
        const lang = String(t.languageCode || 'und').replace(/[^\w-]/g, '');
        const kind = t.kind === 'asr' ? 'auto' : 'manual';
        const key = vid + ':' + lang + ':' + kind;
        if (seen.has(key)) continue;
        seen.add(key);
        u.searchParams.set('fmt', 'vtt');
        try {
          const res = await origFetch(u.toString(), { credentials: 'include' });
          const body = await res.text();
          if (!body || !res.ok) {
            // YouTube يعيد الملف فارغًا لطلب بلا رمز المشغّل: نطلب من الخلفية قراءة لوحة النص (نفس ما يراه المشاهد)
            post({ kind: 'yt-empty', url: 'https://www.youtube.com/api/timedtext/' + vid + '.' + lang + '.' + kind + '.vtt', status: 0, ct: 'text/vtt', body: '', title: vtitle });
            continue;
          }
          if (body.length < 2 * 1024 * 1024) {
            post({
              kind: 'fetch',
              url: 'https://www.youtube.com/api/timedtext/' + vid + '.' + lang + '.' + kind + '.vtt',
              status: 200,
              ct: 'text/vtt',
              body,
              title: vtitle,
            });
          }
        } catch {
          /* فشل جلب مسار واحد لا يوقف بقية المسارات */
        }
      }
    } catch {
      /* لا نكسر المشغّل أبدًا */
    }
  }

  if (origFetch) {
    window.fetch = async function subexYtFetch(input, init) {
      const res = await origFetch(input, init);
      try {
        const url = typeof input === 'string' ? input : input && input.url ? input.url : '';
        if (/\/youtubei\/v1\/player(\?|$)/.test(url)) {
          res
            .clone()
            .json()
            .then(handlePlayerResponse)
            .catch(() => {});
        }
      } catch {
        /* لا شيء */
      }
      return res;
    };
  }
  const tryInitial = () => {
    try {
      if (window.ytInitialPlayerResponse) handlePlayerResponse(window.ytInitialPlayerResponse);
    } catch {
      /* لا شيء */
    }
    try {
      const mp = typeof document.querySelector === 'function' && document.querySelector('#movie_player');
      if (mp && typeof mp.getPlayerResponse === 'function') handlePlayerResponse(mp.getPlayerResponse());
    } catch {
      /* لا شيء */
    }
  };
  let iv = null;
  const startPoll = () => {
    tryInitial();
    if (iv) clearInterval(iv);
    let n = 0;
    iv = setInterval(() => {
      tryInitial();
      if (++n > 30) { clearInterval(iv); iv = null; }
    }, 1000);
  };
  startPoll();
  window.addEventListener('yt-navigate-finish', startPoll);
})();
