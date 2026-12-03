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
import { waitForTabLoad } from '../tab_wait.js';

const COLAB_GITHUB_NB_URL = 'https://colab.research.google.com/github/abedmohamed258/subtitle-extractor/blob/main/colab/Whisper_T4_Subtitles.ipynb';
const GITHUB_API_NB = 'https://api.github.com/repos/abedmohamed258/subtitle-extractor/contents/colab/Whisper_T4_Subtitles.ipynb?ref=main';
let cachedPublicRepo = null;

async function isPublicGithubNotebook() {
  if (cachedPublicRepo === true) return true;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 2200);
  try {
    const res = await fetch(GITHUB_API_NB, { signal: ctrl.signal, headers: { Accept: 'application/vnd.github+json' } });
    if (res.status === 200) {
      cachedPublicRepo = true;
      return true;
    }
    return false;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

function colabFillInputInPage(payload) {
  const walk = (root, fn) => {
    const stack = [root];
    const seen = new Set();
    let guard = 0;
    while (stack.length && guard++ < 400) {
      const r = stack.pop();
      if (!r || seen.has(r)) continue;
      seen.add(r);
      try {
        const res = fn(r);
        if (res) return res;
        for (const el of r.querySelectorAll('*')) {
          if (el.shadowRoot && !seen.has(el.shadowRoot)) stack.push(el.shadowRoot);
        }
      } catch { /* تجاهل */ }
    }
    return null;
  };
  const target = walk(document, (r) => {
    for (const inp of r.querySelectorAll('input')) {
      const ph = (inp.getAttribute('placeholder') || '').toLowerCase();
      const al = (inp.getAttribute('aria-label') || '').toLowerCase();
      const nm = (inp.getAttribute('name') || '').toLowerCase();
      if (ph.includes('insert text') || al === 'input' || nm === 'input') return inp;
    }
    return null;
  });
  if (!target) return false;
  try {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    if (setter) setter.call(target, payload);
    else target.value = payload;
    target.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
    target.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
    target.dispatchEvent(new Event('blur', { bubbles: true, composed: true }));
    return true;
  } catch {
    return false;
  }
}

async function openAndFillColabTab(payload) {
  const tab = await chrome.tabs.create({ url: COLAB_GITHUB_NB_URL, active: true });
  try {
    await waitForTabLoad(tab.id, 15000);
    for (let i = 0; i < 20; i++) {
      try {
        const [r] = await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          world: 'MAIN',
          func: colabFillInputInPage,
          args: [payload],
        });
        if (r && r.result) return { openedTab: true, filled: true };
      } catch { /* ننتظر جاهزية المحرر */ }
      await new Promise((res) => setTimeout(res, 600));
    }
  } catch { /* اكتفى بفتح التبويب */ }
  return { openedTab: true, filled: false };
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
            const cfg = msg.config?.url ? JSON.stringify(msg.config) : '';
            if (msg.autoFill && cfg) {
              const res = await openAndFillColabTab(cfg);
              sendResponse({ ok: true, mode: 'github', colabUrl: COLAB_GITHUB_NB_URL, ...res });
              return;
            }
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
