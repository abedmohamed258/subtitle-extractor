/**
 * background/yt_batch.js — دفعة قائمة تشغيل YouTube (ترجمات فقط، بجلسة المستخدم داخل متصفحه).
 */
import { PLATFORM_MATCH_RE } from '../core/constants.js';
import { parseVtt, safeFileName } from '../core/format.js';
import {
  parsePlaylistId, playlistUrl, watchUrl, parsePlaylistHtml, extractPlayerResponse,
  pickCaptionTrack, isTimedtextUrl, buildPlaylistMarkdown, MAX_PLAYLIST_VIDEOS,
} from '../core/ytplaylist.js';
import { libPut } from '../core/library.js';
import { isIbnHost, arabicError, retryAsync, etaSeconds, isTransientError } from '../core/ibn.js';
import { fetchYtTranscriptPanel } from './yt_panel.js';
import { HTTPError, fetchText, downloadTextFile, startKeepAlive, stopKeepAlive } from './jobs.js';

/** يجلب ترجمة فيديو YouTube واحد بجلسة المتصفح: {title, cues, source, error}. */
export async function fetchYtCaptions(videoId) {
  const out = { title: '', cues: null, source: null, error: null };
  let skipFallback = false;
  try {
    const w = await fetchText(watchUrl(videoId));
    const pr = extractPlayerResponse(w.text);
    if (!pr) throw new Error('تعذر قراءة صفحة الفيديو');
    if (pr.videoDetails && pr.videoDetails.title) out.title = pr.videoDetails.title;
    const status = pr.playabilityStatus && pr.playabilityStatus.status;
    if (status && status !== 'OK') { skipFallback = true; throw new Error('غير متاح: ' + status); }
    const tracks = pr.captions && pr.captions.playerCaptionsTracklistRenderer && pr.captions.playerCaptionsTracklistRenderer.captionTracks;
    const t = pickCaptionTrack(tracks);
    if (!t) { out.error = 'لا توجد ترجمة'; return out; }
    if (!isTimedtextUrl(t.baseUrl)) { skipFallback = true; throw new Error('مسار ترجمة غير متوقع'); }
    const u = new URL(t.baseUrl);
    u.searchParams.set('fmt', 'vtt');
    const sub = await fetchText(u.toString(), { timeout: 15000 });
    const cues = parseVtt(sub.text);
    if (cues.length) { out.cues = cues; out.source = (t.kind === 'asr' ? 'تلقائي ' : '') + (t.languageCode || ''); }
    else out.error = 'ترجمة فارغة';
  } catch (e) {
    if (e instanceof HTTPError && e.status === 404) skipFallback = true;
    if (e instanceof TypeError) skipFallback = true;
    out.error = (e && e.message) || String(e);
  }
  // YouTube يعيد ملف الترجمة فارغًا لطلب مباشر: نقرأ لوحة النص كما يفعل المشاهد
  if (!out.cues && !skipFallback && out.error !== 'لا توجد ترجمة' && !/^غير متاح|^معرّف/.test(out.error || '')) {
    const pn = await fetchYtTranscriptPanel(videoId);
    if (pn.cues) { out.cues = pn.cues; out.source = pn.source; out.error = null; out.duration = pn.duration; if (!out.title) out.title = pn.title; }
    else if (!out.error) out.error = pn.error;
  }
  return out;
}

const cancelled = new Set();
const active = new Set();
export function cancelYtBatch(id) {
  if (id) {
    if (!active.has(id)) return false;
    cancelled.add(id);
    return true;
  }
  if (!active.size) return false;
  for (const a of active) cancelled.add(a);
  return true;
}

export async function runYtBatch(input, onUpdate, { politenessMs = 400, retryMs = 1500 } = {}) {
  const listId = parsePlaylistId(input);
  const id = 'ytb-' + Date.now().toString(36);
  const state = {
    id, kind: 'yt', phase: 'list', lessonsDone: 0, lessonsTotal: 0, current: null,
    results: [], counts: { withSubs: 0, withoutSubs: 0, failed: 0 }, files: [], startedAt: Date.now(), etaSec: null,
  };
  const push = () => onUpdate && onUpdate(JSON.parse(JSON.stringify(state)));
  if (!listId) {
    state.phase = 'error';
    let host = '';
    try { host = new URL(String(input)).hostname; } catch { /* لا شيء */ }
    state.error = PLATFORM_MATCH_RE.test(host) && !isIbnHost(host)
      ? 'الرابط لا يمثل قائمة تشغيل أو كورس دفعة جاهز. افتح الدرس نفسه داخل المنصة واضغط «استخراج الترجمة الآن».'
      : 'الرابط لا يحتوي على قائمة تشغيل YouTube (`list=…`).';
    push();
    return state;
  }
  try {
    active.add(id);
    startKeepAlive();
    push();
    const page = await fetchText(playlistUrl(listId));
    const pl = parsePlaylistHtml(page.text);
    if (!pl.videos.length) throw new Error('لم أجد فيديوهات في القائمة (قد تكون خاصة أو تحتاج تسجيل الدخول في YouTube)');
    state.title = pl.title;
    state.truncated = pl.truncated;
    state.lessonsTotal = pl.videos.length;
    state.phase = 'video';
    const entries = [];
    for (let i = 0; i < pl.videos.length; i++) {
      if (cancelled.has(id)) { state.phase = 'cancelled'; break; }
      const v = pl.videos[i];
      state.current = { lessonTitle: v.title || v.id, index: i + 1 };
      push();
      const entry = { title: v.title, url: watchUrl(v.id), cues: null, error: null };
      try {
        const yt = await retryAsync(() => fetchYtCaptions(v.id), { baseMs: retryMs, onRetry: () => { state.counts.retried = (state.counts.retried || 0) + 1; push(); }, shouldRetry: (r) => !r.cues && isTransientError(r.error) });
        if (yt.title) entry.title = yt.title;
        if (yt.duration) entry.duration = yt.duration;
        if (yt.cues) { entry.cues = yt.cues; entry.source = yt.source; state.counts.withSubs++; libPut({ title: entry.title, course: pl.title, url: entry.url, videoId: v.id, source: yt.source, duration: yt.duration, cues: yt.cues }).catch(() => {}); }
        else {
          entry.error = yt.error || 'لا توجد ترجمة';
          if (/^(لا توجد|ترجمة فارغة)/.test(entry.error)) state.counts.withoutSubs++; else state.counts.failed++;
        }
      } catch (e) {
        entry.error = arabicError(e);
        state.counts.failed++;
      }
      entries.push(entry);
      state.results.push({ lessonTitle: entry.title, cuesCount: entry.cues ? entry.cues.length : 0, source: entry.source || null, error: entry.error, hasCues: !!entry.cues });
      state.lessonsDone = i + 1; state.etaSec = etaSeconds(state.startedAt, state.lessonsDone, state.lessonsTotal);
      push();
      await new Promise((r) => setTimeout(r, politenessMs));
    }
    if (state.phase !== 'cancelled') {
      state.phase = 'export';
      push();
    }
    if (entries.some((e) => e.cues)) {
      const base = safeFileName(pl.title || listId, 'playlist') + ' — تفريغ كل الفيديوهات';
      await downloadTextFile(base + '.md', buildPlaylistMarkdown(pl.title, entries), 'text/markdown');
      state.files.push(base + '.md');
    }
    if (state.phase !== 'cancelled') state.phase = 'done';
  } catch (e) {
    state.phase = 'error';
    state.error = arabicError(e);
  } finally {
    cancelled.delete(id);
    active.delete(id);
    stopKeepAlive();
    push();
  }
  return state;
}
export { MAX_PLAYLIST_VIDEOS };
