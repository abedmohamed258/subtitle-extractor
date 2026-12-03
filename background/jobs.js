/**
 * background/jobs.js — إدارة مهام الاستخراج ومسار Colab وخدمات التنزيل.
 *
 * مستويات خط الأنابيب (أول نجاح يفوز):
 *  L1 dom-tracks   : مسارات <track> المضمنة في مشغّل الصفحة.
 *  L2 sniffed-subs : ملفات ترجمة التقطتها الشبكة (VTT/SRT...).
 *  L3 hls-subs     : مسارات ترجمة داخلية في HLS (EXT-X-MEDIA SUBTITLES).
 *  L4 platform-api : نقاط نهاية المنصة (تبدأ فارغة عمدًا حتى التحقق الميداني).
 *
 * عند فشل الكل: تجهيز حزمة تسليم Colab (Whisper على T4 مجانًا) — لا ASR محلي،
 * ولا أي مفاتيح API مدفوعة، ولا إرسال أي بيانات إلى أي خادم خارجي.
 *
 * إصلاحات المحاكم المطبقة هنا: عزل أخطاء كل مرشّح/مسار/مقطع، سقف بايت للجلب،
 * مهلة تغطي قراءة الجسد، احترام المرشّح الذي نقره المستخدم، اقتباس آمن لأمر
 * yt-dlp، تفضيل خريطة الزمن لكل مقطع، إحصاء المقاطع الفاشلة، وتقليم الذاكرة.
 */

import { LIMITS, MSG, STORE, DEFAULT_SETTINGS } from '../core/constants.js';
import { urlKind, parseM3u8, toWindowsUA, arabicRatio } from '../core/classify.js';
import { createPipeline } from '../core/pipeline.js';
import { parseSubtitle, parseTimestampMap, applyTimestampMap, mergeCues, cuesToSrt, cuesToVtt, cuesToTxt, cuesToTxtTimed, cuesToJson, cuesToCsv, cuesToMarkdown, cuesToAss, mergeBilingual, cleanCues } from '../core/format.js';
import { videoKey } from '../core/group.js';
import { getProfileForUrl } from '../core/profiles.js';
import { suggestModel, INITIAL_PROMPTS, TRANSCRIBE_PARAMS, MODEL_MATRIX } from '../core/models.js';
import * as store from './sniffer_store.js';
import { fetchYtCaptions } from './yt_batch.js';

class HTTPError extends Error {
  constructor(status, url) {
    super('HTTP ' + status + ': ' + url);
    this.status = status;
  }
}

const MAX_FETCH_BYTES = 8 * 1024 * 1024; // سقف صارم لأي جلب نصي

const jobs = new Map(); // jobId → job (يُحذف عند الاكتمال) + 'last:<tabId>' → ملخص
let jobSeq = 0;

/* ============ إبقاء الخدمة حية أثناء المهام ============ */
let keepAliveTimer = null;
let activeJobs = 0;

export function startKeepAlive() {
  activeJobs++;
  if (keepAliveTimer) return;
  keepAliveTimer = setInterval(() => {
    chrome.runtime.getPlatformInfo(() => void chrome.runtime.lastError);
  }, 15000);
}

export function stopKeepAlive() {
  activeJobs = Math.max(0, activeJobs - 1);
  if (activeJobs === 0 && keepAliveTimer) {
    clearInterval(keepAliveTimer);
    keepAliveTimer = null;
  }
}

/* ============ جلب نصي: مهلة تشمل الجسد + سقف بايت + إعادة محاولة ============ */
export async function fetchText(url, { timeout = LIMITS.FETCH_TIMEOUT_MS, retries = LIMITS.FETCH_RETRIES } = {}) {
  if (typeof url !== 'string' || !/^https?:\/\//i.test(url)) {
    throw new Error('رابط غير صالح للجلب: ' + String(url).slice(0, 80));
  }
  let lastErr = null;
  for (let attempt = 0; attempt <= retries; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeout);
    try {
      const res = await fetch(url, { credentials: 'include', signal: ctrl.signal, redirect: 'follow' });
      if (!res.ok) {
        clearTimeout(timer);
        throw new HTTPError(res.status, url);
      }
      const declared = Number(res.headers.get('content-length') || 0);
      if (declared > MAX_FETCH_BYTES) {
        clearTimeout(timer);
        throw new Error('الاستجابة أكبر من الحد المسموح (' + Math.round(declared / 1048576) + 'MB)');
      }
      const text = await res.text();
      clearTimeout(timer); // المهلة تغطي قراءة الجسد أيضًا
      if (text.length > MAX_FETCH_BYTES) {
        throw new Error('حجم النص يتجاوز الحد المسموح');
      }
      return { status: res.status, text, ct: res.headers.get('content-type') || '' };
    } catch (err) {
      clearTimeout(timer);
      lastErr = err;
      const isAbort = err && err.name === 'AbortError';
      const isServer = err instanceof HTTPError && err.status >= 500;
      if (err instanceof HTTPError && !isServer) throw err; // 4xx: لا إعادة محاولة
      if (attempt === retries) throw err;
      await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
    }
  }
  throw lastErr || new Error('فشل غير معروف');
}

/* ============ أدوات مساعدة ============ */
function sanitizeFilename(name, fallback) {
  let n = String(name || '')
    .split('?')[0]
    .split('#')[0]
    .split('/')
    .pop()
    .trim();
  try {
    n = decodeURIComponent(n);
  } catch {
    /* اسم مشفّر بشكل خاطئ */
  }
  n = n.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').slice(0, 80);
  return n || fallback || 'file';
}

function filenameFromUrl(url, fallback = 'video') {
  try {
    return sanitizeFilename(new URL(url).pathname, fallback);
  } catch {
    return fallback;
  }
}

/** اقتباس آمن لوسيط داخل أمر شيل (يمنع حقن الأوامر عبر روابط مزيفة). */
export function shellQuote(s) {
  return "'" + String(s || '').replace(/'/g, `'\\''`) + "'";
}

/** روابط المرشّحين يجب أن تكون عناوين http(s) صالحة بلا محارف تحكم أو اقتباسات. */
export function isSafeCommandUrl(url) {
  if (typeof url !== 'string') return false;
  if (/[\u0000-\u001f"'`\\]/.test(url)) return false;
  try {
    const u = new URL(url);
    return u.protocol === 'https:' || u.protocol === 'http:';
  } catch {
    return false;
  }
}

function isLinuxRuntime() {
  return /linux/i.test(navigator.platform || '') && !/android/i.test(navigator.userAgent || '');
}

function effectiveUA() {
  const ua = navigator.userAgent || '';
  return isLinuxRuntime() ? toWindowsUA(ua) : ua;
}

async function getSettings() {
  return new Promise((resolve) => {
    chrome.storage.local.get([STORE.SETTINGS], (o = {}) => resolve({ ...DEFAULT_SETTINGS, ...(o[STORE.SETTINGS] || {}) }));
  });
}

async function pushHistory(entry) {
  return new Promise((resolve) => {
    chrome.storage.local.get([STORE.HISTORY], (o = {}) => {
      const list = o[STORE.HISTORY] || [];
      list.unshift(entry);
      while (list.length > LIMITS.HISTORY_MAX) list.pop();
      chrome.storage.local.set({ [STORE.HISTORY]: list }, () => {
        if (chrome.runtime.lastError) console.warn('[SubExtract] تعذر حفظ السجل:', chrome.runtime.lastError.message);
        resolve(true);
      });
    });
  });
}

let panelPusher = null;
export function setPanelPusher(fn) {
  panelPusher = fn;
}

function broadcast(tabId, msg) {
  try {
    if (panelPusher) panelPusher(tabId, { type: 'panel-push', msg });
  } catch {
    /* لا شيء */
  }
  try {
    chrome.tabs.sendMessage(tabId, msg, () => void chrome.runtime.lastError);
  } catch {
    /* التبويب مغلق */
  }
}

/* ============ مستويات الاستخراج ============ */

function prioritizeCandidates(cands, chosen) {
  if (!chosen) return cands;
  const chosenKey = videoKey(chosen.url);
  return cands.slice().sort((a, b) => {
    const score = (c) => (c.id === chosen.id ? 0 : videoKey(c.url) === chosenKey ? 1 : 2);
    return score(a) - score(b);
  });
}

function buildLevels(ctx) {
  const levelMap = {
    'dom-tracks': {
      id: 'dom-tracks',
      label: 'مسارات الترجمة المضمنة في المشغّل',
      async run() {
        const tracks = [];
        const raw = store.getCandidates(ctx.tabId).filter((c) => c.source === 'track');
        const cands = prioritizeCandidates(raw, ctx.candidate);
        for (const c of cands) {
          try {
            const res = await fetchText(c.url);
            const cues = parseSubtitle(res.text, c.url);
            if (cues.length) tracks.push({ lang: c.meta?.lang || '', label: c.meta?.label || 'ترجمة مضمّنة', cues });
          } catch {
            /* مرشّح فاشل لا يسقط المستوى */
          }
        }
        if (!tracks.length) return null;
        return { cues: tracks[0].cues, tracks, meta: { count: tracks.length } };
      },
    },
    'sniffed-subs': {
      id: 'sniffed-subs',
      label: 'ملفات الترجمة الملتقطة من الشبكة',
      async run() {
        const tracks = [];
        const raw = store.getCandidates(ctx.tabId).filter((c) => c.kind === 'subtitle' || c.kind === 'json');
        const cands = prioritizeCandidates(raw, ctx.candidate);
        for (const c of cands.slice(0, 8)) {
          try {
            let text = store.getBody(ctx.tabId, c.id);
            if (!text) {
              const res = await fetchText(c.url);
              text = res.text;
            }
            const cues = parseSubtitle(text, c.url);
            if (cues.length) {
              const label = c.meta?.label || 'ترجمة من الشبكة (' + filenameFromUrl(c.url, 'sub') + ')';
              tracks.push({ lang: c.meta?.lang || '', label, cues });
            }
          } catch {
            /* نجرّب التالي */
          }
        }
        if (!tracks.length) return null;
        return { cues: tracks[0].cues, tracks, meta: { count: tracks.length } };
      },
    },
    'hls-subs': {
      id: 'hls-subs',
      label: 'مسارات ترجمة HLS',
      async run() {
        const hlsCands = store.getCandidates(ctx.tabId).filter((c) => c.kind === 'hls');
        const targets = prioritizeCandidates(hlsCands, ctx.candidate && ctx.candidate.kind === 'hls' ? ctx.candidate : null);
        for (const cand of targets.slice(0, 3)) {
          try {
            let masterText = store.getBody(ctx.tabId, cand.id);
            if (!masterText) {
              const res = await fetchText(cand.url);
              masterText = res.text;
            }
            const manifest = parseM3u8(masterText, cand.url);
            if (manifest.drm === 'drm') continue;
            if (manifest.type === 'master' && manifest.subtitleTracks.length) {
              const tracks = [];
              for (const st of manifest.subtitleTracks.slice(0, 6)) {
                if (!st.uri) continue; // مسار AUTOSELECT بلا URI قانوني
                try {
                  const cues = await cuesFromSubtitlePlaylist(st.uri, st.lang || '', st.name || 'HLS');
                  if (cues.length) tracks.push({ lang: st.lang || '', label: st.name || 'HLS ' + (st.lang || ''), cues });
                } catch {
                  /* مسار فاشل لا يسقط البقية */
                }
              }
              if (tracks.length) return { cues: tracks[0].cues, tracks, meta: { count: tracks.length } };
            }
            const direct = await cuesFromSubtitlePlaylist(cand.url, '', 'HLS');
            if (direct.length) return { cues: direct, tracks: [{ lang: '', label: 'HLS', cues: direct }], meta: {} };
          } catch {
            /* نجرّب manifest التالي */
          }
        }
        return null;
      },
    },
    'platform-api': {
      id: 'platform-api',
      label: 'نقاط نهاية المنصة',
      async run(c) {
        const hints = (c.profile && c.profile.apiHints) || [];
        if (!hints.length) {
          return {
            cues: [],
            meta: { note: 'لا توجد نقاط نهاية مؤكدة لهذه المنصة بعد — استخدم وضع التشخيص لرسم خريطة الشبكة ثم راجع docs/ADAPTER_GUIDE.md' },
          };
        }
        for (const h of hints.slice(0, 5)) {
          try {
            const url = typeof h === 'string' ? h : h.url;
            const res = await fetchText(url);
            const cues = parseSubtitle(res.text, url);
            if (cues.length) return { cues, tracks: [{ lang: '', label: 'API المنصة', cues }], meta: {} };
          } catch {
            /* نجرّب التالي */
          }
        }
        return null;
      },
    },
    'yt-watch': {
      id: 'yt-watch',
      label: 'قراءة ترجمة فيديو YouTube المضمن أو المرتبط',
      async run() {
        const exp = ctx.explicitCandidate;
        let vid = null;
        if (exp) {
          const vk = videoKey(exp.url);
          if (!vk.startsWith('yt:')) return null; // نقر على مصدر غير يوتيوب لا ينبغي أن ينفّذ YouTube بديلًا
          vid = vk.slice(3);
        } else {
          const cands = store.getCandidates(ctx.tabId);
          for (const c of cands) {
            const vk = videoKey(c.url);
            if (vk.startsWith('yt:')) { vid = vk.slice(3); break; }
          }
        }
        if (!vid || !/^[\w-]{11}$/.test(vid)) return null;
        const yt = await fetchYtCaptions(vid);
        if (!yt || !yt.cues || !yt.cues.length) return null;
        return { cues: yt.cues, tracks: [{ lang: '', label: yt.source || 'YouTube', cues: yt.cues }], meta: { count: 1 } };
      },
    },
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

/** جلب مسار ترجمة HLS كاملًا: playlist ← مقاطع VTT ← دمج مع X-TIMESTAMP-MAP. */
async function cuesFromSubtitlePlaylist(playlistUrl, lang, label) {
  const plRes = await fetchText(playlistUrl);
  const pl = parseM3u8(plRes.text, playlistUrl);
  const segments = (pl.segments || []).slice(0, LIMITS.HLS_MAX_SEGMENTS);
  if (!segments.length) {
    return parseSubtitle(plRes.text, playlistUrl);
  }
  const cueArrays = [];
  let failed = 0;
  const queue = segments.slice();
  const workers = Array.from({ length: Math.min(LIMITS.HLS_CONCURRENCY, queue.length) }, async () => {
    while (queue.length) {
      const seg = queue.shift();
      if (!seg) break;
      try {
        const res = await fetchText(seg.uri, { timeout: 15000 });
        let cues = parseSubtitle(res.text, seg.uri);
        // خريطة الزمن الخاصة بالمقطع تُفضَّل على خريطة قائمة التشغيل
        const segMap = res.text.match(/X-TIMESTAMP-MAP=([^\s"']+)/i);
        const raw = (segMap && segMap[1]) || pl.timestampMapRaw;
        const off = parseTimestampMap(raw);
        if (off !== null) cues = applyTimestampMap(cues, off);
        cueArrays.push(cues);
      } catch {
        failed++;
      }
    }
  });
  await Promise.all(workers);
  const cues = mergeCues(cueArrays);
  if (failed > 0 && cues.length) {
    cues.failedSegments = failed; // يظهر في الواجهة كتحذير اكتمال
  }
  return cues;
}

/* ============ تشغيل مهمة ============ */

export async function runExtraction(tabId, { candidateId } = {}) {
  const context = store.getContext(tabId);
  const profile = context ? getProfileForUrl(context.url) : null;
  const all = store.getCandidates(tabId);
  const explicitCandidate = candidateId ? all.find((c) => c.id === candidateId) || null : null;
  const candidate = explicitCandidate || all[0] || null;

  const jobId = 'job-' + Date.now().toString(36) + '-' + (++jobSeq).toString(36);
  const job = {
    id: jobId,
    tabId,
    platform: profile ? profile.id : null,
    pageUrl: context?.url || '',
    title: (context?.title || '').slice(0, 160),
    candidate: candidate ? { id: candidate.id, url: candidate.url, kind: candidate.kind } : null,
    status: 'running',
    startedAt: Date.now(),
    trace: [],
    tracks: [],
    handoff: null,
    error: null,
  };
  jobs.set(jobId, job);
  jobs.set('last:' + tabId, job);

  broadcast(tabId, { type: MSG.JOB_UPDATE, job: publicJob(job) });
  startKeepAlive();

  try {
    const ctx = { tabId, candidate, explicitCandidate, profile, store };
    const levels = buildLevels(ctx);
    const pipeline = createPipeline(levels);
    const result = await pipeline.run(ctx, {
      onLevel: (entry) => {
        job.trace = [...job.trace.filter((t) => t.id !== entry.id), entry];
        broadcast(tabId, { type: MSG.JOB_UPDATE, job: publicJob(job) });
      },
    });
    job.trace = result.trace;
    job.tracks = result.tracks;
    if (result.cues.length > 0) {
      job.status = 'done';
      job.source = result.source;
      job.warning = result.cues.failedSegments ? 'تعذر جلب ' + result.cues.failedSegments + ' مقطع ترجمة — الناتج قد يكون ناقصًا' : null;
      await pushHistory({
        id: job.id,
        ts: job.startedAt,
        platform: job.platform,
        title: job.title || job.pageUrl,
        source: result.source,
        tracks: result.tracks.map((t) => ({ lang: t.lang, label: t.label, cues: t.cues.length })),
      });
    } else {
      job.status = 'needs-input';
      try {
        job.handoff = await buildHandoff(tabId, { candidateId });
      } catch (e) {
        job.handoff = null;
        job.error = 'تعذر تجهيز مسار Colab: ' + (e && e.message ? e.message : e);
      }
    }
  } catch (err) {
    job.status = 'failed';
    job.error = err && err.message ? String(err.message) : String(err);
  } finally {
    stopKeepAlive();
    jobs.delete(jobId); // الذاكرة: نبقي فقط ملخص آخر مهمة لكل تبويب
    broadcast(tabId, { type: MSG.JOB_UPDATE, job: publicJob(job) });
  }
  return job;
}

/** نسخة للبث: المسارات كاملة (تحتاجها اللوحة للتنزيل) — المشاهدة عبر قناة الإضافة فقط. */
function publicJob(job) {
  return JSON.parse(
    JSON.stringify({
      ...job,
      tracks: (job.tracks || []).map((t) => ({ lang: t.lang, label: t.label, cues: t.cues })),
    })
  );
}

/* ============ مسار Colab ============ */

export async function buildHandoff(tabId, { candidateId } = {}) {
  const context = store.getContext(tabId);
  const profile = context ? getProfileForUrl(context.url) : null;
  const settings = await getSettings();
  const cands = store.getCandidates(tabId);
  const eme = store.getEme(tabId);
  const chosen = candidateId ? cands.find((c) => c.id === candidateId) : null;

  // المرشّح المختار أولًا، ثم أفضل متاح: مباشر ثم HLS
  const prefer = (pred) => (chosen && pred(chosen) ? chosen : cands.find(pred));
  const direct = prefer((c) => c.kind === 'media' && !c.drmSuspected);
  const hls = prefer((c) => c.kind === 'hls');
  let videoPlan;

  const drmVendors = cands.filter((c) => c.drmVendor).map((c) => c.drmVendor);
  const drmLabel = [...new Set([...eme, ...drmVendors])].filter(Boolean).join(', ') || 'DRM';

  if (direct && !direct.url.startsWith('https://www.youtube.com/watch?')) {
    videoPlan = { mode: 'fetch', url: direct.url, filename: filenameFromUrl(direct.url), meta: direct.meta || null };
  } else if (hls) {
    if (hls.drmSuspected) {
      videoPlan = { mode: 'blocked', reason: 'المحتوى محمي بـ DRM (' + drmLabel + ') — لا يمكن استخراجه أو تنزيله، وهذا التصميم مقصود: لا نتجاوز الحمايات.' };
    } else {
      videoPlan = { mode: 'ytdlp', url: hls.url, reason: 'بث HLS: استخدم yt-dlp للتنزيل ثم ارفع الملف إلى Colab.' };
    }
  } else if (chosen && chosen.drmSuspected) {
    videoPlan = { mode: 'blocked', reason: 'المرشّح المختار محتوى محمي بـ DRM (' + drmLabel + ') — لا يمكن تنزيله.' };
  } else if (eme.length || drmVendors.length) {
    videoPlan = { mode: 'blocked', reason: 'رُصد استخدام ' + drmLabel + ' ولا يوجد مصدر فيديو قابل للتنزيل — المحتوى محمي.' };
  } else if (direct) {
    videoPlan = { mode: 'ytdlp', url: direct.url, reason: 'هذا الفيديو بلا ترجمة منشورة — افتح أداة التفريغ الصوتي (Colab) أو فرّغه يدويًا.' };
  } else {
    videoPlan = { mode: 'none', reason: 'لم يُرصد أي فيديو بعد — شغّل الفيديو في الصفحة بضع ثوانٍ ثم أعد المحاولة.' };
  }

  let langHint = settings.langHint || 'auto';
  if (langHint === 'auto') {
    const arRatio = arabicRatio((context?.title || '') + ' ' + (context?.url || ''));
    langHint = arRatio > 0.3 ? 'ar' : profile?.defaultLang || 'ar';
  }
  const model = suggestModel(langHint, 'accurate', 15);

  const originOf = (u) => { try { return u ? new URL(u).origin + '/' : ''; } catch { return ''; } };
  const targetUrl = (hls || direct || chosen || {}).url || '';
  const refererUrl = profile ? 'https://' + profile.domains[0] + '/' : (originOf(chosen?.meta?.frameUrl) || originOf(context?.url));
  const ytDlpCmd = isSafeCommandUrl(targetUrl)
    ? 'yt-dlp --add-header "User-Agent: ' + effectiveUA() + '" --referer ' +
      shellQuote(refererUrl) +
      ' -o ' + shellQuote('lesson.%(ext)s') + ' ' + shellQuote(targetUrl)
    : 'yt-dlp -o ' + shellQuote('lesson.%(ext)s') + ' ' + shellQuote('الصق رابط الفيديو هنا');

  const extVersion = (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.getManifest && chrome.runtime.getManifest().version) || '1.8.32';
  const jobJson = {
    app: 'SubExtract',
    version: extVersion,
    platform: profile ? profile.id : null,
    pageUrl: context?.url || '',
    videoUrl: targetUrl,
    langHint,
    pref: 'accurate',
    model: model.model,
    params: TRANSCRIBE_PARAMS,
    initialPrompt: INITIAL_PROMPTS[langHint] || '',
    createdAt: new Date().toISOString(),
  };

  return {
    videoPlan,
    drmBlocked: videoPlan.mode === 'blocked',
    langHint,
    model,
    ytDlpCmd,
    ffmpegAudioCmd: 'ffmpeg -i lesson.mp4 -vn -ac 1 -ar 16000 lesson_audio.wav',
    jobJson,
    matrixNote: MODEL_MATRIX[langHint] ? MODEL_MATRIX[langHint].note : MODEL_MATRIX.auto.note,
  };
}

/* ============ خدمات التنزيل ============ */

const EXT_MIME = { md: 'text/markdown', vtt: 'text/vtt', srt: 'application/x-subrip', txt: 'text/plain', json: 'application/json', ipynb: 'application/x-ipynb+json', csv: 'text/csv', ass: 'text/x-ssa' };

/** يحدد نوع MIME من امتداد الملف. السبب: Chrome يستبدل الامتداد بـ .txt إذا لم يطابق MIME الامتداد المطلوب. */
export function mimeForFilename(filename, fallback = 'text/plain') {
  const m = /\.([a-z0-9]+)$/i.exec(String(filename || ''));
  return (m && EXT_MIME[m[1].toLowerCase()]) || fallback;
}

export async function downloadTextFile(filename, text, mime = 'text/plain', subdir = '') {
  mime = mimeForFilename(filename, mime);
  const url = 'data:' + mime + ';charset=utf-8,' + encodeURIComponent(text);
  const rel = (subdir ? sanitizeFilename(subdir, 'course') + '/' : '') + sanitizeFilename(filename, 'file');
  return new Promise((resolve, reject) => {
    chrome.downloads.download(
      {
        url,
        filename: 'SubExtract/' + rel,
        saveAs: false,
        conflictAction: 'uniquify',
      },
      (downloadId) => {
        if (chrome.runtime.lastError) return reject(new Error(chrome.runtime.lastError.message));
        resolve(downloadId);
      }
    );
  });
}

/** بناء ملفات الترجمات من مسارات المهمة — خدمة عديمة الحالة (اللوحة ترسل البيانات). */
export function buildSubtitleText(tracks, { format = 'srt', trackIndex = 0, clean = false, secondIndex = null } = {}) {
  let track = tracks && tracks[Math.min(trackIndex, tracks.length - 1)];
  if (!track || !Array.isArray(track.cues) || !track.cues.length) throw new Error('لا توجد مؤقتات للتصدير');
  if (clean) track = { ...track, cues: cleanCues(track.cues) };
  // ترجمة ثنائية اللغة: مسار ثانٍ يُدمج سطرًا تحت سطر مع المسار المختار.
  if (secondIndex != null && tracks[secondIndex] && secondIndex !== trackIndex && Array.isArray(tracks[secondIndex].cues) && tracks[secondIndex].cues.length) {
    const second = clean ? cleanCues(tracks[secondIndex].cues) : tracks[secondIndex].cues;
    track = { ...track, cues: mergeBilingual(track.cues, second) };
  }
  if (format === 'ass') return cuesToAss(track.cues, track.title || track.label || 'Subtitles');
  if (format === 'vtt') return cuesToVtt(track.cues);
  if (format === 'txt') return cuesToTxt(track.cues);
  if (format === 'txtt') return cuesToTxtTimed(track.cues);
  if (format === 'json') return cuesToJson(track.cues);
  if (format === 'csv') return cuesToCsv(track.cues);
  if (format === 'md') return cuesToMarkdown(track.cues, (track.title || track.label || 'Transcript'));
  return cuesToSrt(track.cues);
}

export function latestJobForTab(tabId) {
  return jobs.get('last:' + tabId) || null;
}

export function pruneTabJobs(tabId) {
  jobs.delete('last:' + tabId);
}
