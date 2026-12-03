/**
 * background/extraction_levels.js — مستويات خط أنابيب الاستخراج الخمسة.
 */

import { LIMITS } from '../core/constants.js';
import { parseM3u8 } from '../core/classify.js';
import { parseSubtitle, parseTimestampMap, applyTimestampMap, mergeCues, safeFileName } from '../core/format.js';
import { videoKey } from '../core/group.js';
import { fetchText } from './http_client.js';
import { fetchYtCaptions } from './yt_batch.js';

function filenameFromUrl(url, fallback = 'sub') {
  try {
    return safeFileName(decodeURIComponent(new URL(url).pathname.split('/').pop() || ''), fallback, 60);
  } catch {
    return fallback;
  }
}

function prioritizeCandidates(cands, chosen) {
  if (!chosen) return cands;
  const chosenKey = videoKey(chosen.url);
  return cands.slice().sort((a, b) => {
    const score = (c) => (c.id === chosen.id ? 0 : videoKey(c.url) === chosenKey ? 1 : 2);
    return score(a) - score(b);
  });
}

async function cuesFromSubtitlePlaylist(playlistUrl, allowedOrigins, cachedText = '') {
  const plText = cachedText || (await fetchText(playlistUrl, { timeout: 8000, retries: 0, allowedOrigins })).text;
  if (/^#EXT-X-MAP:/im.test(plText)) return [];
  const pl = parseM3u8(plText, playlistUrl);
  const segments = (pl.segments || []).slice(0, LIMITS.HLS_MAX_SEGMENTS);
  if (!segments.length) return parseSubtitle(plText, playlistUrl);
  // منع جلب مئات/آلاف مقاطع الفيديو الثنائية (.ts/.m4s/.mp4) باعتبارها ترجمة
  const isMediaSeg = (uri) => /\.(ts|m4s|mp4|m4a|aac|cmfv|cmfa|key|bin)(\?|#|$)/i.test(String(uri || ''));
  if (segments.slice(0, 3).some((s) => isMediaSeg(s.uri))) return [];

  const parseSegRes = (res, uri) => {
    if (/(^video\/|^audio\/|octet-stream)/i.test(res.ct || '')) return null;
    let cues = parseSubtitle(res.text, uri);
    const segMap = res.text.match(/X-TIMESTAMP-MAP=([^\s"']+)/i);
    const raw = (segMap && segMap[1]) || pl.timestampMapRaw;
    const off = parseTimestampMap(raw);
    if (off !== null) cues = applyTimestampMap(cues, off);
    return cues;
  };

  // فحص أول مقطع منفردًا أولًا: إذا لم يكن نص ترجمة نخرج فورًا بدل جلب مئات المقاطع
  const cueArrays = [];
  let failed = 0;
  try {
    const firstRes = await fetchText(segments[0].uri, { timeout: 6000, retries: 0, allowedOrigins });
    const firstCues = parseSegRes(firstRes, segments[0].uri);
    if (firstCues === null || (!firstCues.length && segments.length > 3)) return [];
    if (firstCues.length) cueArrays.push(firstCues);
  } catch {
    if (segments.length > 3) return [];
    failed++;
  }

  const queue = segments.slice(1);
  const workers = Array.from({ length: Math.min(LIMITS.HLS_CONCURRENCY, queue.length) }, async () => {
    while (queue.length) {
      const seg = queue.shift();
      if (!seg) break;
      try {
        const res = await fetchText(seg.uri, { timeout: 10000, retries: 0, allowedOrigins });
        const cues = parseSegRes(res, seg.uri);
        if (cues && cues.length) cueArrays.push(cues);
      } catch {
        failed++;
      }
    }
  });
  await Promise.all(workers);
  const cues = mergeCues(cueArrays);
  if (failed > 0 && cues.length) cues.failedSegments = failed;
  return cues;
}

async function runDomTracks(ctx, allowedOrigins) {
  const tracks = [];
  const errors = [];
  const raw = ctx.store.getCandidates(ctx.tabId).filter((c) => c.source === 'track');
  for (const c of prioritizeCandidates(raw, ctx.candidate)) {
    try {
      const res = await fetchText(c.url, { timeout: 7000, retries: 0, allowedOrigins });
      const cues = parseSubtitle(res.text, c.url);
      if (cues.length) tracks.push({ lang: c.meta?.lang || '', label: c.meta?.label || 'ترجمة مضمّنة', cues });
    } catch (e) {
      errors.push(String(e?.message || e));
    }
  }
  return tracks.length ? { cues: tracks[0].cues, tracks, meta: { count: tracks.length, errors: errors.length } } : null;
}

async function runSniffedSubs(ctx, allowedOrigins) {
  const tracks = [];
  const errors = [];
  const raw = ctx.store.getCandidates(ctx.tabId).filter((c) => c.kind === 'subtitle' || c.kind === 'json');
  for (const c of prioritizeCandidates(raw, ctx.candidate).slice(0, 8)) {
    try {
      const text = ctx.store.getBody(ctx.tabId, c.id) || (await fetchText(c.url, { timeout: 7000, retries: 0, allowedOrigins })).text;
      const cues = parseSubtitle(text, c.url);
      if (cues.length) {
        const label = c.meta?.label || 'ترجمة الدرس (' + filenameFromUrl(c.url, 'sub') + ')';
        tracks.push({ lang: c.meta?.lang || '', label, cues });
      }
    } catch (e) {
      errors.push(String(e?.message || e));
    }
  }
  return tracks.length ? { cues: tracks[0].cues, tracks, meta: { count: tracks.length, errors: errors.length } } : null;
}

async function runHlsSubs(ctx, allowedOrigins) {
  const hlsCands = ctx.store.getCandidates(ctx.tabId).filter((c) => c.kind === 'hls');
  const targets = prioritizeCandidates(hlsCands, ctx.candidate && ctx.candidate.kind === 'hls' ? ctx.candidate : null);
  for (const cand of targets.slice(0, 3)) {
    try {
      const masterText = ctx.store.getBody(ctx.tabId, cand.id) || (await fetchText(cand.url, { allowedOrigins })).text;
      const manifest = parseM3u8(masterText, cand.url);
      if (manifest.drm === 'drm') continue;
      if (manifest.type === 'master') {
        if (!manifest.subtitleTracks.length) continue;
        const tracks = [];
        for (const st of manifest.subtitleTracks.slice(0, 6)) {
          if (!st.uri) continue;
          try {
            const cues = await cuesFromSubtitlePlaylist(st.uri, allowedOrigins);
            if (cues.length) tracks.push({ lang: st.lang || '', label: st.name || 'HLS ' + (st.lang || ''), cues });
          } catch { /* مسار ترجمة فاشل */ }
        }
        if (tracks.length) return { cues: tracks[0].cues, tracks, meta: { count: tracks.length } };
        continue;
      }
      const direct = await cuesFromSubtitlePlaylist(cand.url, allowedOrigins, masterText);
      if (direct.length) return { cues: direct, tracks: [{ lang: '', label: 'HLS', cues: direct }], meta: {} };
    } catch { /* نجرب manifest التالي */ }
  }
  return null;
}

async function runPlatformApi(ctx, allowedOrigins) {
  const hints = (ctx.profile && ctx.profile.apiHints) || [];
  if (!hints.length) {
    return { cues: [], meta: { note: 'لا توجد نقاط نهاية مؤكدة لهذه المنصة بعد — استخدم وضع التشخيص لرسم خريطة الشبكة ثم راجع docs/ADAPTER_GUIDE.md' } };
  }
  for (const h of hints.slice(0, 5)) {
    try {
      const url = typeof h === 'string' ? h : h.url;
      const res = await fetchText(url, { allowedOrigins });
      const cues = parseSubtitle(res.text, url);
      if (cues.length) return { cues, tracks: [{ lang: '', label: 'API المنصة', cues }], meta: {} };
    } catch { /* نجرب التالي */ }
  }
  return null;
}

async function runYtWatch(ctx) {
  const exp = ctx.explicitCandidate;
  let vid = null;
  if (exp) {
    const vk = videoKey(exp.url);
    if (!vk.startsWith('yt:')) return null;
    vid = vk.slice(3);
  } else {
    for (const c of ctx.store.getCandidates(ctx.tabId)) {
      const vk = videoKey(c.url);
      if (vk.startsWith('yt:')) { vid = vk.slice(3); break; }
    }
  }
  if (!vid || !/^[\w-]{11}$/.test(vid)) return null;
  const yt = await fetchYtCaptions(vid);
  if (!yt || !yt.cues || !yt.cues.length) return null;
  return { cues: yt.cues, tracks: [{ lang: '', label: yt.source || 'YouTube', cues: yt.cues }], meta: { count: 1 } };
}

export function buildLevels(ctx) {
  const allowedOrigins = [];
  try {
    const tabUrl = ctx.store.getContext(ctx.tabId)?.url;
    if (tabUrl) allowedOrigins.push(new URL(tabUrl).origin);
  } catch { /* تجاهل */ }

  const levelMap = {
    'dom-tracks': { id: 'dom-tracks', label: 'الترجمة المدمجة في المشغّل', run: () => runDomTracks(ctx, allowedOrigins) },
    'sniffed-subs': { id: 'sniffed-subs', label: 'ملفات الترجمة المتاحة للدرس', run: () => runSniffedSubs(ctx, allowedOrigins) },
    'hls-subs': { id: 'hls-subs', label: 'ترجمة البث المتعدد (HLS)', run: () => runHlsSubs(ctx, allowedOrigins) },
    'platform-api': { id: 'platform-api', label: 'نقاط نهاية المنصة', run: (c) => runPlatformApi(c, allowedOrigins) },
    'yt-watch': { id: 'yt-watch', label: 'جلب ترجمة فيديو YouTube المضمّن', run: () => runYtWatch(ctx) },
  };

  let order = ['dom-tracks', 'sniffed-subs', 'hls-subs', 'platform-api', 'yt-watch'];
  const exp = ctx.explicitCandidate;
  if (exp) {
    if ((exp.kind === 'subtitle' || exp.kind === 'json') && exp.source !== 'track') {
      order = ['sniffed-subs', 'dom-tracks', 'hls-subs', 'platform-api', 'yt-watch'];
    } else if (exp.kind === 'hls') {
      order = ['hls-subs', 'dom-tracks', 'sniffed-subs', 'platform-api', 'yt-watch'];
    } else if (exp.source === 'embed' && videoKey(exp.url).startsWith('yt:')) {
      order = ['sniffed-subs', 'dom-tracks', 'yt-watch', 'hls-subs', 'platform-api'];
    }
  }
  return order.map((id) => levelMap[id]);
}
