/**
 * background/rules_engine.js — قواعد التوافق مع Windows (User-Agent + Client Hints + platform).
 *
 * تُفعَّل عندما يختار المستخدم "توافق Linux" للموقع أو عامًا في الإعدادات.
 * لا يغش الموقع ولا يتجاوز أي قيد — يطبّق فقط ما يطلبه المستخدم لتوافق المتصفح.
 */

import { STORE, DEFAULT_SETTINGS } from '../core/constants.js';
import { toWindowsUA } from '../core/classify.js';
import { collectCompatDomains } from '../core/settings.js';

const YT_EMBED_RULE_ID = 50;
const SITE_RULE_BASE = 100;
const TEMP_RULE_BASE = 9000;
const MAX_COMPAT_DOMAINS = 60;
const EXCLUDED_AUTH_HOSTS = ['accounts.google.com', 'accounts.youtube.com', 'youtube.com', 'www.youtube.com', 'youtube-nocookie.com'];
const EXCLUDED_MATCHES = ['*://accounts.google.com/*', '*://accounts.youtube.com/*', '*://*.youtube.com/*', '*://youtube-nocookie.com/*'];
const COMPAT_SCRIPT_ID = 'subex-compat-force';

let syncChain = Promise.resolve();
let syncTimer = null;
let pendingResolvers = [];

function isLinuxRuntime() {
  return /linux/i.test(navigator.platform || '') && !/android/i.test(navigator.userAgent || '');
}

function buildSpoofHeaders() {
  const realUA = navigator.userAgent || '';
  const winUA = toWindowsUA(realUA);
  const cm = /Chrome\/(\d+)/.exec(realUA);
  const major = cm ? cm[1] : '136';
  return [
    { header: 'user-agent', operation: 'set', value: winUA },
    { header: 'sec-ch-ua-platform', operation: 'set', value: '"Windows"' },
    { header: 'sec-ch-ua', operation: 'set', value: `"Chromium";v="${major}", "Google Chrome";v="${major}", "Not.A/Brand";v="24"` },
    { header: 'sec-ch-ua-platform-version', operation: 'set', value: '"15.0.0.0"' },
  ];
}

function domainPatterns(domains) {
  return domains.flatMap((d) => [`*://${d}/*`, `*://*.${d}/*`]);
}

async function syncCompatContentScript(active, globalOn, excluded) {
  if (!chrome.scripting?.registerContentScripts) return;
  try { await chrome.scripting.unregisterContentScripts({ ids: [COMPAT_SCRIPT_ID] }); } catch { /* غير مسجل */ }
  const matches = globalOn ? ['http://*/*', 'https://*/*'] : domainPatterns(active);
  if (!matches.length) return;
  const excludeMatches = [...EXCLUDED_MATCHES, ...(globalOn ? domainPatterns(excluded) : [])];
  try {
    await chrome.scripting.registerContentScripts([{
      id: COMPAT_SCRIPT_ID,
      js: ['content/compat_force.js'],
      matches,
      excludeMatches,
      world: 'MAIN',
      runAt: 'document_start',
      allFrames: true,
    }]);
  } catch (e) {
    console.warn('[SubExtract] register compat_force تعذر:', e);
  }
}

function buildYtEmbedControlsRule() {
  // إتاحة قائمة الجودة الأصلية داخل تضمينات YouTube ذات controls=0 (مثل العباقرة) مع وسم الإخفاء البصري subex_c0
  return {
    id: YT_EMBED_RULE_ID,
    priority: 1,
    action: {
      type: 'redirect',
      redirect: {
        transform: {
          queryTransform: {
            addOrReplaceParams: [
              { key: 'controls', value: '1' },
              { key: 'subex_c0', value: '1' },
            ],
          },
        },
      },
    },
    condition: {
      regexFilter: '^https://www\\.youtube(?:-nocookie)?\\.com/embed/[^#]*[?&]controls=0(?:&|$)',
      resourceTypes: ['sub_frame'],
    },
  };
}

async function runSyncSessionRules() {
  const current = await chrome.declarativeNetRequest.getSessionRules();
  const removeRuleIds = current.filter((r) => r.id >= SITE_RULE_BASE || r.id === YT_EMBED_RULE_ID).map((r) => r.id);
  const o = await chrome.storage.local.get([STORE.SETTINGS, STORE.USER_SITES]);
  const settings = { ...DEFAULT_SETTINGS, ...(o[STORE.SETTINGS] || {}) };
  const userSites = Array.isArray(o[STORE.USER_SITES]) ? o[STORE.USER_SITES] : [];
  const globalOn = isLinuxRuntime() && settings.compatMode === true;
  const { enabled, excluded } = collectCompatDomains(settings, userSites);
  const active = isLinuxRuntime() ? enabled.slice(0, MAX_COMPAT_DOMAINS) : [];
  const excludedForGlobal = globalOn ? excluded.slice(0, MAX_COMPAT_DOMAINS) : [];

  const addRules = [buildYtEmbedControlsRule()];

  if (!globalOn && !active.length) {
    await chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds, addRules });
    await syncCompatContentScript([], false, []);
    return;
  }

  const headers = buildSpoofHeaders();
  let nextId = SITE_RULE_BASE;

  if (globalOn) {
    addRules.push({
      id: nextId++,
      priority: 1,
      action: { type: 'modifyHeaders', requestHeaders: headers },
      condition: {
        excludedRequestDomains: [...EXCLUDED_AUTH_HOSTS, ...excludedForGlobal],
        resourceTypes: ['main_frame', 'sub_frame', 'xmlhttprequest', 'media', 'other'],
      },
    });
  } else {
    addRules.push(
      {
        id: nextId++,
        priority: 2,
        action: { type: 'modifyHeaders', requestHeaders: headers },
        condition: { requestDomains: active, excludedRequestDomains: EXCLUDED_AUTH_HOSTS, resourceTypes: ['main_frame', 'sub_frame', 'xmlhttprequest', 'media', 'other'] },
      },
      {
        id: nextId++,
        priority: 1,
        action: { type: 'modifyHeaders', requestHeaders: headers },
        condition: { initiatorDomains: active, excludedRequestDomains: EXCLUDED_AUTH_HOSTS, resourceTypes: ['sub_frame', 'xmlhttprequest', 'media', 'other'] },
      }
    );
  }

  await chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds, addRules });
  await syncCompatContentScript(active, globalOn, excludedForGlobal);
}

/** مزامنة قواعد التوافق مع نظام Linux (User-Agent + Client Hints) بشكل مدمج يمنع التكرار والتضارب. */
export function syncSessionRules() {
  return new Promise((resolve) => {
    pendingResolvers.push(resolve);
    if (syncTimer) return;
    syncTimer = setTimeout(() => {
      syncTimer = null;
      const waiters = pendingResolvers.splice(0, pendingResolvers.length);
      syncChain = syncChain.then(runSyncSessionRules, runSyncSessionRules)
        .then(() => waiters.forEach((fn) => fn()), () => waiters.forEach((fn) => fn()));
    }, 60);
  });
}

export function clearTempDomainRules() {
  syncChain = syncChain.then(async () => {
    const current = await chrome.declarativeNetRequest.getDynamicRules();
    const ids = current.filter((r) => r.id >= TEMP_RULE_BASE).map((r) => r.id);
    if (ids.length) await chrome.declarativeNetRequest.updateDynamicRules({ removeRuleIds: ids });
  }, () => {});
  return syncChain;
}
