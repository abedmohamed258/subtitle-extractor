/**
 * background/yt_batch.js — دفعة قائمة تشغيل YouTube (ترجمات فقط، بجلسة المستخدم داخل متصفحه).
 */
import { parseVtt } from '../core/format.js';
import {
  parsePlaylistId, playlistUrl, watchUrl, parsePlaylistHtml, extractPlayerResponse,
  pickCaptionTrack, isTimedtextUrl, buildPlaylistMarkdown, MAX_PLAYLIST_VIDEOS,
} from '../core/ytplaylist.js';
import { safeFileName } from '../core/learndash.js';
import { fetchText, downloadTextFile, startKeepAlive, stopKeepAlive } from './jobs.js';

/** يجلب ترجمة فيديو YouTube واحد بجلسة المتصفح: {title, cues, source, error}. */
export async function fetchYtCaptions(videoId) {
  const out = { title: '', cues: null, source: null, error: null };
  try {
    const w = await fetchText(watchUrl(videoId));
    const pr = extractPlayerResponse(w.text);
    if (!pr) throw new Error('تعذر قراءة صفحة الفيديو');
    if (pr.videoDetails && pr.videoDetails.title) out.title = pr.videoDetails.title;
    const status = pr.playabilityStatus && pr.playabilityStatus.status;
    if (status && status !== 'OK') throw new Error('غير متاح: ' + status);
    const tracks = pr.captions && pr.captions.playerCaptionsTracklistRenderer && pr.captions.playerCaptionsTracklistRenderer.captionTracks;
    const t = pickCaptionTrack(tracks);
    if (!t) { out.error = 'لا توجد ترجمة'; return out; }
    if (!isTimedtextUrl(t.baseUrl)) throw new Error('مسار ترجمة غير متوقع');
    const u = new URL(t.baseUrl);
    u.searchParams.set('fmt', 'vtt');
    const sub = await fetchText(u.toString(), { timeout: 15000 });
    const cues = parseVtt(sub.text);
    if (cues.length) { out.cues = cues; out.source = (t.kind === 'asr' ? 'تلقائي ' : '') + (t.languageCode || ''); }
    else out.error = 'ترجمة فارغة';
  } catch (e) {
    out.error = (e && e.message) || String(e);
  }
  return out;
}

const cancelled = new Set();
export function cancelYtBatch(id) {
  if (!id) return false;
  cancelled.add(id);
  return true;
}

export async function runYtBatch(input, onUpdate, { politenessMs = 400 } = {}) {
  const listId = parsePlaylistId(input);
  const id = 'ytb-' + Date.now().toString(36);
  const state = {
    id, kind: 'yt', phase: 'list', lessonsDone: 0, lessonsTotal: 0, current: null,
    results: [], counts: { withSubs: 0, withoutSubs: 0, failed: 0 }, files: [],
  };
  const push = () => onUpdate && onUpdate(JSON.parse(JSON.stringify(state)));
  if (!listId) {
    state.phase = 'error';
    state.error = 'الرابط لا يحتوي قائمة تشغيل (list=…)';
    push();
    return state;
  }
  try {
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
        const w = await fetchText(entry.url);
        const pr = extractPlayerResponse(w.text);
        if (!pr) throw new Error('تعذر قراءة صفحة الفيديو');
        const status = pr.playabilityStatus && pr.playabilityStatus.status;
        if (pr.videoDetails && pr.videoDetails.title) entry.title = pr.videoDetails.title;
        if (status && status !== 'OK') throw new Error('غير متاح: ' + status);
        const tracks = pr.captions && pr.captions.playerCaptionsTracklistRenderer && pr.captions.playerCaptionsTracklistRenderer.captionTracks;
        const t = pickCaptionTrack(tracks);
        if (!t) { entry.error = 'لا توجد ترجمة'; state.counts.withoutSubs++; }
        else if (!isTimedtextUrl(t.baseUrl)) throw new Error('مسار ترجمة غير متوقع');
        else {
          const u = new URL(t.baseUrl);
          u.searchParams.set('fmt', 'vtt');
          const sub = await fetchText(u.toString(), { timeout: 15000 });
          const cues = parseVtt(sub.text);
          if (cues.length) { entry.cues = cues; entry.source = (t.kind === 'asr' ? 'تلقائي ' : '') + (t.languageCode || ''); state.counts.withSubs++; }
          else { entry.error = 'ترجمة فارغة'; state.counts.withoutSubs++; }
        }
      } catch (e) {
        entry.error = (e && e.message) || String(e);
        state.counts.failed++;
      }
      entries.push(entry);
      state.results.push({ lessonTitle: entry.title, cuesCount: entry.cues ? entry.cues.length : 0, source: entry.source || null, error: entry.error, hasCues: !!entry.cues });
      state.lessonsDone = i + 1;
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
    state.error = (e && e.message) || String(e);
  } finally {
    cancelled.delete(id);
    stopKeepAlive();
    push();
  }
  return state;
}
export { MAX_PLAYLIST_VIDEOS };
