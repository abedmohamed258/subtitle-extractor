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
  try {
    const h = (typeof location !== 'undefined' && (location.hostname || (location.origin && location.origin !== 'null' ? new URL(location.origin).hostname : ''))) || '';
    if (!/(^|\.)youtube(-nocookie)?\.com$/i.test(h)) return;
  } catch { return; }
  window.__SUBEX_YT__ = true;
  const EV_NET = 'subex-net';
  const seen = new Set();
  const lastPosted = [];
  const emitRaw = (detail) => {
    try {
      window.dispatchEvent(new CustomEvent(EV_NET, { detail: JSON.stringify(detail) }));
    } catch {
      /* لا شيء */
    }
  };
  const post = (detail) => {
    if (detail && lastPosted.length < 15 && !lastPosted.some((x) => x.url === detail.url && x.kind === detail.kind)) {
      lastPosted.push(detail);
    }
    emitRaw(detail);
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

  function emitLiveTimedtext(rawUrl, body) {
    try {
      if (typeof body !== 'string' || !body || body.length >= 2 * 1024 * 1024) return;
      const u = new URL(rawUrl, location.origin);
      if (!/\/api\/timedtext\b/i.test(u.pathname)) return;
      const vid = u.searchParams.get('v');
      if (!vid || !/^[\w-]{11}$/.test(vid)) return;
      const lang = String(u.searchParams.get('lang') || 'und').replace(/[^\w-]/g, '');
      const kind = u.searchParams.get('kind') === 'asr' ? 'auto' : 'manual';
      const fmt = (u.searchParams.get('fmt') || '').toLowerCase();
      const trimmed = body.trim();
      const isJson = fmt === 'json3' || trimmed.startsWith('{');
      if (isJson ? !/"events"\s*:/.test(trimmed) : !/(WEBVTT|-->|<text\b|<p\b)/i.test(trimmed)) return;
      const liveKey = 'live:' + vid + ':' + lang + ':' + kind;
      if (seen.has(liveKey)) return;
      seen.add(liveKey);
      let vtitle = '';
      try {
        const pr = document.querySelector('#movie_player')?.getPlayerResponse?.();
        vtitle = String((pr && pr.videoDetails && pr.videoDetails.title) || document.title || '').replace(/ - YouTube$/, '').slice(0, 120);
      } catch { /* لا شيء */ }
      post({
        kind: 'fetch',
        url: 'https://www.youtube.com/api/timedtext/' + vid + '.' + lang + '.' + kind + (isJson ? '.json3' : '.vtt'),
        status: 200,
        ct: isJson ? 'application/json' : 'text/vtt',
        body,
        title: vtitle,
      });
    } catch {
      /* لا شيء */
    }
  }

  function inspectNetworkPayload(url, textOrJsonFn) {
    try {
      if (/\/youtubei\/v1\/(?:player|embedded_player)(\?|$)/.test(url)) {
        textOrJsonFn('json').then(handlePlayerResponse).catch(() => {});
      } else if (/\/api\/timedtext\b/.test(url)) {
        textOrJsonFn('text').then((txt) => emitLiveTimedtext(url, txt)).catch(() => {});
      }
    } catch {
      /* لا شيء */
    }
  }

  if (origFetch) {
    window.fetch = async function subexYtFetch(input, init) {
      const res = await origFetch(input, init);
      try {
        const url = typeof input === 'string' ? input : input && input.url ? input.url : '';
        if (url && res.ok) {
          inspectNetworkPayload(url, (mode) => (mode === 'json' ? res.clone().json() : res.clone().text()));
        }
      } catch {
        /* لا شيء */
      }
      return res;
    };
  }
  try {
    const XHR = window.XMLHttpRequest;
    if (XHR && XHR.prototype && XHR.prototype.open && XHR.prototype.send) {
      const origOpen = XHR.prototype.open;
      const origSend = XHR.prototype.send;
      XHR.prototype.open = function subexYtOpen(_m, url) {
        try { this.__subexUrl = typeof url === 'string' ? url : String(url || ''); } catch { /* لا شيء */ }
        return origOpen.apply(this, arguments);
      };
      XHR.prototype.send = function subexYtSend() {
        try {
          this.addEventListener('load', () => {
            try {
              const u = this.__subexUrl || '';
              if (!u || this.status < 200 || this.status >= 300) return;
              let payload = null;
              let rawText = '';
              if (this.responseType === 'json') {
                payload = this.response;
                if (payload != null) rawText = JSON.stringify(payload);
              } else if (this.responseType === 'arraybuffer' && this.response) {
                rawText = new TextDecoder().decode(this.response);
              } else if (!this.responseType || this.responseType === 'text') {
                rawText = this.responseText || '';
              }
              if (!rawText && !payload) return;
              if (/\/youtubei\/v1\/(?:player|embedded_player)(\?|$)/.test(u)) {
                handlePlayerResponse(payload || JSON.parse(rawText));
              } else if (/\/api\/timedtext\b/.test(u)) {
                emitLiveTimedtext(u, rawText);
              }
            } catch { /* لا شيء */ }
          }, { once: true });
        } catch { /* لا شيء */ }
        return origSend.apply(this, arguments);
      };
    }
  } catch { /* لا شيء */ }
  const fmtVttTs = (s) => {
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = (s % 60).toFixed(3).padStart(6, '0');
    return String(h).padStart(2, '0') + ':' + String(m).padStart(2, '0') + ':' + x;
  };
  const emitHint = (vid, title) => {
    if (!vid || !/^[\w-]{11}$/.test(vid) || seen.has('hint:' + vid)) return;
    seen.add('hint:' + vid);
    post({
      kind: 'yt-hint',
      url: 'https://www.youtube.com/watch?v=' + vid,
      ct: 'text/html',
      title: String(title || '').slice(0, 120),
    });
  };
  const scanResourceTimedtext = () => {
    try {
      if (!origFetch || typeof performance === 'undefined' || typeof performance.getEntriesByType !== 'function') return;
      for (const e of performance.getEntriesByType('resource')) {
        const u = e && e.name;
        if (!u || !/\/api\/timedtext\b/i.test(u) || seen.has('perf:' + u)) continue;
        seen.add('perf:' + u);
        origFetch(u, { credentials: 'include' })
          .then((r) => (r && r.ok ? r.text() : ''))
          .then((txt) => { if (txt) emitLiveTimedtext(u, txt); })
          .catch(() => {});
      }
    } catch { /* لا شيء */ }
  };
  const tryInitial = () => {
    try {
      if (window.ytInitialPlayerResponse) handlePlayerResponse(window.ytInitialPlayerResponse);
    } catch {
      /* لا شيء */
    }
    try {
      const mp = typeof document.querySelector === 'function' && document.querySelector('#movie_player');
      if (mp && typeof mp.getPlayerResponse === 'function') handlePlayerResponse(mp.getPlayerResponse());
      if (mp && typeof mp.getVideoData === 'function') {
        const vd = mp.getVideoData();
        emitHint(vd && vd.video_id, vd && vd.title);
      }
      if (typeof document.querySelectorAll === 'function') {
        for (const a of document.querySelectorAll('a.ytp-title-link[href], a.ytp-impression-link[href], link[rel="canonical"][href]')) {
          const m = /(?:v=|\/embed\/|youtu\.be\/)([\w-]{11})/.exec(a.href || a.getAttribute('href') || '');
          if (m) emitHint(m[1], a.textContent || document.title || '');
        }
        for (const v of document.querySelectorAll('video')) {
          let i = 0;
          for (const tr of v.textTracks || []) {
            i++;
            if (tr.kind !== 'subtitles' && tr.kind !== 'captions') continue;
            try { if (tr.mode === 'disabled') tr.mode = 'hidden'; } catch { /* لا شيء */ }
            const cues = tr.cues ? [...tr.cues] : [];
            if (!cues.length) continue;
            const k = 'tt:' + (tr.language || i) + ':' + cues.length;
            if (seen.has(k)) continue;
            seen.add(k);
            const body = 'WEBVTT\n\n' + cues.map((c) => fmtVttTs(c.startTime) + ' --> ' + fmtVttTs(c.endTime) + '\n' + String(c.text || '').trim()).join('\n\n') + '\n';
            post({ kind: 'fetch', url: 'https://www.youtube.com/api/timedtext/track.' + (tr.language || 'ar') + '.' + i + '.vtt', status: 200, ct: 'text/vtt', body, title: (document.title || '').replace(/ - YouTube$/, '').slice(0, 120) });
          }
        }
      }
    } catch {
      /* لا شيء */
    }
    scanResourceTimedtext();
  };
  let iv = null;
  let slowIv = null;
  const clearTimers = () => {
    if (iv) { clearInterval(iv); iv = null; }
    if (slowIv) { clearInterval(slowIv); slowIv = null; }
  };
  const startPoll = (resetCache = false) => {
    if (resetCache) { seen.clear(); lastPosted.length = 0; }
    clearTimers();
    tryInitial();
    let n = 0;
    iv = setInterval(() => {
      if (!document.hidden) tryInitial();
      if (++n > 30) {
        clearInterval(iv);
        iv = null;
        if (!slowIv) slowIv = setInterval(() => { if (!document.hidden) tryInitial(); }, 3500);
      }
    }, 1000);
  };
  startPoll(false);
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('yt-navigate-finish', () => startPoll(true));
    window.addEventListener('yt-page-data-updated', () => startPoll(false));
    window.addEventListener('pagehide', clearTimers);
    window.addEventListener('subex-yt-rescan', () => {
      for (const d of lastPosted) emitRaw(d);
      tryInitial();
    });
  }
  if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
    for (const ev of ['loadeddata', 'play', 'playing', 'canplay']) {
      document.addEventListener(ev, (e) => {
        if (e && e.target && e.target.tagName === 'VIDEO') tryInitial();
      }, true);
    }
  }
})();
