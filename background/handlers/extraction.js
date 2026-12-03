/**
 * background/handlers/extraction.js — تشغيل الاستخراج الفردي وتنزيل الترجمات والتشخيص والسجل.
 */

import { MSG, STORE } from '../../core/constants.js';
import { extForFormat, safeFileName } from '../../core/format.js';
import { videoKey } from '../../core/group.js';
import { libPut } from '../../core/library.js';
import * as store from '../sniffer_store.js';
import { runExtraction, downloadTextFile, buildSubtitleText, mimeForFilename } from '../jobs.js';
import { injectColabConfig } from '../colab_handoff.js';
import { fetchYtCaptions } from '../yt_batch.js';

const COLAB_GITHUB_NB_URL = 'https://colab.research.google.com/github/abedmohamed258/subtitle-extractor/blob/main/colab/Whisper_T4_Subtitles.ipynb';
const GITHUB_API_NB = 'https://api.github.com/repos/abedmohamed258/subtitle-extractor/contents/colab/Whisper_T4_Subtitles.ipynb?ref=main';
let cachedPublicRepo = null;

async function isPublicGithubNotebook() {
  if (cachedPublicRepo !== null) return cachedPublicRepo;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 2200);
  try {
    const res = await fetch(GITHUB_API_NB, { signal: ctrl.signal, headers: { Accept: 'application/vnd.github+json' } });
    cachedPublicRepo = res.status === 200;
    return cachedPublicRepo;
  } catch {
    cachedPublicRepo = false;
    return false;
  } finally {
    clearTimeout(timer);
  }
}

export function registerExtractionRoutes(routes) {
  routes.set(MSG.YT_FETCH_ONE, {
    extOnly: true,
    handle(msg, sender, sendResponse) {
      fetchYtCaptions(String(msg.videoId || ''))
        .then((r) => sendResponse({ title: r.title, duration: r.duration || null, source: r.source, error: r.error, cues: r.cues || null }))
        .catch((e) => sendResponse({ error: String((e && e.message) || e) }));
      return true;
    },
  });

  routes.set(MSG.EXTRACT, {
    extOnly: true,
    handle(msg, sender, sendResponse) {
      const tabId = typeof msg.tabId === 'number' ? msg.tabId : sender?.tab?.id;
      if (typeof tabId !== 'number') { sendResponse({ error: 'no-tab' }); return false; }
      store.hydrateTab(tabId)
        .then(() => runExtraction(tabId, { candidateId: msg.candidateId }))
        .catch((e) => console.warn('[SubExtract] فشل الاستخراج:', e));
      sendResponse({ started: true });
      return false;
    },
  });

  routes.set(MSG.DOWNLOAD_SUBS, {
    extOnly: true,
    handle(msg, sender, sendResponse) {
      (async () => {
        try {
          const text = buildSubtitleText(msg.tracks, {
            format: msg.format,
            trackIndex: msg.trackIndex || 0,
            clean: !!msg.clean,
            secondIndex: msg.secondIndex == null ? null : Number(msg.secondIndex),
          });
          const rawBase = String(msg.baseName || 'subtitles').replace(/\.(mp4|m3u8|mpd|webm|vtt|srt)$/i, '');
          const name = safeFileName(rawBase, 'lesson', 70) + '.' + extForFormat(msg.format);
          await downloadTextFile(name, text, mimeForFilename(name, 'text/plain'));
          try {
            const tr = msg.tracks[Math.min(msg.trackIndex || 0, msg.tracks.length - 1)];
            const pageUrl = typeof msg.pageUrl === 'string' ? msg.pageUrl : '';
            const vk = pageUrl ? videoKey(pageUrl) : '';
            const videoId = vk.startsWith('yt:') ? vk.slice(3) : '';
            await libPut({ title: msg.baseName || 'subtitles', url: pageUrl, videoId, source: tr.label || '', cues: tr.cues });
          } catch { /* المكتبة اختيارية */ }
          sendResponse({ ok: true, name });
        } catch (e) {
          sendResponse({ error: e && e.message ? e.message : String(e) });
        }
      })();
      return true;
    },
  });

  routes.set(MSG.DOWNLOAD_NOTEBOOK, {
    extOnly: true,
    handle(msg, sender, sendResponse) {
      (async () => {
        try {
          if (msg.openColab && await isPublicGithubNotebook()) {
            sendResponse({ ok: true, mode: 'github', colabUrl: COLAB_GITHUB_NB_URL });
            return;
          }
          const nb = msg.name === 'audio' && !msg.config?.url ? 'Whisper_Audio_To_Subtitles.ipynb' : 'Whisper_T4_Subtitles.ipynb';
          const res = await fetch(chrome.runtime.getURL('colab/' + nb));
          const raw = await res.text();
          const finalBody = msg.config?.url ? injectColabConfig(raw, msg.config) : raw;
          const dlName = msg.config?.url
            ? safeFileName('CourseStudio_' + (msg.config.title || 'lesson'), 'CourseStudio_lesson', 55) + '.ipynb'
            : nb;
          await downloadTextFile(dlName, finalBody, 'application/octet-stream');
          sendResponse({ ok: true, mode: 'downloaded', filename: dlName, colabUrl: 'https://colab.research.google.com/' });
        } catch (e) {
          sendResponse({ error: String(e) });
        }
      })();
      return true;
    },
  });

  routes.set(MSG.EXPORT_DIAGNOSTICS, {
    extOnly: true,
    handle(msg, sender, sendResponse) {
      (async () => {
        try {
          const data = store.exportAll();
          await downloadTextFile('subextract-diagnostics.json', JSON.stringify(data, null, 2), 'application/json');
          sendResponse({ ok: true });
        } catch (e) {
          sendResponse({ error: String(e) });
        }
      })();
      return true;
    },
  });

  routes.set(MSG.CLEAR_HISTORY, {
    extOnly: true,
    handle(msg, sender, sendResponse) {
      chrome.storage.local.set({ [STORE.HISTORY]: [] }, () => sendResponse({ ok: true }));
      return true;
    },
  });
}
