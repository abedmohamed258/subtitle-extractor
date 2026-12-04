/**
 * background/service_worker.js — عامل الخدمة MV3 (نقطة الدخول والموجه الرئيسي).
 */

import { MSG, STORE } from '../core/constants.js';
import * as store from './sniffer_store.js';
import { pruneTabJobs, latestJobForTab } from './jobs.js';
import { syncSessionRules, clearTempDomainRules } from './rules_engine.js';
import { ensureContentInjected } from './tab_injector.js';
import { initPanelPorts, isExtSender, hasPanelPort, pushToPanel, clearPanelTab, markPendingAutoExtract } from './panel_ports.js';
import { registerCaptureRoutes, clearTabFallback } from './handlers/capture.js';
import { registerExtractionRoutes } from './handlers/extraction.js';
import { registerPlayerRoutes, prunePlayerTab } from './handlers/player.js';
import { registerBatchRoutes } from './handlers/batch.js';

/* ============ دورة الحياة وتزامن القواعد ============ */
chrome.runtime.onInstalled.addListener(() => {
  clearTempDomainRules().catch(() => {});
  syncSessionRules().catch((e) => console.warn('[SubExtract] فشل مزامنة القواعد:', e));
});

chrome.runtime.onStartup?.addListener?.(() => {
  syncSessionRules().catch(() => {});
});

chrome.storage.onChanged.addListener((ch, area) => {
  if (area === 'local' && (ch[STORE.SETTINGS] || ch[STORE.USER_SITES])) syncSessionRules().catch(() => {});
});

/* VdoCipher Error 2105: يُكتشف في صفحة المشغّل عبر Resource Timing (انظر content/vdo_notice.js). */

syncSessionRules().catch((e) => console.warn('[SubExtract] فشل مزامنة قواعد الجلسة:', e));

/* ============ اختصارات لوحة المفاتيح ومنافذ اللوحة ============ */
initPanelPorts();

chrome.commands.onCommand.addListener((command) => {
  chrome.tabs.query({ active: true, currentWindow: true }, async ([tab]) => {
    if (!tab || typeof tab.id !== 'number') return;
    await ensureContentInjected(tab.id);
    try {
      if (command === 'toggle-panel') {
        chrome.tabs.sendMessage(tab.id, { type: 'subex-toggle-panel' }, { frameId: 0 }, () => void chrome.runtime.lastError);
      } else if (command === 'quick-extract') {
        if (hasPanelPort(tab.id)) {
          chrome.tabs.sendMessage(tab.id, { type: MSG.OPEN_PANEL }, { frameId: 0 }, () => void chrome.runtime.lastError);
          pushToPanel(tab.id, { type: 'panel-push', msg: { type: 'panel-extract' } });
        } else {
          markPendingAutoExtract(tab.id);
          chrome.tabs.sendMessage(tab.id, { type: MSG.OPEN_PANEL }, { frameId: 0 }, () => void chrome.runtime.lastError);
        }
      }
    } catch { /* تبويب غير قابل للحقن */ }
  });
});

chrome.tabs.onRemoved.addListener((tabId) => {
  store.pruneTab(tabId);
  pruneTabJobs(tabId);
  clearPanelTab(tabId);
  clearTabFallback(tabId);
  prunePlayerTab(tabId);
});

/* ============ جدول موجّه الرسائل (OCP) ============ */
const routes = new Map();
registerCaptureRoutes(routes, latestJobForTab);
registerExtractionRoutes(routes);
registerPlayerRoutes(routes);
registerBatchRoutes(routes);

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || typeof msg !== 'object' || typeof msg.type !== 'string') return false;
  const route = routes.get(msg.type);
  if (!route) return false;
  if (route.extOnly && !isExtSender(sender)) {
    try { sendResponse({ ok: false, error: 'غير مسموح' }); } catch { /* تجاهل */ }
    return false;
  }
  try {
    return route.handle(msg, sender, sendResponse);
  } catch (err) {
    console.warn('[SubExtract] خطأ في المعالجة:', err);
    try { sendResponse({ error: String(err) }); } catch { /* تجاهل */ }
    return false;
  }
});
