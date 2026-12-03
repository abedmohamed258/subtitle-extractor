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

export function effectiveSettings(settings, host, userSites = []) {
  return resolveSitePref(host, settings, userSites);
}

export function findUserSite(host, userSites) {
  const h = normalizeHost(host);
  if (!h || !Array.isArray(userSites)) return null;
  return sanitizeUserSites(userSites)
    .sort((a, b) => b.host.length - a.host.length)
    .find((u) => h === u.host || h.endsWith('.' + u.host)) || null;
}

/** المرجع الموحد لتفضيلات الموقع الفعالة (settings.sites > userSites > الإعدادات العامة). */
export function resolveSitePref(host, settings, userSites) {
  const base = { compatMode: false, panelAuto: true, ...(settings || {}) };
  const sites = sanitizeSites(base.sites);
  const key = siteKeyForHost(host, sites);
  const site = key && sites[key] ? sites[key] : null;
  const custom = findUserSite(host, userSites);
  delete base.sites;
  return {
    ...base,
    ...(site || {}),
    hostKey: key || (custom ? custom.host : normalizeHost(host)),
    compatMode: site && typeof site.compatMode === 'boolean'
      ? site.compatMode
      : (custom ? custom.compatMode === true : base.compatMode === true),
    panelAuto: site && typeof site.panelAuto === 'boolean'
      ? site.panelAuto
      : (custom ? custom.panelAuto !== false : base.panelAuto !== false),
    matched: Boolean(site || custom),
  };
}

/** يجمع النطاقات المفعّلة والمستبعدة لوضع التوافق مع Windows بشكل متطابق بين DNR والسكربتات. */
export function collectCompatDomains(settings, userSites) {
  const sites = sanitizeSites(settings && settings.sites);
  const custom = sanitizeUserSites(userSites);
  const candidates = new Set([...Object.keys(sites), ...custom.map((u) => u.host)]);
  const enabled = [];
  const excluded = [];
  for (const host of candidates) {
    const eff = resolveSitePref(host, settings, custom);
    if (eff.compatMode) enabled.push(host);
    else if (sites[host]?.compatMode === false) excluded.push(host);
  }
  return { enabled, excluded };
}

/** يتحقق من كون المضيف عنوانًا محليًا أو شبكة خاصة (لمنع SSRF من الخلفية). */
export function isPrivateHost(hostname) {
  const h = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '');
  if (!h) return true;
  if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.internal')) return true;
  if (h === '::1' || h === '0:0:0:0:0:0:0:1' || h === '::' || /^(?:fe80|fc00|fd[0-9a-f]{2}):/i.test(h)) return true;
  const ip = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
  if (!ip) return false;
  const [a, b] = [Number(ip[1]), Number(ip[2])];
  if (a === 10 || a === 127 || a === 0) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  return false;
}
