/**
 * core/settings.js — إعدادات لكل موقع + اختصارات المنصات المخصصة للمستخدم.
 * يدعم أي نطاق موقع يزوره أو يضيفه المستخدم؛ القيم الفارغة ترث الإعدادات العامة.
 */
import { PLATFORM_DOMAINS } from './constants.js';

export const SITE_DOMAINS = [...PLATFORM_DOMAINS, 'youtube.com'];
const FORMATS = ['srt', 'vtt', 'txt', 'txtt', 'md', 'json', 'csv', 'ass'];
const LANGS = ['ar', 'en', 'auto'];
const HOST_RE = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/;

export function normalizeHost(host) {
  return String(host || '').trim().toLowerCase().replace(/^www\./, '');
}

export function isValidHost(host) {
  const h = normalizeHost(host);
  return h.length > 3 && h.length <= 120 && HOST_RE.test(h);
}

export function siteKeyForHost(host, sitesObj) {
  const h = normalizeHost(host);
  if (!h) return null;
  if (sitesObj && typeof sitesObj === 'object') {
    const custom = Object.keys(sitesObj)
      .map(normalizeHost)
      .filter(Boolean)
      .sort((a, b) => b.length - a.length)
      .find((d) => h === d || h.endsWith('.' + d));
    if (custom) return custom;
  }
  return SITE_DOMAINS.find((d) => h === d || h.endsWith('.' + d)) || (isValidHost(h) ? h : null);
}

/** ينظّف كائن sites القادم من التخزين: أي نطاق صالح وقيم موثقة فقط. */
export function sanitizeSites(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [rawDomain, s] of Object.entries(raw).slice(0, 120)) {
    const d = normalizeHost(rawDomain);
    if (!isValidHost(d) || !s || typeof s !== 'object') continue;
    const o = {};
    if (typeof s.panelAuto === 'boolean') o.panelAuto = s.panelAuto;
    if (typeof s.compatMode === 'boolean') o.compatMode = s.compatMode;
    if (FORMATS.includes(s.defaultFormat)) o.defaultFormat = s.defaultFormat;
    if (LANGS.includes(s.langHint)) o.langHint = s.langHint;
    if (Object.keys(o).length) out[d] = o;
  }
  return out;
}

/** ينظّف قائمة اختصارات المنصات المخصصة للمستخدم. */
export function sanitizeUserSites(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  const seen = new Set();
  for (const item of raw.slice(0, 50)) {
    if (!item || typeof item !== 'object') continue;
    let url = String(item.url || '').trim();
    if (url && !/^https?:\/\//i.test(url)) url = 'https://' + url;
    let u;
    try { u = new URL(url); } catch { continue; }
    if (u.protocol !== 'http:' && u.protocol !== 'https:') continue;
    const host = normalizeHost(u.hostname);
    if (!isValidHost(host) || seen.has(host)) continue;
    seen.add(host);
    const name = String(item.name || host).replace(/\s+/g, ' ').trim().slice(0, 60) || host;
    const color = /^#[0-9a-f]{3,8}$/i.test(String(item.color || '')) ? String(item.color) : '#1f6f54';
    out.push({
      id: String(item.id || host),
      name,
      url: u.href,
      host,
      color,
      compatMode: item.compatMode === true,
      panelAuto: item.panelAuto !== false,
    });
  }
  return out;
}

export function effectiveSettings(settings, host) {
  const base = { ...(settings || {}) };
  const sites = sanitizeSites(base.sites);
  const key = siteKeyForHost(host, sites);
  delete base.sites;
  return key && sites[key] ? { ...base, ...sites[key] } : base;
}
