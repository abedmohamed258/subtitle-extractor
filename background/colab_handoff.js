/**
 * background/colab_handoff.js — بناء خطة الفيديو وتسليم Colab الآمن لـ Whisper.
 */

import { STORE, DEFAULT_SETTINGS } from '../core/constants.js';
import { toWindowsUA, arabicRatio } from '../core/classify.js';
import { safeFileName } from '../core/format.js';
import { getProfileForUrl } from '../core/profiles.js';
import { suggestModel, INITIAL_PROMPTS, TRANSCRIBE_PARAMS, MODEL_MATRIX } from '../core/models.js';
import * as store from './sniffer_store.js';

export function shellQuote(s) {
  return "'" + String(s || '').replace(/'/g, `'\\''`) + "'";
}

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

function filenameFromUrl(url, fallback = 'video') {
  try {
    const seg = decodeURIComponent(new URL(url).pathname.split('/').pop() || '');
    return safeFileName(seg, fallback, 80);
  } catch {
    return fallback;
  }
}

function effectiveUA() {
  const ua = navigator.userAgent || '';
  const isLinux = /linux/i.test(navigator.platform || '') && !/android/i.test(ua);
  return isLinux ? toWindowsUA(ua) : ua;
}

async function getSettings() {
  return new Promise((resolve) => {
    chrome.storage.local.get([STORE.SETTINGS], (o = {}) => resolve({ ...DEFAULT_SETTINGS, ...(o[STORE.SETTINGS] || {}) }));
  });
}

function resolveVideoPlan({ chosen, direct, hls, drmLabel, hasDrm }) {
  if (direct && !direct.url.startsWith('https://www.youtube.com/watch?')) {
    return { mode: 'fetch', url: direct.url, filename: filenameFromUrl(direct.url), meta: direct.meta || null };
  }
  if (hls) {
    return hls.drmSuspected
      ? { mode: 'blocked', reason: 'المحتوى محمي بـ DRM (' + drmLabel + ') — لا يمكن استخراجه أو تنزيله، وهذا التصميم مقصود: لا نتجاوز الحمايات.' }
      : { mode: 'ytdlp', url: hls.url, reason: 'بث HLS: استخدم yt-dlp للتنزيل ثم ارفع الملف إلى Colab.' };
  }
  if (chosen && chosen.drmSuspected) {
    return { mode: 'blocked', reason: 'المرشّح المختار محتوى محمي بـ DRM (' + drmLabel + ') — لا يمكن تنزيله.' };
  }
  if (hasDrm) {
    return { mode: 'blocked', reason: 'رُصد استخدام ' + drmLabel + ' ولا يوجد مصدر فيديو قابل للتنزيل — المحتوى محمي.' };
  }
  if (direct) {
    return { mode: 'ytdlp', url: direct.url, reason: 'هذا الفيديو بلا ترجمة منشورة — افتح أداة التفريغ الصوتي (Colab) أو فرّغه يدويًا.' };
  }
  return { mode: 'none', reason: 'لم يُرصد أي فيديو بعد — شغّل الفيديو في الصفحة بضع ثوانٍ ثم أعد المحاولة.' };
}

export function injectColabConfig(rawNbText, cfg) {
  const nb = JSON.parse(rawNbText);
  if (!cfg || !cfg.url || !Array.isArray(nb.cells)) return rawNbText;
  const payload = JSON.stringify({
    url: String(cfg.url || ''),
    audioUrl: String(cfg.audioUrl || ''),
    referer: String(cfg.referer || ''),
    lang: String(cfg.lang || 'ar'),
    title: String(cfg.title || 'lesson').slice(0, 80),
  });
  for (const cell of nb.cells) {
    if (cell.cell_type !== 'code' || !Array.isArray(cell.source)) continue;
    cell.source = cell.source.map((line) => {
      if (/^INPUT\s*=/.test(line)) return `INPUT = ${JSON.stringify(payload)}  # @param {type:"string"}\n`;
      if (/^LANGUAGE\s*=/.test(line) && /^(auto|ar|en)$/.test(String(cfg.lang || ''))) {
        return `LANGUAGE = ${JSON.stringify(String(cfg.lang))}  # @param ["auto", "ar", "en"]\n`;
      }
      return line;
    });
  }
  return JSON.stringify(nb, null, 1);
}

export async function buildHandoff(tabId, { candidateId } = {}) {
  const context = store.getContext(tabId);
  const profile = context ? getProfileForUrl(context.url) : null;
  const settings = await getSettings();
  const cands = store.getCandidates(tabId);
  const eme = store.getEme(tabId);
  const chosen = candidateId ? cands.find((c) => c.id === candidateId) : null;
  const prefer = (pred) => (chosen && pred(chosen) ? chosen : cands.find(pred));
  const direct = prefer((c) => c.kind === 'media' && !c.drmSuspected);
  const hls = prefer((c) => c.kind === 'hls');
  const drmVendors = cands.filter((c) => c.drmVendor).map((c) => c.drmVendor);
  const drmLabel = [...new Set([...eme, ...drmVendors])].filter(Boolean).join(', ') || 'DRM';

  const videoPlan = resolveVideoPlan({ chosen, direct, hls, drmLabel, hasDrm: Boolean(eme.length || drmVendors.length) });

  let langHint = settings.langHint || 'auto';
  if (langHint === 'auto') {
    const arRatio = arabicRatio((context?.title || '') + ' ' + (context?.url || ''));
    langHint = arRatio > 0.3 ? 'ar' : profile?.defaultLang || 'ar';
  }
  const model = suggestModel(langHint, 'accurate', 15);
  const originOf = (u) => { try { return u ? new URL(u).origin + '/' : ''; } catch { return ''; } };
  const targetUrl = (hls || direct || chosen || {}).url || '';
  const audioCand = cands.find((c) => !c.drmSuspected && ((c.ct || '').startsWith('audio/') || /\.(mp3|m4a|aac|ogg|wav|opus)(?:[?#]|$)/i.test(c.url || '')));
  const audioUrl = audioCand ? audioCand.url : '';
  const refererUrl = originOf(chosen?.meta?.frameUrl) || originOf(context?.url) || (profile ? 'https://' + profile.domains[0] + '/' : '');
  const ytDlpCmd = isSafeCommandUrl(targetUrl)
    ? 'yt-dlp --add-header "User-Agent: ' + effectiveUA() + '" --referer ' + shellQuote(refererUrl) + ' -o ' + shellQuote('lesson.%(ext)s') + ' ' + shellQuote(targetUrl)
    : 'yt-dlp -o ' + shellQuote('lesson.%(ext)s') + ' ' + shellQuote('الصق رابط الفيديو هنا');

  const extVersion = (typeof chrome !== 'undefined' && chrome.runtime?.getManifest?.().version) || '2.3.2';
  return {
    videoPlan,
    audioUrl,
    drmBlocked: videoPlan.mode === 'blocked',
    refererUrl,
    langHint,
    model,
    ytDlpCmd,
    ffmpegAudioCmd: 'ffmpeg -i lesson.mp4 -vn -ac 1 -ar 16000 lesson_audio.wav',
    jobJson: {
      app: 'CourseStudio', version: extVersion, platform: profile ? profile.id : null, pageUrl: context?.url || '',
      videoUrl: targetUrl, langHint, pref: 'accurate', model: model.model, params: TRANSCRIBE_PARAMS,
      initialPrompt: INITIAL_PROMPTS[langHint] || '', createdAt: new Date().toISOString(),
    },
    matrixNote: MODEL_MATRIX[langHint] ? MODEL_MATRIX[langHint].note : MODEL_MATRIX.auto.note,
  };
}
