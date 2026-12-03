/**
 * content/main_world.js — يعمل في عالم الصفحة الرئيسي عند document_start.
 *
 * المسؤوليات:
 *  1) طبقة توافق Linux: تمويه بصمة نظام التشغيل (Windows) عندما يكون المتصفح على Linux،
 *     لأن بعض المنصات (مثل ahmed-elgohary.com) ترفض تشغيل الفيديو على Linux.
 *     التمويه يحافظ على إصدار Chrome الحقيقي (يستبدل رمز المنصة فقط) لتفادي التناقضات.
 *  2) شبكة التقاط خفيفة: تلف fetch/XMLHttpRequest لالتقاط عناوين/أجسام manifests
 *     والترجمات وملفات JSON الوسائطية (بحدود صارمة) وإبلاغ عالم ISOLATED.
 *  3) رصد استخدام EME (Widevine وغيره) لتوسيم الفيديو المحمي DRM.
 *
 * قيود صارمة:
 *  - لا يستخدم أي chrome.* API (عالم MAIN).
 *  - لا يلتقط أي عنوان يحتوي كلمات حساسة (دخول/دفع/جلسات...) — راجع SENSITIVE_RE.
 *  - لا يلتقط أجسام الفيديو/الصوت (فقط عناوينها) ولا يتجاوز 2MB للنصوص.
 *  - التعطيل عبر حدث subex-shim-toggle يوقف كل المعالجة فورًا.
 *
 * تزامن القيم: أسماء الأحداث وفلتر الامتدادات هنا لها نسخة في content/content_main.js
 * وفي core/classify.js — أي تعديل يجب أن ينعكس في المواضع الثلاثة (مغطاة بالاختبارات).
 */
(() => {
  'use strict';
  if (window.__SUBEX_MAIN__) return;
  try {
    const h = (typeof location !== 'undefined' && location.hostname) || '';
    if (/(^|\.)youtube(-nocookie)?\.com$/i.test(h)) return;
  } catch { /* لا شيء */ }
  window.__SUBEX_MAIN__ = true;

  const EV_NET = 'subex-net';
  const EV_EME = 'subex-eme';
  const EV_TOGGLE = 'subex-shim-toggle';
  const EV_SPA = 'subex-spa';

  const MAX_BODY = 2 * 1024 * 1024; // 2MB

  // نفس منطق core/classify.js (نسخة مصغرة إلزامية — classic script بلا استيراد)
  const MEDIA_RE = /\.(m3u8|mpd|vtt|srt|ass|ssa|ttml|dfxp|mp4|m4v|webm|mkv|mov|mp3|m4a|aac|wav|ogg|json)(?:[?#]|$)/i;
  const BODY_RE = /\.(m3u8|mpd|vtt|srt|ass|ssa|ttml|dfxp|json)(?:[?#]|$)/i;
  const SENSITIVE_RE = /(login|logout|signin|sign-in|signup|register|password|passwd|wp-login|checkout|payment|billing|cart|wc-api|woocommerce-api|oauth|token|session|admin)/i;
  const SENSITIVE_ENDPOINT = /(?:^|\/)(?:auth|invoice|webhook|otp|csrf|xsrf|credential|secret|stripe|paypal|paymob|fawry|api[_-]?key)(?:\/|$|[._?-])/i;
  const CT_MEDIA_RE = /(mpegurl|dash\+xml|text\/vtt|x-subtitle|^video\/|^audio\/|json)/i;
  const CT_BODY_RE = /(mpegurl|dash\+xml|text\/vtt|x-subtitle|json|^text\/(?!event-stream))/i;

  const isSensitive = (u) => {
    const s = String(u || '');
    if (SENSITIVE_RE.test(s) || SENSITIVE_ENDPOINT.test(s)) return true;
    try { const p = new URL(s, location.href); return Boolean(p.username || p.password); } catch { return false; }
  };
  const okUrl = (u) => typeof u === 'string' && MEDIA_RE.test(u) && !isSensitive(u);

  const recentNet = [];
  const emitDetail = (detail) => {
    try { window.dispatchEvent(new CustomEvent(EV_NET, { detail: JSON.stringify(detail) })); } catch { /* لا شيء */ }
  };
  const post = (detail) => {
    if (detail && (!detail.body || detail.body.length <= 65536)) {
      if (recentNet.length >= 25) recentNet.shift();
      recentNet.push(detail);
    }
    emitDetail(detail);
  };
  window.addEventListener('subex-rescan', () => {
    for (const d of recentNet) emitDetail(d);
  });

  /* ================================================================
   * 1) طبقة توافق Linux — تمويه Windows
   * ================================================================ */
  const realPlatform = navigator.platform || '';
  const realUA = navigator.userAgent || '';
  const isAndroid = /android/i.test(realUA);
  // CrOS يُبلّغ عن "Linux x86_64" في navigator.platform — يغطيه فرع Linux نفسه.
  let compatOn = window.__SUBEX_COMPAT__ === true;
  try {
    if (!compatOn) compatOn = localStorage.getItem('subex_compat') === '1';
  } catch { /* لا شيء */ }
  const isLinux = /linux/i.test(realPlatform) && !isAndroid;
  // وضع التوافق اختياري ومعطّل افتراضيًا (يُفعَّل من الإعدادات) لتشغيل محتواك المشترك به على Linux
  const applyCompatSpoof = () => {
    if (!isLinux || window.__SUBEX_SPOOFED__) return;
    window.__SUBEX_SPOOFED__ = true;
    // استبدال رمز المنصة فقط؛ الإصدار الفعلي لـ Chrome يبقى كما هو.
    const winUA = realUA.replace(/\([^)]*\)/, '(Windows NT 10.0; Win64; x64)');
    const NAV_PROTO = Object.getPrototypeOf(navigator);

    const define = (obj, prop, value) => {
      try {
        Object.defineProperty(obj, prop, { get: () => value, configurable: true });
      } catch {
        /* بعض المتصفحات تحمي الخاصية — نتجاهل بصمت */
      }
    };

    define(NAV_PROTO, 'userAgent', winUA);
    define(NAV_PROTO, 'appVersion', winUA.replace(/^Mozilla\//, ''));
    define(NAV_PROTO, 'platform', 'Win32');
    define(NAV_PROTO, 'oscpu', 'Windows NT 10.0; Win64; x64');
    define(NAV_PROTO, 'vendor', 'Google Inc.');

    // Client Hints عالية الإنتروبيا: نمرر الطلب الأصلي ثم نصحح حقلي المنصة.
    const realUAD = navigator.userAgentData;
    if (realUAD && typeof realUAD.getHighEntropyValues === 'function') {
      const base = {
        brands: realUAD.brands || [],
        mobile: false,
        platform: 'Windows',
      };
      const fakeUAD = {
        ...base,
        getHighEntropyValues: (hints) =>
          realUAD.getHighEntropyValues(hints).then((h) => ({
            ...h,
            platform: 'Windows',
            platformVersion: '15.0.0.0',
            architecture: h.architecture || 'x86',
            bitness: h.bitness || '64',
            model: '',
            fullVersionList: h.fullVersionList || base.brands,
          })),
        toJSON: () => ({ ...base }),
      };
      define(NAV_PROTO, 'userAgentData', fakeUAD);
    }

    // بصمة WebGL: نعيد سلسلتي Vendor/Renderer المعتادتين لـ Windows/NVIDIA.
    const wrapGetParam = (proto) => {
      if (!proto || proto.__subexWrapped) return;
      const orig = proto.getParameter;
      if (typeof orig !== 'function') return;
      proto.__subexWrapped = true;
      proto.getParameter = function (p) {
        try {
          if (p === 0x9245) return 'Google Inc. (NVIDIA)';
          if (p === 0x9246) return 'ANGLE (NVIDIA, NVIDIA GeForce GTX 1650 Direct3D11 vs_5_0 ps_5_0, D3D11)';
        } catch {
          /* لا شيء */
        }
        return orig.call(this, p);
      };
    };
    if (window.WebGLRenderingContext) wrapGetParam(window.WebGLRenderingContext.prototype);
    if (window.WebGL2RenderingContext) wrapGetParam(window.WebGL2RenderingContext.prototype);
  };
  window.__SUBEX_APPLY_COMPAT__ = applyCompatSpoof;
  if (compatOn && isLinux) applyCompatSpoof();

  /* ================================================================
   * 2) شبكة التقاط خفيفة (fetch + XHR)
   * ================================================================ */
  let shimEnabled = true;
  window.addEventListener(EV_TOGGLE, (e) => {
    try {
      const d = typeof e.detail === 'string' ? JSON.parse(e.detail) : e.detail;
      shimEnabled = !!(d && d.enabled);
    } catch {
      /* تفاصيل غير صالحة — نتجاهل */
    }
  });

  const pinM3u8Variant = (text, targetSpec) => {
    const rawSpec = String(targetSpec || '').trim();
    const [rawH, rawBw] = rawSpec.split('@');
    const th = Number(rawH);
    const tbw = rawBw ? Number(rawBw) : 0;
    if (!text || !Number.isFinite(th) || th <= 0 || !/#EXT-X-STREAM-INF:/i.test(text)) return text;
    const lines = String(text).split(/\r?\n/);
    const keptHead = [];
    const variants = [];
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (/^#EXT-X-STREAM-INF:/i.test(line)) {
        let uri = '';
        let j = i + 1;
        while (j < lines.length) {
          const next = lines[j].trim();
          if (next && !next.startsWith('#')) { uri = lines[j]; break; }
          if (/^#EXT-X-(?:STREAM-INF|MEDIA):/i.test(next)) break;
          j++;
        }
        if (uri) {
          const mRes = /RESOLUTION=(\d+)x(\d+)/i.exec(line);
          const mBw = /(?:^|,)BANDWIDTH=(\d+)/i.exec(line);
          const w = mRes ? Number(mRes[1]) : 0;
          const hRaw = mRes ? Number(mRes[2]) : 0;
          const h = w > 0 && hRaw > 0 ? Math.min(w, hRaw) : hRaw;
          variants.push({ inf: line, uri, h, bw: mBw ? Number(mBw[1]) : 0 });
          i = j;
          continue;
        }
      }
      keptHead.push(line);
    }
    if (variants.length <= 1) return text;
    const withH = variants.filter((v) => v.h > 0);
    if (!withH.length) return text;
    const exactH = withH.filter((v) => v.h === th);
    const exact = exactH.length
      ? (tbw > 0 ? exactH.slice().sort((a, b) => Math.abs(a.bw - tbw) - Math.abs(b.bw - tbw))[0] : exactH.slice().sort((a, b) => b.bw - a.bw)[0])
      : null;
    const picked = exact
      || withH.filter((v) => v.h <= th).sort((a, b) => b.h - a.h || b.bw - a.bw)[0]
      || withH.slice().sort((a, b) => a.h - b.h || a.bw - b.bw)[0];
    return [...keptHead, picked.inf, picked.uri].join('\n');
  };

  const getPinnedHlsQ = () => {
    try {
      const q = localStorage.getItem('subex_hls_q') || '';
      const h = Number(q.split('@')[0]);
      return q && Number.isFinite(h) && h > 0 ? q : '';
    } catch {
      return '';
    }
  };

  const seenManifests = new Map(); // url -> original unpinned M3U8 text
  const emitManifestForPlayer = (url, body, remember = true) => {
    if (typeof body !== 'string' || !/#EXT-X-STREAM-INF:/i.test(body)) return;
    if (remember && url) {
      seenManifests.set(url, body);
      if (seenManifests.size > 8) seenManifests.delete(seenManifests.keys().next().value);
    }
    try {
      window.dispatchEvent(new CustomEvent('subex-hls-manifest', { detail: JSON.stringify({ url, body }) }));
    } catch { /* لا شيء */ }
  };
  try {
    window.addEventListener('subex-rescan-world', () => {
      for (const [u, b] of seenManifests) emitManifestForPlayer(u, b, false);
    });
  } catch { /* لا شيء */ }

  async function readCappedText(res) {
    const cl = Number(res.headers?.get?.('content-length') || 0);
    if (cl > MAX_BODY) return null;
    if (res.body && typeof res.body.getReader === 'function') {
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let total = 0;
      let out = '';
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > MAX_BODY) { try { reader.cancel(); } catch {} return null; }
        out += dec.decode(value, { stream: true });
      }
      return out + dec.decode();
    }
    const text = await res.text();
    return text.length <= MAX_BODY ? text : null;
  }

  const reportBody = (url, status, ct, resClone) => {
    readCappedText(resClone)
      .then((body) => {
        if (typeof body === 'string') {
          emitManifestForPlayer(url, body);
          post({ kind: 'fetch', url, status, ct, body });
        } else {
          post({ kind: 'fetch', url, status, ct });
        }
      })
      .catch(() => post({ kind: 'fetch', url, status, ct }));
  };

  const CT_EXTLESS_RE = /(mpegurl|dash\+xml|text\/vtt|x-subtitle|subrip|^video\/|^audio\/)/i;
  const XHR_HINT_RE = /(subtitle|caption|timedtext|manifest|playlist|m3u8|mpd|\.vtt|\.srt)/i;

  try {
    if (typeof window.fetch === 'function') {
      const origFetch = window.fetch.bind(window);
      window.fetch = async function subexFetch(input, init) {
        let url = '';
        try {
          url = typeof input === 'string' ? input : input && input.url ? input.url : String(input || '');
        } catch { url = ''; }
        const res = await origFetch(input, init);
        try {
          if (shimEnabled && url && res.status >= 200 && res.status < 300 && !isSensitive(url)) {
            const ct = res.headers ? res.headers.get('content-type') || '' : '';
            const urlOk = okUrl(url);
            const ctExtless = !urlOk && CT_EXTLESS_RE.test(ct);
            if (urlOk || ctExtless) {
              const textual = BODY_RE.test(url) || /(mpegurl|dash\+xml|text\/vtt|x-subtitle|subrip)/i.test(ct) || (urlOk && CT_BODY_RE.test(ct));
              const pinH = textual && (/\.(m3u8)(?:[?#]|$)/i.test(url) || /mpegurl/i.test(ct)) ? getPinnedHlsQ() : '';
              if (pinH && typeof Response === 'function') {
                const rawBody = await readCappedText(res.clone());
                if (typeof rawBody === 'string') {
                  emitManifestForPlayer(url, rawBody);
                  post({ kind: 'fetch', url, status: res.status, ct, body: rawBody });
                  const pinned = pinM3u8Variant(rawBody, pinH);
                  if (pinned && pinned !== rawBody) {
                    const outRes = new Response(pinned, { status: res.status, statusText: res.statusText, headers: res.headers });
                    try { Object.defineProperty(outRes, 'url', { value: res.url || url }); } catch { /* اختياري */ }
                    return outRes;
                  }
                }
              } else if (textual) {
                reportBody(url, res.status, ct, res.clone());
              } else if (CT_MEDIA_RE.test(ct) || MEDIA_RE.test(url) || ctExtless) {
                post({ kind: 'fetch', url, status: res.status, ct });
              }
            }
          }
        } catch {
          /* التقاط الفشل هنا لا يجب أن يكسر fetch الأصلي أبدًا */
        }
        return res;
      };
    }
  } catch { /* خصائص fetch محمية */ }

  try {
    if (typeof window.XMLHttpRequest === 'function') {
      const XO = window.XMLHttpRequest;
      const origOpen = XO.prototype.open;
      const origSend = XO.prototype.send;
      XO.prototype.open = function subexOpen(method, url, ...rest) {
        try { delete this.responseText; delete this.response; } catch { /* اختياري */ }
        this.__subex = { method: String(method || ''), url: String(url || '') };
        if (!this.__subexHooked && shimEnabled && !isSensitive(String(url || ''))) {
          this.__subexHooked = true;
          this.addEventListener('readystatechange', () => {
            try {
              if (this.readyState !== 4 || this.status < 200 || this.status >= 300) return;
              if (this.responseType !== '' && this.responseType !== 'text') return;
              const ct = this.getResponseHeader('content-type') || '';
              if (!/(\.m3u8|m3u8|mpegurl)/i.test(this.__subex?.url || '') && !/mpegurl/i.test(ct)) return;
              const pinH = getPinnedHlsQ();
              if (!pinH) return;
              const raw = this.responseText;
              if (typeof raw !== 'string' || !/#EXT-X-STREAM-INF:/i.test(raw)) return;
              emitManifestForPlayer(this.__subex.url, raw);
              const pinned = pinM3u8Variant(raw, pinH);
              if (pinned && pinned !== raw) {
                this.__subexPinnedRaw = raw;
                Object.defineProperty(this, 'responseText', { get: () => pinned, configurable: true });
                Object.defineProperty(this, 'response', { get: () => pinned, configurable: true });
              }
            } catch { /* لا شيء */ }
          });
        }
        return origOpen.call(this, method, url, ...rest);
      };
      XO.prototype.send = function subexSend(...args) {
        const info = this.__subex;
        if (shimEnabled && info && info.url && !isSensitive(info.url) && (okUrl(info.url) || XHR_HINT_RE.test(info.url))) {
          this.addEventListener('loadend', () => {
            try {
              if (this.status < 200 || this.status >= 300) return;
              const ct = this.getResponseHeader('content-type') || '';
              if (!okUrl(info.url) && !CT_EXTLESS_RE.test(ct)) return;
              const textual = BODY_RE.test(info.url) || /(mpegurl|dash\+xml|text\/vtt|x-subtitle|subrip)/i.test(ct) || (okUrl(info.url) && CT_BODY_RE.test(ct));
              let body = null;
              if (textual && (this.responseType === '' || this.responseType === 'text')) {
                const t = this.__subexPinnedRaw || this.responseText;
                if (typeof t === 'string' && t.length <= MAX_BODY) body = t;
              }
              if (body && !this.__subexPinnedRaw) emitManifestForPlayer(info.url, body);
              post({ kind: 'xhr', url: info.url, status: this.status, ct, body });
            } catch { /* لا شيء */ }
          }, { once: true });
        }
        return origSend.apply(this, args);
      };
    }
  } catch { /* XHR محمي */ }

  /* ================================================================
   * 3) رصد تنقّلات SPA (history API)
   * ================================================================ */
  try {
    const fireSpa = () => {
      try {
        window.dispatchEvent(new CustomEvent(EV_SPA, { detail: '{}' }));
      } catch {
        /* لا شيء */
      }
    };
    for (const name of ['pushState', 'replaceState']) {
      const orig = history[name];
      if (typeof orig !== 'function') continue;
      history[name] = function subexHistory(...args) {
        const r = orig.apply(this, args);
        fireSpa();
        return r;
      };
    }
    window.addEventListener('popstate', fireSpa);
  } catch {
    /* لا شيء */
  }

  /* ================================================================
   * 4) رصد EME/DRM
   * ================================================================ */
  try {
    if (typeof navigator.requestMediaKeySystemAccess === 'function') {
      const origEME = navigator.requestMediaKeySystemAccess.bind(navigator);
      navigator.requestMediaKeySystemAccess = function subexEME(keySystem, cfg) {
        try {
          window.dispatchEvent(new CustomEvent(EV_EME, { detail: JSON.stringify({ ks: String(keySystem) }) }));
        } catch { /* لا شيء */ }
        return origEME(keySystem, cfg);
      };
    }
  } catch { /* EME محمي */ }
})();
