/**
 * content/player_controls.js — تحكم بالفيديو داخل الصفحة (عالم ISOLATED، كل الإطارات).
 *
 * يطبّق سرعة التشغيل وتضخيم الصوت ويعرض الجودة، حسب تفضيلات محفوظة:
 *   playerPrefs = { global: {speed, boost, quality}, sites: { <host>: {speed, boost, quality} } }
 * الأولوية: إعداد الموقع ثم العام. بدون تفضيل لا يلمس الفيديو إطلاقًا.
 *
 * حدود صريحة:
 *  - السرعة: عبر video.playbackRate (أي مشغّل HTML5).
 *  - التضخيم: Web Audio. يُرفض عند DRM (mediaKeys) أو عند مصدر من نطاق آخر بلا CORS
 *    (كان سيُصمّت الصوت)، ولا يبدأ قبل أول نقرة للمستخدم داخل الإطار (سياسة المتصفح).
 *    الافتراضي: مُوقَف. لا يتجاوز أي حماية.
 *  - الجودة: عبر محوّلات المشغّلات في content/player_main.js (hls.js, dash.js, Shaka, Video.js, JW, Plyr, YouTube).
 *    غير ذلك: عرض الدقة الحالية فقط.
 */
(() => {
  'use strict';
  if (window.__SUBEX_PC__) return;
  window.__SUBEX_PC__ = true;
  if (typeof chrome === 'undefined' || !chrome.storage) return;

  const EV_CMD = 'subex-pc-cmd';
  const EV_STATE = 'subex-pc-state';
  const SPEED_MIN = 0.25, SPEED_MAX = 4, BOOST_MAX = 3;

  const normHost = (h) => String(h || '').toLowerCase().trim().replace(/^www\./, '');
  function siteKey() {
    try {
      if (window.top !== window && location.ancestorOrigins && location.ancestorOrigins.length) {
        return normHost(new URL(location.ancestorOrigins[location.ancestorOrigins.length - 1]).hostname);
      }
    } catch { /* لا شيء */ }
    return normHost(location.hostname);
  }
  const HOST = siteKey();

  let prefs = {};
  let ytState = null;
  const nodes = new WeakMap(); // video -> { ctx, gain, src, status }

  function findSitePref(sites, host) {
    if (!sites || typeof sites !== 'object' || !host) return null;
    if (sites[host]) return sites[host];
    if (sites['www.' + host]) return sites['www.' + host];
    const k = Object.keys(sites).find((d) => {
      const nd = normHost(d);
      return nd && (host === nd || host.endsWith('.' + nd));
    });
    return k ? sites[k] : null;
  }

  function queryVideos() {
    const out = [];
    const stack = [document];
    const seen = new Set();
    let guard = 0;
    while (stack.length && guard++ < 300) {
      const root = stack.pop();
      if (!root || seen.has(root)) continue;
      seen.add(root);
      try {
        out.push(...root.querySelectorAll('video'));
        for (const el of root.querySelectorAll('*')) {
          if (el.shadowRoot && !seen.has(el.shadowRoot)) stack.push(el.shadowRoot);
        }
      } catch { /* لا شيء */ }
    }
    return out;
  }

  function effective() {
    const g = (prefs && prefs.global) || {};
    const s = findSitePref(prefs && prefs.sites, HOST) || {};
    return {
      speed: s.speed ?? g.speed ?? null,
      boost: s.boost ?? g.boost ?? null,
      quality: s.quality ?? g.quality ?? null,
    };
  }
  const clamp = (n, a, b) => Math.min(b, Math.max(a, n));

  function boostBlock(v) {
    if (v.mediaKeys) return 'drm';
    const s = v.currentSrc || v.src || '';
    if (!s) return 'nosrc';
    if (s.startsWith('blob:')) return '';
    try { if (new URL(s, location.href).origin === location.origin) return ''; } catch { /* لا شيء */ }
    if (v.crossOrigin) return '';
    return 'cross-origin';
  }

  function applyBoost(v, want) {
    let n = nodes.get(v);
    if (!n) { n = { ctx: null, gain: null, src: null, status: 'off' }; nodes.set(v, n); }
    const level = want == null ? 1 : clamp(Number(want) || 1, 1, BOOST_MAX);
    if (level <= 1 && !n.gain) { n.status = 'off'; return; }
    if (n.gain) {
      n.gain.gain.value = level;
      n.status = level > 1 ? 'on' : 'off';
      try { if (n.ctx.state === 'suspended') n.ctx.resume(); } catch { /* لا شيء */ }
      return;
    }
    const block = boostBlock(v);
    if (block) { n.status = 'blocked:' + block; return; }
    if (!(navigator.userActivation && navigator.userActivation.hasBeenActive)) {
      n.status = 'wait-gesture';
      if (!n.waiting) {
        n.waiting = true;
        const go = () => { n.waiting = false; applyAll(); report(); };
        window.addEventListener('pointerdown', go, { once: true, capture: true });
        window.addEventListener('keydown', go, { once: true, capture: true });
      }
      return;
    }
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      const ctx = new Ctx();
      const src = ctx.createMediaElementSource(v);
      const gain = ctx.createGain();
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -6; comp.knee.value = 6; comp.ratio.value = 10;
      comp.attack.value = 0.003; comp.release.value = 0.25;
      gain.gain.value = level;
      src.connect(gain); gain.connect(comp); comp.connect(ctx.destination);
      n.ctx = ctx; n.src = src; n.gain = gain;
      n.status = level > 1 ? 'on' : 'off';
      if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    } catch (e) {
      n.status = 'error';
    }
  }

  function applySpeed(v, force) {
    const e = effective();
    if (e.speed == null) return;
    const sp = clamp(Number(e.speed) || 1, SPEED_MIN, SPEED_MAX);
    if (force || Math.abs(v.playbackRate - sp) > 0.001) {
      try { v.playbackRate = sp; v.defaultPlaybackRate = sp; } catch { /* لا شيء */ }
    }
  }

  function applyAll(force) {
    const e = effective();
    try {
      const qNum = Number(String(e.quality || '').split('@')[0]);
      if (e.quality && e.quality !== 'auto' && Number.isFinite(qNum) && qNum > 0) localStorage.setItem('subex_hls_q', String(qNum));
      else localStorage.removeItem('subex_hls_q');
    } catch { /* لا شيء */ }
    for (const v of queryVideos()) {
      hook(v);
      applySpeed(v, !!force);
      applyBoost(v, e.boost);
    }
    if (e.speed != null) {
      const sp = clamp(Number(e.speed) || 1, SPEED_MIN, SPEED_MAX);
      window.dispatchEvent(new CustomEvent(EV_CMD, { detail: JSON.stringify({ cmd: 'speed', speed: sp, force: !!force }) }));
    }
    if (e.quality != null) {
      window.dispatchEvent(new CustomEvent(EV_CMD, { detail: JSON.stringify({ cmd: 'quality', q: e.quality, force: !!force }) }));
    }
  }

  const hooked = new WeakSet();
  function hook(v) {
    if (hooked.has(v)) return;
    hooked.add(v);
    // نعيد التطبيق عند تحميل مصدر جديد فقط؛ لو غيّر المستخدم السرعة من واجهة الموقع نحترمها.
    for (const ev of ['loadedmetadata', 'canplay', 'emptied']) {
      v.addEventListener(ev, () => { applySpeed(v, true); applyBoost(v, effective().boost); schedule(); });
    }
    v.addEventListener('resize', schedule);
    // مواقع كثيرة (Udemy وغيره) ويوتيوب عند تبديل ملء الشاشة تُعيد السرعة إلى 1x عند التشغيل/التقديم.
    // إن حدث ratechange مباشرة بعد حدث دورة حياة (play/seeked/ملء الشاشة) نعيد سرعة المستخدم؛
    // وما عدا ذلك نعدّه اختيارًا يدويًا من واجهة الموقع فنحترمه.
    for (const ev of LIFE_EVENTS) v.addEventListener(ev, () => { lifeAt = Date.now(); });
    v.addEventListener('ratechange', () => {
      const e = effective();
      const now = Date.now();
      if (e.speed != null && now - lifeAt < 600) {
        if (now - fightWindow > 5000) { fightWindow = now; fights = 0; }
        const sp = clamp(Number(e.speed) || 1, SPEED_MIN, SPEED_MAX);
        if (Math.abs(v.playbackRate - sp) > 0.001 && fights < 4) { fights++; applySpeed(v, true); }
      }
      schedule();
    });
  }
  const LIFE_EVENTS = ['play', 'playing', 'seeking', 'seeked', 'pause', 'waiting'];
  let lifeAt = 0, fightWindow = 0, fights = 0;
  document.addEventListener('fullscreenchange', () => { lifeAt = Date.now(); setTimeout(() => applyAll(true), 250); }, true);

  function snapshot() {
    const vids = queryVideos();
    let best = null;
    for (const v of vids) {
      const area = (v.videoWidth || 0) * (v.videoHeight || 0);
      if (!best || area > best.area) best = { v, area };
    }
    if (!best) return { hasVideo: false, host: HOST, frameTop: window.top === window };
    const v = best.v;
    const n = nodes.get(v);
    const block = boostBlock(v);
    return {
      hasVideo: true, host: HOST, frameTop: window.top === window, count: vids.length,
      speed: Math.round(v.playbackRate * 100) / 100,
      height: v.videoHeight || 0, width: v.videoWidth || 0,
      boost: { status: n ? n.status : 'off', level: n && n.gain ? Math.round(n.gain.gain.value * 100) / 100 : 1, possible: block === '' ? true : block },
      quality: ytState && ytState.adapter ? { kind: 'adapter', adapter: ytState.adapter, pinFallback: !!ytState.pinFallback, current: ytState.current, auto: ytState.auto, available: ytState.levels, drm: ytState.drm } : { kind: 'html5', drm: !!(ytState && ytState.drm) || !!v.mediaKeys },
    };
  }

  let timer = null;
  function schedule() {
    if (timer) return;
    timer = setTimeout(() => { timer = null; report(); }, 400);
  }
  function report() {
    try { chrome.runtime.sendMessage({ type: 'pc-status', status: snapshot() }, () => void chrome.runtime.lastError); } catch { /* لا شيء */ }
  }

  window.addEventListener(EV_STATE, (e) => {
    try { ytState = JSON.parse(e.detail); } catch { return; }
    schedule();
  });

  chrome.storage.local.get(['playerPrefs'], (r) => {
    void chrome.runtime.lastError;
    prefs = (r && r.playerPrefs) || {};
    applyAll(true); schedule();
  });
  chrome.storage.onChanged.addListener((ch, area) => {
    if (area === 'local' && ch.playerPrefs) { prefs = ch.playerPrefs.newValue || {}; applyAll(true); schedule(); }
  });

  // تطبيق فوري والانتقال إلى زمن مقطع من عارض النص في اللوحة.
  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || typeof msg !== 'object') return false;
    if (msg.type === 'subex-rescan') {
      applyAll(false);
      report();
      return false;
    }
    if (msg.type === 'pc-apply') {
      chrome.storage.local.get(['playerPrefs'], (r) => {
        void chrome.runtime.lastError;
        if (r && r.playerPrefs) prefs = r.playerPrefs;
        applyAll(true);
        report();
        try { sendResponse({ ok: true, status: snapshot() }); } catch { /* لا شيء */ }
      });
      return true;
    }
    if (msg.type === 'pc-reload-frame') {
      if (!queryVideos().length) return false;
      sendResponse({ ok: true });
      setTimeout(() => location.reload(), 60);
      return false;
    }
    if (msg.type === 'pc-pip') {
      let pv = null, pa = -1;
      for (const el of queryVideos()) {
        const a = (el.videoWidth || 0) * (el.videoHeight || 0);
        if (a > pa) { pv = el; pa = a; }
      }
      if (!pv) return false;
      (async () => {
        try {
          if (document.pictureInPictureElement) await document.exitPictureInPicture();
          else if (pv.requestPictureInPicture) await pv.requestPictureInPicture();
          sendResponse({ ok: true, active: !!document.pictureInPictureElement });
        } catch (e) {
          sendResponse({ ok: false, error: String((e && e.message) || e) });
        }
      })();
      return true;
    }
    if (msg.type !== 'pc-seek') return false;
    let v = null, area = -1;
    for (const el of queryVideos()) {
      const a = (el.videoWidth || 0) * (el.videoHeight || 0);
      if (a > area) { v = el; area = a; }
    }
    if (!v) return false; // إطار بلا فيديو: لا يردّ، ليردّ الإطار الذي يملكه
    const t = Number(msg.time);
    if (!Number.isFinite(t) || t < 0) { sendResponse({ ok: false, error: 'bad-time' }); return false; }
    try {
      const dur = Number(v.duration);
      v.currentTime = Number.isFinite(dur) && dur > 0 ? Math.min(t, Math.max(0, dur - 0.1)) : t;
      if (v.paused) { const pr = v.play(); if (pr && pr.catch) pr.catch(() => {}); }
      sendResponse({ ok: true, time: v.currentTime });
    } catch (e) {
      sendResponse({ ok: false, error: String((e && e.message) || e) });
    }
    schedule();
    return false;
  });

  let hadVideo = false;
  const observedRoots = new WeakSet();
  const scanWatchRoots = (mo) => {
    for (const el of document.querySelectorAll('*')) {
      if (el.shadowRoot && !observedRoots.has(el.shadowRoot)) {
        observedRoots.add(el.shadowRoot);
        try { mo.observe(el.shadowRoot, { childList: true, subtree: true }); } catch { /* لا شيء */ }
      }
    }
  };
  const start = () => {
    const mo = new MutationObserver(() => {
      scanWatchRoots(mo);
      const has = queryVideos().length > 0;
      if (has) { hadVideo = true; applyAll(); schedule(); }
      else if (hadVideo) { hadVideo = false; schedule(); }
    });
    mo.observe(document.documentElement, { childList: true, subtree: true });
    scanWatchRoots(mo);
    if (queryVideos().length) hadVideo = true;
    applyAll();
    setInterval(() => { if (queryVideos().length) { applyAll(false); report(); } }, 4000);
  };
  if (document.documentElement) start(); else document.addEventListener('DOMContentLoaded', start);
})();
