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
  const CT_MEDIA_RE = /(mpegurl|dash\+xml|text\/vtt|x-subtitle|^video\/|^audio\/|json)/i;
  const CT_BODY_RE = /(mpegurl|dash\+xml|text\/vtt|x-subtitle|json|^text\/)/i;

  const okUrl = (u) => typeof u === 'string' && MEDIA_RE.test(u) && !SENSITIVE_RE.test(u);

  const post = (detail) => {
    try {
      window.dispatchEvent(new CustomEvent(EV_NET, { detail: JSON.stringify(detail) }));
    } catch {
      /* لا شيء */
    }
  };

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

  const reportBody = (url, status, ct, bodyPromise) => {
    bodyPromise
      .then((body) => {
        if (typeof body === 'string' && body.length <= MAX_BODY) {
          post({ kind: 'fetch', url, status, ct, body });
        } else {
          post({ kind: 'fetch', url, status, ct });
        }
      })
      .catch(() => post({ kind: 'fetch', url, status, ct }));
  };

  const CT_EXTLESS_RE = /(mpegurl|dash\+xml|text\/vtt|x-subtitle|subrip|^video\/|^audio\/)/i;
  const XHR_HINT_RE = /(subtitle|caption|timedtext|manifest|playlist|m3u8|mpd|\.vtt|\.srt)/i;

  if (typeof window.fetch === 'function') {
    const origFetch = window.fetch.bind(window);
    window.fetch = async function subexFetch(input, init) {
      let url = '';
      try {
        url = typeof input === 'string' ? input : input && input.url ? input.url : String(input || '');
      } catch {
        url = '';
      }
      const res = await origFetch(input, init);
      try {
        if (shimEnabled && url && !SENSITIVE_RE.test(url)) {
          const ct = res.headers ? res.headers.get('content-type') || '' : '';
          const urlOk = okUrl(url);
          const ctExtless = !urlOk && CT_EXTLESS_RE.test(ct);
          if (urlOk || ctExtless) {
            const textual = BODY_RE.test(url) || /(mpegurl|dash\+xml|text\/vtt|x-subtitle|subrip)/i.test(ct) || (urlOk && CT_BODY_RE.test(ct));
            if (textual) {
              reportBody(url, res.status, ct, res.clone().text());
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

  if (typeof window.XMLHttpRequest === 'function') {
    const XO = window.XMLHttpRequest;
    const origOpen = XO.prototype.open;
    const origSend = XO.prototype.send;
    XO.prototype.open = function subexOpen(method, url, ...rest) {
      this.__subex = { method: String(method || ''), url: String(url || '') };
      return origOpen.call(this, method, url, ...rest);
    };
    XO.prototype.send = function subexSend(...args) {
      const info = this.__subex;
      if (shimEnabled && info && info.url && !SENSITIVE_RE.test(info.url) && (okUrl(info.url) || XHR_HINT_RE.test(info.url))) {
        this.addEventListener(
          'loadend',
          () => {
            try {
              const ct = this.getResponseHeader('content-type') || '';
              if (!okUrl(info.url) && !CT_EXTLESS_RE.test(ct)) return;
              const textual = BODY_RE.test(info.url) || /(mpegurl|dash\+xml|text\/vtt|x-subtitle|subrip)/i.test(ct) || (okUrl(info.url) && CT_BODY_RE.test(ct));
              let body = null;
              if (textual && (this.responseType === '' || this.responseType === 'text')) {
                const t = this.responseText;
                if (typeof t === 'string' && t.length <= MAX_BODY) body = t;
              }
              post({ kind: 'xhr', url: info.url, status: this.status, ct, body });
            } catch {
              /* لا شيء */
            }
          },
          { once: true }
        );
      }
      return origSend.apply(this, args);
    };
  }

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
  if (typeof navigator.requestMediaKeySystemAccess === 'function') {
    const origEME = navigator.requestMediaKeySystemAccess.bind(navigator);
    navigator.requestMediaKeySystemAccess = function subexEME(keySystem, cfg) {
      try {
        window.dispatchEvent(new CustomEvent(EV_EME, { detail: JSON.stringify({ ks: String(keySystem) }) }));
      } catch {
        /* لا شيء */
      }
      return origEME(keySystem, cfg);
    };
  }
})();
