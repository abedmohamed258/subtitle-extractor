/**
 * background/panel_ports.js — إدارة منافذ اللوحة الموثوقة وبث تحديثات المرشحين.
 */

import { MSG } from '../core/constants.js';
import * as store from './sniffer_store.js';
import { setPanelPusher } from './jobs.js';

const panelPorts = new Map(); // tabId → Set<Port>
const pushTimers = new Map();
const pendingAutoExtract = new Set();

export function isExtSender(sender) {
  const base = typeof chrome !== 'undefined' && chrome.runtime?.id ? chrome.runtime.getURL('') : '';
  return Boolean(sender && sender.id === chrome.runtime.id && typeof sender.url === 'string' && sender.url.startsWith(base));
}

export function markPendingAutoExtract(tabId) {
  if (typeof tabId === 'number') pendingAutoExtract.add(tabId);
}

export function hasPanelPort(tabId) {
  const set = panelPorts.get(tabId);
  return Boolean(set && set.size > 0);
}

export function pushToPanel(tabId, msg) {
  const set = panelPorts.get(tabId);
  if (!set) return;
  for (const port of set) {
    try { port.postMessage(msg); } catch { /* منفذ ميت */ }
  }
}

export function clearPanelTab(tabId) {
  panelPorts.delete(tabId);
  pendingAutoExtract.delete(tabId);
  const t = pushTimers.get(tabId);
  if (t) {
    clearTimeout(t);
    pushTimers.delete(tabId);
  }
}

export function scheduleCandidatesPush(tabId) {
  if (pushTimers.has(tabId)) return;
  const t = setTimeout(() => {
    pushTimers.delete(tabId);
    const candidates = store.getCandidates(tabId);
    const captions = candidates.filter((c) => c.kind === 'subtitle' || c.kind === 'json' || c.source === 'track');
    const drmBlocked = candidates.some((c) => c.drmSuspected) || store.getEme(tabId).length > 0;
    const hasRealPlayer = store.hasRealPlayer(tabId);
    const summary = { type: MSG.CANDIDATES, count: captions.length, videoCount: candidates.length, drmBlocked, hasRealPlayer };
    try {
      chrome.tabs.sendMessage(tabId, summary, { frameId: 0 }, () => void chrome.runtime.lastError);
    } catch { /* التبويب مغلق */ }
    pushToPanel(tabId, { type: 'panel-push', msg: { ...summary, candidates } });
  }, 1500);
  pushTimers.set(tabId, t);
}

export function initPanelPorts() {
  setPanelPusher(pushToPanel);
  chrome.runtime.onConnect.addListener((port) => {
    if (!isExtSender(port.sender)) {
      try { port.disconnect(); } catch { /* تجاهل */ }
      return;
    }
    const m = /^panel:(\d+)$/.exec(port.name || '');
    if (!m) return;
    const tabId = Number(m[1]);
    if (!panelPorts.has(tabId)) panelPorts.set(tabId, new Set());
    panelPorts.get(tabId).add(port);
    if (pendingAutoExtract.delete(tabId)) {
      try { port.postMessage({ type: 'panel-push', msg: { type: 'panel-extract' } }); } catch { /* تجاهل */ }
    }
    port.onDisconnect.addListener(() => {
      const set = panelPorts.get(tabId);
      if (!set) return;
      set.delete(port);
      if (!set.size) panelPorts.delete(tabId);
    });
  });
}
