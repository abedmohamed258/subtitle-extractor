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
  const isExtAlive = () => { try { return Boolean(chrome?.runtime?.id); } catch { return false; } };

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
  let HOST = siteKey();

  let prefs = {};
  let ytState = null;
  const nodes = new WeakMap(); // video -> { ctx, gain, src, status }

  function findSitePref(sites, host) {
    if (!sites || typeof sites !== 'object' || !host) return null;
    if (sites[host]) return sites[host];
    if (sites['www.' + host]) return sites['www.' + host];
    const k = Object.keys(sites)
      .map((d) => ({ raw: d, nd: normHost(d) }))
      .filter((x) => x.nd && (host === x.nd || host.endsWith('.' + x.nd)))
      .sort((a, b) => b.nd.length - a.nd.length)[0]?.raw;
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
    if (!n) { n = { ctx: null, gain: null, src: null, comp: null, status: 'off' }; nodes.set(v, n); }
    const level = want == null ? 1 : clamp(Number(want) || 1, 1, BOOST_MAX);
    const block = boostBlock(v);
    if (level <= 1 && !n.gain) { n.status = 'off'; return; }
    if (n.gain) {
      if (block) {
        n.gain.gain.value = 1;
        if (n.comp) n.comp.ratio.value = 1;
        n.status = 'blocked:' + block;
        try { if (n.ctx && n.ctx.state === 'suspended') n.ctx.resume().catch(() => {}); } catch { /* لا شيء */ }
        return;
      }
      n.gain.gain.value = level;
      if (n.comp) n.comp.ratio.value = level > 1 ? 10 : 1;
      n.status = level > 1 ? 'on' : 'off';
      try { if (n.ctx && n.ctx.state === 'suspended') n.ctx.resume().catch(() => {}); } catch { /* لا شيء */ }
      return;
    }
    if (block) { n.status = 'blocked:' + block; return; }
    if (!(navigator.userActivation && navigator.userActivation.hasBeenActive)) {
      n.status = 'wait-gesture';
      if (!n.waiting) {
        n.waiting = true;
        const go = () => { n.waiting = false; applyAll(false); report(); };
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
      comp.threshold.value = -6; comp.knee.value = 6; comp.ratio.value = level > 1 ? 10 : 1;
      comp.attack.value = 0.003; comp.release.value = 0.25;
      gain.gain.value = level;
      src.connect(gain); gain.connect(comp); comp.connect(ctx.destination);
      n.ctx = ctx; n.src = src; n.gain = gain; n.comp = comp;
      n.status = level > 1 ? 'on' : 'off';
      ctx.onstatechange = () => {
        try { if (ctx.state === 'suspended') ctx.resume().catch(() => {}); } catch { /* لا شيء */ }
      };
      if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    } catch {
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

  const IS_YT_ORIGIN = /(?:^|\.)youtube(?:-nocookie)?\.com$/i.test(location.hostname);
  function seedYtQualityStorage(qNum) {
    if (!IS_YT_ORIGIN) return;
    try {
      if (qNum > 0) {
        localStorage.setItem('subex_yt_q', String(qNum));
        let curQ = 0;
        try { curQ = Number(JSON.parse(JSON.parse(localStorage.getItem('yt-player-quality') || '{}').data || '{}').quality) || 0; } catch { /* لا شيء */ }
        if (curQ !== qNum) {
          const now = Date.now();
          localStorage.setItem('yt-player-quality', JSON.stringify({
            data: JSON.stringify({ quality: qNum, previousQuality: qNum }),
            expiration: now + 30 * 86400 * 1000,
            creation: now,
          }));
        }
      } else {
        localStorage.removeItem('subex_yt_q');
      }
    } catch { /* لا شيء */ }
  }
  // تهيئة متزامنة عند document_start قبل قراءة مشغّل YouTube لـ localStorage
  if (IS_YT_ORIGIN) {
    try {
      const cachedYt = Number(localStorage.getItem('subex_yt_q') || 0);
      if (Number.isFinite(cachedYt) && cachedYt > 0) seedYtQualityStorage(cachedYt);
    } catch { /* لا شيء */ }
  }

  function syncPinnedQualityStorage(quality) {
    try {
      const raw = quality != null && quality !== 'auto' ? String(quality).trim() : '';
      const qNum = Number(raw.split('@')[0]);
      const validNum = raw && Number.isFinite(qNum) && qNum > 0 ? qNum : 0;
      const nextVal = validNum ? raw : '';
      const curVal = localStorage.getItem('subex_hls_q') || '';
      if (nextVal && curVal !== nextVal) localStorage.setItem('subex_hls_q', nextVal);
      else if (!nextVal && curVal) localStorage.removeItem('subex_hls_q');
      if (IS_YT_ORIGIN) {
        if (validNum) seedYtQualityStorage(validNum);
        else if (quality === 'auto' || quality == null) {
          localStorage.removeItem('subex_yt_q');
          if (quality === 'auto') localStorage.removeItem('yt-player-quality');
        }
      }
    } catch { /* لا شيء */ }
  }

  let lastDispatchedQ;
  function applyAll(forceSpeedAndQuality) {
    const e = effective();
    let hasNewVideo = false;
    for (const v of queryVideos()) {
      const firstTime = !hooked.has(v);
      hook(v);
      if (firstTime) hasNewVideo = true;
      if (forceSpeedAndQuality || firstTime) applySpeed(v, !!forceSpeedAndQuality);
      applyBoost(v, e.boost);
    }
    if (forceSpeedAndQuality && e.speed != null) {
      const sp = clamp(Number(e.speed) || 1, SPEED_MIN, SPEED_MAX);
      window.dispatchEvent(new CustomEvent(EV_CMD, { detail: JSON.stringify({ cmd: 'speed', speed: sp, force: true }) }));
    }
    const nextQ = e.quality ?? null;
    const qChanged = nextQ !== lastDispatchedQ;
    if (forceSpeedAndQuality || qChanged || hasNewVideo) {
      lastDispatchedQ = nextQ;
      syncPinnedQualityStorage(nextQ);
      window.dispatchEvent(new CustomEvent(EV_CMD, { detail: JSON.stringify({ cmd: 'quality', q: nextQ, force: Boolean(forceSpeedAndQuality) }) }));
    }
  }

  const hooked = new WeakSet();
  const lifeState = new WeakMap();
  const abMap = new WeakMap(); // video -> { a: number|null, b: number|null, active: boolean }
  let userNativeMenuAt = 0;
  let lastAppliedAt = 0;
  const NATIVE_SPEED_MENU_SEL = '.plyr__menu, .ytp-settings-menu, .vjs-playback-rate, bunny-playback-rate-menu, media-playback-rate-menu, [role="menuitemradio"]';
  try {
    document.addEventListener('pointerdown', (ev) => {
      try {
        const t = ev.composedPath ? ev.composedPath()[0] : ev.target;
        if (t && t.closest && t.closest(NATIVE_SPEED_MENU_SEL)) userNativeMenuAt = Date.now();
      } catch { /* لا شيء */ }
    }, true);
  } catch { /* لا شيء */ }

  function getLife(v) {
    let st = lifeState.get(v);
    if (!st) { st = { fightWindow: 0, fights: 0, lastSync: 0 }; lifeState.set(v, st); }
    return st;
  }
  function getAb(v) {
    let ab = abMap.get(v);
    if (!ab) { ab = { a: null, b: null, active: false }; abMap.set(v, ab); }
    return ab;
  }
  function bestVideo() {
    let best = null, area = -1;
    for (const v of queryVideos()) {
      const a = (v.videoWidth || 0) * (v.videoHeight || 0);
      if (a > area) { best = v; area = a; }
    }
    return best;
  }
  function enforceSpeed(v, reasonIsRateChange = false) {
    const e = effective();
    if (e.speed == null) return;
    if (Date.now() - userNativeMenuAt < 1500 && Date.now() - lastAppliedAt > 1500) return;
    const sp = clamp(Number(e.speed) || 1, SPEED_MIN, SPEED_MAX);
    if (Math.abs(v.playbackRate - sp) <= 0.001) return;
    const st = getLife(v);
    const now = Date.now();
    if (reasonIsRateChange) {
      if (now - st.fightWindow > 4000) { st.fightWindow = now; st.fights = 0; }
      if (st.fights >= 6) return;
      st.fights++;
    }
    applySpeed(v, true);
    window.dispatchEvent(new CustomEvent(EV_CMD, { detail: JSON.stringify({ cmd: 'speed', speed: sp, force: true }) }));
  }
  function hook(v) {
    if (hooked.has(v)) return;
    hooked.add(v);
    try {
      if (v.disablePictureInPicture) v.disablePictureInPicture = false;
      v.removeAttribute('disablepictureinpicture');
    } catch { /* لا شيء */ }
    for (const ev of ['loadedmetadata', 'canplay', 'emptied']) {
      v.addEventListener(ev, () => { applySpeed(v, true); applyBoost(v, effective().boost); schedule(); });
    }
    v.addEventListener('resize', schedule);
    v.addEventListener('timeupdate', () => {
      const ab = abMap.get(v);
      if (ab && ab.active && ab.a != null && ab.b != null && ab.b > ab.a + 0.3 && v.currentTime >= ab.b) {
        try { v.currentTime = ab.a; } catch { /* لا شيء */ }
      }
      const st = getLife(v);
      const now = Date.now();
      if (now - st.lastSync > 1500) {
        st.lastSync = now;
        enforceSpeed(v, false);
      }
    });
    for (const ev of ['play', 'pause']) v.addEventListener(ev, schedule);
    v.addEventListener('ratechange', () => {
      enforceSpeed(v, true);
      schedule();
    });
  }
  document.addEventListener('fullscreenchange', () => {
    lastAppliedAt = Date.now();
    setTimeout(() => applyAll(true), 250);
  }, true);

  function snapshot() {
    const vids = queryVideos();
    const v = bestVideo();
    if (!v) return { hasVideo: false, host: HOST, frameTop: window.top === window };
    const n = nodes.get(v);
    const block = boostBlock(v);
    const ab = abMap.get(v);
    const curT = Number.isFinite(v.currentTime) ? Math.floor(v.currentTime) : 0;
    const durT = Number.isFinite(v.duration) && v.duration > 0 ? Math.floor(v.duration) : 0;
    return {
      hasVideo: true, host: HOST, frameTop: window.top === window, count: vids.length,
      speed: Math.round(v.playbackRate * 100) / 100,
      height: v.videoHeight || 0, width: v.videoWidth || 0,
      paused: Boolean(v.paused), time: curT, duration: durT,
      ab: ab && (ab.a != null || ab.b != null) ? { a: ab.a != null ? Math.floor(ab.a) : null, b: ab.b != null ? Math.floor(ab.b) : null, active: !!ab.active } : null,
      boost: { status: n ? n.status : 'off', level: n && n.gain ? Math.round(n.gain.gain.value * 100) / 100 : 1, possible: block === '' ? true : block },
      quality: ytState && ytState.adapter ? { kind: 'adapter', adapter: ytState.adapter, pinFallback: !!ytState.pinFallback, hasHlsPin: !!ytState.hasHlsPin, current: ytState.current, auto: ytState.auto, available: ytState.levels, drm: ytState.drm } : { kind: 'html5', hasHlsPin: !!(ytState && ytState.hasHlsPin), drm: !!(ytState && ytState.drm) || !!v.mediaKeys },
    };
  }

  let timer = null;
  function schedule() {
    if (timer || !isExtAlive()) return;
    timer = setTimeout(() => { timer = null; report(); }, 400);
  }
  function report() {
    if (!isExtAlive()) return;
    try { chrome.runtime.sendMessage({ type: 'pc-status', status: snapshot() }, () => void chrome.runtime.lastError); } catch { /* لا شيء */ }
  }

  window.addEventListener(EV_STATE, (e) => {
    try { ytState = JSON.parse(e.detail); } catch { return; }
    schedule();
  });

  if (isExtAlive()) {
    try {
      chrome.storage.local.get(['playerPrefs'], (r) => {
        void chrome.runtime?.lastError;
        prefs = (r && r.playerPrefs) || {};
        applyAll(true); schedule();
      });
      chrome.storage.onChanged.addListener((ch, area) => {
        if (area === 'local' && ch.playerPrefs) { prefs = ch.playerPrefs.newValue || {}; applyAll(true); schedule(); }
      });
    } catch { /* سياق منتهي */ }
  }

  // تطبيق فوري والانتقال إلى زمن مقطع أو التحكم بالتشغيل وتكرار A-B.
  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || typeof msg !== 'object' || !isExtAlive()) return false;
    if (msg.type === 'subex-rescan') {
      window.dispatchEvent(new CustomEvent('subex-rescan-world'));
      applyAll(false);
      report();
      return false;
    }
    if (msg.type === 'pc-apply') {
      if (msg.topHost) HOST = normHost(msg.topHost);
      lastAppliedAt = Date.now();
      chrome.storage.local.get(['playerPrefs'], (r) => {
        void chrome.runtime?.lastError;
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
      const pv = bestVideo();
      if (!pv) return false;
      (async () => {
        try {
          if (pv.disablePictureInPicture) pv.disablePictureInPicture = false;
          pv.removeAttribute('disablepictureinpicture');
          if (document.pictureInPictureElement) await document.exitPictureInPicture();
          else if (pv.requestPictureInPicture) await pv.requestPictureInPicture();
          sendResponse({ ok: true, active: !!document.pictureInPictureElement });
        } catch (e) {
          const m = String((e && e.message) || e);
          const needsGesture = /gesture|user activation|NotAllowedError/i.test(m) || (e && e.name === 'NotAllowedError');
          sendResponse({ ok: false, error: needsGesture ? 'needs-gesture' : m });
        }
      })();
      return true;
    }
    if (msg.type === 'pc-action') {
      const v = bestVideo();
      if (!v) return false;
      try {
        if (msg.action === 'seek-rel') {
          const dur = Number(v.duration);
          const next = Math.max(0, (v.currentTime || 0) + (Number(msg.delta) || 0));
          v.currentTime = Number.isFinite(dur) && dur > 0 ? Math.min(next, Math.max(0, dur - 0.1)) : next;
        } else if (msg.action === 'toggle-play') {
          if (v.paused) { const pr = v.play(); if (pr && pr.catch) pr.catch(() => {}); }
          else v.pause();
        } else if (msg.action === 'ab-a') {
          const ab = getAb(v);
          ab.a = v.currentTime || 0;
          ab.active = ab.b != null && ab.b > ab.a + 0.3;
        } else if (msg.action === 'ab-b') {
          const ab = getAb(v);
          ab.b = v.currentTime || 0;
          ab.active = ab.a != null && ab.b > ab.a + 0.3;
          if (ab.active) { try { v.currentTime = ab.a; } catch { /* لا شيء */ } }
        } else if (msg.action === 'ab-clear') {
          const ab = getAb(v);
          ab.a = null; ab.b = null; ab.active = false;
        }
        report();
        sendResponse({ ok: true, status: snapshot() });
      } catch (e) {
        sendResponse({ ok: false, error: String((e && e.message) || e) });
      }
      return false;
    }
    if (msg.type !== 'pc-seek') return false;
    const v = bestVideo();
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
  const scanSubtreeForShadow = (mo, root) => {
    if (!root || root.nodeType !== 1) return;
    if (root.shadowRoot && !observedRoots.has(root.shadowRoot)) {
      observedRoots.add(root.shadowRoot);
      try { mo.observe(root.shadowRoot, { childList: true, subtree: true }); } catch { /* لا شيء */ }
    }
    for (const el of root.querySelectorAll('*')) {
      if (el.shadowRoot && !observedRoots.has(el.shadowRoot)) {
        observedRoots.add(el.shadowRoot);
        try { mo.observe(el.shadowRoot, { childList: true, subtree: true }); } catch { /* لا شيء */ }
      }
    }
  };
  let moTimer = null;
  let statusIv = null;
  const start = () => {
    const mo = new MutationObserver((muts) => {
      for (const mut of muts) {
        for (const node of mut.addedNodes) scanSubtreeForShadow(mo, node);
      }
      if (moTimer) return;
      moTimer = setTimeout(() => {
        moTimer = null;
        const has = queryVideos().length > 0;
        if (has) { hadVideo = true; applyAll(false); schedule(); }
        else if (hadVideo) { hadVideo = false; schedule(); }
      }, 300);
    });
    mo.observe(document.documentElement, { childList: true, subtree: true });
    scanSubtreeForShadow(mo, document.documentElement);
    if (queryVideos().length) hadVideo = true;
    applyAll(true);
    statusIv = setInterval(() => {
      if (!isExtAlive()) {
        mo.disconnect();
        if (moTimer) { clearTimeout(moTimer); moTimer = null; }
        clearInterval(statusIv); statusIv = null;
        return;
      }
      if (!document.hidden && queryVideos().length) report();
    }, 4000);
    window.addEventListener('pagehide', () => {
      mo.disconnect();
      if (moTimer) { clearTimeout(moTimer); moTimer = null; }
      if (statusIv) { clearInterval(statusIv); statusIv = null; }
    });
  };
  if (document.documentElement) start(); else document.addEventListener('DOMContentLoaded', start);
})();
