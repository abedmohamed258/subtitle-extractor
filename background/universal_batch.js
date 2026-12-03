/**
 * background/universal_batch.js — ساحب الدفعات العام لأي منصة تعليمية أو كورس ويب.
 * يكتشف الدروس هيكليًا (بلا قيود نطاقات)، يستخرج الترجمات بجلسة المتصفح عبر الخلفية ثم الفحص الحي عند الحاجة،
 * ويصدّر ملف Markdown موحّدًا مع دعم الاستئناف والإلغاء الفوري.
 */

import { expandAndCollectCourseInPage } from '../core/course_harvest.js';
import { parseIbnCourseUrl, classifyIbnPlayer, arabicError, retryAsync, etaSeconds, isTransientError } from '../core/ibn.js';
import { parseSubtitle, safeFileName } from '../core/format.js';
import { libPut, libCuesForVideo } from '../core/library.js';
import { buildPlaylistMarkdown } from '../core/ytplaylist.js';
import { ensureContentInjected } from './tab_injector.js';
import { fetchYtCaptions } from './yt_batch.js';
import { fetchText } from './http_client.js';
import { waitForTabLoad } from './tab_wait.js';
import * as store from './sniffer_store.js';
import { runExtraction, downloadTextFile, startKeepAlive, stopKeepAlive } from './jobs.js';

const cancelled = new Set();
const active = new Set();

export function cancelUniversalBatch(id) {
  if (id) {
    if (!active.has(id)) return false;
    cancelled.add(id);
    return true;
  }
  if (!active.size) return false;
  for (const a of active) cancelled.add(a);
  return true;
}

async function withTab(url, fn) {
  const tab = await chrome.tabs.create({ url, active: false });
  try {
    await waitForTabLoad(tab.id, 20000);
    return await fn(tab.id);
  } finally {
    try { await chrome.tabs.remove(tab.id); } catch { /* أُغلق */ }
  }
}

async function runHarvestOnTab(tabId) {
  const [r] = await chrome.scripting.executeScript({ target: { tabId }, world: 'MAIN', func: expandAndCollectCourseInPage });
  return r?.result || null;
}

async function collectFromSourceOrNewTab(targetUrl, sourceTabId) {
  let targetOrigin = '';
  try { targetOrigin = new URL(targetUrl).origin; } catch { return null; }

  // 1) إذا كان التبويب الحالي على نفس الأصل، اجلب من جلسته الحية أولًا (مفيد في تطبيقات SPA المحمية)
  let best = null;
  let samePage = false;
  if (typeof sourceTabId === 'number') {
    try {
      const tab = await chrome.tabs.get(sourceTabId);
      const tabU = tab?.url ? new URL(tab.url) : null;
      const targetU = new URL(targetUrl);
      if (tabU && tabU.origin === targetOrigin) {
        samePage = tabU.pathname === targetU.pathname;
        best = await runHarvestOnTab(sourceTabId);
      }
    } catch { /* نتابع بفتح تبويب */ }
  }
  if (best && best.lessons?.length && (samePage || best.lessons.length >= 2)) return best;

  // 2) فتح رابط الكورس الموحّد في تبويب خلفي مع انتظار التوسيع والترطيب
  const second = await withTab(targetUrl, runHarvestOnTab).catch(() => null);
  if (second && second.lessons?.length > (best?.lessons?.length || 0)) return second;
  return best || second;
}

function extractInlineUrls(html, baseUrl) {
  const out = [];
  for (const m of html.matchAll(/(?:src|href)=["']([^"']+)["']/gi)) {
    try { out.push(new URL(m[1], baseUrl).href); } catch { /* تجاهل */ }
  }
  for (const m of html.matchAll(/https?:\/\/(?:iframe\.mediadelivery\.net|player\.vdocipher\.com|www\.youtube(?:-nocookie)?\.com|youtu\.be|player\.vimeo\.com)[^\s"'<>]+/gi)) {
    out.push(m[0]);
  }
  return out;
}

async function waitForSniffedCaptions(tabId, maxMs = 4500) {
  const start = Date.now();
  while (Date.now() - start < maxMs) {
    const cands = store.getCandidates(tabId);
    if (cands.some((c) => c.kind === 'subtitle' || c.kind === 'json' || c.source === 'track')) return 'subs';
    if (cands.some((c) => c.drmSuspected || c.drmVendor) || store.getEme(tabId).length) return 'drm';
    if (cands.some((c) => c.kind === 'hls')) return 'hls';
    await new Promise((r) => setTimeout(r, 450));
  }
  return store.getCandidates(tabId).length ? 'timeout' : 'empty';
}

async function fetchLessonSubtitles(lesson, courseOrigin, courseTitle, { batchId, retryMs, onRetry }) {
  const directPlayer = classifyIbnPlayer(lesson.url);
  if (directPlayer.kind === 'youtube') {
    const saved = await libCuesForVideo(directPlayer.videoId).catch(() => null);
    if (saved) return { cues: saved.cues, source: 'المكتبة (محفوظ سابقًا)', duration: saved.duration, resumed: true };
    const yt = await retryAsync(() => fetchYtCaptions(directPlayer.videoId), { onRetry, baseMs: retryMs, shouldRetry: (r) => !r.cues && isTransientError(r.error) });
    if (yt.cues?.length) {
      libPut({ title: lesson.title, course: courseTitle, url: lesson.url, videoId: directPlayer.videoId, source: yt.source, duration: yt.duration, cues: yt.cues }).catch(() => {});
      return { cues: yt.cues, source: yt.source, duration: yt.duration };
    }
    return { error: yt.error || 'لا توجد ترجمة منشورة لهذا الفيديو' };
  }

  // مسار 1: جلب HTML السريع (بدون فتح تبويب) لاستكشاف يوتيوب / مسارات VTT المباشرة / DRM
  let htmlHint = null;
  try {
    const res = await fetchText(lesson.url, { timeout: 8000, retries: 0, allowedOrigins: [courseOrigin] });
    const urls = extractInlineUrls(res.text, lesson.url);
    const ytHit = urls.map(classifyIbnPlayer).find((p) => p.kind === 'youtube');
    if (ytHit) {
      const saved = await libCuesForVideo(ytHit.videoId).catch(() => null);
      if (saved) return { cues: saved.cues, source: 'المكتبة (محفوظ سابقًا)', duration: saved.duration, resumed: true };
      const yt = await retryAsync(() => fetchYtCaptions(ytHit.videoId), { onRetry, baseMs: retryMs, shouldRetry: (r) => !r.cues && isTransientError(r.error) });
      if (yt.cues?.length) {
        libPut({ title: lesson.title, course: courseTitle, url: lesson.url, videoId: ytHit.videoId, source: yt.source, duration: yt.duration, cues: yt.cues }).catch(() => {});
        return { cues: yt.cues, source: yt.source, duration: yt.duration };
      }
      return { error: yt.error || 'لا توجد ترجمة منشورة' };
    }
    const drmHit = urls.map(classifyIbnPlayer).find((p) => p.kind === 'drm');
    if (drmHit) return { error: 'محتوى محمي DRM (' + (drmHit.vendor || 'DRM') + ')', drm: true };
    const subUrl = urls.find((u) => /\.(vtt|srt|ttml)(?:[?#]|$)/i.test(u));
    if (subUrl) {
      const sr = await fetchText(subUrl, { timeout: 7000, retries: 0, allowedOrigins: [courseOrigin] });
      const cues = parseSubtitle(sr.text, subUrl);
      if (cues.length) {
        libPut({ title: lesson.title, course: courseTitle, url: lesson.url, source: 'ترجمة مباشرة', cues }).catch(() => {});
        return { cues, source: 'ترجمة مباشرة' };
      }
    }
    htmlHint = urls.map(classifyIbnPlayer).find((p) => p.kind === 'bunny') ? 'bunny' : null;
  } catch { /* نستكمل بفتح التبويب لتطبيقات SPA/XHR */ }

  if (cancelled.has(batchId)) return { error: 'أُوقف' };

  // مسار 2: فتح الدرس في تبويب خلفي لالتقاط XHR / JSON / WebVTT / HLS / TextTracks عبر المنظومة الكاملة
  return withTab(lesson.url, async (tabId) => {
    await ensureContentInjected(tabId).catch(() => {});
    const kind = await waitForSniffedCaptions(tabId, 4500);
    if (kind === 'drm') return { error: 'محتوى محمي DRM — غير قابل للاستخراج', drm: true };
    const job = await runExtraction(tabId);
    const cues = job?.tracks?.[0]?.cues;
    if (job?.status === 'done' && Array.isArray(cues) && cues.length) {
      libPut({ title: lesson.title, course: courseTitle, url: lesson.url, source: job.source || 'تلقائي', cues }).catch(() => {});
      return { cues, source: job.source || 'تلقائي' };
    }
    if (job?.handoff?.drmBlocked) return { error: 'محتوى محمي DRM — غير قابل للاستخراج', drm: true };
    return { error: htmlHint === 'bunny' ? 'مشغّل Bunny بلا ترجمة منشورة (استخدم Colab للتفريغ)' : 'لا توجد ترجمة منشورة لهذا الدرس' };
  });
}

export async function runUniversalBatch(inputUrl, onUpdate, opts = {}) {
  const id = 'uni-' + Date.now().toString(36);
  const state = {
    id, kind: 'universal', phase: 'list', lessonsDone: 0, lessonsTotal: 0,
    current: null, results: [], counts: { withSubs: 0, withoutSubs: 0, drm: 0, failed: 0 }, files: [],
    startedAt: Date.now(), etaSec: null,
  };
  const push = () => onUpdate && onUpdate(JSON.parse(JSON.stringify(state)));
  const politenessMs = opts.politenessMs ?? 300;
  const retryMs = opts.retryMs ?? 1000;

  let targetUrl = String(inputUrl || '').trim();
  const ibnCourse = parseIbnCourseUrl(targetUrl);
  if (ibnCourse) targetUrl = ibnCourse.url;

  try {
    let parsed;
    try { parsed = new URL(targetUrl); } catch { parsed = null; }
    if (!parsed || (parsed.protocol !== 'https:' && parsed.protocol !== 'http:')) {
      throw new Error('أدخل رابط صفحة كورس صالحًا يبدأ بـ https://');
    }

    active.add(id);
    startKeepAlive();
    push();

    const found = await collectFromSourceOrNewTab(targetUrl, opts.sourceTabId);
    const lessons = (found?.lessons || []).filter((l) => {
      try {
        const u = new URL(l.url);
        return u.protocol === 'https:' || u.protocol === 'http:';
      } catch { return false; }
    }).slice(0, 100);

    if (!lessons.length) {
      if (found?.buttonOnlyCount > 0) {
        throw new Error(`هذا الموقع يستخدم أزرارًا برمجية (${found.buttonOnlyCount} عنصر) بلا روابط صفحات للدروس — افتح كل درس وشغّل «استخراج الترجمة الآن» أو استخدم زر Colab الجاهز.`);
      }
      throw new Error('لم تُعثر على روابط دروس في هذه الصفحة — افتح صفحة محتوى الكورس الرئيسية وتأكد من ظهور الدروس ثم أعد المحاولة.');
    }

    const courseOrigin = parsed.origin;
    state.title = found.title || parsed.hostname;
    state.lessonsTotal = lessons.length;
    state.phase = 'video';
    const entries = [];

    for (let i = 0; i < lessons.length; i++) {
      if (cancelled.has(id)) { state.phase = 'cancelled'; break; }
      const lesson = lessons[i];
      state.current = { lessonTitle: lesson.title, index: i + 1 };
      push();
      const entry = { title: lesson.title, url: lesson.url, cues: null, error: null };
      try {
        const onRetry = () => { state.counts.retried = (state.counts.retried || 0) + 1; push(); };
        const res = await fetchLessonSubtitles(lesson, courseOrigin, state.title, { batchId: id, retryMs, onRetry });
        if (res.cues?.length) {
          entry.cues = res.cues;
          entry.source = res.source;
          if (res.duration) entry.duration = res.duration;
          state.counts.withSubs++;
          if (res.resumed) state.counts.resumed = (state.counts.resumed || 0) + 1;
        } else if (res.drm) {
          entry.error = res.error;
          state.counts.drm++;
          state.counts.withoutSubs++;
        } else {
          entry.error = res.error || 'لا توجد ترجمة';
          state.counts.withoutSubs++;
        }
      } catch (e) {
        entry.error = arabicError(e);
        state.counts.failed++;
      }
      entries.push(entry);
      state.results.push({ lessonTitle: entry.title, cuesCount: entry.cues ? entry.cues.length : 0, source: entry.source || null, error: entry.error, hasCues: !!entry.cues });
      state.lessonsDone = i + 1;
      state.etaSec = etaSeconds(state.startedAt, state.lessonsDone, state.lessonsTotal);
      push();
      if (politenessMs > 0) await new Promise((r) => setTimeout(r, politenessMs));
    }

    if (state.phase !== 'cancelled') { state.phase = 'export'; push(); }
    if (entries.some((e) => e.cues)) {
      const base = safeFileName(state.title, 'course') + ' — تفريغ كل الدروس';
      await downloadTextFile(base + '.md', buildPlaylistMarkdown(state.title, entries), 'text/markdown');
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
