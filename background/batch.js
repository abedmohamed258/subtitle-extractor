/**
 * background/batch.js — وضع الدفعة: «سحب سابتايتل كل دروس الدورة/الصف».
 *
 * المبدأ الحقوقي الصارم: كل الجلب يتم بجلسة المستخدم نفسها (credentials: 'include')
 * داخل المتصفح — أي درس لا يملكه الحساب يعيد صفحة دخول/401 ويُوسم «غير متاح».
 * لا يوجد أي مسار تجاوز: ما يُسحب هو فقط ما تشاهده أصلاً بحسابك المشترك.
 *
 * الخطة لكل دورة مختارة:
 *   1) تعداد الدروس عبر REST (ldlms/v1/sfwd-lessons) — أو البحث العام عند 401.
 *   2) لكل درس: جلب HTML الدرس بجلسة المستخدم → parseLessonDoc → مسارات الترجمة.
 *   3) سحب ملفات الترجمة وتحويلها cues.
 *   4) تجميع: TXT مجمّع لكل دورة (+SRT لكل درس اختياريًا) + manifest لدروس Whisper.
 *
 * حدود الأمان: 500 درس كحد أقصى للدفعة، تأدب 300ms بين الدروس، 8 ملفات ترجمة كحد
 * أقصى للدرس، وإلغاء فوري عند طلب المستخدم.
 */

import { LIMITS, MSG } from '../core/constants.js';
import { parseSubtitle, cuesToSrt, cuesToTxt, cuesToMarkdown, cleanCues, fromSeconds } from '../core/format.js';
import { getProfileForUrl } from '../core/profiles.js';
import { suggestModel } from '../core/models.js';
import {
  listCourses,
  listLessons,
  listLessonsViaSearch,
  parseProfileCourses,
  parseCourseLessons,
  parseLessonDoc,
  lessonNeedsAsr,
  lessonVideoUrls,
  safeFileName,
} from '../core/learndash.js';
import { fetchYtCaptions } from './yt_batch.js';
import { libPut } from '../core/library.js';
import { getContext } from './sniffer_store.js';
import { fetchText, downloadTextFile, startKeepAlive, stopKeepAlive } from './jobs.js';

const MAX_BATCH_LESSONS = 500;
const MAX_SUBS_PER_LESSON = 8;
const POLITENESS_MS = 300;

const cancelled = new Set();
const running = new Map(); // batchId → true

/* ============ جلب JSON بجلسة المستخدم ============ */

async function fetchJsonWithSession(url, timeoutMs = LIMITS.FETCH_TIMEOUT_MS) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { credentials: 'include', signal: ctrl.signal, redirect: 'follow' });
    return {
      status: res.status,
      headers: res.headers, // كائن Headers حقيقي: headers.get() متاح
      json: () => res.json(),
    };
  } finally {
    clearTimeout(timer);
  }
}

/** جلب كتالوج الدورات لصفحة المستخدم الحالية (للمنصات LearnDash فقط). */
export async function coursesForTab(tabId) {
  const context = getContext(tabId);
  if (!context || !context.url) return { error: 'no-context' };
  const profile = getProfileForUrl(context.url);
  if (!profile) return { error: 'not-supported' };
  if (profile.lms !== 'learndash') return { error: 'not-learndash' };
  const origin = new URL(context.url).origin;
  try {
    const courses = await getCatalog(origin);
    return { origin, courses };
  } catch (e) {
    return { origin, error: String((e && e.message) || e) };
  }
}

/** كتالوج الدورات: دورات الطالب المفعّلة من صفحة الحساب أولًا (حتى لا تضيع وسط كتالوج عام)، أو REST مع مطابقة العناوين. */
async function getCatalog(origin) {
  let profileCourses = [];
  for (const path of ['/user-profile2/', '/user-profile/', '/']) {
    try {
      const r = await fetchText(origin + path, { timeout: LIMITS.FETCH_TIMEOUT_MS });
      const c = parseProfileCourses(r.text, origin);
      if (c.length) { profileCourses = c; break; }
    } catch {
      /* التالي */
    }
  }
  let restCourses = [];
  try {
    const c = await listCourses(origin, fetchJsonWithSession);
    if (c && c.length) restCourses = c;
  } catch {
    /* نكتفي بصفحة الحساب عند 401 */
  }
  if (!profileCourses.length && !restCourses.length) {
    throw new Error('تعذر جلب دوراتك — سجّل الدخول في تبويب المنصة ثم أعد المحاولة');
  }
  if (!profileCourses.length) return restCourses;
  if (!restCourses.length) return profileCourses;
  const pathKey = (u) => { try { return decodeURIComponent(new URL(u, origin).pathname).replace(/\/+$/, ''); } catch { return u; } };
  const restByPath = new Map(restCourses.map((c) => [pathKey(c.url), c]));
  const merged = [];
  const usedIds = new Set();
  for (const pc of profileCourses) {
    const match = restByPath.get(pathKey(pc.url));
    const item = match ? { ...match, fromProfile: true } : pc;
    usedIds.add(item.id);
    merged.push(item);
  }
  for (const rc of restCourses) {
    if (!usedIds.has(rc.id)) merged.push(rc);
  }
  return merged;
}

/* ============ تشغيل الدفعة ============ */

/**
 * تشغيل دفعة سحب سابتايتل لدورات محددة.
 * onUpdate(batchUpdate) تُستدعى بعد كل تقدم (يربطها service worker بالبث للوحة).
 */
export async function runBatch(tabId, { courseIds, format = 'txt', perLessonSrt = false }, onUpdate) {
  const context = getContext(tabId);
  if (!context || !context.url) throw new Error('لا يوجد سياق صفحة — افتح المنصة في التبويب أولًا');
  const profile = getProfileForUrl(context.url);
  if (!profile || profile.lms !== 'learndash') throw new Error('وضع الدفعة متاح حاليًا لمنصات LearnDash (محمد عاطف)');
  const origin = new URL(context.url).origin;

  const batchId = 'batch-' + Date.now().toString(36);
  running.set(batchId, true);

  const state = {
    id: batchId,
    phase: 'courses',
    origin,
    platform: profile.id,
    startedAt: Date.now(),
    courses: [],
    lessonsDone: 0,
    lessonsTotal: 0,
    results: [], // {courseTitle, lessonTitle, lessonUrl, cuesCount, source, error}
    asrNeeded: [], // {courseTitle, lessonTitle, lessonUrl, videos}
    files: [],
    counts: { withSubs: 0, withoutSubs: 0, blocked: 0, failed: 0 },
  };

  const push = () => onUpdate && onUpdate(publicBatch(state));

  try {
    startKeepAlive();

    // 1) الكتالوج والتحقق من الدورات المطلوبة
    state.phase = 'courses';
    push();
    const courses = await getCatalog(origin);
    const wanted = courses.filter((c) => courseIds.includes(c.id));
    if (!wanted.length) throw new Error('لم يُعثر على الدورات المطلوبة — حدّث القائمة وأعد المحاولة');
    state.courses = wanted.map((c) => ({ id: c.id, title: c.title, url: c.url }));

    // 2) تعداد دروس كل دورة
    const lessonPlan = []; // {course, lesson}
    for (const course of wanted) {
      if (cancelled.has(batchId)) break;
      let lessons = [];
      if (course.url && !course.rest) {
        // دورات من صفحة الحساب: صفحة الدورة نفسها تسرد دروسها
        try {
          const cp = await fetchText(course.url, { timeout: LIMITS.FETCH_TIMEOUT_MS });
          lessons = parseCourseLessons(cp.text, course.url);
        } catch {
          /* ننتقل للمسارات الأخرى */
        }
      }
      const r = lessons.length
        ? { lessons }
        : !course.fromProfile
          ? await listLessons(origin, course.id, fetchJsonWithSession)
          : { lessons: [], authRequired: true };
      lessons = r.lessons || [];
      if (r.authRequired || !lessons.length) {
        // مسار احتياطي عام (عناوين الدروس عامة)
        try {
          lessons = await listLessonsViaSearch(origin, course.title, fetchJsonWithSession);
        } catch {
          /* نكمل بما لدينا */
        }
      }
      lessonPlan.push(...lessons.slice(0, 200).map((l) => ({ course, lesson: l })));
      state.lessonsTotal = lessonPlan.length;
      state.phase = 'lessons';
      push();
    }
    if (lessonPlan.length > MAX_BATCH_LESSONS) lessonPlan.length = MAX_BATCH_LESSONS;
    state.lessonsTotal = lessonPlan.length;

    if (!lessonPlan.length) {
      throw new Error('لم يُعثر على أي دروس — تأكد أنك داخل بحسابك على المنصة ثم أعد المحاولة (سجّل الدخول من تبويب المنصة)');
    }

    // 3) المرور على الدروس
    state.phase = 'lesson';
    for (let i = 0; i < lessonPlan.length; i++) {
      if (cancelled.has(batchId)) {
        state.phase = 'cancelled';
        break;
      }
      const { course, lesson } = lessonPlan[i];
      state.current = { courseTitle: course.title, lessonTitle: lesson.title, index: i + 1 };
      push();

      const entry = {
        courseTitle: course.title,
        lessonTitle: lesson.title,
        lessonUrl: lesson.url,
        cuesCount: 0,
        source: null,
        error: null,
      };

      try {
        const pageRes = await fetchText(lesson.url, { timeout: LIMITS.FETCH_TIMEOUT_MS });
        const parsed = parseLessonDoc(pageRes.text, lesson.url);

        if (parsed.blocked || !parsed.ok) {
          entry.error = parsed.blockedReason || 'تعذر تحليل صفحة الدرس';
          state.counts.blocked++;
        } else {
          // مصادر الترجمة: مسارات <track> ثم روابط صريحة
          const subSources = [
            ...parsed.tracks.map((t) => ({ url: t.src, label: t.label || t.lang || 'مضمنة' })),
            ...parsed.subtitleUrls.map((u) => ({ url: u, label: 'رابط صريح' })),
          ].slice(0, MAX_SUBS_PER_LESSON);

          let best = null;
          for (const src of subSources) {
            try {
              const subRes = await fetchText(src.url, { timeout: 15000 });
              const cues = parseSubtitle(subRes.text, src.url);
              if (cues && cues.length && (!best || cues.length > best.cues.length)) {
                best = { cues, label: src.label };
              }
            } catch {
              /* نجرّب المصدر التالي */
            }
          }

          // مشغّل YouTube المغلّف (data-video-id أو embed أو watch link): نقرأ ترجمة الفيديو المعلنة بجلسة المستخدم
          let ytNoSubs = false;
          if (!best) {
            const ytMatches = [
              ...pageRes.text.matchAll(/data-video-id="([\w-]{11})"/g),
              ...pageRes.text.matchAll(/youtube(?:-nocookie)?\.com\/(?:embed\/|watch\?(?:[^"'\s]*&)?v=)([\w-]{11})/gi),
              ...pageRes.text.matchAll(/youtu\.be\/([\w-]{11})/gi),
            ].map((m) => m[1]);
            const ytIds = [...new Set(ytMatches)].slice(0, 4);
            const parts = [];
            let ytSource = null;
            for (const vid of ytIds) {
              const yt = await fetchYtCaptions(vid);
              if (yt.cues) { parts.push(yt.cues); ytSource = yt.source; }
              await new Promise((r) => setTimeout(r, POLITENESS_MS));
            }
            if (parts.length) {
              const merged = parts.length === 1 ? parts[0] : parts.flat();
              best = { cues: merged, label: 'YouTube ' + ytSource };
            } else if (ytIds.length) {
              ytNoSubs = true;
            }
          }

          if (best && best.cues.length) {
            entry.cues = best.cues;
            entry.cuesCount = best.cues.length;
            entry.source = best.label;
            state.counts.withSubs++;
            libPut({ title: lesson.title, course: course.title, url: lesson.url, source: best.label, cues: best.cues }).catch(() => {});
          } else if (ytNoSubs) {
            entry.error = 'فيديو YouTube بلا ترجمة متاحة';
            state.counts.withoutSubs++;
          } else if (lessonNeedsAsr(parsed)) {
            state.asrNeeded.push({
              courseTitle: course.title,
              lessonTitle: lesson.title,
              lessonUrl: lesson.url,
              videos: lessonVideoUrls(parsed),
            });
            state.counts.withoutSubs++;
          } else {
            entry.error = 'لم يُعثر على ترجمة أو فيديو في الدرس';
            state.counts.failed++;
          }
        }
      } catch (e) {
        entry.error = (e && e.message) || String(e);
        state.counts.failed++;
      }

      state.results.push(entry);
      state.lessonsDone = i + 1;
      push();

      await new Promise((r) => setTimeout(r, POLITENESS_MS)); // تأدب مع المنصة
    }

    // 4) التصدير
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

/* ============ التصدير ============ */

async function exportResults(state, { format, perLessonSrt, lang }) {
  const byCourse = new Map();
  for (const r of state.results) {
    if (!r.cues || !r.cues.length) continue;
    if (!byCourse.has(r.courseTitle)) byCourse.set(r.courseTitle, []);
    byCourse.get(r.courseTitle).push(r);
  }

  for (const [courseTitle, entries] of byCourse) {
    // 1) ملف TXT/SRT مجمّع لكل دورة (المخرج الأساسي المطلوب)
    const combined = buildCombined(entries, format);
    const ext = format === 'srt' ? 'srt' : format === 'md' ? 'md' : 'txt';
    const base = safeFileName(courseTitle, 'course') + ' — سابتايتل كل الدروس';
    await downloadTextFile(base + '.' + ext, combined, ext === 'srt' ? 'application/x-subrip' : ext === 'md' ? 'text/markdown' : 'text/plain');
    state.files.push(base + '.' + ext);

    // 2) SRT لكل درس (اختياري — قد يكون كثيرًا للدورات الضخمة)
    if (perLessonSrt) {
      for (const e of entries) {
        const name = safeFileName(e.lessonTitle, 'lesson');
        await downloadTextFile(name + '.srt', cuesToSrt(e.cues), 'application/x-subrip', safeFileName(courseTitle, 'course'));
        state.files.push(name + '.srt');
      }
    }
  }

  // 3) manifest لدروس Whisper (فيديو بلا ترجمة)
  if (state.asrNeeded.length) {
    const model = suggestModel(lang || 'ar', 'accurate', 15);
    const manifest = {
      app: 'SubExtract batch',
      createdAt: new Date().toISOString(),
      origin: state.origin,
      platform: state.platform,
      note: 'دروس بها فيديو بلا ترجمة جاهزة — شغّلها عبر مسار Colab (Whisper) المجاني',
      model: model.model,
      lessons: state.asrNeeded,
    };
    await downloadTextFile('batch-asr-manifest.json', JSON.stringify(manifest, null, 2), 'application/json');
    state.files.push('batch-asr-manifest.json');
  }

  // 4) ملخص الدفعة
  const summary = {
    id: state.id,
    platform: state.platform,
    startedAt: new Date(state.startedAt).toISOString(),
    courses: state.courses,
    lessonsDone: state.lessonsDone,
    lessonsTotal: state.lessonsTotal,
    counts: state.counts,
    files: state.files,
    perLesson: state.results.map((r) => ({
      course: r.courseTitle,
      lesson: r.lessonTitle,
      url: r.lessonUrl,
      cues: r.cuesCount,
      source: r.source || null,
      error: r.error || null,
    })),
  };
  await downloadTextFile('batch-summary.json', JSON.stringify(summary, null, 2), 'application/json');
  state.files.push('batch-summary.json');
}

/** بناء الملف المجمّع: TXT بفواصل دروس أو SRT بترقيم متصل. */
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
        parts.push(idx + '\n' + srtTime(cue.start) + ' --> ' + srtTime(cue.end) + '\n' + cue.text + '\n');
      }
    }
    return parts.join('\n');
  }
  const parts = [];
  for (const e of entries) {
    parts.push('===== ' + e.lessonTitle + ' =====\n');
    parts.push(cuesToTxt(e.cues));
    parts.push('');
  }
  return parts.join('\n');
}

function srtTime(sec) {
  return fromSeconds(sec, ',');
}

/* ============ التحكم ============ */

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
  return JSON.parse(
    JSON.stringify({
      ...state,
      results: (state.results || []).map((r) => ({
        lessonTitle: r.lessonTitle,
        courseTitle: r.courseTitle,
        cuesCount: r.cuesCount,
        source: r.source,
        error: r.error,
        lessonUrl: r.lessonUrl,
        hasCues: !!(r.cues && r.cues.length),
      })),
    })
  );
}
