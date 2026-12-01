/**
 * core/settings.js — إعدادات لكل موقع. settings.sites[نطاق] = { panelAuto, defaultFormat, langHint }.
 * القيم الفارغة/المفقودة ترث الإعدادات العامة.
 */
import { PLATFORM_DOMAINS } from './constants.js';

export const SITE_DOMAINS = [...PLATFORM_DOMAINS, 'youtube.com'];
const FORMATS = ['srt', 'vtt', 'txt', 'txtt', 'md', 'json', 'csv', 'ass'];
const LANGS = ['ar', 'en', 'auto'];

export function siteKeyForHost(host) {
  const h = String(host || '').toLowerCase().replace(/^www\./, '');
  return SITE_DOMAINS.find((d) => h === d || h.endsWith('.' + d)) || null;
}

/** ينظّف كائن sites القادم من التخزين: مفاتيح معروفة فقط وقيم صالحة فقط. */
export function sanitizeSites(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const d of SITE_DOMAINS) {
    const s = raw[d];
    if (!s || typeof s !== 'object') continue;
    const o = {};
    if (typeof s.panelAuto === 'boolean') o.panelAuto = s.panelAuto;
    if (FORMATS.includes(s.defaultFormat)) o.defaultFormat = s.defaultFormat;
    if (LANGS.includes(s.langHint)) o.langHint = s.langHint;
    if (Object.keys(o).length) out[d] = o;
  }
  return out;
}

export function effectiveSettings(settings, host) {
  const base = { ...(settings || {}) };
  const key = siteKeyForHost(host);
  const sites = sanitizeSites(base.sites);
  delete base.sites;
  return key && sites[key] ? { ...base, ...sites[key] } : base;
}
