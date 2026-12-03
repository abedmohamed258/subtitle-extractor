/**
 * background/rules_engine.js — قواعد declarativeNetRequest الديناميكية (session)
 * وتسجيل سكربت التوافق عند document_start للمواقع المحددة أو عالميًا.
 */

import { PLATFORM_DOMAINS, STORE } from '../core/constants.js';
import { toWindowsUA } from '../core/classify.js';
import { normalizeHost, isValidHost } from '../core/settings.js';

const SITE_RULE_BASE = 100;
const TEMP_RULE_BASE = 9000;
const COMPAT_SCRIPT_ID = 'subex-compat-force';
const EXCLUDED_AUTH_HOSTS = ['accounts.google.com', 'login.microsoftonline.com', 'appleid.apple.com', 'youtube.com', 'www.youtube.com'];
const EXCLUDED_MATCHES = ['*://accounts.google.com/*', '*://login.microsoftonline.com/*', '*://appleid.apple.com/*', '*://youtube.com/*', '*://*.youtube.com/*'];

function isLinuxRuntime() {
  const ua = navigator.userAgent || '';
  return /linux/i.test(navigator.platform || '') && !/android/i.test(ua);
}

function windowsHeaders() {
  const ua = toWindowsUA(navigator.userAgent || '');
  return [
    { header: 'User-Agent', operation: 'set', value: ua },
    { header: 'sec-ch-ua-platform', operation: 'set', value: '"Windows"' },
    { header: 'sec-ch-ua-mobile', operation: 'set', value: '?0' },
    { header: 'sec-ch-ua-platform-version', operation: 'set', value: '15.0.0.0' },
  ];
}

function collectCompatDomains(settings, userSites) {
  const set = new Set();
  if (settings && settings.compatMode === true) {
    for (const d of PLATFORM_DOMAINS) set.add(normalizeHost(d));
  }
  const sites = (settings && settings.sites) || {};
  for (const [host, cfg] of Object.entries(sites)) {
    const h = normalizeHost(host);
    if (!h || !isValidHost(h)) continue;
    if (cfg && cfg.compatMode === true) set.add(h);
    else if (cfg && cfg.compatMode === false) set.delete(h);
  }
  if (Array.isArray(userSites)) {
    for (const u of userSites) {
      const h = normalizeHost(u && u.host);
      if (!h || !isValidHost(h)) continue;
      if (u.compatMode === true) set.add(h);
    }
  }
  return [...set];
}

async function syncCompatContentScript(active, globalOn, domains) {
  const sc = typeof chrome !== 'undefined' && chrome.scripting;
  if (!sc || !sc.registerContentScripts) return;
  try {
    await sc.unregisterContentScripts({ ids: [COMPAT_SCRIPT_ID] });
  } catch { /* غير مسجّل */ }
  if (!active) return;
  const matches = globalOn
    ? ['http://*/*', 'https://*/*']
    : domains.flatMap((d) => [`https://${d}/*`, `https://*.${d}/*`, `http://${d}/*`, `http://*.${d}/*`]).slice(0, 120);
  if (!matches.length) return;
  try {
    await sc.registerContentScripts([{
      id: COMPAT_SCRIPT_ID,
      matches,
      excludeMatches: EXCLUDED_MATCHES,
      js: ['content/compat_force.js'],
      runAt: 'document_start',
      world: 'MAIN',
      allFrames: true,
    }]);
  } catch (e) {
    console.warn('[SubExtract] تعذر تسجيل compat_force:', e);
  }
}

/** مزامنة القواعد مع بيئة التشغيل الحالية. تُستدعى عند إقلاع الخدمة. */
export async function syncSessionRules() {
  const dnr = chrome.declarativeNetRequest;
  const current = await dnr.getSessionRules();
  const persistentTemp = current.filter((r) => r.id >= TEMP_RULE_BASE).map((r) => r.id);
  const siteIds = current.filter((r) => r.id >= SITE_RULE_BASE && r.id < TEMP_RULE_BASE).map((r) => r.id);

  const stored = await chrome.storage.local.get([STORE.SETTINGS, STORE.USER_SITES]);
  const settings = stored[STORE.SETTINGS] || {};
  const userSites = stored[STORE.USER_SITES] || [];
  const globalOn = settings.compatMode === true;
  const domains = collectCompatDomains(settings, userSites);
  const shouldRun = isLinuxRuntime() && (globalOn || domains.length > 0);

  if (!shouldRun) {
    if (siteIds.length) await dnr.updateSessionRules({ removeRuleIds: siteIds });
    await syncCompatContentScript(false, false, []);
    return { active: false, siteRules: 0, tempRules: persistentTemp.length };
  }

  const rules = globalOn
    ? [{
        id: SITE_RULE_BASE,
        priority: 1,
        condition: {
          excludedRequestDomains: EXCLUDED_AUTH_HOSTS,
          resourceTypes: ['main_frame', 'sub_frame', 'xmlhttprequest', 'media', 'script', 'other'],
        },
        action: { type: 'modifyHeaders', requestHeaders: windowsHeaders() },
      }]
    : [
        {
          id: SITE_RULE_BASE,
          priority: 1,
          condition: { requestDomains: domains },
          action: { type: 'modifyHeaders', requestHeaders: windowsHeaders() },
        },
        {
          id: SITE_RULE_BASE + 1,
          priority: 1,
          condition: {
            initiatorDomains: domains,
            excludedRequestDomains: EXCLUDED_AUTH_HOSTS,
            resourceTypes: ['main_frame', 'sub_frame', 'xmlhttprequest', 'media', 'script', 'other'],
          },
          action: { type: 'modifyHeaders', requestHeaders: windowsHeaders() },
        },
      ];

  await dnr.updateSessionRules({ removeRuleIds: siteIds, addRules: rules });
  await syncCompatContentScript(true, globalOn, domains);
  return { active: true, siteRules: globalOn ? 'global' : domains.length, tempRules: persistentTemp.length };
}

/** إزالة كل قواعد CDN المؤقتة. */
export async function clearTempDomainRules() {
  const dnr = chrome.declarativeNetRequest;
  const current = await dnr.getSessionRules();
  const ids = current.filter((r) => r.id >= TEMP_RULE_BASE).map((r) => r.id);
  if (ids.length) await dnr.updateSessionRules({ removeRuleIds: ids });
  return ids.length;
}
