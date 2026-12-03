/**
 * background/service_worker.js — نقطة الدخول وموجّه الرسائل.
 *
 * مبدأ التصميم: الخلفية خفيفة، بلا حالة دائمة (المهام في الذاكرة، والسجل في التخزين).
 * كل المستمعين يُسجَّلون في المستوى الأعلى (شرط MV3).
 *
 * قناتان للواجهات:
 *  - الرسائل (chrome.runtime.onMessage): طلب/رد.
 *  - منافذ (chrome.runtime.connect باسم panel:<tabId>): دفع تحديثات لحظية إلى اللوحة
 *    داخل الصفحة. المنافذ حصرية لأصل الامتداد فلا يمكن لأي سكربت في الصفحة تزويرها.
 */

import { MSG, DEFAULT_SETTINGS, STORE, isSupportedPageUrl } from '../core/constants.js';
import * as store from './sniffer_store.js';
import { syncSessionRules, clearTempDomainRules } from './rules_engine.js';
import { setPanelPusher, runExtraction, buildHandoff, downloadTextFile, buildSubtitleText, latestJobForTab, pruneTabJobs } from './jobs.js';
import { coursesForTab, runBatch, cancelBatch } from './batch.js';
import { runIbnBatch, cancelIbnBatch } from './ibn_batch.js';
import { parseIbnCourseUrl } from '../core/ibn.js';
import { helperTabs } from './yt_panel.js';
import { runYtBatch, cancelYtBatch, fetchYtCaptions } from './yt_batch.js';
import { getProfileForUrl } from '../core/profiles.js';
import { effectiveSettings } from '../core/settings.js';
import { libPut } from '../core/library.js';
import { cuesToVtt, extForFormat } from '../core/format.js';
import { videoKey } from '../core/group.js';

/* ============ التهيئة ============ */

chrome.runtime.onInstalled.addListener((details) => {
  chrome.storage.local.get([STORE.SETTINGS], (o = {}) => {
    // تثبيت جديد: الافتراضي. تحديث: نُبقي قيم المستخدم ونُكمل أي مفتاح جديد من الافتراضي (لا نفقد شيئًا).
    const cur = o[STORE.SETTINGS];
    if (!cur) chrome.storage.local.set({ [STORE.SETTINGS]: DEFAULT_SETTINGS });
    else if (typeof cur === 'object') {
      const merged = { ...DEFAULT_SETTINGS, ...cur };
      if (Object.keys(merged).length !== Object.keys(cur).length) chrome.storage.local.set({ [STORE.SETTINGS]: merged });
    }
  });
  syncSessionRules().catch((e) => console.warn('[SubExtract] فشل مزامنة قواعد الجلسة:', e));
  clearTempDomainRules().catch(() => {});
  if (details.reason === 'install') {
    console.info('[SubExtract] تم التثبيت. صلاحيات المضيف مقتصرة على المنصات الثماني.');
  }
});

chrome.runtime.onStartup.addListener(() => {
  syncSessionRules().catch((e) => console.warn('[SubExtract] فشل مزامنة قواعد الجلسة:', e));
});

chrome.storage.onChanged.addListener((ch, area) => {
  if (area === 'local' && ch.settings) syncSessionRules().catch(() => {});
});

// يُنفَّذ عند كل إقلاع بارد للخدمة (إقلاع المتصفح أو الاستيقاظ).
syncSessionRules().catch((e) => console.warn('[SubExtract] فشل مزامنة قواعد الجلسة:', e));

/* ============ اختصارات لوحة المفاتيح ============ */
chrome.commands.onCommand.addListener((command) => {
  chrome.tabs.query({ active: true, currentWindow: true }, ([tab]) => {
    if (!tab || typeof tab.id !== 'number') return;
    try {
      if (command === 'toggle-panel') {
        chrome.tabs.sendMessage(tab.id, { type: 'subex-toggle-panel' }, () => void chrome.runtime.lastError);
      } else if (command === 'quick-extract') {
        // إن كانت اللوحة مفتوحة (ولو مطوية)، أظهرها واطلب الاستخراج عبر منفذ الإضافة.
        if (panelPorts.has(tab.id)) {
          chrome.tabs.sendMessage(tab.id, { type: MSG.OPEN_PANEL }, () => void chrome.runtime.lastError);
          pushToPanel(tab.id, { type: 'panel-extract' });
        } else {
          chrome.tabs.sendMessage(tab.id, { type: 'subex-quick-extract' }, () => void chrome.runtime.lastError);
        }
      }
    } catch { /* تبويب بلا سكربت محتوى */ }
  });
});

chrome.tabs.onRemoved.addListener((tabId) => {
  store.pruneTab(tabId);
  pruneTabJobs(tabId);
  panelPorts.delete(tabId);
  clearTabFallback(tabId);
});

/* ============ منافذ اللوحة (دفع لحظي موثوق) ============ */

const panelPorts = new Map(); // tabId → Set<Port>

chrome.runtime.onConnect.addListener((port) => {
  const m = /^panel:(\d+)$/.exec(port.name || '');
  if (!m) return;
  const tabId = Number(m[1]);
  if (!panelPorts.has(tabId)) panelPorts.set(tabId, new Set());
  panelPorts.get(tabId).add(port);
  port.onDisconnect.addListener(() => {
    const set = panelPorts.get(tabId);
    if (!set) return;
    set.delete(port);
    if (!set.size) panelPorts.delete(tabId);
  });
});

function pushToPanel(tabId, msg) {
  const set = panelPorts.get(tabId);
  if (!set) return;
  for (const port of set) {
    try {
      port.postMessage(msg);
    } catch {
      /* منفذ ميت */
    }
  }
}

setPanelPusher(pushToPanel);

/* ============ بث التحديثات ============ */

const pushTimers = new Map();

function scheduleCandidatesPush(tabId) {
  if (pushTimers.has(tabId)) return;
  const t = setTimeout(() => {
    pushTimers.delete(tabId);
    const candidates = store.getCandidates(tabId);
    // الفقاعة تعدّ الترجمات فقط (بما فيها JSON المُتحقَّق من احتوائه ترجمات)، مع تمرير عدد الفيديوهات وحالة DRM
    const captions = candidates.filter((c) => c.kind === 'subtitle' || c.kind === 'json' || c.source === 'track');
    const drmBlocked = candidates.some((c) => c.drmSuspected) || store.getEme(tabId).length > 0;
    const msg = { type: MSG.CANDIDATES, count: captions.length, videoCount: candidates.length, drmBlocked, candidates };
    try {
      chrome.tabs.sendMessage(tabId, msg, () => void chrome.runtime.lastError);
    } catch {
      /* التبويب مغلق */
    }
    pushToPanel(tabId, { type: 'panel-push', msg });
  }, 1500);
  pushTimers.set(tabId, t);
}

/* مشغّل YouTube مضمّن أعاد ملف ترجمة فارغًا: نقرأ لوحة النص ونضيف النتيجة كمرشّح ترجمة VTT عادي. */
const embedFallbackDone = new Set();
function clearTabFallback(tabId) {
  const prefix = tabId + ':';
  for (const k of embedFallbackDone) {
    if (k.startsWith(prefix)) embedFallbackDone.delete(k);
  }
}
function panelFallbackForEmbed(tabId, url) {
  const m = /^https:\/\/www\.youtube\.com\/api\/timedtext\/([\w-]{11})\.([\w-]{1,12})\.(auto|manual)\.vtt$/.exec(String(url || ''));
  if (!m) return;
  const key = tabId + ':' + m[1]; // لكل تبويب وفيديو: يمنع التكرار داخل نفس الصفحة ويسمح عند التحديث
  if (embedFallbackDone.has(key)) return;
  embedFallbackDone.add(key);
  if (embedFallbackDone.size > 500) embedFallbackDone.clear();
  fetchYtCaptions(m[1])
    .then((r) => {
      if (!r.cues || !r.cues.length || !store.getContext(tabId)) return;
      store.addNet(tabId, [{ kind: 'fetch', url: 'https://www.youtube.com/api/timedtext/' + m[1] + '.' + m[2] + '.' + m[3] + '.vtt', status: 200, ct: 'text/vtt', body: cuesToVtt(r.cues), title: r.title || '' }]);
      scheduleCandidatesPush(tabId);
    })
    .catch(() => {});
}

/* ============ موجّه الرسائل ============ */

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || typeof msg !== 'object' || typeof msg.type !== 'string') return false;

  // الرسائل من صفحات الإضافة (popup/panel/options) لا تحمل sender.tab — تقبل tabId صريحًا.
  const fromExtPage = !!(sender && typeof sender.url === 'string' && sender.url.startsWith('chrome-extension://'));
  const tabId = fromExtPage && typeof msg.tabId === 'number' ? msg.tabId : sender && sender.tab && sender.tab.id != null ? sender.tab.id : typeof msg.tabId === 'number' ? msg.tabId : null;

  try {
    switch (msg.type) {
      case 'yt-fetch-one': {
        // من صفحات الإضافة فقط (لا من content scripts)
        if (sender.id !== chrome.runtime.id || !String(sender.url || '').startsWith('chrome-extension://' + chrome.runtime.id + '/')) { sendResponse({ error: 'غير مسموح' }); return false; }
        fetchYtCaptions(String(msg.videoId || ''))
          .then((r) => sendResponse({ title: r.title, duration: r.duration || null, source: r.source, error: r.error, cues: r.cues || null }))
          .catch((e) => sendResponse({ error: String((e && e.message) || e) }));
        return true;
      }

      case 'whoami': {
        if (tabId == null) {
          sendResponse({ tabId: null });
          return false;
        }
        sendResponse({ tabId });
        return false;
      }

      case MSG.PAGE_CONTEXT: {
        if (tabId == null) return false;
        // إصلاح محكمة المنطق #1: سياق الإطار الأعلى فقط هو المرجع — سياق الإطار
        // الفرعي (مشغّل داخل iframe) لا يمسح المخزن ولا يستبدل العنوان/العنوان.
        if (msg.isTop) {
          const prevCtx = store.getContext(tabId);
          if ((prevCtx && prevCtx.url !== msg.url) || msg.readyState === 'loading') {
            clearTabFallback(tabId);
          }
          store.setContext(tabId, { url: msg.url, title: msg.title || '', isTop: true, ts: Date.now() });
          scheduleCandidatesPush(tabId);
        }
        return false;
      }

      case MSG.NET: {
        if (tabId == null) return false;
        const entries = Array.isArray(msg.entries) ? msg.entries : [];
        store.addNet(tabId, entries.filter((e) => e && e.kind !== 'yt-empty'));
        for (const e of entries) if (e && e.kind === 'yt-empty' && !helperTabs.has(tabId)) panelFallbackForEmbed(tabId, e.url);
        scheduleCandidatesPush(tabId);
        return false;
      }

      case MSG.DOM: {
        if (tabId == null) return false;
        store.setDom(tabId, msg.report);
        scheduleCandidatesPush(tabId);
        return false;
      }

      case MSG.EME: {
        if (tabId == null) return false;
        store.setEme(tabId, msg.ks);
        scheduleCandidatesPush(tabId);
        return false;
      }

      case MSG.GET_STATUS: {
        if (tabId == null) {
          sendResponse({ error: 'no-tab' });
          return false;
        }
        const context = store.getContext(tabId);
        const profile = context ? getProfileForUrl(context.url) : null;
        chrome.storage.local.get([STORE.SETTINGS, STORE.HISTORY], (o = {}) => {
          sendResponse({
            context,
            platform: profile ? { id: profile.id, name: profile.name, color: profile.color, verified: profile.verified } : null,
            onSupportedSite: !!(context && isSupportedPageUrl(context.url)),
            candidates: store.getCandidates(tabId),
            eme: store.getEme(tabId),
            job: latestJobForTab(tabId) || null,
            settings: effectiveSettings({ ...DEFAULT_SETTINGS, ...(o[STORE.SETTINGS] || {}) }, safeHost(context && context.url)),
            history: (o[STORE.HISTORY] || []).slice(0, 10),
          });
        });
        return true;
      }

      case MSG.EXTRACT: {
        if (tabId == null) {
          sendResponse({ error: 'no-tab' });
          return false;
        }
        runExtraction(tabId, { candidateId: msg.candidateId }).catch((e) =>
          console.warn('[SubExtract] فشل الاستخراج:', e)
        );
        sendResponse({ started: true });
        return false;
      }

      case MSG.VIDEO_PLAN: {
        if (tabId == null) return false;
        buildHandoff(tabId, { candidateId: msg.candidateId })
          .then((h) => {
            const planUrl = h.videoPlan.url || msg.url || '';
            sendResponse({
              mode: h.videoPlan.mode,
              url: planUrl,
              filename: h.videoPlan.filename || 'video.mp4',
              reason: h.videoPlan.reason || '',
              originPattern: originPatternOf(planUrl),
              ytDlpCmd: h.ytDlpCmd,
              langHint: h.langHint,
              model: h.model,
            });
          })
          .catch((e) => sendResponse({ error: String(e) }));
        return true;
      }

      case MSG.COLAB_HANDOFF: {
        if (tabId == null) return false;
        buildHandoff(tabId, { candidateId: msg.candidateId })
          .then((h) => sendResponse(h))
          .catch((e) => sendResponse({ error: String(e) }));
        return true;
      }

      case 'pc-status': {
        const tid = sender && sender.tab && sender.tab.id;
        if (typeof tid !== 'number' || !msg.status || typeof msg.status !== 'object') return false;
        (async () => {
          try {
            const key = 'pc:' + tid;
            const cur = (await chrome.storage.session.get(key))[key] || {};
            const fid = String(sender.frameId || 0);
            cur[fid] = { ...msg.status, at: Date.now() };
            await chrome.storage.session.set({ [key]: cur });
          } catch { /* اختياري */ }
        })();
        return false;
      }

      case 'seek': {
        // اللوحة تطلب الانتقال إلى زمن مقطع. يُرحَّل إلى كل إطارات التبويب،
        // والإطار الذي يملك فيديو هو من يستجيب فعليًا.
        const tid = typeof msg.tabId === 'number' ? msg.tabId : (sender && sender.tab && sender.tab.id);
        const t = Number(msg.time);
        if (typeof tid !== 'number') { sendResponse({ ok: false, error: 'no-tab' }); return false; }
        if (!Number.isFinite(t) || t < 0) { sendResponse({ ok: false, error: 'bad-time' }); return false; }
        try {
          chrome.tabs.sendMessage(tid, { type: 'pc-seek', time: t }, (res) => {
            const err = chrome.runtime.lastError;
            sendResponse(res && res.ok ? res : { ok: false, error: err ? 'no-frame' : 'no-video' });
          });
        } catch { sendResponse({ ok: false, error: 'send-failed' }); }
        return true;
      }

      case 'probe-structure': {
        const tid = msg.tabId;
        if (typeof tid !== 'number') { sendResponse({ ok: false, error: 'no-tab' }); return false; }
        try {
          chrome.tabs.sendMessage(tid, { type: 'subex-probe' }, { frameId: 0 }, (res) => {
            void chrome.runtime.lastError;
            sendResponse(res || { ok: false, error: 'no-response' });
          });
        } catch { sendResponse({ ok: false, error: 'send-failed' }); return false; }
        return true;
      }

      case 'download-subs': {
        // عديم الحالة: اللوحة ترسل المسارات والصيغة والفهرس عبر قناة الامتداد المباشرة.
        (async () => {
          try {
            const text = buildSubtitleText(msg.tracks, { format: msg.format, trackIndex: msg.trackIndex || 0, clean: !!msg.clean, secondIndex: msg.secondIndex == null ? null : Number(msg.secondIndex) });
            const base = sanitize(msg.baseName || 'subtitles');
            const name = base + '.' + extForFormat(msg.format);
            await downloadTextFile(name, text, SUB_MIME[msg.format] || 'text/plain');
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
      }

      case MSG.DOWNLOAD_NOTEBOOK: {
        (async () => {
          try {
            const nb = msg.name === 'audio' ? 'Whisper_Audio_To_Subtitles.ipynb' : 'Whisper_T4_Subtitles.ipynb';
            const res = await fetch(chrome.runtime.getURL('colab/' + nb));
            const text = await res.text();
            await downloadTextFile(nb, text, 'application/octet-stream');
            sendResponse({ ok: true });
          } catch (e) {
            sendResponse({ error: String(e) });
          }
        })();
        return true;
      }

      case 'download-job-json': {
        (async () => {
          try {
            await downloadTextFile('subextract_job.json', JSON.stringify(msg.jobJson || {}, null, 2), 'application/json');
            sendResponse({ ok: true });
          } catch (e) {
            sendResponse({ error: String(e) });
          }
        })();
        return true;
      }

      case MSG.BATCH_COURSES: {
        if (tabId == null) {
          sendResponse({ error: 'no-tab' });
          return false;
        }
        coursesForTab(tabId)
          .then((r) => sendResponse(r))
          .catch((e) => sendResponse({ error: String(e && e.message || e) }));
        return true;
      }

      case MSG.BATCH_START: {
        if (tabId == null) {
          sendResponse({ error: 'no-tab' });
          return false;
        }
        const courseIds = Array.isArray(msg.courseIds)
          ? msg.courseIds.filter((n) => typeof n === 'number' && Number.isFinite(n)).slice(0, 12)
          : [];
        if (!courseIds.length) {
          sendResponse({ error: 'لم تُحدد أي دورة' });
          return false;
        }
        // بث التقدم للوحة + للتبويب في كل دفعة تحديث
        const broadcastBatch = (batch) => {
          const m = { type: MSG.BATCH_UPDATE, batch };
          try {
            chrome.tabs.sendMessage(tabId, m, () => void chrome.runtime.lastError);
          } catch {
            /* تبويب مغلق */
          }
          pushToPanel(tabId, { type: 'panel-push', msg: m });
        };
        runBatch(tabId, { courseIds, format: msg.format === 'srt' ? 'srt' : msg.format === 'md' ? 'md' : 'txt', perLessonSrt: !!msg.perLessonSrt }, broadcastBatch)
          .then((state) => {
            if (msg.awaitResult) sendResponse({ batch: state });
          })
          .catch((e) => {
            if (msg.awaitResult) sendResponse({ error: String(e && e.message || e) });
          });
        if (msg.awaitResult) return true; // رد واحد عند الانتهاء (تُستخدمه نافذة الاختبار)
        sendResponse({ started: true });
        return false;
      }

      case MSG.YT_BATCH_START: {
        if (tabId == null) { sendResponse({ error: 'no-tab' }); return false; }
        const broadcast = (batch) => pushToPanel(tabId, { type: 'panel-push', msg: { type: MSG.BATCH_UPDATE, batch } });
        (parseIbnCourseUrl(msg.url) ? runIbnBatch : runYtBatch)(String(msg.url || ''), broadcast, msg.fast ? { politenessMs: 0, retryMs: 50 } : undefined)
          .then((state) => { if (msg.awaitResult) sendResponse({ batch: state }); })
          .catch((e) => { if (msg.awaitResult) sendResponse({ error: String((e && e.message) || e) }); });
        if (msg.awaitResult) return true;
        sendResponse({ started: true });
        return false;
      }

      case MSG.YT_BATCH_STOP: {
        const a = cancelYtBatch(msg.batchId);
        const c = cancelIbnBatch(msg.batchId);
        sendResponse({ ok: !!(a || c) });
        return false;
      }

      case MSG.BATCH_STOP: {
        sendResponse({ ok: cancelBatch(msg.batchId) });
        return false;
      }

      case MSG.EXPORT_DIAGNOSTICS: {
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
      }

      case MSG.CLEAR_HISTORY: {
        chrome.storage.local.set({ [STORE.HISTORY]: [] }, () => sendResponse({ ok: true }));
        return true;
      }

      default:
        return false;
    }
  } catch (err) {
    console.warn('[SubExtract] خطأ في المعالجة:', err);
    try {
      sendResponse({ error: String(err) });
    } catch {
      /* لا شيء */
    }
    return false;
  }
});

function safeHost(url) {
  try {
    return new URL(url).hostname;
  } catch {
    return '';
  }
}

const SUB_MIME = { md: 'text/markdown', vtt: 'text/vtt', srt: 'application/x-subrip', txt: 'text/plain', txtt: 'text/plain', json: 'application/json', csv: 'text/csv', ass: 'text/x-ssa' };

function sanitize(name) {
  return (
    String(name || '')
      .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_')
      .replace(/\.(mp4|m3u8|mpd|webm|vtt|srt)$/i, '')
      .slice(0, 70)
      .trim() || 'lesson'
  );
}

function originPatternOf(url) {
  try {
    const u = new URL(url);
    return u.origin + '/*';
  } catch {
    return null;
  }
}
