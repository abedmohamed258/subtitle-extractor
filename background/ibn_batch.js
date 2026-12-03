/**
 * background/ibn_batch.js — كورس من ابن الأزهر: يكتشف الدروس من صفحة الكورس (بجلسة المستخدم داخل متصفحه)،
 * ثم لكل درس يقرأ مشغّله: YouTube -> ترجمة من نفس مسار fetchYtCaptions، Bunny -> يُبلَّغ كدرس بلا ترجمة مقروءة.
 * ترجمات فقط: لا تنزيل فيديو ولا تجاوز حماية.
 */
import { buildPlaylistMarkdown } from '../core/ytplaylist.js';
import { parseIbnCourseUrl, classifyIbnPlayer, ibnCollectLessonsInPage, arabicError, retryAsync, etaSeconds, isTransientError } from '../core/ibn.js';
import { safeFileName } from '../core/learndash.js';
import { libPut, libCuesForVideo } from '../core/library.js';
import { fetchYtCaptions } from './yt_batch.js';
import { downloadTextFile, startKeepAlive, stopKeepAlive } from './jobs.js';

const cancelled = new Set();
const active = new Set();
export function cancelIbnBatch(id) {
  if (id) {
    if (!active.has(id)) return false;
    cancelled.add(id);
    return true;
  }
  if (!active.size) return false;
  for (const a of active) cancelled.add(a); // بلا معرّف: أوقف كل دفعة نشطة
  return true;
}

const tabLoaded = (tabId, timeoutMs) => new Promise((resolve) => {
  const t = setTimeout(() => { chrome.tabs.onUpdated.removeListener(fn); resolve(false); }, timeoutMs);
  const fn = (id, info) => { if (id === tabId && info.status === 'complete') { clearTimeout(t); chrome.tabs.onUpdated.removeListener(fn); resolve(true); } };
  chrome.tabs.onUpdated.addListener(fn);
  chrome.tabs.get(tabId).then((tab) => { if (tab && tab.status === 'complete') { clearTimeout(t); chrome.tabs.onUpdated.removeListener(fn); resolve(true); } }).catch(() => {});
});

async function withTab(url, fn) {
  const tab = await chrome.tabs.create({ url, active: false });
  try {
    await tabLoaded(tab.id, 25000);
    return await fn(tab.id);
  } finally {
    try { await chrome.tabs.remove(tab.id); } catch { /* أُغلق */ }
  }
}

async function readPlayerSrc(tabId) {
  for (let i = 0; i < 12; i++) {
    const [r] = await chrome.scripting.executeScript({
      target: { tabId },
      world: 'MAIN',
      func: () => [
        ...[...document.querySelectorAll('iframe')].map((f) => f.src).filter(Boolean),
        ...[...document.querySelectorAll('a[href*="youtube.com/watch"], a[href*="youtu.be/"]')].map((a) => a.href).filter(Boolean),
      ],
    });
    const srcs = (r && r.result) || [];
    const hit = srcs.map(classifyIbnPlayer).find((c) => c.kind !== 'other');
    if (hit) return hit;
    await new Promise((res) => setTimeout(res, 1000));
  }
  return { kind: 'other' };
}

export async function runIbnBatch(input, onUpdate, { politenessMs = 600, retryMs = 1500 } = {}) {
  const course = parseIbnCourseUrl(input);
  const id = 'ibn-' + Date.now().toString(36);
  const state = { id, kind: 'ibn', phase: 'list', lessonsDone: 0, lessonsTotal: 0, current: null, results: [], counts: { withSubs: 0, withoutSubs: 0, failed: 0 }, files: [], startedAt: Date.now(), etaSec: null };
  const push = () => onUpdate && onUpdate(JSON.parse(JSON.stringify(state)));
  if (!course) { state.phase = 'error'; state.error = 'رابط الكورس غير مفهوم (المتوقع .../userprofile/courses/course/رقم من ابن الأزهر أو الجوهري)'; push(); return state; }
  try {
    active.add(id);
    startKeepAlive();
    push();
    const found = await withTab(course.url, async (tabId) => {
      const [r] = await chrome.scripting.executeScript({ target: { tabId }, world: 'MAIN', func: ibnCollectLessonsInPage });
      return r && r.result;
    });
    if (!found || !found.lessons.length) throw new Error('لم أجد دروسًا: سجّل الدخول في ابن الأزهر داخل متصفحك وتأكد أنك مشترك في الكورس ثم أعد المحاولة');
    state.title = found.title || 'كورس ' + course.id;
    state.lessonsTotal = found.lessons.length;
    state.phase = 'video';
    const entries = [];
    for (let i = 0; i < found.lessons.length; i++) {
      if (cancelled.has(id)) { state.phase = 'cancelled'; break; }
      const l = found.lessons[i];
      state.current = { lessonTitle: l.title, index: i + 1 };
      push();
      const entry = { title: l.title, url: l.url, cues: null, error: null };
      try {
        const onRetry = () => { state.counts.retried = (state.counts.retried || 0) + 1; push(); };
        const player = await retryAsync(() => withTab(l.url, readPlayerSrc), { onRetry, baseMs: retryMs, tries: 3, shouldRetry: (r, a) => r.kind === 'other' && a < 2 });
        if (player.kind === 'youtube') {
          const saved = await libCuesForVideo(player.videoId).catch(() => null); // استئناف: ما سُحب قبل الإيقاف لا يُعاد سحبه
          if (saved) { entry.cues = saved.cues; entry.source = 'المكتبة (محفوظ سابقًا)'; entry.duration = saved.duration || undefined; state.counts.withSubs++; state.counts.resumed = (state.counts.resumed || 0) + 1; entries.push(entry); state.results.push({ lessonTitle: entry.title, cuesCount: entry.cues.length, source: entry.source, error: null, hasCues: true }); state.lessonsDone = i + 1; state.etaSec = etaSeconds(state.startedAt, state.lessonsDone, state.lessonsTotal); push(); continue; }
          const yt = await retryAsync(() => fetchYtCaptions(player.videoId), { onRetry, baseMs: retryMs, shouldRetry: (r) => !r.cues && isTransientError(r.error) });
          if (yt.duration) entry.duration = yt.duration;
          if (yt.cues) {
            entry.cues = yt.cues; entry.source = yt.source; state.counts.withSubs++;
            libPut({ title: entry.title, course: state.title, url: l.url, videoId: player.videoId, source: yt.source, duration: yt.duration, cues: yt.cues }).catch(() => {});
          } else { entry.error = yt.error || 'لا توجد ترجمة'; state.counts.withoutSubs++; }
        } else if (player.kind === 'bunny') {
          entry.error = 'لا توجد ترجمة مقروءة (مشغّل Bunny بلا تحكم ترجمة)'; state.counts.withoutSubs++;
        } else if (player.kind === 'drm') {
          entry.error = 'محتوى محمي DRM (' + (player.vendor || 'DRM') + ') — غير قابل للاستخراج'; state.counts.withoutSubs++;
        } else {
          entry.error = 'لم أجد مشغّلًا مدعومًا في الدرس'; state.counts.failed++;
        }
      } catch (e) {
        entry.error = arabicError(e); state.counts.failed++;
      }
      entries.push(entry);
      state.results.push({ lessonTitle: entry.title, cuesCount: entry.cues ? entry.cues.length : 0, source: entry.source || null, error: entry.error, hasCues: !!entry.cues });
      state.lessonsDone = i + 1; state.etaSec = etaSeconds(state.startedAt, state.lessonsDone, state.lessonsTotal);
      push();
      await new Promise((r) => setTimeout(r, politenessMs));
    }
    if (state.phase !== 'cancelled') { state.phase = 'export'; push(); }
    if (entries.some((e) => e.cues)) {
      const base = safeFileName(state.title, 'course') + ' — تفريغ كل الدروس';
      await downloadTextFile(base + '.md', buildPlaylistMarkdown(state.title, entries), 'text/markdown');
      state.files.push(base + '.md');
    }
    if (state.phase !== 'cancelled') state.phase = 'done';
  } catch (e) {
    state.phase = 'error'; state.error = arabicError(e);
  } finally {
    cancelled.delete(id); active.delete(id); stopKeepAlive(); push();
  }
  return state;
}
