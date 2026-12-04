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

  const isExtAlive = () => { try { return Boolean(chrome?.runtime?.id); } catch { return false; } };

  const isTop = (() => {
    try {
      return window === window.top;
    } catch {
      return false;
    }
  })();

  const send = (msg) => {
    if (!isExtAlive()) return;
    try {
      const p = chrome.runtime.sendMessage(msg);
      if (p && typeof p.catch === 'function') p.catch(() => {});
    } catch {
      /* الخلفية غير متاحة */
    }
  };

  const sendSync = (msg) => {
    // إرسال بانتظار الرد (لأجل whoami)
    if (!isExtAlive()) return Promise.resolve(null);
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage(msg, (res) => {
          void chrome.runtime?.lastError;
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
        buf.push({ kind: d.kind || 'fetch', url: d.url, status: d.status || 0, ct: d.ct || '', body: typeof d.body === 'string' ? d.body : null, title: typeof d.title === 'string' ? d.title.slice(0, 120) : undefined });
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
    bubbleShown = false;
    hideBubble();
    sendContext();
    setTimeout(sendDom, 400);
  });

  /* ============ 3) PerformanceObserver للموارد ============ */
  try {
    // تزامن مع core/classify.js (الامتدادات + الاستبعادات)
    const RES_RE = /\.(m3u8|mpd|vtt|srt|ass|ssa|ttml|dfxp|mp4|m4v|webm|mkv|mov|m4s|ts|mp3|m4a|aac|wav|ogg|json)(?:[?#]|$)/i;
    const SENS_RE = /(login|logout|signin|sign-in|signup|register|password|passwd|wp-login|checkout|payment|billing|cart|wc-api|woocommerce-api|oauth|token|session|admin)/i;
    const po = new PerformanceObserver((list) => {
      for (const e of list.getEntries()) {
        try {
          const u = e.name || '';
          if ((!RES_RE.test(u) && !/\/api\/timedtext\b/i.test(u)) || SENS_RE.test(u)) continue;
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
  const queryDeep = (selector) => {
    const out = [];
    const stack = [document];
    const seen = new Set();
    let guard = 0;
    while (stack.length && guard++ < 400) {
      const root = stack.pop();
      if (!root || seen.has(root)) continue;
      seen.add(root);
      try {
        out.push(...root.querySelectorAll(selector));
        for (const el of root.querySelectorAll('*')) {
          if (el.shadowRoot && !seen.has(el.shadowRoot)) stack.push(el.shadowRoot);
        }
      } catch {
        /* لا شيء */
      }
    }
    return out;
  };

  const SUB_NOISE_RE = /\/(?:thumbnails?|thumbs?|storyboards?|sprites?)(?:[-_.]?\w*)?\.(?:vtt|srt)(?:$|[?#])/i;

  function readAttr(el, name) {
    try { return el.getAttribute(name) || ''; } catch { return ''; }
  }

  const collectDom = () => {
    const videos = [];
    const videoEls = [];
    const iframes = [];
    try {
      for (const el of queryDeep('video, iframe')) {
        if (el.tagName === 'IFRAME') {
          const src = readAttr(el, 'src') || readAttr(el, 'data-src');
          if (src) iframes.push(src);
          continue;
        }
        videoEls.push(el);
        const tracks = [];
        for (const t of el.querySelectorAll('track')) {
          const kind = (t.kind || '').toLowerCase();
          if (kind && kind !== 'subtitles' && kind !== 'captions') continue;
          const tSrc = t.src || '';
          const tLabel = t.label || '';
          if (SUB_NOISE_RE.test(tSrc) || /^(thumbnails?|thumbs?|storyboard|sprites?)$/i.test(tLabel.trim())) continue;
          tracks.push({
            src: tSrc,
            kind: t.kind || '',
            lang: t.srclang || t.getAttribute('srclang') || t.getAttribute('lang') || '',
            label: tLabel,
          });
        }
        let vSrc = el.currentSrc || el.src || '';
        if (!vSrc) {
          const srcEl = el.querySelector('source[src]');
          if (srcEl) vSrc = srcEl.src || '';
        }
        if ((!vSrc || vSrc.startsWith('blob:')) && el.getRootNode) {
          const host = el.getRootNode().host;
          const hostSrc = host && (readAttr(host, 'content-src') || readAttr(host, 'src'));
          if (hostSrc && /\.(m3u8|mpd|mp4|webm|mkv)/i.test(hostSrc)) vSrc = hostSrc;
        }
        const rectW = Math.round((el.getBoundingClientRect && el.getBoundingClientRect().width) || 0);
        const visW = el.videoWidth || (el.hasAttribute('controls') && rectW >= 240 ? rectW : 0);
        videos.push({
          src: vSrc,
          duration: isFinite(el.duration) ? el.duration : 0,
          width: visW,
          height: el.videoHeight || Math.round((el.getBoundingClientRect && el.getBoundingClientRect().height) || 0),
          tracks,
        });
      }
    } catch { /* لا شيء */ }
    const ytIds = [];
    const ytLinks = [];
    try {
      const isYtHost = /(^|\.)youtube(-nocookie)?\.com$/i.test(location.hostname);
      const addYt = (id) => { if (id && /^[\w-]{11}$/.test(id) && !ytIds.includes(id) && ytIds.length < 6) ytIds.push(id); };
      for (const el of document.querySelectorAll('[data-video-id],[data-plyr-embed-id],[data-youtube-id],[data-yt-id]')) {
        for (const attrName of ['data-video-id', 'data-plyr-embed-id', 'data-youtube-id', 'data-yt-id']) addYt(readAttr(el, attrName));
      }
      for (const fSrc of iframes) {
        const m = /youtube(?:-nocookie)?\.com\/embed\/([\w-]{11})/i.exec(fSrc);
        if (m) addYt(m[1]);
      }
      if (isYtHost) {
        for (const a of document.querySelectorAll('a.ytp-title-link[href], a.ytp-impression-link[href], link[rel="canonical"][href]')) {
          const h = a.href || a.getAttribute('href') || '';
          const m = /(?:v=|\/embed\/|youtu\.be\/)([\w-]{11})/i.exec(h);
          if (m) addYt(m[1]);
        }
      } else {
        for (const a of document.querySelectorAll('a[href]')) {
          const h = a.href || '';
          const m = /youtube\.com\/watch\?(?:[^#]*&)?v=([\w-]{11})|youtu\.be\/([\w-]{11})/i.exec(h);
          const id = m && (m[1] || m[2]);
          if (id && /^[\w-]{11}$/.test(id) && !ytLinks.some((x) => x.id === id) && ytLinks.length < 12) {
            const rawTxt = (a.getAttribute('title') || a.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 80);
            ytLinks.push({ id, title: rawTxt });
          }
        }
      }
    } catch { /* لا شيء */ }
    return { report: { url: location.href, isTop, videos, iframes, ytIds, ytLinks }, videoEls };
  };

  const fmtVttTs = (s) => {
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = (s % 60).toFixed(3).padStart(6, '0');
    return String(h).padStart(2, '0') + ':' + String(m).padStart(2, '0') + ':' + x;
  };
  const seenTextTracks = new Set();
  const scanVideoTextTracks = (videoEls) => {
    try {
      for (const v of videoEls) {
        const tagTracks = [...v.querySelectorAll('track')];
        let i = 0;
        for (const tr of v.textTracks || []) {
          i++;
          if (tr.kind !== 'subtitles' && tr.kind !== 'captions') continue;
          if (tagTracks.some((el) => el.track === tr && el.src)) continue;
          try { if (tr.mode === 'disabled') tr.mode = 'hidden'; } catch { /* لا شيء */ }
          const cues = tr.cues ? [...tr.cues] : [];
          if (!cues.length) continue;
          const key = (tr.language || i) + ':' + (tr.label || '') + ':' + cues.length;
          if (seenTextTracks.has(key)) continue;
          seenTextTracks.add(key);
          const body = 'WEBVTT\n\n' + cues.map((c) => fmtVttTs(c.startTime) + ' --> ' + fmtVttTs(c.endTime) + '\n' + String(c.text || '').trim()).join('\n\n') + '\n';
          buf.push({ kind: 'fetch', url: location.origin + '/__textTrack/' + encodeURIComponent(tr.language || 'und') + '.' + i + '.vtt', status: 200, ct: 'text/vtt', body });
          scheduleFlush();
        }
      }
    } catch { /* لا شيء */ }
  };

  const sendDom = () => {
    const { report, videoEls } = collectDom();
    scanVideoTextTracks(videoEls);
    send({ type: 'dom', report });
  };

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
          if (tag === 'VIDEO' || tag === 'TRACK' || tag === 'IFRAME' || tag === 'SOURCE' || tag.includes('-') || (n.querySelector && n.querySelector('video,track,iframe,source,a[href*="youtu"]'))) {
            scheduleDom();
            return;
          }
        }
      }
    });
    mo.observe(document.documentElement, { childList: true, subtree: true });
    document.addEventListener('DOMContentLoaded', () => {
      sendDom();
      setTimeout(sendDom, 1200);
      setTimeout(sendDom, 3500);
    });
  } catch {
    /* لا شيء */
  }


  /* ============ 4.5) تشخيص بنية الصفحة (محلي، بدون أسرار) ============ */
  function subexProbe() {
    const SKIP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'INPUT', 'TEXTAREA', 'SELECT', 'FORM', 'TEMPLATE', 'LINK', 'META', 'HEAD', 'OPTION']);
    const SAFE_ATTR = ['role', 'type', 'aria-expanded', 'aria-selected', 'aria-current', 'aria-modal', 'aria-haspopup', 'data-state', 'tabindex'];
    const scrub = (t) => String(t || '')
      .replace(/\S+@\S+/g, '{email}')
      .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f-]{20,}/gi, '{uuid}')
      .replace(/\d{6,}/g, '{n}');
    const pathOf = (h) => {
      try {
        const u = new URL(h, location.href);
        const pth = u.pathname.replace(/[A-Za-z0-9_-]{24,}/g, '{id}').replace(/\d{5,}/g, '{n}');
        return u.hostname + pth;
      } catch { return null; }
    };
    const cls = (el) => [...(el.classList || [])].filter((c) => c.length <= 30 && !/\d{4,}/.test(c)).slice(0, 6).join('.');
    const visible = (el) => {
      if (SKIP.has(el.tagName)) return false;
      const r = el.getBoundingClientRect();
      if (r.width === 0 && r.height === 0) return false;
      const cs = getComputedStyle(el);
      return cs.display !== 'none' && cs.visibility !== 'hidden';
    };
    const ownText = (el) => {
      let t = '';
      for (const n of el.childNodes) if (n.nodeType === 3) t += n.nodeValue + ' ';
      return scrub(t.replace(/\s+/g, ' ').trim()).slice(0, 70);
    };
    const desc = (el, depth) => {
      const o = { t: el.tagName.toLowerCase() };
      const c = cls(el); if (c) o.c = c;
      for (const a of SAFE_ATTR) { const v = el.getAttribute && el.getAttribute(a); if (v != null && v.length <= 20) (o.a ||= {})[a] = v; }
      if (el.tagName === 'A' && el.getAttribute('href')) o.href = pathOf(el.getAttribute('href'));
      if (el.tagName === 'IFRAME') { const src = el.getAttribute('src'); o.src = src ? pathOf(src) : null; }
      if (el.tagName === 'IMG') o.img = true;
      const x = ownText(el); if (x) o.x = x;
      if (depth > 0) {
        const kids = [...el.children].filter(visible).slice(0, 8);
        if (kids.length) o.k = kids.map((k) => desc(k, depth - 1));
      }
      return o;
    };
    const chain = (el) => {
      const out = []; let n = el;
      for (let i = 0; n && n !== document.body && i < 6; i++, n = n.parentElement) out.unshift(n.tagName.toLowerCase() + (cls(n) ? '.' + cls(n) : ''));
      return out.join(' > ');
    };
    const sig = (el) => el.tagName + '.' + cls(el);
    const groups = [];
    const all = document.body ? document.body.querySelectorAll('*') : [];
    let scanned = 0;
    for (const parent of all) {
      if (++scanned > 6000) break;
      if (SKIP.has(parent.tagName) || parent.children.length < 3) continue;
      const bySig = new Map();
      for (const k of parent.children) {
        if (SKIP.has(k.tagName)) continue;
        const arr = bySig.get(sig(k)) || []; arr.push(k); bySig.set(sig(k), arr);
      }
      for (const arr of bySig.values()) {
        if (arr.length < 3) continue;
        const vis = arr.filter(visible);
        const withText = vis.filter((k) => (k.innerText || '').trim().length > 2);
        if (withText.length >= 3) groups.push({ parent, items: withText });
      }
    }
    groups.sort((a, b) => b.items.length - a.items.length);
    const picked = [];
    for (const g of groups) {
      if (picked.length >= 4) break;
      if (picked.some((p) => p.parent.contains(g.parent) || g.parent.contains(p.parent))) continue;
      picked.push(g);
    }
    const dialogs = [...document.querySelectorAll('[role="dialog"],[aria-modal="true"],dialog,[class*="modal" i],[class*="popup" i]')].filter(visible);
    const topDialogs = dialogs.filter((d) => !dialogs.some((o) => o !== d && o.contains(d))).slice(0, 2);
    const iframes = [...document.querySelectorAll('iframe')].map((f) => ({ src: f.getAttribute('src') ? pathOf(f.getAttribute('src')) : null, visible: visible(f) })).slice(0, 12);
    return {
      kind: 'subex-structure-probe', v: 1,
      page: { host: location.hostname, path: pathOf(location.href), title: scrub(document.title).slice(0, 70), spa: !!(window.__NUXT__ || window.__NEXT_DATA__ || document.getElementById('__nuxt') || document.getElementById('__next') || document.getElementById('app')) },
      repeatedGroups: picked.map((g) => ({
        container: chain(g.parent), count: g.items.length,
        labels: g.items.slice(0, 120).map((k) => scrub((k.innerText || '').replace(/\s+/g, ' ').trim()).slice(0, 70)),
        sampleFirst: desc(g.items[0], 4), sampleLast: desc(g.items[g.items.length - 1], 4),
      })),
      openDialogs: topDialogs.map((d) => ({ container: chain(d), tree: desc(d, 6) })),
      iframes,
    };
  }

  /* ============ 5) رسائل الخلفية والواجهة ============ */
  if (typeof window.__SUBEX_VDO_WATCH__ === 'function') window.__SUBEX_VDO_WATCH__();
  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || typeof msg !== 'object') return false;
    if (msg.type === 'subex-vdo-2105') {
      if (isTop && typeof showSubexVdoNotice === 'function') showSubexVdoNotice();
      sendResponse({ ok: true });
      return false;
    }
    if (msg.type === 'subex-ping') {
      if (!isTop) return false;
      sendResponse({ ok: true, isTop: true, hasPanel: !!(panelFrame && panelFrame.isConnected) });
      return false;
    }
    if (msg.type === 'subex-rescan') {
      if (isTop) sendContext();
      sendDom();
      try { window.dispatchEvent(new CustomEvent('subex-rescan')); } catch { /* لا شيء */ }
      try { window.dispatchEvent(new CustomEvent('subex-yt-rescan')); } catch { /* لا شيء */ }
      if (isTop) sendResponse({ ok: true });
      return false;
    }
    if (msg.type === 'open-panel' && isTop) {
      openPanel();
      sendResponse({ ok: true });
      return false;
    }
    // اختصار لوحة المفاتيح: طي/فتح اللوحة
    if (msg.type === 'subex-toggle-panel' && isTop) {
      if (panelFrame && panelFrame.isConnected && !panelFrame.classList.contains('collapsed')) {
        hidePanel();
        showBubble(lastBubbleCount);
      } else {
        openPanel();
      }
      sendResponse({ ok: true });
      return false;
    }
    if (msg.type === 'subex-probe' && isTop) {
      try { sendResponse({ ok: true, data: subexProbe() }); } catch (e) { sendResponse({ ok: false, error: String(e && e.message || e).slice(0, 120) }); }
      return false;
    }
    if (msg.type === 'candidates-updated' && isTop) {
      maybeBubble(msg);
      return false;
    }
    return false;
  });

  /* ============ 6) مزامنة إعداد شبكة الالتقاط والتوافق ============ */
  const normHost = (h) => String(h || '').toLowerCase().trim().replace(/^www\./, '');
  const matchSiteObj = (host, map) => {
    if (!host || !map || typeof map !== 'object') return null;
    if (map[host]) return map[host];
    const k = Object.keys(map)
      .map(normHost)
      .filter((d) => d && (host === d || host.endsWith('.' + d)))
      .sort((a, b) => b.length - a.length)[0];
    return k ? (map[k] || map['www.' + k] || null) : null;
  };
  const findUserSite = (host, list) => {
    if (!host || !Array.isArray(list)) return null;
    return list
      .map((u) => ({ u, h: normHost(u && u.host) }))
      .filter((x) => x.h && (host === x.h || host.endsWith('.' + x.h)))
      .sort((a, b) => b.h.length - a.h.length)[0]?.u || null;
  };
  let cachedSettings = {};
  let cachedUserSites = [];
  const syncCompatFlag = (settings = {}, userSites = []) => {
    try {
      const hosts = [normHost(location.hostname)];
      try {
        if (window.top !== window && location.ancestorOrigins && location.ancestorOrigins.length) {
          hosts.push(normHost(new URL(location.ancestorOrigins[location.ancestorOrigins.length - 1]).hostname));
        }
      } catch { /* لا شيء */ }
      let on = settings.compatMode === true;
      for (const h of hosts) {
        const siteCfg = matchSiteObj(h, settings.sites);
        const uSite = findUserSite(h, userSites);
        if (siteCfg && typeof siteCfg.compatMode === 'boolean') { on = siteCfg.compatMode; break; }
        if (uSite && typeof uSite.compatMode === 'boolean') { on = uSite.compatMode; break; }
      }
      localStorage.setItem('subex_compat', on ? '1' : '0');
    } catch { /* لا شيء */ }
  };
  try {
    chrome.storage.local.get(['settings', 'userSites'], ({ settings, userSites } = {}) => {
      cachedSettings = settings || {};
      cachedUserSites = Array.isArray(userSites) ? userSites : [];
      syncCompatFlag(cachedSettings, cachedUserSites);
      if (cachedSettings.shim === false) {
        window.dispatchEvent(new CustomEvent(EV_TOGGLE, { detail: JSON.stringify({ enabled: false }) }));
      }
    });
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local' || (!changes.settings && !changes.userSites)) return;
      if (changes.settings) cachedSettings = changes.settings.newValue || {};
      if (changes.userSites) cachedUserSites = Array.isArray(changes.userSites.newValue) ? changes.userSites.newValue : [];
      syncCompatFlag(cachedSettings, cachedUserSites);
      window.dispatchEvent(new CustomEvent(EV_TOGGLE, { detail: JSON.stringify({ enabled: cachedSettings.shim !== false }) }));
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
.subex-panel{position:fixed;bottom:16px;right:16px;width:400px;max-width:calc(100vw - 32px);height:min(640px,calc(100vh - 32px));border:0;border-radius:10px;z-index:2147483000;box-shadow:0 8px 28px rgba(0,0,0,.28);background:transparent;color-scheme:light dark;}
.subex-panel.collapsed{display:none;}
.subex-bubble{position:fixed;bottom:16px;right:16px;z-index:2147483000;display:flex;align-items:center;gap:8px;padding:9px 12px 9px 14px;border:1px solid #14503c;border-radius:8px;cursor:pointer;font:600 13px/1 system-ui,"Segoe UI",Tahoma,sans-serif;color:#fff;background:#1f6f54;box-shadow:0 4px 14px rgba(0,0,0,.18);animation:subex-in .35s cubic-bezier(.2,.9,.3,1.2);}
.subex-bubble:hover{filter:brightness(1.06);}
.subex-bubble .subex-dot{width:8px;height:8px;border-radius:50%;background:#a7e3c6;flex-shrink:0;}
.subex-bubble .subex-bx{display:inline-flex;align-items:center;justify-content:center;width:18px;height:18px;border-radius:4px;background:rgba(255,255,255,.16);color:#fff;font:700 13px/1 system-ui,sans-serif;margin-inline-start:2px;flex-shrink:0;}
.subex-bubble .subex-bx:hover{background:rgba(255,255,255,.3);}
@keyframes subex-in{from{transform:translateY(12px);opacity:0}to{transform:translateY(0);opacity:1}}
@media (prefers-reduced-motion:reduce){.subex-bubble{animation:none;}}
`;
    (document.head || document.documentElement).appendChild(st);
  };

  const panelUrl = () => {
    if (!isExtAlive()) return '';
    try {
      const base = chrome.runtime.getURL('ui/panel/panel.html');
      return myTabId == null ? base : base + '?tab=' + myTabId;
    } catch {
      return '';
    }
  };

  function openPanel() {
    if (!isTop) return;
    injectStyle();
    if (panelFrame && panelFrame.isConnected) {
      panelFrame.classList.remove('collapsed');
      const wanted = panelUrl();
      if (myTabId != null && panelFrame.src !== wanted) panelFrame.src = wanted;
      hideBubble();
      return;
    }
    const src = panelUrl();
    if (!src) return;
    panelFrame = document.createElement('iframe');
    panelFrame.className = 'subex-panel';
    panelFrame.src = src;
    panelFrame.title = 'لوحة ستوديو الكورسات — CourseStudio';
    panelFrame.setAttribute('allow', 'clipboard-write');
    hideBubble();
    (document.body || document.documentElement).appendChild(panelFrame);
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

  let lastBubbleMode = 'captions';
  function showBubble(count, mode) {
    if (!isTop) return;
    injectStyle();
    const resolvedMode = mode === true ? 'noCaps' : mode || 'captions';
    lastBubbleMode = resolvedMode;
    lastBubbleCount = typeof count === 'number' && count > 0 ? count : lastBubbleCount;
    if (bubbleEl && bubbleEl.isConnected) {
      const countEl = bubbleEl.querySelector('.subex-count');
      if (resolvedMode === 'captions' && countEl && bubbleEl.dataset.mode === 'captions') {
        countEl.textContent = String(lastBubbleCount);
        return;
      }
      if (resolvedMode !== 'captions' && bubbleEl.dataset.mode === resolvedMode) return;
      bubbleEl.remove();
      bubbleEl = null;
    }
    bubbleEl = document.createElement('button');
    bubbleEl.className = 'subex-bubble';
    bubbleEl.type = 'button';
    bubbleEl.dataset.mode = resolvedMode;
    const textMap = {
      playlist: 'سحب ترجمات قائمة YouTube',
      noCaps: 'لا توجد ترجمة لهذا الفيديو',
      drm: 'فيديو محمي (توافق / DRM)',
      video: 'أدوات المشغّل جاهزة',
      captions: 'ترجمة الفيديو متاحة',
    };
    const dot = document.createElement('span');
    dot.className = 'subex-dot';
    dot.setAttribute('aria-hidden', 'true');
    const txtSpan = document.createElement('span');
    txtSpan.textContent = textMap[resolvedMode] || textMap.captions;
    bubbleEl.append(dot, txtSpan);
    if (resolvedMode === 'captions') {
      const cnt = document.createElement('span');
      cnt.className = 'subex-count';
      cnt.textContent = String(lastBubbleCount);
      bubbleEl.appendChild(cnt);
    }
    const closeEl = document.createElement('span');
    closeEl.className = 'subex-bx';
    closeEl.setAttribute('role', 'button');
    closeEl.tabIndex = 0;
    closeEl.setAttribute('aria-label', 'إغلاق التنبيه');
    closeEl.title = 'إخفاء';
    closeEl.textContent = '×';
    const dismiss = (e) => {
      e.stopPropagation();
      e.preventDefault();
      hideBubble();
      rememberDismiss();
    };
    closeEl.addEventListener('click', dismiss);
    closeEl.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') dismiss(e);
    });
    bubbleEl.appendChild(closeEl);
    bubbleEl.addEventListener('click', (e) => {
      if (e.target && e.target.closest && e.target.closest('.subex-bx')) return;
      openPanel();
    });
    (document.body || document.documentElement).appendChild(bubbleEl);
  }

  // YouTube watch: المشغّل أعلن أنه لا توجد مسارات ترجمة لهذا الفيديو → رسالة واضحة بدل الصمت
  if (isTop) {
    window.addEventListener('subex-yt-status', (ev) => {
      try {
        const d = JSON.parse(ev.detail || '{}');
        if (d.captions === 0 && lastBubbleMode !== 'captions' && !(panelFrame && panelFrame.isConnected)) {
          const go = () => { bubbleShown = true; showBubble(0, 'noCaps'); };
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
          const siteCfg = matchSiteObj(normHost(location.hostname), settings && settings.sites);
          const off = settings && (settings.panelAuto === false || (siteCfg && siteCfg.panelAuto === false));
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

  function maybeBubble(input) {
    const info = typeof input === 'object' && input ? input : { count: Number(input) || 0, videoCount: 0, drmBlocked: false };
    const count = info.count || 0;
    const videoCount = info.videoCount || 0;
    const drmBlocked = !!info.drmBlocked;
    const hasRealPlayer = info.hasRealPlayer !== false;
    const mode = count > 0 ? 'captions' : drmBlocked ? 'drm' : ((videoCount > 0 || info.hasRealPlayer === true) && hasRealPlayer) ? 'video' : null;
    if (!mode || (panelFrame && panelFrame.isConnected)) return;
    if (mode !== 'captions' && lastBubbleMode === 'noCaps' && bubbleEl && bubbleEl.isConnected) return;
    if (count > 0) lastBubbleCount = count;
    if (bubbleShown) {
      if (bubbleEl && bubbleEl.isConnected) showBubble(count, mode);
      return;
    }
    try {
      chrome.storage.local.get(['panelDismissed', 'settings', 'userSites'], ({ panelDismissed = {}, settings = {}, userSites = [] } = {}) => {
        if (settings && settings.panelAuto === false) return;
        const h = normHost(location.hostname);
        const siteCfg = matchSiteObj(h, settings && settings.sites);
        const uSite = findUserSite(h, userSites);
        if ((siteCfg && siteCfg.panelAuto === false) || (uSite && uSite.panelAuto === false)) return;
        const host = location.hostname;
        const ts = panelDismissed[host] || 0;
        if (ts && Date.now() - ts < DISMISS_TTL_DAYS * 86400000) return;
        bubbleShown = true;
        if (document.body) showBubble(count, mode);
        else document.addEventListener('DOMContentLoaded', () => showBubble(count, mode), { once: true });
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
