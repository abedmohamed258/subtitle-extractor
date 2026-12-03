/**
 * background/handlers/player.js — مزامنة حالة المشغّل وأوامر التحكم (السرعة/الصوت/الجودة/PiP).
 */

import { MSG } from '../../core/constants.js';
import { normalizeHost } from '../../core/settings.js';
import * as store from '../sniffer_store.js';
import { ensureContentInjected } from '../tab_injector.js';

const pcFrames = new Map(); // tabId -> { [frameId]: status }
const pcQueues = new Map();

function topHostForTab(tabId, fallback = '') {
  try {
    const u = store.getContext(tabId)?.url;
    if (u) return normalizeHost(new URL(u).hostname);
  } catch { /* لا شيء */ }
  return normalizeHost(fallback || '');
}

export function prunePlayerTab(tabId) {
  pcFrames.delete(tabId);
  pcQueues.delete(tabId);
  try { chrome.storage.session.remove('pc:' + tabId, () => void chrome.runtime.lastError); } catch { /* اختياري */ }
}

function sameStatus(a, b) {
  if (!a || !b) return false;
  return Boolean(a.hasVideo) === Boolean(b.hasVideo) && a.count === b.count &&
    a.speed === b.speed && a.height === b.height && a.width === b.width &&
    Boolean(a.paused) === Boolean(b.paused) &&
    JSON.stringify(a.ab) === JSON.stringify(b.ab) &&
    JSON.stringify(a.boost) === JSON.stringify(b.boost) &&
    JSON.stringify(a.quality) === JSON.stringify(b.quality);
}

function enqueuePcStatus(tabId, fid, nextStatus) {
  const prev = pcQueues.get(tabId) || Promise.resolve();
  const next = prev.then(async () => {
    const key = 'pc:' + tabId;
    let map = pcFrames.get(tabId);
    if (!map) {
      map = (await chrome.storage.session.get(key))[key] || {};
      pcFrames.set(tabId, map);
    }
    if (sameStatus(map[fid], nextStatus)) return;
    map[fid] = { ...nextStatus, at: Date.now() };
    await chrome.storage.session.set({ [key]: map });
  }, () => {});
  pcQueues.set(tabId, next);
}

async function resolveVideoFrameId(tabId) {
  let map = pcFrames.get(tabId);
  if (!map) {
    try { map = (await chrome.storage.session.get('pc:' + tabId))['pc:' + tabId] || null; } catch { map = null; }
    if (map) pcFrames.set(tabId, map);
  }
  if (!map) return undefined;
  let bestFid = undefined;
  let bestScore = -1;
  for (const [fid, st] of Object.entries(map)) {
    if (!st || !st.hasVideo) continue;
    const score = (st.quality?.available?.length ? 100 : 0) + ((st.width || 0) * (st.height || 0) > 0 ? 20 : 0) + (fid === '0' ? 1 : 10) + (st.count || 0);
    if (score > bestScore) { bestScore = score; bestFid = Number(fid); }
  }
  return Number.isFinite(bestFid) ? bestFid : undefined;
}

function sendToBestFrame(tabId, payload, sendResponse, fallbackOk = false) {
  resolveVideoFrameId(tabId).then((frameId) => {
    const opts = frameId != null ? { frameId } : {};
    const onReply = (res) => {
      const err = chrome.runtime.lastError;
      if (!err && res) { sendResponse(res); return; }
      if (frameId != null) {
        chrome.tabs.sendMessage(tabId, payload, (r2) => {
          const e2 = chrome.runtime.lastError;
          sendResponse(r2 || { ok: !e2 && fallbackOk });
        });
        return;
      }
      sendResponse(res || { ok: !err && fallbackOk });
    };
    chrome.tabs.sendMessage(tabId, payload, opts, onReply);
  }).catch(() => sendResponse({ ok: false }));
}

export function registerPlayerRoutes(routes) {
  routes.set(MSG.PC_STATUS, {
    extOnly: false,
    handle(msg, sender) {
      const tid = sender?.tab?.id;
      if (typeof tid !== 'number' || !msg.status || typeof msg.status !== 'object') return false;
      enqueuePcStatus(tid, String(sender.frameId || 0), msg.status);
      return false;
    },
  });

  routes.set(MSG.PC_APPLY, {
    extOnly: true,
    handle(msg, sender, sendResponse) {
      const tid = msg.tabId;
      if (typeof tid !== 'number') { sendResponse({ ok: false, error: 'no-tab' }); return false; }
      const topHost = topHostForTab(tid, msg.host);
      ensureContentInjected(tid).catch(() => {}).then(() => {
        // بث لجميع الإطارات لضمان وصول التفضيل والـ topHost لمشغّلات cross-origin المضمّنة
        chrome.tabs.sendMessage(tid, { type: 'pc-apply', topHost }, (res) => {
          const err = chrome.runtime.lastError;
          sendResponse(res || { ok: !err });
        });
      });
      return true;
    },
  });

  for (const type of [MSG.PC_PIP, MSG.PC_RELOAD_FRAME]) {
    routes.set(type, {
      extOnly: true,
      handle(msg, sender, sendResponse) {
        const tid = msg.tabId;
        if (typeof tid !== 'number') { sendResponse({ ok: false, error: 'no-tab' }); return false; }
        sendToBestFrame(tid, { type }, sendResponse, false);
        return true;
      },
    });
  }

  routes.set(MSG.PC_ACTION, {
    extOnly: true,
    handle(msg, sender, sendResponse) {
      const tid = msg.tabId;
      if (typeof tid !== 'number' || typeof msg.action !== 'string') { sendResponse({ ok: false }); return false; }
      sendToBestFrame(tid, { type: 'pc-action', action: msg.action, delta: Number(msg.delta) || 0 }, sendResponse, false);
      return true;
    },
  });

  routes.set(MSG.SEEK, {
    extOnly: true,
    handle(msg, sender, sendResponse) {
      const tid = msg.tabId;
      const t = Number(msg.time);
      if (typeof tid !== 'number') { sendResponse({ ok: false, error: 'no-tab' }); return false; }
      if (!Number.isFinite(t) || t < 0) { sendResponse({ ok: false, error: 'bad-time' }); return false; }
      sendToBestFrame(tid, { type: 'pc-seek', time: t }, (res) => {
        sendResponse(res && res.ok ? res : { ok: false, error: 'no-video' });
      }, false);
      return true;
    },
  });
}
