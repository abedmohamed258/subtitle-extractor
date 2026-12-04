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

  function walkShadowDom(visitor) {
    const stack = [document];
    const seen = new Set();
    let guard = 0;
    while (stack.length && guard++ < 300) {
      const root = stack.pop();
      if (!root || seen.has(root)) continue;
      seen.add(root);
      try {
        if (visitor(root) === false) return;
        for (const el of root.querySelectorAll('*')) {
          if (el.shadowRoot && !seen.has(el.shadowRoot)) stack.push(el.shadowRoot);
        }
      } catch { /* لا شيء */ }
    }
  }

  function queryVideos() {
    const out = [];
    walkShadowDom((root) => { out.push(...root.querySelectorAll('video')); });
    return out;
  }

  function queryShadow(selector) {
    let found = null;
    walkShadowDom((root) => {
      const hit = root.querySelector(selector);
      if (hit) { found = hit; return false; }
    });
    return found;
  }

  function ancestorObjects(v) {
    const out = [];
    let el = v;
    for (let i = 0; el && i < 7; i++) {
      for (const prop of ['hls', '_hls', 'hlsjs', 'player', '_player', 'dash', 'shaka', 'plyr']) {
        try {
          const val = el[prop];
          if (val && typeof val === 'object') {
            out.push(val);
            if (val.hls && typeof val.hls === 'object') out.push(val.hls);
          }
        } catch { /* لا شيء */ }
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

  /* ---------- التقاط نسخ المشغّلات المخبأة داخل الوحدات (document_start) ---------- */
  const captured = { hls: [], dash: [], shaka: [], plyr: [] };
  const pushCap = (arr, o) => {
    if (o && typeof o === 'object' && !arr.includes(o)) {
      arr.push(o);
      if (arr.length > 12) arr.shift();
    }
  };
  const onGlobalReady = (name, init) => {
    try {
      if (window[name]) {
        const res = init(window[name]);
        if (res && res !== window[name]) window[name] = res;
        return;
      }
      const desc = Object.getOwnPropertyDescriptor(window, name);
      if (desc && !desc.configurable) return;
      let store;
      Object.defineProperty(window, name, {
        configurable: true,
        enumerable: false,
        get: () => store,
        set: (v) => {
          store = v;
          try { if (v) store = init(v) || v; } catch { /* لا شيء */ }
        },
      });
    } catch { /* لا شيء */ }
  };
  const wrapCtor = (Ctor, bucket) => {
    if (typeof Ctor !== 'function' || Ctor.__subexW) return Ctor;
    const wrapped = new Proxy(Ctor, {
      construct(target, args, newT) {
        const inst = Reflect.construct(target, args, newT === wrapped ? target : newT);
        pushCap(bucket, inst);
        return inst;
      },
    });
    wrapped.__subexW = true;
    return wrapped;
  };
  onGlobalReady('Hls', (H) => {
    if (typeof H !== 'function' || H.__subexW) return H;
    const P = H.prototype;
    if (P && typeof P.attachMedia === 'function' && !P.__subexW) {
      P.__subexW = true;
      const orig = P.attachMedia;
      P.attachMedia = function (...args) { pushCap(captured.hls, this); return orig.apply(this, args); };
    }
    return wrapCtor(H, captured.hls);
  });
  onGlobalReady('shaka', (S) => {
    const P = S && S.Player && S.Player.prototype;
    if (P && typeof P.load === 'function' && !P.__subexW) {
      P.__subexW = true;
      const orig = P.load;
      P.load = function (...args) { pushCap(captured.shaka, this); return orig.apply(this, args); };
    }
    return S;
  });
  onGlobalReady('dashjs', (D) => {
    const fn = D && D.MediaPlayer;
    if (typeof fn === 'function' && !D.__subexW) {
      D.__subexW = true;
      D.MediaPlayer = function (...args) {
        const factory = fn.apply(this, args);
        if (factory && typeof factory.create === 'function' && !factory.__subexCreateW) {
          const origCreate = factory.create;
          factory.__subexCreateW = true;
          factory.create = function (...cArgs) {
            const player = origCreate.apply(this, cArgs);
            pushCap(captured.dash, player);
            return player;
          };
        }
        return factory;
      };
      Object.assign(D.MediaPlayer, fn);
    }
    return D;
  });
  onGlobalReady('Plyr', (Pl) => wrapCtor(Pl, captured.plyr));

  /* قائمة بديلة من main_world لقوائم HLS الرئيسية (#EXT-X-STREAM-INF) */
  let hlsManifestLevels = [];
  window.addEventListener('subex-hls-manifest', (ev) => {
    try {
      const d = JSON.parse(ev.detail || '{}');
      const lines = String(d.body || '').split(/\r?\n/);
      const out = [];
      for (let i = 0; i < lines.length; i++) {
        if (!/^#EXT-X-STREAM-INF:/i.test(lines[i])) continue;
        const mRes = /RESOLUTION=(\d+)x(\d+)/i.exec(lines[i]);
        const mBw = /(?:^|,)BANDWIDTH=(\d+)/i.exec(lines[i]);
        const w = mRes ? Number(mRes[1]) : 0;
        const hRaw = mRes ? Number(mRes[2]) : 0;
        const h = w > 0 && hRaw > 0 ? Math.min(w, hRaw) : hRaw;
        const b = mBw ? Number(mBw[1]) : 0;
        if (h > 0 && !out.some((x) => x.h === h && x.b === b)) out.push({ id: h, h, b });
      }
      if (out.length > 1) {
        hlsManifestLevels = out;
        setTimeout(() => { try { report(); } catch { /* لا شيء */ } }, 120);
      }
    } catch { /* لا شيء */ }
  });
  document.addEventListener('emptied', () => { hlsManifestLevels = []; }, true);

  /* مساعد تبديل وتثبيت جودة YouTube الحقيقي (يدعم embedded controls=0 بعد تحويله لـ controls=1 بمسار مرئي مخفي، والواجهة الحديثة والقديمة، دون صراع SABR) */
  let ytMenuBusy = false;
  let ytMenuLastAt = 0;
  let ytMenuTimer = null;
  let ytLastSetAt = 0;
  let ytLastRangeId = '';
  let ytAutoWanted = false;
  let ytMenuAttempts = 0;
  let ytLastKey = '';
  const isYtOrigin = () => typeof location !== 'undefined' && /(?:^|\.)youtube(?:-nocookie)?\.com$/i.test(location.hostname || '');

  function ensureYtHideCss() {
    if (!isYtOrigin() || typeof document === 'undefined' || document.getElementById('subex-yt-c0-css')) return;
    try {
      const hasC0 = new URLSearchParams(location.search).has('subex_c0');
      const css = [
        'html.subex-yt-menu-busy yt-bottom-sheet-view-model, html.subex-yt-menu-busy .ytBottomSheetHost, html.subex-yt-menu-busy tp-yt-iron-dropdown, html.subex-yt-menu-busy .ytp-settings-menu, html.subex-yt-menu-busy button.ytWebScrimHiddenButton, html.subex-yt-menu-busy [role="dialog"] { opacity: 0 !important; pointer-events: none !important; }',
        hasC0 ? 'button.player-settings-icon, button.ytdVolumeControlsMuteIconButton, button.ytmClosedCaptioningButtonButton, .ytPlayerProgressBarHost, yt-progress-bar, .ytp-chrome-bottom { opacity: 0 !important; pointer-events: none !important; }' : '',
      ].filter(Boolean).join('\n');
      const st = document.createElement('style');
      st.id = 'subex-yt-c0-css';
      st.textContent = css;
      (document.head || document.documentElement).appendChild(st);
    } catch { /* لا شيء */ }
  }
  ensureYtHideCss();

  function getYtSettingsBtn(p) {
    return document.querySelector('button.player-settings-icon, [aria-label="Playback Settings"]')
      || (p && p.querySelector && p.querySelector('.ytp-settings-button'))
      || document.querySelector('.ytp-settings-button');
  }
  function hasYtSettingsMenu(p) {
    return Boolean(getYtSettingsBtn(p));
  }
  function clickYtEl(el) {
    if (!el) return;
    const target = (el.querySelector && el.querySelector('button, a, [role="button"]')) || el;
    target.click();
  }
  function pickYtQualityItem(opts, targetH) {
    if (!targetH) {
      return opts.find((el) => /^(?:auto|تلقائي)(?:\s|$|\()/i.test((el.textContent || '').trim()))
        || opts.find((el) => /auto|تلقائي/i.test(el.textContent || ''))
        || null;
    }
    const parsed = opts
      .map((el) => ({ el, h: num((el.textContent || '').match(/(\d{3,4})p/i)?.[1]) }))
      .filter((x) => x.h > 0);
    return (
      parsed.find((x) => x.h === targetH)
      || parsed.filter((x) => x.h <= targetH).sort((a, b) => b.h - a.h)[0]
      || parsed[parsed.length - 1]
    )?.el || null;
  }

  function syncYtQualityStorage(qHeight) {
    try {
      if (!isYtOrigin()) return;
      if (qHeight > 0) {
        localStorage.setItem('subex_yt_q', String(qHeight));
        let curQ = 0;
        try { curQ = Number(JSON.parse(JSON.parse(localStorage.getItem('yt-player-quality') || '{}').data || '{}').quality) || 0; } catch { /* لا شيء */ }
        if (curQ !== qHeight) {
          const now = Date.now();
          localStorage.setItem('yt-player-quality', JSON.stringify({
            data: JSON.stringify({ quality: qHeight, previousQuality: qHeight }),
            expiration: now + 30 * 86400 * 1000,
            creation: now,
          }));
        }
      } else {
        localStorage.removeItem('subex_yt_q');
      }
    } catch { /* لا شيء */ }
  }
  function hookYtEvents(p) {
    if (!p || p.__subexYtHooked || typeof p.addEventListener !== 'function') return;
    p.__subexYtHooked = true;
    const vEl = primaryVideo();
    if (vEl) {
      vEl.addEventListener('resize', () => { try { report(); } catch { /* لا شيء */ } });
      vEl.addEventListener('playing', () => {
        if (wanted != null) setTimeout(() => { try { apply(false); report(); } catch { /* لا شيء */ } }, 550);
      });
    }
    try {
      p.addEventListener('onStateChange', (ev) => {
        const st = typeof ev === 'number' ? ev : ev && ev.data;
        if (st === 1 && wanted != null) {
          setTimeout(() => { try { apply(false); report(); } catch { /* لا شيء */ } }, 550);
        }
      });
      p.addEventListener('onPlaybackQualityChange', () => {
        try {
          setTimeout(() => { try { report(); } catch { /* لا شيء */ } }, 150);
          if (wanted == null || wanted === 'auto' || ytMenuBusy) return;
          const lv = pickLevel(
            (p.getAvailableQualityLevels ? p.getAvailableQualityLevels() : []).filter((q) => YT[q]).map((q) => ({ id: q, h: YT[q] })),
            wanted
          );
          if (!lv) return;
          const apiH = YT[p.getPlaybackQuality && p.getPlaybackQuality()] || 0;
          const vh = (primaryVideo() && primaryVideo().videoHeight) || 0;
          if (apiH === lv.h || vh === lv.h) return;
          if (hasYtSettingsMenu(p)) {
            // لا نُصفّر سقف القائمة هنا: إعادة الضبط تحدث عند نقرة المستخدم أو تغيّر المصدر فقط،
            // كي لا نُحيي حلقة صراع SABR التي عولجت في 2.3.8. الاستعادة تمر عبر فرع API البديل.
            setTimeout(() => { try { apply(false); } catch { /* لا شيء */ } }, 500);
          } else if (Date.now() - ytLastSetAt >= 3500) {
            syncYtQualityStorage(lv.h);
            ytLastSetAt = Date.now();
            ytLastRangeId = lv.id;
            p.setPlaybackQualityRange && p.setPlaybackQualityRange(lv.id, lv.id);
            p.setPlaybackQuality && p.setPlaybackQuality(lv.id);
          }
        } catch { /* لا شيء */ }
      });
    } catch { /* لا شيء */ }
  }
  function ytSelectViaMenu(p, targetH) {
    if (ytMenuBusy) return false;
    const modernBtn = document.querySelector('button.player-settings-icon, [aria-label="Playback Settings"]');
    const legacyGear = !modernBtn && ((p && p.querySelector && p.querySelector('.ytp-settings-button')) || document.querySelector('.ytp-settings-button'));
    if (!modernBtn && !legacyGear) return false;

    ensureYtHideCss();
    ytMenuLastAt = Date.now();
    ytMenuBusy = true;
    try { document.documentElement.classList.add('subex-yt-menu-busy'); } catch { /* لا شيء */ }

    const finish = (cleanupMenu) => {
      if (ytMenuTimer) { clearTimeout(ytMenuTimer); ytMenuTimer = null; }
      try { cleanupMenu && cleanupMenu(); } catch { /* لا شيء */ }
      try { document.documentElement.classList.remove('subex-yt-menu-busy'); } catch { /* لا شيء */ }
      ytMenuBusy = false;
      setTimeout(() => { try { report(); } catch { /* لا شيء */ } }, 650);
      setTimeout(() => { try { report(); } catch { /* لا شيء */ } }, 1800);
    };
    ytMenuTimer = setTimeout(() => finish(() => {
      document.querySelector('button.ytWebScrimHiddenButton')?.click();
    }), 2600);

    const poll = (pred, cb, onDone, tries = 14) => {
      if (!ytMenuBusy) return;
      const hit = pred();
      if (hit) { cb(hit); return; }
      if (tries <= 0) { onDone(); return; }
      setTimeout(() => poll(pred, cb, onDone, tries - 1), 45);
    };

    try {
      if (modernBtn) {
        const closeModern = () => {
          if (document.querySelector('yt-list-item-view-model')) {
            document.querySelector('button.ytWebScrimHiddenButton, button[aria-label="Close"]')?.click();
          }
        };
        if (!document.querySelector('yt-list-item-view-model')) modernBtn.click();
        poll(
          () => [...document.querySelectorAll('yt-list-item-view-model')]
            .find((el) => /quality|الجودة|جودة|الوضوح|qualit|calidad|qualité|qualità/i.test(el.textContent || '')),
          (qRow) => {
            clickYtEl(qRow);
            poll(
              () => {
                const items = [...document.querySelectorAll('yt-list-item-view-model')];
                if (items.length < 2) return null;
                const looksQuality = items.filter((el) => /\b\d{3,4}p\b|^(?:auto|تلقائي)\b/i.test((el.textContent || '').trim()));
                const hasMainRow = items.some((el) => /^(?:quality|speed|captions|السرعة|الترجمة)/i.test((el.textContent || '').trim()));
                return looksQuality.length >= 2 && !hasMainRow ? items : null;
              },
              (opts) => {
                try {
                  const pick = pickYtQualityItem(opts, targetH);
                  if (pick) clickYtEl(pick);
                } finally {
                  setTimeout(() => finish(closeModern), 140);
                }
              },
              () => finish(closeModern)
            );
          },
          () => finish(closeModern)
        );
        return true;
      }

      const menu = (p && p.querySelector && p.querySelector('.ytp-settings-menu')) || document.querySelector('.ytp-settings-menu');
      const closeLegacy = () => {
        if (menu && menu.style.display !== 'none' && legacyGear.getAttribute('aria-expanded') === 'true') legacyGear.click();
      };
      if (legacyGear.getAttribute('aria-expanded') !== 'true') legacyGear.click();
      poll(
        () => [...document.querySelectorAll('.ytp-settings-menu .ytp-menuitem')]
          .find((r) => /quality|الجودة|qualit|\d{3,4}p/i.test(r.textContent || '')),
        (qRow) => {
          qRow.click();
          poll(
            () => {
              const qOpts = [...document.querySelectorAll('.ytp-quality-menu .ytp-menuitem')];
              if (qOpts.length) return qOpts;
              const panels = [...document.querySelectorAll('.ytp-settings-menu .ytp-panel')];
              const last = panels[panels.length - 1];
              const pOpts = last ? [...last.querySelectorAll('.ytp-menuitem')] : [];
              return pOpts.some((el) => /\d{3,4}p/i.test(el.textContent || '')) ? pOpts : null;
            },
            (opts) => {
              try {
                const pick = pickYtQualityItem(opts, targetH);
                if (pick) pick.click();
              } finally {
                setTimeout(() => finish(closeLegacy), 50);
              }
            },
            () => finish(closeLegacy)
          );
        },
        () => finish(closeLegacy)
      );
      return true;
    } catch {
      finish();
      return false;
    }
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
  const mediaOf = (o) => {
    try { return o.media || (o.getVideoElement && o.getVideoElement()) || (o.getMediaElement && o.getMediaElement()) || null; } catch { return null; }
  };

  const findInstance = (v, pred, capArr) => {
    const pool = [...(Array.isArray(capArr) ? capArr : []), ...ancestorObjects(v), ...globals()];
    const strict = pool.find((o) => pred(o) && mediaOf(o) === v);
    if (strict) return strict;
    return pool.find((o) => pred(o) && !mediaOf(o));
  };

  /* ---------- المحوّلات ---------- */
  const adapters = [
    { name: 'hls.js',
      find: (v) => findInstance(v, isHls, captured.hls),
      levels: (p) => p.levels.map((l, i) => ({ id: i, h: num(l.height), b: num(l.bitrate) })),
      cur: (p) => { const l = p.levels[p.currentLevel] || {}; return { h: num(l.height), b: num(l.bitrate), auto: !!p.autoLevelEnabled }; },
      set: (p, lv) => { const id = lv ? lv.id : -1; p.nextLevel = id; p.loadLevel = id; p.currentLevel = id; } },
    { name: 'dash.js',
      find: (v) => findInstance(v, isDash, captured.dash),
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
      find: (v) => findInstance(v, isShaka, captured.shaka),
      levels: (p) => { const m = new Map(); for (const t of p.getVariantTracks()) if (t.height) m.set(t.height + '@' + num(t.videoBandwidth || t.bandwidth), t); return [...m.values()].map((t) => ({ id: t, h: num(t.height), b: num(t.videoBandwidth || t.bandwidth) })); },
      cur: (p) => { const t = p.getVariantTracks().find((x) => x.active); let auto = true; try { auto = !!p.getConfiguration().abr.enabled; } catch { /* لا شيء */ } return { h: num(t && t.height), b: num(t && (t.videoBandwidth || t.bandwidth)), auto }; },
      set: (p, lv) => { if (!lv) p.configure({ abr: { enabled: true } }); else { p.configure({ abr: { enabled: false } }); p.selectVariantTrack(lv.id, true); } } },
    { name: 'Video.js',
      find: (v) => {
        try {
          const domEl = v.closest && v.closest('.video-js');
          const direct = domEl && domEl.player;
          if (direct && typeof direct.qualityLevels === 'function' && direct.qualityLevels().length) return direct;
          const vj = window.videojs;
          const ps = vj && (vj.getAllPlayers ? vj.getAllPlayers() : Object.values(vj.getPlayers ? vj.getPlayers() : {}));
          const hit = (ps || []).find((p) => p && typeof p.qualityLevels === 'function' && p.qualityLevels().length && (!p.tech_ || !p.el() || p.el().contains(v)));
          if (hit) return hit;
          const btns = domEl && domEl.querySelectorAll('.vjs-quality-selector .vjs-menu-item, .vjs-resolution-button .vjs-menu-item');
          return btns && btns.length > 1 ? { __vjsDom: domEl } : null;
        } catch { return null; }
      },
      levels: (p) => {
        if (p.__vjsDom) {
          return [...p.__vjsDom.querySelectorAll('.vjs-quality-selector .vjs-menu-item, .vjs-resolution-button .vjs-menu-item')]
            .map((el) => ({ id: num((el.textContent || '').match(/(\d{3,4})p/i)?.[1]), h: num((el.textContent || '').match(/(\d{3,4})p/i)?.[1]), el }))
            .filter((l) => l.h > 0);
        }
        const ql = p.qualityLevels(); const out = []; for (let i = 0; i < ql.length; i++) if (ql[i].height) out.push({ id: i, h: num(ql[i].height), b: num(ql[i].bitrate) }); return out;
      },
      cur: (p) => {
        if (p.__vjsDom) {
          const s = p.__vjsDom.querySelector('.vjs-quality-selector .vjs-selected, .vjs-resolution-button .vjs-selected');
          return { h: num((s && s.textContent || '').match(/(\d{3,4})p/i)?.[1]), auto: /auto|تلقائي/i.test((s && s.textContent) || '') };
        }
        const ql = p.qualityLevels(); const sel = ql[ql.selectedIndex]; let enabledN = 0; for (let i = 0; i < ql.length; i++) if (ql[i].enabled) enabledN++; return { h: num(sel && sel.height), b: num(sel && sel.bitrate), auto: enabledN === ql.length };
      },
      set: (p, lv) => {
        if (p.__vjsDom) {
          const items = [...p.__vjsDom.querySelectorAll('.vjs-quality-selector .vjs-menu-item, .vjs-resolution-button .vjs-menu-item')];
          const t = !lv ? items.find((el) => /auto|تلقائي/i.test(el.textContent || '')) : lv.el;
          if (t) t.click();
          return;
        }
        const ql = p.qualityLevels(); for (let i = 0; i < ql.length; i++) ql[i].enabled = !lv || i === lv.id;
      } },
    { name: 'JW Player',
      find: () => { try { const j = window.jwplayer && window.jwplayer(); return j && typeof j.getQualityLevels === 'function' && (j.getQualityLevels() || []).length ? j : null; } catch { return null; } },
      levels: (p) => (p.getQualityLevels() || []).map((l, i) => ({ id: i, h: num(l.height || parseInt(l.label, 10)), b: num(l.bitrate) })).filter((l) => l.h),
      cur: (p) => { const q = p.getQualityLevels() || []; const i = p.getCurrentQuality(); const l = q[i] || {}; return { h: num(l.height || parseInt(l.label, 10)), auto: i === 0 && /auto/i.test(l.label || '') }; },
      set: (p, lv) => { const q = p.getQualityLevels() || []; if (!lv) { const a = q.findIndex((l) => /auto/i.test(l.label || '')); if (a >= 0) p.setCurrentQuality(a); } else if (lv.id >= 0 && lv.id < q.length) p.setCurrentQuality(lv.id); } },
    { name: 'Plyr',
      find: (v) => {
        const cap = captured.plyr.find((x) => x && (x.media === v || (x.elements && x.elements.container && x.elements.container.contains(v))));
        const p = cap || v.plyr || (v.closest && v.closest('.plyr') && v.closest('.plyr').plyr);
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
        if (lv) {
          p.quality = lv.id;
          const btn = p.elements && p.elements.container && p.elements.container.querySelector('[data-plyr="quality"][value="' + lv.id + '"]');
          if (btn) btn.click();
        }
      } },
    { name: 'YouTube',
      find: () => { const p = document.getElementById('movie_player'); if (p && typeof p.getAvailableQualityLevels === 'function') { hookYtEvents(p); return p; } return null; },
      levels: (p) => (p.getAvailableQualityLevels() || []).filter((q) => YT[q]).map((q) => ({ id: q, h: YT[q] })),
      cur: (p) => {
        const v = primaryVideo();
        const vh = (v && v.videoHeight) || 0;
        const apiH = YT[p.getPlaybackQuality && p.getPlaybackQuality()] || 0;
        return { h: vh || apiH, apiH, auto: ytAutoWanted };
      },
      set: (p, lv, force, userClick) => {
        hookYtEvents(p);
        ensureYtHideCss();
        const vSrc = (primaryVideo() && primaryVideo().currentSrc) || '';
        const tgtKey = (lv ? lv.id : 'auto') + '|' + vSrc;
        if (userClick || tgtKey !== ytLastKey) { ytLastKey = tgtKey; ytMenuAttempts = 0; }
        const now = Date.now();
        const menuReady = hasYtSettingsMenu(p);
        if (!lv) {
          ytAutoWanted = true;
          syncYtQualityStorage(0);
          try { localStorage.removeItem('yt-player-quality'); } catch { /* لا شيء */ }
          const usedMenu = (force || menuReady) && (userClick || now - ytMenuLastAt >= 5000) && ytMenuAttempts < 3 && (++ytMenuAttempts, ytSelectViaMenu(p, 0));
          if (!usedMenu && (userClick || ytLastRangeId !== 'auto')) {
            ytLastRangeId = 'auto';
            ytLastSetAt = now;
            p.setPlaybackQualityRange && p.setPlaybackQualityRange('tiny', 'highres');
          }
          return;
        }
        ytAutoWanted = false;
        if (userClick || ytLastRangeId !== lv.id) syncYtQualityStorage(lv.h);
        const menuUsable = (force || now - ytMenuLastAt >= 5000) && (userClick || ytMenuAttempts < 3);
        if (menuReady && menuUsable) {
          ytMenuAttempts++;
          ytSelectViaMenu(p, lv.h);
          return;
        }
        if (userClick || ytLastRangeId !== lv.id || now - ytLastSetAt >= 8000 || (menuReady && !menuUsable)) {
          ytLastRangeId = lv.id;
          ytLastSetAt = now;
          p.setPlaybackQualityRange && p.setPlaybackQualityRange(lv.id, lv.id);
          p.setPlaybackQuality && p.setPlaybackQuality(lv.id);
        }
      } },
    { name: 'Bunny / MediaChrome',
      find: (v) => {
        const m = queryShadow('bunny-rendition-menu, media-rendition-menu');
        const sr = m && m.shadowRoot;
        if (sr && sr.querySelectorAll('[role="menuitemradio"]').length > 1) return sr;
        if (v && v.videoRenditions && v.videoRenditions.length > 1) return { __renditions: v.videoRenditions, v };
        return null;
      },
      levels: (sr) => {
        if (sr.__renditions) {
          return [...sr.__renditions].map((r, i) => ({ id: i, h: num(r.height), b: num(r.bitrate) })).filter((l) => l.h > 0);
        }
        return [...sr.querySelectorAll('[role="menuitemradio"]')]
          .map((el) => ({ id: el.getAttribute('value') || '', el, h: num((el.textContent || '').match(/(\d{3,4})p/i)?.[1]) }))
          .filter((l) => l.h > 0);
      },
      cur: (sr) => {
        if (sr.__renditions) {
          const sel = [...sr.__renditions].find((r) => r.selected);
          return { h: num(sel && sel.height) || num(sr.v && sr.v.videoHeight), b: num(sel && sel.bitrate), auto: !sel };
        }
        const a = sr.querySelector('[role="menuitemradio"][aria-checked="true"]');
        if (!a) return { h: 0, auto: true };
        const auto = a.getAttribute('value') === 'auto';
        const txt = a.getAttribute('data-description') || a.textContent || '';
        return { h: num((txt.match(/(\d{3,4})p/i) || [])[1]), auto };
      },
      set: (sr, lv) => {
        try {
          if (lv) localStorage.setItem('subex_hls_q', lv.h + (lv.b ? '@' + lv.b : ''));
          else localStorage.removeItem('subex_hls_q');
        } catch { /* لا شيء */ }
        if (sr.__renditions) {
          const rs = [...sr.__renditions];
          rs.forEach((r, i) => { r.selected = !!lv && i === lv.id; });
          if (!lv) { try { sr.__renditions.selectedIndex = -1; } catch { /* اختياري */ } }
          return;
        }
        const v = primaryVideo();
        if (v && v.videoRenditions && v.videoRenditions.length > 1) {
          const vr = [...v.videoRenditions];
          let matched = false;
          vr.forEach((r) => {
            const ok = !!lv && num(r.height) === lv.h;
            if (ok) matched = true;
            try { r.selected = ok; } catch { /* لا شيء */ }
          });
          if (!lv) { try { v.videoRenditions.selectedIndex = -1; } catch { /* لا شيء */ } }
          if (matched) return;
        }
        const items = [...sr.querySelectorAll('[role="menuitemradio"]')];
        const target = !lv
          ? items.find((el) => el.getAttribute('value') === 'auto')
          : items.find((el) => num((el.textContent || '').match(/(\d{3,4})p/i)?.[1]) === lv.h);
        if (target) {
          try {
            const reqId = target.getAttribute('value') || (lv ? String(lv.id || lv.h) : 'auto');
            (sr.host || target).dispatchEvent(new CustomEvent('mediarenditionrequest', { detail: reqId, bubbles: true, composed: true }));
          } catch { /* لا شيء */ }
          try {
            target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, composed: true }));
          } catch { target.click(); }
        }
      } },
    { name: 'HTML5 Sources',
      reloadsVideo: true,
      find: (v) => {
        const ss = [...(v.querySelectorAll('source') || [])].filter((s) => s.src && (s.getAttribute('size') || /(\d{3,4})p/i.test(s.getAttribute('label') || s.src)));
        return ss.length > 1 ? v : null;
      },
      levels: (v) => [...v.querySelectorAll('source')].map((s) => {
        const h = num(s.getAttribute('size')) || num(((s.getAttribute('label') || s.src).match(/(\d{3,4})p/i) || [])[1]);
        return { id: s.src, h };
      }).filter((l) => l.h > 0),
      cur: (v) => {
        const u = v.currentSrc || v.src || '';
        const h = num(v.videoHeight) || num((u.match(/(\d{3,4})p/i) || [])[1]);
        return { h, auto: false };
      },
      set: (v, lv) => {
        if (!lv || v.currentSrc === lv.id) return;
        const t = v.currentTime || 0;
        const rate = v.playbackRate || 1;
        const playing = !v.paused;
        v.src = lv.id;
        v.addEventListener('loadedmetadata', () => {
          try { if (t > 0) v.currentTime = t; v.playbackRate = rate; if (playing) v.play().catch(() => {}); } catch { /* لا شيء */ }
        }, { once: true });
      } },
    { name: 'HLS (تثبيت المسار)',
      pinFallback: true,
      find: () => (hlsManifestLevels.length > 1 ? { __pin: true } : null),
      levels: () => hlsManifestLevels,
      cur: () => {
        let h = 0, b = 0;
        try {
          const [rh, rb] = String(localStorage.getItem('subex_hls_q') || '').split('@');
          h = num(rh); b = num(rb);
        } catch { h = 0; b = 0; }
        return { h, b, auto: !h };
      },
      set: (_p, lv) => {
        try {
          if (!lv) localStorage.removeItem('subex_hls_q');
          else localStorage.setItem('subex_hls_q', lv.h + (lv.b ? '@' + lv.b : ''));
        } catch { /* لا شيء */ }
      } },
  ];

  /* ---------- الحالة والتطبيق ---------- */
  let wanted = null;          // 'auto' | رقم | null
  let appliedKey = '';
  let attempts = 0;
  let lastKey = '';

  function detect() {
    const v = primaryVideo();
    if (!v) return null;
    let singleFallback = null;
    for (const a of adapters) {
      let p = null;
      try { p = a.find(v); } catch { p = null; }
      if (!p) continue;
      let levels = [];
      try { levels = a.levels(p); } catch { levels = []; }
      if (levels.length >= 2) return { a, p, v, levels };
      if (levels.length === 1 && !singleFallback) singleFallback = { a, p, v, levels };
    }
    return singleFallback || { a: null, p: null, v, levels: [] };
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
    if (key !== lastKey) { attempts = 0; lastKey = key; }
    const lv = pickLevel(d.levels, wanted);
    let curMatch = false;
    try {
      const c = d.a.cur(d.p);
      curMatch = Boolean(lv ? (c.h === lv.h && (!lv.b || !c.b || c.b === lv.b) && (!c.auto || d.a.name === 'YouTube')) : c.auto);
    } catch { /* لا شيء */ }
    if (curMatch) { appliedKey = key; return; }
    // منع إغراق محوّلات إعادة التحميل أو DOM غير المستجيبة؛ أما محوّلات API فتواصل التثبيت إذا ارتدّت الجودة
    if (!force && (d.a.reloadsVideo || d.a.pinFallback) && key === appliedKey) return;
    if (!force && (d.a.reloadsVideo || d.a.pinFallback) && ++attempts > 3) return;
    const useMenuForce = !!force || (d.a.name === 'YouTube' && !ytMenuBusy && Date.now() - ytMenuLastAt >= 5000 && ytMenuAttempts < 3);
    try { d.a.set(d.p, lv, useMenuForce, !!force); appliedKey = key; } catch { /* المشغّل رفض الطلب */ }
  }
  function report() {
    const d = detect();
    if (!d) return;
    const out = { adapter: d.a ? d.a.name : null, pinFallback: !!(d.a && d.a.pinFallback), hasHlsPin: hlsManifestLevels.length > 1, levels: [], current: 0, auto: false, drm: !!d.v.mediaKeys, height: d.v.videoHeight || 0 };
    if (d.a) {
      const seen = new Set();
      out.levels = d.levels.filter((l) => { const k = l.h + '@' + (l.b || 0); if (seen.has(k)) return false; seen.add(k); return true; }).map((l) => ({ h: l.h, b: l.b || 0 })).sort((a, b) => b.h - a.h || b.b - a.b);
      try { const c = d.a.cur(d.p); out.current = c.h || d.v.videoHeight || 0; out.currentBitrate = c.b || 0; out.auto = !!c.auto; } catch { out.current = d.v.videoHeight || 0; }
    }
    try { window.dispatchEvent(new CustomEvent('subex-pc-state', { detail: JSON.stringify(out) })); } catch { /* لا شيء */ }
  }

  function applySpeedMain(sp) {
    const v = primaryVideo();
    if (v) {
      try { v.playbackRate = sp; v.defaultPlaybackRate = sp; } catch { /* لا شيء */ }
    }
    const yt = document.getElementById('movie_player');
    if (yt && typeof yt.setPlaybackRate === 'function') {
      try { yt.setPlaybackRate(sp); } catch { /* لا شيء */ }
    }
    for (const pl of captured.plyr) {
      try { if (pl && (!v || pl.media === v)) pl.speed = sp; } catch { /* لا شيء */ }
    }
    try {
      const mc = queryShadow('media-controller');
      if (mc && 'playbackRate' in mc) mc.playbackRate = sp;
    } catch { /* لا شيء */ }
    try {
      const vj = window.videojs;
      const ps = vj && (vj.getAllPlayers ? vj.getAllPlayers() : Object.values(vj.getPlayers ? vj.getPlayers() : {}));
      for (const p of ps || []) {
        if (p && typeof p.playbackRate === 'function') p.playbackRate(sp);
      }
    } catch { /* لا شيء */ }
  }

  window.addEventListener('subex-pc-cmd', (e) => {
    let d; try { d = JSON.parse(e.detail); } catch { return; }
    if (d.cmd === 'speed') {
      const sp = Number(d.speed);
      if (Number.isFinite(sp) && sp > 0) applySpeedMain(sp);
      return;
    }
    if (d.cmd !== 'quality') return;
    if (d.q == null) {
      wanted = null;
      appliedKey = '';
      attempts = 0;
      setTimeout(report, 200);
      return;
    }
    const nw = legacy(d.q);
    const changed = nw !== wanted;
    wanted = nw;
    if (d.force || changed) { appliedKey = ''; attempts = 0; apply(true); } else apply(false);
    setTimeout(report, 700);
  });
  try { apply(false); report(); } catch { /* لا شيء */ }
  const pollIv = setInterval(() => {
    if (document.hidden || !queryVideos().length) return;
    try { apply(false); } catch { /* مشغّل يرمي: لا نكسر الدورة */ }
    try { report(); } catch { /* لا شيء */ }
  }, 2500);
  window.addEventListener('pagehide', () => clearInterval(pollIv));
})();
