/**
 * background/batch.js — وضع الدفعة لمنصات LearnDash (سابتايتل كل دروس الدورة/الصف).
 */

import { LIMITS } from '../core/constants.js';
import { parseSubtitle, cuesToSrt, cuesToTxt, cuesToMarkdown, cleanCues, fromSeconds } from '../core/format.js';
import { getProfileForUrl } from '../core/profiles.js';
import { suggestModel } from '../core/models.js';
import {
  listCourses, listLessons, listLessonsViaSearch, parseProfileCourses,
  parseCourseLessons, parseLessonDoc, lessonNeedsAsr, lessonVideoUrls, safeFileName,
} from '../core/learndash.js';
import { fetchYtCaptions } from './yt_batch.js';
import { libPut } from '../core/library.js';
import { getContext } from './sniffer_store.js';
import { HTTPError, fetchText, fetchJsonWithSession } from './http_client.js';
import { startKeepAlive, stopKeepAlive } from './keepalive.js';
import { downloadTextFile } from './jobs.js';

const MAX_BATCH_LESSONS = 500;
const MAX_SUBS_PER_LESSON = 8;
const POLITENESS_MS = 300;

const cancelled = new Set();
const running = new Map();

export async function coursesForTab(tabId) {
  const context = getContext(tabId);
  if (!context || !context.url) return { error: 'no-context' };
  const profile = getProfileForUrl(context.url);
  if (!profile) return { error: 'not-supported' };
  if (profile.lms !== 'learndash') return { error: 'not-learndash' };
  const origin = new URL(context.url).origin;
  try {
    return { origin, courses: await getCatalog(origin) };
  } catch (e) {
    return { origin, error: String((e && e.message) || e) };
  }
}

async function getCatalog(origin) {
  let profileCourses = [];
  for (const path of ['/user-profile2/', '/user-profile/', '/']) {
    try {
      const r = await fetchText(origin + path, { timeout: LIMITS.FETCH_TIMEOUT_MS, allowedOrigins: [origin] });
      const c = parseProfileCourses(r.text, origin);
      if (c.length) { profileCourses = c; break; }
    } catch (e) {
      if (e instanceof HTTPError && e.status === 404) continue;
    }
  }
  let restCourses = [];
  let restError = null;
  try {
    const c = await listCourses(origin, (u) => fetchJsonWithSession(u, LIMITS.FETCH_TIMEOUT_MS, [origin]));
    if (c && c.length) restCourses = c;
  } catch (e) {
    if (e?.status !== 401 && e?.status !== 403) restError = e;
  }
  if (!profileCourses.length && !restCourses.length) {
    throw restError || new Error('تعذر جلب دوراتك — سجّل الدخول في تبويب المنصة ثم أعد المحاولة');
  }
  if (!profileCourses.length) return restCourses;
  if (!restCourses.length) return profileCourses;
  return mergeCourseCatalogs(profileCourses, restCourses, origin);
}

function mergeCourseCatalogs(profileCourses, restCourses, origin) {
  const pathKey = (u) => { try { return decodeURIComponent(new URL(u, origin).pathname).replace(/\/+$/, ''); } catch { return u; } };
  const restByPath = new Map(restCourses.map((c) => [pathKey(c.url), c]));
  const merged = [];
  const usedIds = new Set();
  for (const pc of profileCourses) {
    const item = restByPath.get(pathKey(pc.url)) ? { ...restByPath.get(pathKey(pc.url)), fromProfile: true } : pc;
    usedIds.add(item.id);
    merged.push(item);
  }
  for (const rc of restCourses) if (!usedIds.has(rc.id)) merged.push(rc);
  return merged;
}

async function resolveLessonsForCourse(origin, course) {
  let lessons = [];
  if (course.url && !course.rest) {
    try {
      const cp = await fetchText(course.url, { timeout: LIMITS.FETCH_TIMEOUT_MS, allowedOrigins: [origin] });
      lessons = parseCourseLessons(cp.text, course.url);
    } catch { /* نكمل لمسار REST/البحث */ }
  }
  if (!lessons.length) {
    const r = !course.fromProfile
      ? await listLessons(origin, course.id, (u) => fetchJsonWithSession(u, LIMITS.FETCH_TIMEOUT_MS, [origin]))
      : { lessons: [], authRequired: true };
    lessons = r.lessons || [];
    if (r.authRequired || !lessons.length) {
      try {
        lessons = await listLessonsViaSearch(origin, course.title, (u) => fetchJsonWithSession(u, LIMITS.FETCH_TIMEOUT_MS, [origin]));
      } catch { /* نكمل بما لدينا */ }
    }
  }
  return lessons.slice(0, 200);
}

async function fetchBestLessonSubtitles(parsed, html, allowedOrigins) {
  const sources = [
    ...parsed.tracks.map((t) => ({ url: t.src, label: t.label || t.lang || 'مضمنة' })),
    ...parsed.subtitleUrls.map((u) => ({ url: u, label: 'رابط صريح' })),
  ].slice(0, MAX_SUBS_PER_LESSON);

  let best = null;
  for (const src of sources) {
    try {
      const subRes = await fetchText(src.url, { timeout: 15000, allowedOrigins });
      const cues = parseSubtitle(subRes.text, src.url);
      if (cues && cues.length && (!best || cues.length > best.cues.length)) best = { cues, label: src.label };
    } catch { /* نجرب المصدر التالي */ }
  }
  if (best) return { best, ytNoSubs: false };

  const ytIds = [...new Set([
    ...html.matchAll(/data-video-id="([\w-]{11})"/g),
    ...html.matchAll(/youtube(?:-nocookie)?\.com\/(?:embed\/|watch\?(?:[^"'\s]*&)?v=)([\w-]{11})/gi),
    ...html.matchAll(/youtu\.be\/([\w-]{11})/gi),
  ].map((m) => m[1]))].slice(0, 4);

  const parts = [];
  let ytSource = null;
  for (const vid of ytIds) {
    const yt = await fetchYtCaptions(vid);
    if (yt.cues) { parts.push(yt.cues); ytSource = yt.source; }
    await new Promise((r) => setTimeout(r, POLITENESS_MS));
  }
  if (parts.length) return { best: { cues: parts.length === 1 ? parts[0] : parts.flat(), label: 'YouTube ' + ytSource }, ytNoSubs: false };
  return { best: null, ytNoSubs: ytIds.length > 0 };
}

async function processLessonItem(state, { course, lesson }, origin) {
  const entry = { courseTitle: course.title, lessonTitle: lesson.title, lessonUrl: lesson.url, cuesCount: 0, source: null, error: null };
  try {
    const pageRes = await fetchText(lesson.url, { timeout: LIMITS.FETCH_TIMEOUT_MS, allowedOrigins: [origin] });
    const parsed = parseLessonDoc(pageRes.text, lesson.url);
    if (parsed.blocked || !parsed.ok) {
      entry.error = parsed.blockedReason || 'تعذر تحليل صفحة الدرس';
      state.counts.blocked++;
      return entry;
    }
    const { best, ytNoSubs } = await fetchBestLessonSubtitles(parsed, pageRes.text, [origin]);
    if (best && best.cues.length) {
      entry.cues = best.cues;
      entry.cuesCount = best.cues.length;
      entry.source = best.label;
      state.counts.withSubs++;
      libPut({ title: lesson.title, course: course.title, url: lesson.url, source: best.label, cues: best.cues }).catch((e) =>
        console.warn('[SubExtract] حفظ المكتبة:', e?.message || e)
      );
    } else if (ytNoSubs) {
      entry.error = 'فيديو YouTube بلا ترجمة متاحة';
      state.counts.withoutSubs++;
    } else if (lessonNeedsAsr(parsed)) {
      state.asrNeeded.push({ courseTitle: course.title, lessonTitle: lesson.title, lessonUrl: lesson.url, videos: lessonVideoUrls(parsed) });
      state.counts.withoutSubs++;
    } else {
      entry.error = 'لم يُعثر على ترجمة أو فيديو في الدرس';
      state.counts.failed++;
    }
  } catch (e) {
    entry.error = (e && e.message) || String(e);
    state.counts.failed++;
  }
  return entry;
}

export async function runBatch(tabId, { courseIds, format = 'txt', perLessonSrt = false }, onUpdate) {
  const context = getContext(tabId);
  if (!context || !context.url) throw new Error('لا يوجد سياق صفحة — افتح المنصة في التبويب أولًا');
  const profile = getProfileForUrl(context.url);
  if (!profile || profile.lms !== 'learndash') throw new Error('وضع الدفعة متاح حاليًا لمنصات LearnDash');
  const origin = new URL(context.url).origin;
  const batchId = 'batch-' + Date.now().toString(36);
  running.set(batchId, true);

  const state = {
    id: batchId, phase: 'courses', origin, platform: profile.id, startedAt: Date.now(),
    courses: [], lessonsDone: 0, lessonsTotal: 0, results: [], asrNeeded: [], files: [],
    counts: { withSubs: 0, withoutSubs: 0, blocked: 0, failed: 0 },
  };
  const push = () => onUpdate && onUpdate(publicBatch(state));

  try {
    startKeepAlive();
    push();
    const wanted = (await getCatalog(origin)).filter((c) => courseIds.includes(c.id));
    if (!wanted.length) throw new Error('لم يُعثر على الدورات المطلوبة — حدّث القائمة وأعد المحاولة');
    state.courses = wanted.map((c) => ({ id: c.id, title: c.title, url: c.url }));

    const lessonPlan = [];
    for (const course of wanted) {
      if (cancelled.has(batchId)) break;
      const lessons = await resolveLessonsForCourse(origin, course);
      lessonPlan.push(...lessons.map((lesson) => ({ course, lesson })));
      state.lessonsTotal = Math.min(lessonPlan.length, MAX_BATCH_LESSONS);
      state.phase = 'lessons';
      push();
    }
    if (lessonPlan.length > MAX_BATCH_LESSONS) lessonPlan.length = MAX_BATCH_LESSONS;
    state.lessonsTotal = lessonPlan.length;
    if (!lessonPlan.length) throw new Error('لم يُعثر على أي دروس — تأكد أنك داخل بحسابك على المنصة ثم أعد المحاولة');

    state.phase = 'lesson';
    for (let i = 0; i < lessonPlan.length; i++) {
      if (cancelled.has(batchId)) { state.phase = 'cancelled'; break; }
      const item = lessonPlan[i];
      state.current = { courseTitle: item.course.title, lessonTitle: item.lesson.title, index: i + 1 };
      push();
      state.results.push(await processLessonItem(state, item, origin));
      state.lessonsDone = i + 1;
      push();
      await new Promise((r) => setTimeout(r, POLITENESS_MS));
    }

    if (state.phase !== 'cancelled') {
      state.phase = 'export';
      push();
      await exportResults(state, { format, perLessonSrt, lang: profile.defaultLang });
      state.phase = 'done';
    }
  } catch (e) {
    state.phase = 'error';
    state.error = (e && e.message) || String(e);
  } finally {
    running.delete(batchId);
    cancelled.delete(batchId);
    stopKeepAlive();
    state.finishedAt = Date.now();
    push();
  }
  return state;
}

async function exportResults(state, { format, perLessonSrt, lang }) {
  const byCourse = new Map();
  for (const r of state.results) {
    if (!r.cues || !r.cues.length) continue;
    if (!byCourse.has(r.courseTitle)) byCourse.set(r.courseTitle, []);
    byCourse.get(r.courseTitle).push(r);
  }
  for (const [courseTitle, entries] of byCourse) {
    const ext = format === 'srt' ? 'srt' : format === 'md' ? 'md' : 'txt';
    const base = safeFileName(courseTitle, 'course') + ' — سابتايتل كل الدروس';
    await downloadTextFile(base + '.' + ext, buildCombined(entries, format), ext === 'srt' ? 'application/x-subrip' : ext === 'md' ? 'text/markdown' : 'text/plain');
    state.files.push(base + '.' + ext);
    if (perLessonSrt) {
      for (const e of entries) {
        const name = safeFileName(e.lessonTitle, 'lesson');
        await downloadTextFile(name + '.srt', cuesToSrt(e.cues), 'application/x-subrip', safeFileName(courseTitle, 'course'));
        state.files.push(name + '.srt');
      }
    }
  }
  if (state.asrNeeded.length) {
    const model = suggestModel(lang || 'ar', 'accurate', 15);
    const manifest = { app: 'SubExtract batch', createdAt: new Date().toISOString(), origin: state.origin, platform: state.platform, note: 'دروس بها فيديو بلا ترجمة جاهزة — شغّلها عبر مسار Colab (Whisper) المجاني', model: model.model, lessons: state.asrNeeded };
    await downloadTextFile('batch-asr-manifest.json', JSON.stringify(manifest, null, 2), 'application/json');
    state.files.push('batch-asr-manifest.json');
  }
  const summary = { id: state.id, platform: state.platform, startedAt: new Date(state.startedAt).toISOString(), courses: state.courses, lessonsDone: state.lessonsDone, lessonsTotal: state.lessonsTotal, counts: state.counts, files: state.files, perLesson: state.results.map((r) => ({ course: r.courseTitle, lesson: r.lessonTitle, url: r.lessonUrl, cues: r.cuesCount, source: r.source || null, error: r.error || null })) };
  await downloadTextFile('batch-summary.json', JSON.stringify(summary, null, 2), 'application/json');
  state.files.push('batch-summary.json');
}

export function buildCombined(entries, format) {
  if (format === 'md') {
    const parts = ['# ' + (entries[0] ? entries[0].courseTitle : 'Course'), ''];
    entries.forEach((e, i) => parts.push(cuesToMarkdown(cleanCues(e.cues), (i + 1) + '. ' + e.lessonTitle, { level: 2, source: e.lessonUrl })));
    return parts.join('\n');
  }
  if (format === 'srt') {
    let idx = 0;
    const parts = [];
    for (const e of entries) {
      for (const cue of e.cues) {
        idx++;
        parts.push(idx + '\n' + fromSeconds(cue.start, ',') + ' --> ' + fromSeconds(cue.end, ',') + '\n' + cue.text + '\n');
      }
    }
    return parts.join('\n');
  }
  const parts = [];
  for (const e of entries) parts.push('===== ' + e.lessonTitle + ' =====\n', cuesToTxt(e.cues), '');
  return parts.join('\n');
}

export function cancelBatch(batchId) {
  if (batchId) {
    if (!running.has(batchId)) return false;
    cancelled.add(batchId);
    return true;
  }
  if (!running.size) return false;
  for (const id of running.keys()) cancelled.add(id);
  return true;
}

export function publicBatch(state) {
  return JSON.parse(JSON.stringify({
    ...state,
    results: (state.results || []).map((r) => ({
      lessonTitle: r.lessonTitle, courseTitle: r.courseTitle, cuesCount: r.cuesCount,
      source: r.source, error: r.error, lessonUrl: r.lessonUrl, hasCues: !!(r.cues && r.cues.length),
    })),
  }));
}
