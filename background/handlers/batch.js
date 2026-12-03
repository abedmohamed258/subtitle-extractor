/**
 * background/handlers/batch.js — معالجات سحب الدفعات (LearnDash وYouTube وابن الأزهر).
 */

import { MSG } from '../../core/constants.js';
import { isYouTubePlaylistUrl } from '../../core/course_harvest.js';
import * as store from '../sniffer_store.js';
import { coursesForTab, runBatch, cancelBatch } from '../batch.js';
import { runYtBatch, cancelYtBatch } from '../yt_batch.js';
import { cancelIbnBatch } from '../ibn_batch.js';
import { runUniversalBatch, cancelUniversalBatch } from '../universal_batch.js';
import { pushToPanel } from '../panel_ports.js';

export function registerBatchRoutes(routes) {
  routes.set(MSG.BATCH_COURSES, {
    extOnly: true,
    handle(msg, sender, sendResponse) {
      const tabId = typeof msg.tabId === 'number' ? msg.tabId : sender?.tab?.id;
      if (typeof tabId !== 'number') { sendResponse({ error: 'no-tab' }); return false; }
      store.hydrateTab(tabId).then(() => coursesForTab(tabId))
        .then((r) => sendResponse(r))
        .catch((e) => sendResponse({ error: String((e && e.message) || e) }));
      return true;
    },
  });

  routes.set(MSG.BATCH_START, {
    extOnly: true,
    handle(msg, sender, sendResponse) {
      const tabId = typeof msg.tabId === 'number' ? msg.tabId : sender?.tab?.id;
      if (typeof tabId !== 'number') { sendResponse({ error: 'no-tab' }); return false; }
      const courseIds = Array.isArray(msg.courseIds)
        ? msg.courseIds.filter((n) => typeof n === 'number' && Number.isFinite(n)).slice(0, 12)
        : [];
      if (!courseIds.length) { sendResponse({ error: 'لم تُحدد أي دورة' }); return false; }
      const broadcastBatch = (batch) => pushToPanel(tabId, { type: 'panel-push', msg: { type: MSG.BATCH_UPDATE, batch } });
      store.hydrateTab(tabId)
        .then(() => runBatch(tabId, { courseIds, format: msg.format === 'srt' ? 'srt' : msg.format === 'md' ? 'md' : 'txt', perLessonSrt: !!msg.perLessonSrt }, broadcastBatch))
        .then((state) => { if (msg.awaitResult) sendResponse({ batch: state }); })
        .catch((e) => { if (msg.awaitResult) sendResponse({ error: String((e && e.message) || e) }); });
      if (msg.awaitResult) return true;
      sendResponse({ started: true });
      return false;
    },
  });

  routes.set(MSG.YT_BATCH_START, {
    extOnly: true,
    handle(msg, sender, sendResponse) {
      const tabId = typeof msg.tabId === 'number' ? msg.tabId : sender?.tab?.id;
      if (typeof tabId !== 'number') { sendResponse({ error: 'no-tab' }); return false; }
      const broadcast = (batch) => pushToPanel(tabId, { type: 'panel-push', msg: { type: MSG.BATCH_UPDATE, batch } });
      const rawUrl = String(msg.url || '');
      const runner = isYouTubePlaylistUrl(rawUrl)
        ? runYtBatch(rawUrl, broadcast, msg.fast ? { politenessMs: 0, retryMs: 50 } : undefined)
        : runUniversalBatch(rawUrl, broadcast, {
            sourceTabId: tabId,
            ...(msg.fast ? { politenessMs: 0, retryMs: 50 } : {}),
          });
      runner
        .then((state) => { if (msg.awaitResult) sendResponse({ batch: state }); })
        .catch((e) => { if (msg.awaitResult) sendResponse({ error: String((e && e.message) || e) }); });
      if (msg.awaitResult) return true;
      sendResponse({ started: true });
      return false;
    },
  });

  routes.set(MSG.YT_BATCH_STOP, {
    extOnly: true,
    handle(msg, sender, sendResponse) {
      sendResponse({ ok: Boolean(cancelYtBatch(msg.batchId) || cancelIbnBatch(msg.batchId) || cancelUniversalBatch(msg.batchId)) });
      return false;
    },
  });

  routes.set(MSG.BATCH_STOP, {
    extOnly: true,
    handle(msg, sender, sendResponse) {
      sendResponse({ ok: cancelBatch(msg.batchId) });
      return false;
    },
  });
}
