/**
 * content/player_main.js — عالم MAIN: طبقة محوّلات المشغّلات للجودة.
 * يكتشف مشغّل الفيديو الأساسي عبر واجهاته العامة فقط، ويسرد مستوياته الحقيقية، ويطلب مستوى،
 * ويُبلغ بالمستوى الفعلي. لا يستخدم chrome.*، ولا يلمس الشبكة، ولا يتجاوز DRM.
 *
 * المحوّلات (بترتيب الأولوية): hls.js، dash.js (v4)، Shaka، Video.js، JW Player، Plyr، YouTube.
 * الاكتشاف: نسخ المشغّل المحتفظ بها في متغيّرات window (مثل window.hls / window.player) بالتحقق من شكل
 * الواجهة (duck typing)، أو الكائنات العامة (videojs / jwplayer / video.plyr / movie_player).
 * نسخ المشغّل المخبّأة داخل وحدات مغلقة غير قابلة للاكتشاف → تُعرض الدقة الحالية فقط.
 * القيم المتبادلة: الجودة تُحفظ كارتفاع (رقم) أو 'auto'.
 */
(() => {
  'use strict';
  if (window.__SUBEX_PCM__) return;
  window.__SUBEX_PCM__ = true;

  const YT = { tiny: 144, small: 240, medium: 360, large: 480, hd720: 720, hd1080: 1080, hd1440: 1440, hd2160: 2160, hd2880: 2880, highres: 4320 };
  const YT_REV = Object.fromEntries(Object.entries(YT).map(([k, v]) => [v, k]));
  const num = (x) => (Number.isFinite(Number(x)) ? Number(x) : 0);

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

  function queryShadow(selector) {
    const stack = [document];
    const seen = new Set();
    let guard = 0;
    while (stack.length && guard++ < 300) {
      const root = stack.pop();
      if (!root || seen.has(root)) continue;
      seen.add(root);
      try {
        const hit = root.querySelector(selector);
        if (hit) return hit;
        for (const el of root.querySelectorAll('*')) {
          if (el.shadowRoot && !seen.has(el.shadowRoot)) stack.push(el.shadowRoot);
        }
      } catch { /* لا شيء */ }
    }
    return null;
  }

  function ancestorObjects(v) {
    const out = [];
    let el = v;
    for (let i = 0; el && i < 6; i++) {
      for (const prop of ['hls', '_hls', 'player', '_player', 'dash', 'shaka', 'plyr']) {
        try { if (el[prop] && typeof el[prop] === 'object') out.push(el[prop]); } catch { /* لا شيء */ }
      }
      el = el.parentElement || (el.getRootNode && el.getRootNode().host) || null;
    }
    return out;
  }

  function primaryVideo() {
    let best = null, area = -1;
    for (const v of queryVideos()) {
      const a = (v.videoWidth || 0) * (v.videoHeight || 0);
      if (a > area) { best = v; area = a; }
    }
    return best;
  }

  /* ---------- اكتشاف النسخ العامة ---------- */
  function globals() {
    const out = [];
    let keys = [];
    try { keys = Object.getOwnPropertyNames(window); } catch { /* لا شيء */ }
    for (const k of keys) {
      if (k.length > 24 || /^(on|webkit|chrome|__)/.test(k)) continue;
      let o; try { o = window[k]; } catch { continue; }
      if (o && typeof o === 'object' && o !== window && o !== document) out.push(o);
    }
    return out;
  }
  const isHls = (o) => Array.isArray(o.levels) && 'currentLevel' in o && typeof o.attachMedia === 'function';
  const isDash = (o) => (typeof o.getBitrateInfoListFor === 'function' && typeof o.setQualityFor === 'function') || (typeof o.getRepresentationsByType === 'function' && typeof o.setRepresentationForTypeById === 'function');
  const dash5 = (p) => typeof p.getRepresentationsByType === 'function' && typeof p.setRepresentationForTypeById === 'function';
  const repBw = (r) => num(r.bandwidth || (r.bitrateInKbit ? r.bitrateInKbit * 1000 : 0));
  const isShaka = (o) => typeof o.getVariantTracks === 'function' && typeof o.selectVariantTrack === 'function';
  const sameVideo = (o, v) => {
    try { const m = o.media || (o.getVideoElement && o.getVideoElement()) || (o.getMediaElement && o.getMediaElement()); return !m || m === v; } catch { return true; }
  };

  const findInstance = (v, pred) => {
    for (const o of ancestorObjects(v)) if (pred(o) && sameVideo(o, v)) return o;
    return globals().find((o) => pred(o) && sameVideo(o, v));
  };

  /* ---------- المحوّلات ---------- */
  const adapters = [
    { name: 'hls.js',
      find: (v) => findInstance(v, isHls),
      levels: (p) => p.levels.map((l, i) => ({ id: i, h: num(l.height), b: num(l.bitrate) })),
      cur: (p) => { const l = p.levels[p.currentLevel] || {}; return { h: num(l.height), b: num(l.bitrate), auto: !!p.autoLevelEnabled }; },
      set: (p, lv) => { p.currentLevel = lv ? lv.id : -1; } },
    { name: 'dash.js',
      find: (v) => findInstance(v, isDash),
      levels: (p) => dash5(p)
        ? (p.getRepresentationsByType('video') || []).map((r) => ({ id: r.id, h: num(r.height), b: repBw(r) })).filter((l) => l.h)
        : (p.getBitrateInfoListFor('video') || []).map((l, i) => ({ id: i, h: num(l.height), b: num(l.bitrate) })),
      cur: (p) => {
        let auto = true; try { auto = !!p.getSettings().streaming.abr.autoSwitchBitrate.video; } catch { /* لا شيء */ }
        if (dash5(p)) { const r = (typeof p.getCurrentRepresentationForType === 'function' && p.getCurrentRepresentationForType('video')) || {}; return { h: num(r.height), b: repBw(r), auto }; }
        const l = (p.getBitrateInfoListFor('video') || [])[p.getQualityFor('video')] || {};
        return { h: num(l.height), b: num(l.bitrate), auto };
      },
      set: (p, lv) => {
        p.updateSettings({ streaming: { abr: { autoSwitchBitrate: { video: !lv } } } });
        if (lv) { if (dash5(p)) p.setRepresentationForTypeById('video', lv.id, true); else p.setQualityFor('video', lv.id, true); }
      } },
    { name: 'Shaka',
      find: (v) => findInstance(v, isShaka),
      levels: (p) => { const m = new Map(); for (const t of p.getVariantTracks()) if (t.height) m.set(t.height + '@' + num(t.videoBandwidth || t.bandwidth), t); return [...m.values()].map((t) => ({ id: t, h: num(t.height), b: num(t.videoBandwidth || t.bandwidth) })); },
      cur: (p) => { const t = p.getVariantTracks().find((x) => x.active); let auto = true; try { auto = !!p.getConfiguration().abr.enabled; } catch { /* لا شيء */ } return { h: num(t && t.height), b: num(t && (t.videoBandwidth || t.bandwidth)), auto }; },
      set: (p, lv) => { if (!lv) p.configure({ abr: { enabled: true } }); else { p.configure({ abr: { enabled: false } }); p.selectVariantTrack(lv.id, true); } } },
    { name: 'Video.js',
      find: (v) => { try { const domEl = v.closest && v.closest('.video-js'); const direct = domEl && domEl.player; if (direct && typeof direct.qualityLevels === 'function') return direct; const vj = window.videojs; const ps = vj && (vj.getAllPlayers ? vj.getAllPlayers() : Object.values(vj.getPlayers ? vj.getPlayers() : {})); return (ps || []).find((p) => p && typeof p.qualityLevels === 'function' && (!p.tech_ || !p.el() || p.el().contains(v))); } catch { return null; } },
      levels: (p) => { const ql = p.qualityLevels(); const out = []; for (let i = 0; i < ql.length; i++) if (ql[i].height) out.push({ id: i, h: num(ql[i].height), b: num(ql[i].bitrate) }); return out; },
      cur: (p) => { const ql = p.qualityLevels(); const sel = ql[ql.selectedIndex]; let enabledN = 0; for (let i = 0; i < ql.length; i++) if (ql[i].enabled) enabledN++; return { h: num(sel && sel.height), b: num(sel && sel.bitrate), auto: enabledN === ql.length }; },
      set: (p, lv) => { const ql = p.qualityLevels(); for (let i = 0; i < ql.length; i++) ql[i].enabled = !lv || i === lv.id; } },
    { name: 'JW Player',
      find: () => { try { const j = window.jwplayer && window.jwplayer(); return j && typeof j.getQualityLevels === 'function' && (j.getQualityLevels() || []).length ? j : null; } catch { return null; } },
      levels: (p) => (p.getQualityLevels() || []).map((l, i) => ({ id: i, h: num(l.height || parseInt(l.label, 10)), b: num(l.bitrate) })).filter((l) => l.h),
      cur: (p) => { const q = p.getQualityLevels() || []; const i = p.getCurrentQuality(); const l = q[i] || {}; return { h: num(l.height || parseInt(l.label, 10)), auto: i === 0 && /auto/i.test(l.label || '') }; },
      set: (p, lv) => { const q = p.getQualityLevels() || []; if (!lv) { const a = q.findIndex((l) => /auto/i.test(l.label || '')); if (a >= 0) p.setCurrentQuality(a); } else if (lv.id >= 0 && lv.id < q.length) p.setCurrentQuality(lv.id); } },
    { name: 'Plyr',
      find: (v) => {
        const p = v.plyr || (v.closest && v.closest('.plyr') && v.closest('.plyr').plyr);
        const opts = p && ((p.config && p.config.quality && p.config.quality.options) || (p.options && p.options.quality && p.options.quality.options));
        if (p && Array.isArray(opts) && opts.length > 1) return p;
        const wrap = v.closest && v.closest('.plyr');
        const btns = wrap && wrap.querySelectorAll('[data-plyr="quality"]');
        return btns && btns.length > 1 ? { __domBtns: wrap } : null;
      },
      levels: (p) => {
        if (p.__domBtns) {
          return [...p.__domBtns.querySelectorAll('[data-plyr="quality"]')].map((b) => ({ id: num(b.getAttribute('value')), h: num(b.getAttribute('value')), el: b })).filter((l) => l.h);
        }
        const opts = (p.config && p.config.quality && p.config.quality.options) || (p.options && p.options.quality && p.options.quality.options) || [];
        return opts.map((h) => ({ id: h, h: num(h) })).filter((l) => l.h);
      },
      cur: (p) => {
        if (p.__domBtns) {
          const act = p.__domBtns.querySelector('[data-plyr="quality"][aria-checked="true"], [data-plyr="quality"].plyr__control--active');
          const vEl = p.__domBtns.querySelector('video');
          return { h: num(act && act.getAttribute('value')) || num(vEl && vEl.videoHeight), auto: false };
        }
        return { h: num(p.quality) || num(p.media && p.media.videoHeight), auto: false };
      },
      set: (p, lv) => {
        if (p.__domBtns) {
          if (lv && lv.el) lv.el.click();
          return;
        }
        if (lv) p.quality = lv.id;
      } },
    { name: 'YouTube',
      find: () => { const p = document.getElementById('movie_player'); return p && typeof p.getAvailableQualityLevels === 'function' ? p : null; },
      levels: (p) => (p.getAvailableQualityLevels() || []).filter((q) => YT[q]).map((q) => ({ id: q, h: YT[q] })),
      cur: (p) => ({ h: YT[p.getPlaybackQuality && p.getPlaybackQuality()] || 0, auto: false }),
      set: (p, lv) => { if (!lv) { p.setPlaybackQualityRange && p.setPlaybackQualityRange('tiny', 'highres'); } else { p.setPlaybackQualityRange && p.setPlaybackQualityRange(lv.id, lv.id); p.setPlaybackQuality && p.setPlaybackQuality(lv.id); } } },
    { name: 'Bunny / MediaChrome',
      find: () => {
        const m = queryShadow('bunny-rendition-menu, media-rendition-menu');
        const sr = m && m.shadowRoot;
        return sr && sr.querySelectorAll('[role="menuitemradio"]').length > 1 ? sr : null;
      },
      levels: (sr) => [...sr.querySelectorAll('[role="menuitemradio"]')]
        .map((el) => ({ id: el.getAttribute('value') || '', el, h: num((el.textContent || '').match(/(\d{3,4})p/i)?.[1]) }))
        .filter((l) => l.h > 0),
      cur: (sr) => {
        const a = sr.querySelector('[role="menuitemradio"][aria-checked="true"]');
        if (!a) return { h: 0, auto: true };
        const auto = a.getAttribute('value') === 'auto';
        const txt = a.getAttribute('data-description') || a.textContent || '';
        return { h: num((txt.match(/(\d{3,4})p/i) || [])[1]), auto };
      },
      set: (sr, lv) => {
        const items = [...sr.querySelectorAll('[role="menuitemradio"]')];
        const target = !lv
          ? items.find((el) => el.getAttribute('value') === 'auto')
          : items.find((el) => num((el.textContent || '').match(/(\d{3,4})p/i)?.[1]) === lv.h);
        if (target) target.click();
      } },
  ];

  /* ---------- الحالة والتطبيق ---------- */
  let wanted = null;          // 'auto' | رقم | null
  let appliedKey = '';
  let attempts = 0;
  let lastAdapter = null;

  function detect() {
    const v = primaryVideo();
    if (!v) return null;
    for (const a of adapters) {
      let p = null;
      try { p = a.find(v); } catch { p = null; }
      if (!p) continue;
      let levels = [];
      try { levels = a.levels(p); } catch { levels = []; }
      if (levels.length) return { a, p, v, levels };
    }
    return { a: null, p: null, v, levels: [] };
  }
  function pickLevel(levels, target) {
    if (target === 'auto' || target == null) return null;
    let t = target, tb = 0;
    if (typeof t === 'string' && t.includes('@')) { const [h, bb] = t.split('@'); t = Number(h); tb = Number(bb); }
    t = Number(t); if (!t) return null;
    const same = levels.filter((l) => l.h === t);
    if (same.length) return tb ? same.slice().sort((a, b) => Math.abs(a.b - tb) - Math.abs(b.b - tb))[0] : same.slice().sort((a, b) => (b.b || 0) - (a.b || 0))[0];
    const below = levels.filter((l) => l.h <= t).sort((a, b) => b.h - a.h)[0];
    return below || levels.slice().sort((a, b) => a.h - b.h)[0];
  }
  function legacy(q) { return typeof q === 'string' && YT[q] ? YT[q] : q; }

  function apply(force) {
    if (wanted == null) return;
    const d = detect();
    if (!d || !d.a) return;
    const key = d.a.name + '|' + (d.v.currentSrc || '');
    if (!force && key === appliedKey) return;
    const lv = pickLevel(d.levels, wanted);
    try {
      const c = d.a.cur(d.p);
      if (lv ? (c.h === lv.h && (!lv.b || !c.b || c.b === lv.b) && (!c.auto || d.a.name === 'YouTube')) : c.auto) { appliedKey = key; return; }
    } catch { /* لا شيء */ }
    if (!force && ++attempts > 3) return; // لا نُدخل المشغّل في حلقة إعادة تحميل
    try { d.a.set(d.p, lv); appliedKey = key; } catch { /* المشغّل رفض الطلب */ }
  }
  function report() {
    const d = detect();
    if (!d) return;
    const out = { adapter: d.a ? d.a.name : null, levels: [], current: 0, auto: false, drm: !!d.v.mediaKeys, height: d.v.videoHeight || 0 };
    if (d.a) {
      const seen = new Set();
      out.levels = d.levels.filter((l) => { const k = l.h + '@' + (l.b || 0); if (seen.has(k)) return false; seen.add(k); return true; }).map((l) => ({ h: l.h, b: l.b || 0 })).sort((a, b) => b.h - a.h || b.b - a.b);
      try { const c = d.a.cur(d.p); out.current = c.h || d.v.videoHeight || 0; out.currentBitrate = c.b || 0; out.auto = !!c.auto; } catch { out.current = d.v.videoHeight || 0; }
    }
    lastAdapter = out.adapter;
    try { window.dispatchEvent(new CustomEvent('subex-pc-state', { detail: JSON.stringify(out) })); } catch { /* لا شيء */ }
  }

  window.addEventListener('subex-pc-cmd', (e) => {
    let d; try { d = JSON.parse(e.detail); } catch { return; }
    if (d.cmd === 'speed') {
      const sp = Number(d.speed);
      if (Number.isFinite(sp) && sp > 0) {
        const yt = document.getElementById('movie_player');
        if (yt && typeof yt.setPlaybackRate === 'function') {
          try { yt.setPlaybackRate(sp); } catch { /* لا شيء */ }
        }
      }
      return;
    }
    if (d.cmd !== 'quality') return;
    const nw = d.q == null ? null : legacy(d.q);
    const changed = nw !== wanted;
    wanted = nw;
    if (d.force || changed) { appliedKey = ''; attempts = 0; apply(true); } else apply(false);
    setTimeout(report, 700);
  });
  try { apply(false); report(); } catch { /* لا شيء */ }
  setInterval(() => { try { apply(false); } catch { /* مشغّل يرمي: لا نكسر الدورة */ } try { report(); } catch { /* لا شيء */ } }, 2500);
  window.__subexPlayerProbe = () => ({ adapter: lastAdapter }); // للاختبار فقط
})();
