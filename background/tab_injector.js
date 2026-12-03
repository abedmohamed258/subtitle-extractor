/**
 * background/tab_injector.js — التحقق من حقن سكربتات المحتوى في التبويب وإعادة المسح.
 */

import { isSupportedPageUrl } from '../core/constants.js';

export function pingTopFrame(tabId) {
  return new Promise((resolve) => {
    try {
      chrome.tabs.sendMessage(tabId, { type: 'subex-ping' }, { frameId: 0 }, (res) => {
        resolve(!chrome.runtime.lastError && Boolean(res && res.ok));
      });
    } catch {
      resolve(false);
    }
  });
}

export async function ensureContentInjected(tabId) {
  if (await pingTopFrame(tabId)) return { ok: true, injectedNow: false };
  let tab;
  try { tab = await chrome.tabs.get(tabId); } catch { return { ok: false, injectedNow: false }; }
  if (!tab || !isSupportedPageUrl(tab.url)) return { ok: false, injectedNow: false };
  try {
    // ISOLATED أولًا حتى يجهز مستمع الأحداث قبل بث MAIN
    await chrome.scripting.executeScript({
      target: { tabId, allFrames: true },
      world: 'ISOLATED',
      files: ['content/player_controls.js', 'content/content_main.js'],
    });
    await chrome.scripting.executeScript({
      target: { tabId, allFrames: true },
      world: 'MAIN',
      files: ['content/player_main.js', 'content/main_world.js', 'content/yt_embed.js'],
    });
    await new Promise((r) => setTimeout(r, 250));
    return { ok: await pingTopFrame(tabId), injectedNow: true };
  } catch {
    return { ok: false, injectedNow: false };
  }
}

export async function rescanTabFrames(tabId, waitMs = 280) {
  try {
    chrome.tabs.sendMessage(tabId, { type: 'subex-rescan' }, () => void chrome.runtime.lastError);
    await new Promise((r) => setTimeout(r, waitMs));
  } catch { /* تبويب مغلق */ }
}
