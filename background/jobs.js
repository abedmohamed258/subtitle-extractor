/**
 * background/jobs.js — منسّق مهام الاستخراج وخدمات التصدير والسجل.
 * يستورد مكوّناتها المعزولة ويُعيد تصدير الواجهات المتوقعة في الاختبارات والدفعات.
 */

import { LIMITS, MSG, STORE } from '../core/constants.js';
import { createPipeline } from '../core/pipeline.js';
import { parseSubtitle, cuesToSrt, cuesToVtt, cuesToTxt, cuesToTxtTimed, cuesToJson, cuesToCsv, cuesToMarkdown, cuesToAss, mergeBilingual, cleanCues, safeFileName } from '../core/format.js';
import { getProfileForUrl } from '../core/profiles.js';
import * as store from './sniffer_store.js';
import { HTTPError, fetchText } from './http_client.js';
import { startKeepAlive, stopKeepAlive } from './keepalive.js';
import { buildHandoff, shellQuote, isSafeCommandUrl } from './colab_handoff.js';
import { buildLevels } from './extraction_levels.js';

export { HTTPError, fetchText, startKeepAlive, stopKeepAlive, buildHandoff, shellQuote, isSafeCommandUrl };

const jobs = new Map();
let jobSeq = 0;
let historyChain = Promise.resolve();

function pushHistory(entry) {
  historyChain = historyChain.then(() => new Promise((resolve) => {
    chrome.storage.local.get([STORE.HISTORY], (o = {}) => {
      const list = Array.isArray(o[STORE.HISTORY]) ? o[STORE.HISTORY] : [];
      list.unshift(entry);
      while (list.length > LIMITS.HISTORY_MAX) list.pop();
      chrome.storage.local.set({ [STORE.HISTORY]: list }, () => {
        if (chrome.runtime.lastError) console.warn('[SubExtract] تعذر حفظ السجل:', chrome.runtime.lastError.message);
        resolve(true);
      });
    });
  }), () => false);
  return historyChain;
}

let panelPusher = null;
export function setPanelPusher(fn) {
  panelPusher = fn;
}

function notifyPanel(tabId, msg) {
  try {
    if (panelPusher) panelPusher(tabId, { type: 'panel-push', msg });
  } catch { /* المنفذ مغلق */ }
}

function publicJob(job) {
  return JSON.parse(JSON.stringify({
    ...job,
    tracks: (job.tracks || []).map((t) => ({ lang: t.lang, label: t.label, cues: t.cues })),
  }));
}

export async function runExtraction(tabId, { candidateId } = {}) {
  const context = store.getContext(tabId);
  const profile = context ? getProfileForUrl(context.url) : null;
  const all = store.getCandidates(tabId);
  const explicitCandidate = candidateId ? all.find((c) => c.id === candidateId) || null : null;
  const candidate = explicitCandidate || all[0] || null;

  const jobId = 'job-' + Date.now().toString(36) + '-' + (++jobSeq).toString(36);
  const job = {
    id: jobId, tabId, platform: profile ? profile.id : null, pageUrl: context?.url || '',
    title: (context?.title || '').slice(0, 160),
    candidate: candidate ? { id: candidate.id, url: candidate.url, kind: candidate.kind } : null,
    status: 'running', startedAt: Date.now(), trace: [], tracks: [], handoff: null, error: null,
  };
  jobs.set(jobId, job);
  jobs.set('last:' + tabId, job);

  notifyPanel(tabId, { type: MSG.JOB_UPDATE, job: publicJob(job) });
  startKeepAlive();

  try {
    const ctx = { tabId, candidate, explicitCandidate, profile, store };
    const result = await createPipeline(buildLevels(ctx)).run(ctx, {
      onLevel: (entry) => {
        job.trace = [...job.trace.filter((t) => t.id !== entry.id), entry];
        notifyPanel(tabId, { type: MSG.JOB_UPDATE, job: publicJob(job) });
      },
    });
    job.trace = result.trace;
    job.tracks = result.tracks;
    if (result.cues.length > 0) {
      job.status = 'done';
      job.source = result.source;
      job.warning = result.cues.failedSegments ? 'تعذر جلب ' + result.cues.failedSegments + ' مقطع ترجمة — الناتج قد يكون ناقصًا' : null;
      await pushHistory({
        id: job.id, ts: job.startedAt, platform: job.platform, title: job.title || job.pageUrl,
        source: result.source, tracks: result.tracks.map((t) => ({ lang: t.lang, label: t.label, cues: t.cues.length })),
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
    jobs.delete(jobId);
    notifyPanel(tabId, { type: MSG.JOB_UPDATE, job: publicJob(job) });
  }
  return job;
}

const EXT_MIME = { md: 'text/markdown', vtt: 'text/vtt', srt: 'application/x-subrip', txt: 'text/plain', json: 'application/json', ipynb: 'application/x-ipynb+json', csv: 'text/csv', ass: 'text/x-ssa' };

export function mimeForFilename(filename, fallback = 'text/plain') {
  const m = /\.([a-z0-9]+)$/i.exec(String(filename || ''));
  return (m && EXT_MIME[m[1].toLowerCase()]) || fallback;
}

export async function downloadTextFile(filename, text, mime = 'text/plain', subdir = '') {
  mime = mimeForFilename(filename, mime);
  const url = 'data:' + mime + ';charset=utf-8,' + encodeURIComponent(text);
  const cleanName = (n, fb) => {
    const seg = decodeURIComponentSafe(String(n || '').split('?')[0].split('#')[0].split('/').pop() || '');
    return safeFileName(seg, fb, 80);
  };
  const rel = (subdir ? cleanName(subdir, 'course') + '/' : '') + cleanName(filename, 'file');
  return new Promise((resolve, reject) => {
    chrome.downloads.download({ url, filename: 'SubExtract/' + rel, saveAs: false, conflictAction: 'uniquify' }, (id) => {
      if (chrome.runtime.lastError) return reject(new Error(chrome.runtime.lastError.message));
      resolve(id);
    });
  });
}

function decodeURIComponentSafe(s) {
  try { return decodeURIComponent(s); } catch { return s; }
}

export function buildSubtitleText(tracks, { format = 'srt', trackIndex = 0, clean = false, secondIndex = null } = {}) {
  let track = tracks && tracks[Math.min(trackIndex, tracks.length - 1)];
  if (!track || !Array.isArray(track.cues) || !track.cues.length) throw new Error('لا توجد مؤقتات للتصدير');
  if (clean) track = { ...track, cues: cleanCues(track.cues) };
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
