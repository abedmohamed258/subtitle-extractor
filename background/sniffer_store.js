/**
 * background/sniffer_store.js — مخزن حالة الالتقاط لكل تبويب (في الذاكرة فقط).
 *
 * يدمج ثلاثة مصادر:
 *  1) أحداث عالم MAIN (fetch/XHR + أجسام manifests/ترجمات محدودة).
 *  2) تقارير DOM (فيديو/مسارات ترجمة/إطارات).
 *  3) مؤشرات EME (Widevine...) لتوسيم المحتوى المحمي.
 *
 * الأجسام النصية تُخزَّن في خزان منفصل بحد أقصى 4MB لكل تبويب (إخلاء الأقدم)
 * حتى لا تنفجر ذاكرة الخدمة، ولا تُرسَل الأجسام إلى الواجهات — علم hasBody فقط.
 */

import { LIMITS } from '../core/constants.js';
import { urlKind, isSensitiveUrl, isNoiseUrl, drmVendorOf, jsonLooksLikeCaptions } from '../core/classify.js';
import { isPrivateHost } from '../core/settings.js';

const MAX_BODY_BYTES_PER_TAB = 4 * 1024 * 1024;

const tabs = new Map();
const persistTimers = new Map();
const hydrating = new Map();
const EMBED_HOST_RE = /(youtube|youtu\.be|vimeo|bunny|mediadelivery|vdocipher|wistia|dailymotion|loom|jwplayer|cloudflarestream|mux)/i;

function hasSessionStorage() {
  return typeof chrome !== 'undefined' && chrome.storage && chrome.storage.session;
}

function schedulePersist(tabId) {
  if (!hasSessionStorage() || typeof tabId !== 'number') return;
  if (persistTimers.has(tabId)) return;
  const timer = setTimeout(() => {
    persistTimers.delete(tabId);
    const t = tabs.get(tabId);
    if (!t) return;
    try {
      const snap = {
        context: t.context,
        net: [...t.net.values()].slice(-40).map((e) => ({ ...e, hasBody: false })),
        domVideos: (t.domVideos || []).slice(0, 12),
        domIframes: (t.domIframes || []).slice(0, 20),
        domYtIds: (t.domYtIds || []).slice(0, 10),
        domYtLinks: (t.domYtLinks || []).slice(0, 15),
        eme: (t.eme || []).slice(0, 6),
      };
      chrome.storage.session.set({ ['store:' + tabId]: snap }, () => void chrome.runtime?.lastError);
    } catch { /* اختياري */ }
  }, 600);
  persistTimers.set(tabId, timer);
}

export async function hydrateTab(tabId) {
  if (tabs.has(tabId) || !hasSessionStorage()) return;
  if (hydrating.has(tabId)) return hydrating.get(tabId);
  const p = (async () => {
    try {
      const key = 'store:' + tabId;
      const res = await chrome.storage.session.get(key);
      const snap = res && res[key];
      if (!snap || tabs.has(tabId)) return;
      const t = touch(tabId);
      t.context = snap.context || null;
      t.domVideos = Array.isArray(snap.domVideos) ? snap.domVideos : [];
      t.domIframes = Array.isArray(snap.domIframes) ? snap.domIframes : [];
      t.domYtIds = Array.isArray(snap.domYtIds) ? snap.domYtIds : [];
      t.domYtLinks = Array.isArray(snap.domYtLinks) ? snap.domYtLinks : [];
      t.eme = Array.isArray(snap.eme) ? snap.eme : [];
      for (const e of snap.net || []) {
        if (e && e.id && e.url) t.net.set(e.id, e);
      }
    } catch { /* اختياري */ } finally {
      hydrating.delete(tabId);
    }
  })();
  hydrating.set(tabId, p);
  return p;
}

function touch(tabId) {
  let t = tabs.get(tabId);
  if (!t) {
    t = { context: null, net: new Map(), bodies: new Map(), bodyBytes: 0, dom: null, domVideos: [], domIframes: [], domYtIds: [], domYtLinks: [], eme: [], lastPush: 0 };
    tabs.set(tabId, t);
  }
  return t;
}

function hash32(s) {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

export function setContext(tabId, ctx) {
  const t = touch(tabId);
  if (t.context && ctx && t.context.url !== ctx.url) {
    // تنقّل فعلي: نبدأ صفحة جديدة نظيفة.
    t.net.clear();
    t.bodies.clear();
    t.bodyBytes = 0;
    t.dom = null;
    t.domVideos = [];
    t.domIframes = [];
    t.domYtIds = [];
    t.domYtLinks = [];
    t.eme = [];
  }
  t.context = ctx || null;
  schedulePersist(tabId);
}

export function getContext(tabId) {
  return tabs.get(tabId)?.context || null;
}

function putBody(t, id, body) {
  if (typeof body !== 'string' || !body || body.length > LIMITS.MAX_SHIM_BODY_BYTES) return false;
  const size = body.length;
  if (t.bodies.has(id)) {
    t.bodyBytes -= t.bodies.get(id).length;
    t.bodies.delete(id); // احذف فورًا لمنع الطرح المزدوج عند الإخلاء
  }
  while (t.bodyBytes + size > MAX_BODY_BYTES_PER_TAB && t.bodies.size > 0) {
    const oldest = t.bodies.keys().next().value;
    t.bodyBytes -= t.bodies.get(oldest).length;
    t.bodies.delete(oldest);
    const evicted = t.net.get(oldest);
    if (evicted) evicted.hasBody = false;
  }
  if (t.bodyBytes + size > MAX_BODY_BYTES_PER_TAB) return false;
  t.bodies.set(id, body);
  t.bodyBytes += size;
  return true;
}

export function getBody(tabId, id) {
  return tabs.get(tabId)?.bodies.get(id) || null;
}

export function addNet(tabId, entries) {
  const t = touch(tabId);
  let changed = false;
  const base = t.context && t.context.url ? t.context.url : undefined;
  for (const e of entries || []) {
    if (!e || typeof e.url !== 'string' || !e.url) continue;
    if (e.kind === 'yt-hint') {
      const m = /(?:v=|\/embed\/|youtu\.be\/)([\w-]{11})/.exec(e.url);
      if (m) {
        t.domYtIds = t.domYtIds || [];
        if (!t.domYtIds.includes(m[1]) && t.domYtIds.length < 10) {
          t.domYtIds.push(m[1]);
          changed = true;
        }
      }
      continue;
    }
    // الروابط النسبية (performance/resources) تُحوّل لروابط مطلقة: وإلا لا يمكن جلبها ولا تصفيتها
    let url = e.url;
    try {
      const parsed = new URL(e.url, base);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') continue;
      if (isPrivateHost(parsed.hostname) && (!base || parsed.origin !== new URL(base).origin)) continue;
      url = parsed.href;
    } catch {
      continue;
    }
    const kind = urlKind(url, e.ct);
    if (kind === 'sensitive' || kind === 'other' || isNoiseUrl(url, kind, base)) continue;
    // JSON لا يُعرض كمرشّح إلا إذا كان قد يحمل ترجمة (وإلا فهو إعدادات/واجهة)
    if (kind === 'json' && !jsonLooksLikeCaptions(url, e.body)) continue;
    const id = hash32(kind + '|' + url);
    const exists = t.net.get(id);
    if (!exists) {
      const entry = { id, url, kind, ct: e.ct || '', status: e.status || 0, source: e.kind === 'resource' ? 'resource' : 'net', ts: Date.now(), size: e.size || 0, hasBody: false };
      if (typeof e.title === 'string' && e.title) entry.title = e.title.slice(0, 120);
      t.net.set(id, entry);
      if (typeof e.body === 'string' && e.body) {
        entry.hasBody = putBody(t, id, e.body); // علم الجسم يتبع نجاح التخزين فعليًا
      }
      changed = true;
    } else if (typeof e.body === 'string' && e.body) {
      const prevLen = (t.bodies.get(id) || '').length;
      const shouldUpdateTrack = exists.url.includes('/__textTrack/') && e.body.length !== prevLen;
      if (!exists.hasBody || shouldUpdateTrack) {
        exists.hasBody = putBody(t, id, e.body);
        if (exists.hasBody) changed = true;
      }
    }
  }
  // إخلاء قديم عند تجاوز الحد
  if (t.net.size > LIMITS.MAX_NET_ENTRIES_PER_TAB) {
    const excess = t.net.size - LIMITS.MAX_NET_ENTRIES_PER_TAB;
    let i = 0;
    for (const key of t.net.keys()) {
      if (i >= excess) break;
      const e = t.net.get(key);
      if (e.hasBody) {
        t.bodyBytes -= (t.bodies.get(key) || '').length;
        t.bodies.delete(key);
      }
      t.net.delete(key);
      i++;
    }
  }
  if (changed) schedulePersist(tabId);
  return changed;
}

/**
 * تقارير DOM واعية بالإطارات (إصلاح محكمة المنطق #1):
 * تقرير الإطار الأعلى يستبدل، وتقارير الإطارات الفرعية (مشغّلات داخل iframes)
 * تُدمج في قائمة موحدة مع إزالة التكرار بالرابط.
 */
export function setDom(tabId, report) {
  const t = touch(tabId);
  if (!report) return false;
  let changed = false;
  if (report.isTop !== false) {
    if (!t.dom || t.dom.url !== report.url || t.dom.title !== report.title) changed = true;
    t.dom = report;
  }
  t.domVideos = t.domVideos || [];
  const frameUrl = report.url || '';
  for (const v of report.videos || []) {
    const src = v.src || '';
    const vTracks = Array.isArray(v.tracks) ? v.tracks : [];
    if (!src && !vTracks.length && !(v.width >= 240)) continue;
    const existing = t.domVideos.find((x) => (x.src || '') === src && (x.frameUrl || '') === frameUrl);
    if (!existing) {
      t.domVideos.push({ ...v, src, tracks: vTracks.slice(), frameUrl });
      changed = true;
    } else {
      if (v.duration && !existing.duration) { existing.duration = v.duration; changed = true; }
      if (v.width && !existing.width) { existing.width = v.width; existing.height = v.height; changed = true; }
      existing.tracks = existing.tracks || [];
      for (const tr of vTracks) {
        if (!tr || !tr.src) continue;
        const prev = existing.tracks.find((pt) => pt.src === tr.src);
        if (!prev) { existing.tracks.push({ ...tr }); changed = true; }
        else {
          if (tr.lang && !prev.lang) { prev.lang = tr.lang; changed = true; }
          if (tr.label && !prev.label) { prev.label = tr.label; changed = true; }
        }
      }
    }
  }
  t.domIframes = t.domIframes || [];
  for (const rawSrc of report.iframes || []) {
    if (!rawSrc) continue;
    let absSrc = rawSrc;
    try { absSrc = new URL(rawSrc, frameUrl || t.context?.url).href; } catch { continue; }
    if (isSensitiveUrl(absSrc)) continue;
    if (!t.domIframes.includes(absSrc) && t.domIframes.length < 30) { t.domIframes.push(absSrc); changed = true; }
  }
  t.domYtIds = t.domYtIds || [];
  for (const vid of report.ytIds || []) {
    if (/^[\w-]{11}$/.test(vid) && !t.domYtIds.includes(vid) && t.domYtIds.length < 10) { t.domYtIds.push(vid); changed = true; }
  }
  t.domYtLinks = t.domYtLinks || [];
  for (const link of report.ytLinks || []) {
    const vid = link && link.id;
    if (/^[\w-]{11}$/.test(vid) && !t.domYtLinks.some((x) => x.id === vid) && t.domYtLinks.length < 15) {
      t.domYtLinks.push({ id: vid, title: String((link && link.title) || '').slice(0, 80) });
      changed = true;
    }
  }
  if (changed) schedulePersist(tabId);
  return changed;
}

export function setEme(tabId, ks) {
  const t = touch(tabId);
  if (typeof ks === 'string' && ks && !t.eme.includes(ks)) {
    t.eme.push(ks);
    schedulePersist(tabId);
    return true;
  }
  return false;
}

export function getEme(tabId) {
  return (tabs.get(tabId)?.eme || []).slice();
}

export function hasRealPlayer(tabId) {
  const t = tabs.get(tabId);
  if (!t) return false;
  if (t.eme.length > 0 || (t.domYtIds || []).length > 0 || (t.domYtLinks || []).length > 0) return true;
  if ((t.domIframes || []).some((u) => EMBED_HOST_RE.test(u))) return true;
  for (const e of t.net.values()) {
    if (e.kind === 'hls' || e.kind === 'dash' || e.kind === 'subtitle' || e.kind === 'json') return true;
  }
  for (const v of t.domVideos || []) {
    if (Array.isArray(v.tracks) && v.tracks.length > 0) return true;
    if ((v.duration && v.duration >= 15) || (v.width && v.width >= 200)) return true;
    if (v.src && (v.src.startsWith('blob:') || /\.(m3u8|mpd)(?:[?#]|$)/i.test(v.src))) return true;
  }
  return false;
}

export function pruneTab(tabId) {
  tabs.delete(tabId);
  if (persistTimers.has(tabId)) {
    clearTimeout(persistTimers.get(tabId));
    persistTimers.delete(tabId);
  }
  if (hasSessionStorage()) {
    try { chrome.storage.session.remove('store:' + tabId, () => void chrome.runtime?.lastError); } catch { /* اختياري */ }
  }
}

const KIND_RANK = { subtitle: 0, json: 1, hls: 2, dash: 3, media: 4 };

/** قائمة المرشّحين المصنّفة والم rankة — بلا أجسام (للعرض في الواجهة). */
export function getCandidates(tabId) {
  const t = tabs.get(tabId);
  if (!t) return [];
  const out = [];
  const seen = new Set();

  for (const e of t.net.values()) {
    if (seen.has(e.id)) continue;
    seen.add(e.id);
    out.push({ id: e.id, url: e.url, kind: e.kind, ct: e.ct, status: e.status, source: e.source, ts: e.ts, hasBody: e.hasBody, size: e.size, title: e.title });
  }

  const base = t.context && t.context.url ? t.context.url : undefined;
  const abs = (u) => {
    try {
      return new URL(u, base).href;
    } catch {
      return u;
    }
  };

  // فيديوهات DOM من كل الإطارات (مدمجة في setDom)
  for (const v of t.domVideos || []) {
    if (!v.src) continue;
    const src = abs(v.src);
    const kind = urlKind(src);
    if (kind === 'sensitive' || kind === 'other' || isNoiseUrl(src, kind, base)) continue;
    if (kind === 'json') continue; // JSON ليس فيديو ولا ترجمة هنا
    const id = hash32('dom|' + kind + '|' + src);
    if (seen.has(id)) continue;
    seen.add(id);
    out.push({ id, url: src, kind, ct: '', status: 0, source: 'dom', ts: t.context ? t.context.ts || Date.now() : Date.now(), hasBody: false, meta: { duration: v.duration, width: v.width, height: v.height, frameUrl: v.frameUrl || '' } });
  }
  // مسارات <track> من كل الإطارات
  for (const v of t.domVideos || []) {
    for (const tr of v.tracks || []) {
      if (!tr.src) continue;
      const trKind = (tr.kind || '').toLowerCase();
      if (trKind && trKind !== 'subtitles' && trKind !== 'captions') continue;
      const src = abs(tr.src);
      const kind = urlKind(src);
      if (kind === 'sensitive') continue;
      if (isNoiseUrl(src, kind === 'other' || kind === 'json' ? 'subtitle' : kind, base)) continue;
      const id = hash32('track|' + src);
      if (seen.has(id)) continue;
      seen.add(id);
      out.push({
        id,
        url: src,
        kind: kind === 'other' || kind === 'json' ? 'subtitle' : kind,
        ct: '',
        status: 0,
        source: 'track',
        ts: Date.now(),
        hasBody: false,
        meta: { lang: tr.lang, label: tr.label, trackKind: tr.kind, frameUrl: v.frameUrl || '' },
      });
    }
  }

  // مشغّلات DRM المضمنة داخل iframes (مثل VdoCipher) وروابط/إطارات YouTube قبل التشغيل
  for (const fSrc of t.domIframes || []) {
    const vendor = drmVendorOf(fSrc);
    if (!vendor) continue;
    const id = hash32('iframe|' + fSrc);
    if (seen.has(id)) continue;
    seen.add(id);
    out.push({ id, url: fSrc, kind: 'dash', ct: '', status: 0, source: 'iframe', ts: t.context ? t.context.ts || Date.now() : Date.now(), hasBody: false, drmVendor: vendor, drmSuspected: true });
  }
  for (const vid of t.domYtIds || []) {
    const url = 'https://www.youtube.com/watch?v=' + vid;
    const id = hash32('embed|' + vid);
    if (seen.has(id)) continue;
    seen.add(id);
    out.push({ id, url, kind: 'media', ct: '', status: 0, source: 'embed', ts: t.context ? t.context.ts || Date.now() : Date.now(), hasBody: false, meta: { ytId: vid } });
  }
  for (const link of t.domYtLinks || []) {
    const vid = link && link.id;
    if (!vid || (t.domYtIds || []).includes(vid)) continue;
    const url = 'https://www.youtube.com/watch?v=' + vid;
    const id = hash32('link|' + vid);
    if (seen.has(id)) continue;
    seen.add(id);
    out.push({ id, url, kind: 'media', ct: '', status: 0, source: 'page-link', title: link.title || '', ts: t.context ? t.context.ts || Date.now() : Date.now(), hasBody: false, meta: { ytId: vid } });
  }

  const eme = t.eme.length > 0;
  for (const c of out) {
    if (eme && (c.kind === 'media' || c.kind === 'hls' || c.kind === 'dash')) c.drmSuspected = true;
    const vendor = drmVendorOf(c.url);
    if (vendor) {
      c.drmVendor = vendor;
      c.drmSuspected = true;
    }
  }

  const domainOf = (u) => {
    try {
      return new URL(u).hostname;
    } catch {
      return '';
    }
  };
  const pageHost = domainOf(t.context?.url || '');

  out.sort((a, b) => {
    const ra = KIND_RANK[a.kind] ?? 9;
    const rb = KIND_RANK[b.kind] ?? 9;
    if (ra !== rb) return ra - rb;
    const ta = a.source === 'track' ? 0 : 1;
    const tb = b.source === 'track' ? 0 : 1;
    if (ta !== tb) return ta - tb;
    const sa = pageHost && domainOf(a.url) === pageHost ? 0 : 1;
    const sb = pageHost && domainOf(b.url) === pageHost ? 0 : 1;
    if (sa !== sb) return sa - sb;
    return b.ts - a.ts;
  });

  return out.slice(0, 40);
}

function redactUrl(raw) {
  try {
    const u = new URL(String(raw || ''));
    u.username = '';
    u.password = '';
    if (/\/api\/timedtext/i.test(u.pathname)) {
      const kept = new URLSearchParams();
      for (const k of ['v', 'lang', 'kind', 'fmt', 'tlang']) {
        if (u.searchParams.has(k)) kept.set(k, u.searchParams.get(k));
      }
      u.search = kept.toString() ? '?' + kept.toString() : '';
    } else if (u.search) {
      u.search = '';
    }
    return u.href;
  } catch {
    return String(raw || '').split('?')[0];
  }
}

/** تصدير تشخيصي كامل (لتطوير ملفات تعريف المنصات) — يستبعد الصفحات الحساسة ويُزيل مفاتيح الاستعلام. */
export function exportAll() {
  const tabsOut = [];
  for (const [tabId, t] of tabs) {
    if (t.context?.url && isSensitiveUrl(t.context.url)) continue;
    const context = t.context ? { ...t.context, url: redactUrl(t.context.url) } : null;
    const dom = t.dom
      ? {
          ...t.dom,
          url: t.dom.url ? redactUrl(t.dom.url) : '',
          iframes: (t.dom.iframes || []).filter((u) => !isSensitiveUrl(u)).map(redactUrl),
        }
      : null;
    tabsOut.push({
      tabId,
      context,
      eme: t.eme,
      dom,
      domVideos: (t.domVideos || []).map((v) => ({ ...v, src: redactUrl(v.src), frameUrl: v.frameUrl ? redactUrl(v.frameUrl) : '', tracks: (v.tracks || []).map((tr) => ({ ...tr, src: redactUrl(tr.src) })) })),
      net: [...t.net.values()].map((e) => ({ ...e, url: redactUrl(e.url), hasBody: t.bodies.has(e.id) })),
      bodyBytes: t.bodyBytes,
    });
  }
  return { generatedAt: new Date().toISOString(), tabs: tabsOut };
}
