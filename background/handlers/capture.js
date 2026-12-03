/**
 * background/handlers/capture.js — استقبال لقطات DOM والشبكة وEME وإرجاع حالة التبويب.
 */

import { MSG, STORE, DEFAULT_SETTINGS, isSupportedPageUrl } from '../../core/constants.js';
import { cuesToVtt } from '../../core/format.js';
import { getProfileForUrl } from '../../core/profiles.js';
import { effectiveSettings, normalizeHost } from '../../core/settings.js';
import * as store from '../sniffer_store.js';
import { startKeepAlive, stopKeepAlive } from '../keepalive.js';
import { fetchYtCaptions } from '../yt_batch.js';
import { helperTabs } from '../yt_panel.js';
import { ensureContentInjected, rescanTabFrames } from '../tab_injector.js';
import { scheduleCandidatesPush, isExtSender, markPendingAutoExtract } from '../panel_ports.js';
import { prunePlayerTab } from './player.js';

const embedFallbackDone = new Set();

export function clearTabFallback(tabId) {
  const prefix = tabId + ':';
  for (const k of embedFallbackDone) if (k.startsWith(prefix)) embedFallbackDone.delete(k);
}

function panelFallbackForEmbed(tabId, url) {
  const m = /^https:\/\/www\.youtube\.com\/api\/timedtext\/([\w-]{11})\.([\w-]{1,12})\.(auto|manual)\.vtt$/.exec(String(url || ''));
  if (!m) return;
  const key = tabId + ':' + m[1];
  if (embedFallbackDone.has(key)) return;
  embedFallbackDone.add(key);
  if (embedFallbackDone.size > 500) embedFallbackDone.clear();
  const initialUrl = store.getContext(tabId)?.url || '';
  startKeepAlive();
  fetchYtCaptions(m[1])
    .then((r) => {
      const ctxNow = store.getContext(tabId);
      if (!r.cues?.length || !ctxNow || ctxNow.url !== initialUrl) return;
      store.addNet(tabId, [{ kind: 'fetch', url: 'https://www.youtube.com/api/timedtext/' + m[1] + '.' + m[2] + '.' + m[3] + '.vtt', status: 200, ct: 'text/vtt', body: cuesToVtt(r.cues), title: r.title || '' }]);
      scheduleCandidatesPush(tabId);
    })
    .catch((e) => console.warn('[SubExtract] fallback embed:', e?.message || e))
    .finally(() => stopKeepAlive());
}

function findUserSite(userSites, host) {
  return userSites
    .map((u) => ({ u, h: normalizeHost(u && u.host) }))
    .filter((x) => x.h && host && (host === x.h || host.endsWith('.' + x.h)))
    .sort((a, b) => b.h.length - a.h.length)[0]?.u || null;
}

export function registerCaptureRoutes(routes, latestJobForTab) {
  routes.set(MSG.WHOAMI, {
    extOnly: false,
    handle(msg, sender, sendResponse) {
      sendResponse({ tabId: sender?.tab?.id ?? null });
      return false;
    },
  });

  routes.set(MSG.PAGE_CONTEXT, {
    extOnly: false,
    handle(msg, sender) {
      const tabId = sender?.tab?.id;
      if (typeof tabId !== 'number' || !msg.isTop) return false;
      (async () => {
        await store.hydrateTab(tabId);
        const prevCtx = store.getContext(tabId);
        if ((prevCtx && prevCtx.url !== msg.url) || msg.readyState === 'loading') {
          clearTabFallback(tabId);
          if (prevCtx && prevCtx.url !== msg.url) prunePlayerTab(tabId);
        }
        store.setContext(tabId, { url: msg.url, title: msg.title || '', isTop: true, ts: Date.now() });
        scheduleCandidatesPush(tabId);
      })().catch(() => {});
      return false;
    },
  });

  routes.set(MSG.NET, {
    extOnly: false,
    handle(msg, sender) {
      const tabId = sender?.tab?.id;
      if (typeof tabId !== 'number') return false;
      const entries = Array.isArray(msg.entries) ? msg.entries : [];
      (async () => {
        await store.hydrateTab(tabId);
        const changed = store.addNet(tabId, entries.filter((e) => e && e.kind !== 'yt-empty'));
        for (const e of entries) if (e && e.kind === 'yt-empty' && !helperTabs.has(tabId)) panelFallbackForEmbed(tabId, e.url);
        if (changed) scheduleCandidatesPush(tabId);
      })().catch(() => {});
      return false;
    },
  });

  routes.set(MSG.DOM, {
    extOnly: false,
    handle(msg, sender) {
      const tabId = sender?.tab?.id;
      if (typeof tabId !== 'number') return false;
      (async () => {
        await store.hydrateTab(tabId);
        if (store.setDom(tabId, msg.report)) scheduleCandidatesPush(tabId);
      })().catch(() => {});
      return false;
    },
  });

  routes.set(MSG.EME, {
    extOnly: false,
    handle(msg, sender) {
      const tabId = sender?.tab?.id;
      if (typeof tabId !== 'number') return false;
      (async () => {
        await store.hydrateTab(tabId);
        if (store.setEme(tabId, msg.ks)) scheduleCandidatesPush(tabId);
      })().catch(() => {});
      return false;
    },
  });

  routes.set(MSG.GET_STATUS, {
    extOnly: true,
    handle(msg, sender, sendResponse) {
      const tabId = typeof msg.tabId === 'number' ? msg.tabId : sender?.tab?.id;
      if (typeof tabId !== 'number') { sendResponse({ error: 'no-tab' }); return false; }
      (async () => {
        try {
          await store.hydrateTab(tabId);
          const inj = await ensureContentInjected(tabId);
          let context = store.getContext(tabId);
          if (!context) {
            try {
              const tab = await chrome.tabs.get(tabId);
              if (tab && isSupportedPageUrl(tab.url)) {
                context = { url: tab.url, title: tab.title || '', isTop: true, ts: Date.now() };
                store.setContext(tabId, context);
              }
            } catch { /* تبويب مغلق */ }
          }
          if (inj.ok && (msg.forceRescan || inj.injectedNow || store.getCandidates(tabId).length === 0)) {
            await rescanTabFrames(tabId, inj.injectedNow ? 420 : 250);
          }
          const profile = context ? getProfileForUrl(context.url) : null;
          const o = await chrome.storage.local.get([STORE.SETTINGS, STORE.HISTORY, STORE.USER_SITES]);
          const host = normalizeHost(safeHost(context?.url));
          const userSites = Array.isArray(o[STORE.USER_SITES]) ? o[STORE.USER_SITES] : [];
          const uSite = findUserSite(userSites, host);
          const platform = profile
            ? { id: profile.id, name: profile.name, color: profile.color, verified: profile.verified, lms: profile.lms || null }
            : uSite
              ? { id: uSite.id, name: uSite.name || uSite.host, color: uSite.color || '#1f6f54', verified: true, custom: true, lms: null }
              : null;
          sendResponse({
            context,
            platform,
            onSupportedSite: !!(context && isSupportedPageUrl(context.url)),
            candidates: store.getCandidates(tabId),
            eme: store.getEme(tabId),
            job: latestJobForTab(tabId) || null,
            settings: effectiveSettings({ ...DEFAULT_SETTINGS, ...(o[STORE.SETTINGS] || {}) }, host, userSites),
            history: (o[STORE.HISTORY] || []).slice(0, 10),
            userSites,
          });
        } catch (e) {
          sendResponse({ error: String((e && e.message) || e) });
        }
      })();
      return true;
    },
  });

  routes.set(MSG.OPEN_PANEL, {
    extOnly: false,
    handle(msg, sender, sendResponse) {
      const fromExt = isExtSender(sender);
      const tabId = fromExt && typeof msg.tabId === 'number' ? msg.tabId : sender?.tab?.id;
      if (typeof tabId !== 'number') { sendResponse({ ok: false, error: 'no-tab' }); return false; }
      if (fromExt && msg.auto) markPendingAutoExtract(tabId);
      (async () => {
        const inj = await ensureContentInjected(tabId);
        if (!inj.ok) { sendResponse({ ok: false, error: 'unsupported-page' }); return; }
        if (inj.injectedNow) rescanTabFrames(tabId, 150).catch(() => {});
        chrome.tabs.sendMessage(tabId, { type: MSG.OPEN_PANEL }, { frameId: 0 }, (res) => {
          const err = chrome.runtime.lastError;
          sendResponse({ ok: !err && (!res || res.ok !== false), error: err ? err.message : '' });
        });
      })();
      return true;
    },
  });

  routes.set(MSG.PROBE_STRUCTURE, {
    extOnly: true,
    handle(msg, sender, sendResponse) {
      const tid = msg.tabId;
      if (typeof tid !== 'number') { sendResponse({ ok: false, error: 'no-tab' }); return false; }
      try {
        chrome.tabs.sendMessage(tid, { type: 'subex-probe' }, { frameId: 0 }, (res) => {
          void chrome.runtime.lastError;
          sendResponse(res || { ok: false, error: 'no-response' });
        });
      } catch {
        sendResponse({ ok: false, error: 'send-failed' });
      }
      return true;
    },
  });
}

function safeHost(url) {
  try { return new URL(url).hostname; } catch { return ''; }
}
