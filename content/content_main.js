/**
 * content/content_main.js — يعمل في العالم المعزول (ISOLATED) عند document_start.
 *
 * المسؤوليات:
 *  - استقبال أحداث الالتقاط من عالم MAIN (subex-net / subex-eme / subex-spa) وتجميعها
 *    وإرسالها دُفعات إلى خدمة الخلفية.
 *  - مراقبة DOM (فيديو/مسارات ترجمة/إطارات) + PerformanceObserver للموارد.
 *  - حقن اللوحة المخصصة (iframe صفحة إضافة بمعامل tab) والفقاعة، مع السحب والطي
 *    وإخفاء دائم لمدة 7 أيام لكل نطاق.
 *  - مزامنة إعداد تعطيل شبكة الالتقاط مع عالم MAIN.
 *
 * بنية المراسلة (بعد مراجعة محكمة الأمن):
 *  - اللوحة (صفحة إضافة) تتواصل مع الخلفية مباشرة عبر chrome.runtime — لا مُرحّل
 *    عبر نافذة الصفحة إطلاقًا، فلا يمكن لأي سكربت في الصفحة تزوير رسائل الخلفية
 *    أو قراءة نصوص الترجمات العابرة.
 *  - القناة الوحيدة عبر نافذة الصفحة هي iframe↔الأصل لأوامر الواجهة فقط
 *    (سحب/طي/إغلاق) وتُتحقق بـ e.source وe.origin.
 *
 * تزامن الثوابت: أسماء الأحداث مكررة من core/constants.js — مغطاة بالاختبارات.
 */
(() => {
  'use strict';
  if (window.__SUBEX_CONTENT__) return;
  window.__SUBEX_CONTENT__ = true;

  // ==== تزامن مع core/constants.js (PAGE_EVENTS) ====
  const EV_NET = 'subex-net';
  const EV_EME = 'subex-eme';
  const EV_TOGGLE = 'subex-shim-toggle';
  const EV_SPA = 'subex-spa';

  const FLUSH_MS = 600;
  const DOM_DEBOUNCE = 800;
  const DISMISS_TTL_DAYS = 7;

  const isTop = (() => {
    try {
      return window === window.top;
    } catch {
      return false;
    }
  })();

  const send = (msg) => {
    try {
      const p = chrome.runtime.sendMessage(msg);
      if (p && typeof p.catch === 'function') p.catch(() => {});
    } catch {
      /* الخلفية غير متاحة */
    }
  };

  const sendSync = (msg) => {
    // إرسال بانتظار الرد (لأجل whoami)
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage(msg, (res) => {
          void chrome.runtime.lastError;
          resolve(res || null);
        });
      } catch {
        resolve(null);
      }
    });
  };

  /* ============ 1) سياق الصفحة + معرّف التبويب ============ */
  let myTabId = null;

  const sendContext = () => {
    send({
      type: 'page-context',
      url: location.href,
      title: document.title || '',
      isTop,
      readyState: document.readyState,
    });
  };
  sendContext();
  document.addEventListener('DOMContentLoaded', () => setTimeout(sendContext, 300));

  if (isTop) {
    sendSync({ type: 'whoami' }).then((res) => {
      if (res && typeof res.tabId === 'number') myTabId = res.tabId;
    });
  }

  /* ============ 2) تجميع أحداث عالم MAIN ============ */
  const buf = [];
  let flushTimer = null;

  const scheduleFlush = () => {
    if (flushTimer) return;
    flushTimer = setTimeout(() => {
      flushTimer = null;
      if (!buf.length) return;
      const batch = buf.splice(0, 60);
      send({ type: 'net', entries: batch });
      if (buf.length) scheduleFlush();
    }, FLUSH_MS);
  };

  window.addEventListener(EV_NET, (e) => {
    try {
      const d = typeof e.detail === 'string' ? JSON.parse(e.detail) : e.detail;
      if (d && typeof d.url === 'string' && d.url) {
        buf.push({ kind: d.kind || 'fetch', url: d.url, status: d.status || 0, ct: d.ct || '', body: typeof d.body === 'string' ? d.body : null });
        scheduleFlush();
      }
    } catch {
      /* تفاصيل غير صالحة */
    }
  });

  window.addEventListener(EV_EME, (e) => {
    try {
      const d = typeof e.detail === 'string' ? JSON.parse(e.detail) : e.detail;
      if (d && d.ks) send({ type: 'eme', ks: String(d.ks) });
    } catch {
      /* لا شيء */
    }
  });

  // تنقّل SPA: يعيد إرسال السياق فتفرّغ الخلفية المخزن للدرس الجديد
  window.addEventListener(EV_SPA, () => {
    if (!isTop) return;
    sendContext();
    setTimeout(sendDom, 400);
  });

  /* ============ 3) PerformanceObserver للموارد ============ */
  try {
    // تزامن مع core/classify.js (الامتدادات + الاستبعادات)
    const RES_RE = /\.(m3u8|mpd|vtt|srt|ass|ttml|mp4|m4v|webm|mkv|mov|m4s|ts|mp3|m4a|aac|wav|ogg|json)(?:[?#]|$)/i;
    const SENS_RE = /(login|logout|signin|sign-in|signup|register|password|passwd|wp-login|checkout|payment|billing|cart|wc-api|woocommerce-api|oauth|token|session|admin)/i;
    const po = new PerformanceObserver((list) => {
      for (const e of list.getEntries()) {
        try {
          const u = e.name || '';
          if (!RES_RE.test(u) || SENS_RE.test(u)) continue;
          buf.push({ kind: 'resource', url: u, status: 0, ct: '', initiator: e.initiatorType || '', size: e.transferSize || 0 });
          scheduleFlush();
        } catch {
          /* لا شيء */
        }
      }
    });
    po.observe({ type: 'resource', buffered: true });
  } catch {
    /* PerformanceObserver غير مدعوم */
  }

  /* ============ 4) مراقبة DOM ============ */
  const collectDom = () => {
    const videos = [];
    try {
      for (const v of document.querySelectorAll('video')) {
        const tracks = [];
        for (const t of v.querySelectorAll('track')) {
          tracks.push({
            // خاصية src (لا السمة) تعيد عنوانًا مطلقًا دائمًا
            src: t.src || '',
            kind: t.kind || '',
            lang: t.getAttribute('lang') || '',
            label: t.label || '',
          });
        }
        videos.push({
          src: v.currentSrc || v.src || '',
          poster: t_attr(v, 'poster'),
          duration: isFinite(v.duration) ? v.duration : 0,
          width: v.videoWidth || 0,
          height: v.videoHeight || 0,
          tracks,
        });
      }
    } catch {
      /* لا شيء */
    }
    const iframes = [];
    try {
      for (const f of document.querySelectorAll('iframe')) {
        const src = t_attr(f, 'src') || t_attr(f, 'data-src');
        if (src) iframes.push(src);
      }
    } catch {
      /* لا شيء */
    }
    return { url: location.href, isTop, videos, iframes };
  };

  function t_attr(el, name) {
    try {
      return el.getAttribute(name) || '';
    } catch {
      return '';
    }
  }

  const sendDom = () => send({ type: 'dom', report: collectDom() });

  let domTimer = null;
  const scheduleDom = () => {
    if (domTimer) return;
    domTimer = setTimeout(() => {
      domTimer = null;
      sendDom();
    }, DOM_DEBOUNCE);
  };

  try {
    const mo = new MutationObserver((muts) => {
      for (const m of muts) {
        for (const n of m.addedNodes) {
          if (n.nodeType !== 1) continue;
          const tag = n.tagName;
          if (tag === 'VIDEO' || tag === 'TRACK' || tag === 'IFRAME' || tag === 'SOURCE' || (n.querySelector && n.querySelector('video,track,iframe,source'))) {
            scheduleDom();
            return;
          }
        }
      }
    });
    mo.observe(document.documentElement, { childList: true, subtree: true });
    document.addEventListener('DOMContentLoaded', sendDom);
  } catch {
    /* لا شيء */
  }

  /* ============ 5) رسائل الخلفية والواجهة ============ */
  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || typeof msg !== 'object') return false;
    if (msg.type === 'open-panel' && isTop) {
      injectPanel(true);
      return false;
    }
    if (msg.type === 'candidates-updated' && isTop) {
      maybeBubble(msg.count || 0);
      return false;
    }
    return false;
  });

  /* ============ 6) مزامنة إعداد شبكة الالتقاط ============ */
  try {
    chrome.storage.local.get(['settings'], ({ settings } = {}) => {
      try { localStorage.setItem('subex_compat', settings && settings.compatMode === true ? '1' : '0'); } catch { /* لا شيء */ }
      if (settings && settings.shim === false) {
        window.dispatchEvent(new CustomEvent(EV_TOGGLE, { detail: JSON.stringify({ enabled: false }) }));
      }
    });
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local' || !changes.settings) return;
      const s = changes.settings.newValue || {};
      try { localStorage.setItem('subex_compat', s.compatMode === true ? '1' : '0'); } catch { /* لا شيء */ }
      window.dispatchEvent(new CustomEvent(EV_TOGGLE, { detail: JSON.stringify({ enabled: s.shim !== false }) }));
    });
  } catch {
    /* التخزين غير متاح */
  }

  /* ============ 7) اللوحة والفقاعة ============ */
  let panelFrame = null;
  let bubbleEl = null;
  let bubbleShown = false;
  let lastBubbleCount = 1;

  const STYLE_ID = 'subex-inject-style';
  const injectStyle = () => {
    if (document.getElementById(STYLE_ID)) return;
    const st = document.createElement('style');
    st.id = STYLE_ID;
    st.textContent = `
.subex-panel{position:fixed;bottom:16px;right:16px;width:400px;max-width:calc(100vw - 32px);height:min(640px,calc(100vh - 32px));border:0;border-radius:16px;z-index:2147483000;box-shadow:0 24px 64px rgba(2,6,23,.35),0 4px 16px rgba(2,6,23,.18);background:transparent;color-scheme:light dark;}
.subex-panel[collapsed]{display:none;}
.subex-bubble{position:fixed;bottom:16px;right:16px;z-index:2147483000;display:flex;align-items:center;gap:8px;padding:10px 16px;border:0;border-radius:999px;cursor:pointer;font:600 13px/1 system-ui,"Segoe UI",Tahoma,sans-serif;color:#fff;background:linear-gradient(135deg,#4f46e5,#7c3aed);box-shadow:0 12px 32px rgba(79,70,229,.4);animation:subex-in .35s cubic-bezier(.2,.9,.3,1.2);}
.subex-bubble:hover{filter:brightness(1.08);}
.subex-bubble .subex-dot{width:8px;height:8px;border-radius:50%;background:#34d399;box-shadow:0 0 0 3px rgba(52,211,153,.3);}
@keyframes subex-in{from{transform:translateY(12px);opacity:0}to{transform:translateY(0);opacity:1}}
@media (prefers-reduced-motion:reduce){.subex-bubble{animation:none;}}
`;
    (document.head || document.documentElement).appendChild(st);
  };

  const panelUrl = () => {
    try {
      const base = chrome.runtime.getURL('ui/panel/panel.html');
      return myTabId != null ? base + '?tab=' + myTabId : base;
    } catch {
      return '';
    }
  };

  function injectPanel(force) {
    if (!isTop) return;
    injectStyle();
    if (panelFrame && panelFrame.isConnected) {
      panelFrame.classList.remove('collapsed');
      // حدّث معرّف التبويب إن تأخر whoami عن أول حقن
      const wanted = panelUrl();
      if (myTabId != null && panelFrame.src !== wanted) panelFrame.src = wanted;
      return;
    }
    const src = panelUrl();
    if (!src) return;
    panelFrame = document.createElement('iframe');
    panelFrame.className = 'subex-panel';
    panelFrame.src = src;
    panelFrame.title = 'لوحة مستخرج الترجمات';
    panelFrame.setAttribute('allow', 'clipboard-write');
    hideBubble();
    (document.body || document.documentElement).appendChild(panelFrame);
    void force;
  }

  function hidePanel() {
    if (panelFrame) panelFrame.classList.add('collapsed');
  }

  function removePanel() {
    if (panelFrame) {
      panelFrame.remove();
      panelFrame = null;
    }
  }

  // مستمع واحد يُسجَّل مرة واحدة عند الإقلاع (إصلاح محكمة الأمن #10)
  window.addEventListener('message', onPanelMessage);

  function onPanelMessage(e) {
    if (!panelFrame || e.source !== panelFrame.contentWindow) return;
    const EXT_ORIGIN = (chrome.runtime && chrome.runtime.getURL && chrome.runtime.getURL('').replace(/\/$/, '')) || '';
    if (!EXT_ORIGIN || e.origin !== EXT_ORIGIN) return;
    const d = e.data;
    if (!d || typeof d !== 'object') return;
    if (d.type === 'panel-collapse') {
      hidePanel();
      showBubble(lastBubbleCount);
    } else if (d.type === 'panel-close') {
      removePanel();
      rememberDismiss();
    } else if (d.type === 'panel-drag' && typeof d.dx === 'number' && typeof d.dy === 'number') {
      const r = panelFrame.getBoundingClientRect();
      const nx = Math.min(Math.max(0, r.left + d.dx), window.innerWidth - 60);
      const ny = Math.min(Math.max(0, r.top + d.dy), window.innerHeight - 60);
      panelFrame.style.left = nx + 'px';
      panelFrame.style.top = ny + 'px';
      panelFrame.style.right = 'auto';
      panelFrame.style.bottom = 'auto';
    }
  }

  function showBubble(count, noCaps) {
    if (!isTop) return;
    injectStyle();
    lastBubbleCount = typeof count === 'number' && count > 0 ? count : lastBubbleCount;
    if (bubbleEl && bubbleEl.isConnected) {
      if (bubbleEl.querySelector('.subex-count')) bubbleEl.querySelector('.subex-count').textContent = String(lastBubbleCount);
      return;
    }
    bubbleEl = document.createElement('button');
    bubbleEl.className = 'subex-bubble';
    bubbleEl.type = 'button';
    bubbleEl.innerHTML =
      '<span class="subex-dot" aria-hidden="true"></span><span>' + (noCaps === 'playlist' ? 'قائمة YouTube: اسحب ترجماتها' : noCaps ? 'لا توجد ترجمة لهذا الفيديو' : 'ترجمات الفيديو متاحة') + '</span>' + (noCaps ? '' : '<span class="subex-count">' + lastBubbleCount + '</span>');
    bubbleEl.addEventListener('click', () => {
      injectPanel(true);
    });
    (document.body || document.documentElement).appendChild(bubbleEl);
  }

  // YouTube watch: المشغّل أعلن أنه لا توجد مسارات ترجمة لهذا الفيديو → رسالة واضحة بدل الصمت
  if (isTop) {
    window.addEventListener('subex-yt-status', (ev) => {
      try {
        const d = JSON.parse(ev.detail || '{}');
        if (d.captions === 0 && !bubbleShown && !(panelFrame && panelFrame.isConnected)) {
          const go = () => showBubble(0, true);
          if (document.body) go();
          else document.addEventListener('DOMContentLoaded', go, { once: true });
        }
      } catch {
        /* لا شيء */
      }
    });
  }

  // صفحة قائمة تشغيل YouTube: زر ثابت يفتح اللوحة (دفعة القائمة)
  if (isTop && location.hostname === 'www.youtube.com' && location.pathname === '/playlist') {
    const go = () => showBubble(0, 'playlist');
    const start = () => {
      try {
        chrome.storage.local.get(['settings'], ({ settings = {} } = {}) => {
          const off = settings && (settings.panelAuto === false || (settings.sites && settings.sites['youtube.com'] && settings.sites['youtube.com'].panelAuto === false));
          if (!off) go();
        });
      } catch { go(); }
    };
    if (document.body) start();
    else document.addEventListener('DOMContentLoaded', start, { once: true });
  }

  function hideBubble() {
    if (bubbleEl) {
      bubbleEl.remove();
      bubbleEl = null;
    }
  }

  function maybeBubble(count) {
    if (count <= 0 || (panelFrame && panelFrame.isConnected)) return;
    lastBubbleCount = count;
    if (bubbleShown) {
      if (bubbleEl && bubbleEl.isConnected) bubbleEl.querySelector('.subex-count').textContent = String(count);
      return;
    }
    try {
      chrome.storage.local.get(['panelDismissed', 'settings'], ({ panelDismissed = {}, settings = {} } = {}) => {
        if (settings && settings.panelAuto === false) return;
        try {
          const h = location.hostname.toLowerCase().replace(/^www\./, '');
          const sites = (settings && settings.sites) || {};
          const k = Object.keys(sites).find((d) => h === d || h.endsWith('.' + d));
          if (k && sites[k] && sites[k].panelAuto === false) return;
        } catch { /* لا شيء */ }
        const host = location.hostname;
        const ts = panelDismissed[host] || 0;
        if (ts && Date.now() - ts < DISMISS_TTL_DAYS * 86400000) return;
        bubbleShown = true;
        if (document.body) showBubble(count);
        else document.addEventListener('DOMContentLoaded', () => showBubble(count), { once: true });
      });
    } catch {
      /* لا شيء */
    }
  }

  function rememberDismiss() {
    try {
      chrome.storage.local.get(['panelDismissed'], ({ panelDismissed = {} } = {}) => {
        panelDismissed[location.hostname] = Date.now();
        chrome.storage.local.set({ panelDismissed });
      });
    } catch {
      /* لا شيء */
    }
  }
})();
