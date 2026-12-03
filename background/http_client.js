/**
 * background/http_client.js — عميل جلب نصي/JSON للخلفية مع حماية SSRF وسقف بايت ومهلة شاملة.
 */

import { LIMITS } from '../core/constants.js';
import { isPrivateHost } from '../core/settings.js';

export class HTTPError extends Error {
  constructor(status, url) {
    super('HTTP ' + status + ': ' + url);
    this.status = status;
  }
}

const MAX_FETCH_BYTES = 8 * 1024 * 1024;

export function assertSafeFetchUrl(url, allowedOrigins = []) {
  if (typeof url !== 'string' || !/^https?:\/\//i.test(url)) {
    throw new Error('رابط غير صالح للجلب: ' + String(url || '').slice(0, 80));
  }
  let u;
  try {
    u = new URL(url);
  } catch {
    throw new Error('رابط غير صالح للجلب');
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('بروتوكول غير مدعوم');
  if (u.username || u.password) throw new Error('الرابط يحتوي بيانات اعتماد مضمّنة');
  if (isPrivateHost(u.hostname) && !allowedOrigins.includes(u.origin)) {
    throw new Error('محجوب لأمان الشبكة المحلية: ' + u.hostname);
  }
  return u;
}

export async function fetchText(url, { timeout = LIMITS.FETCH_TIMEOUT_MS, retries = LIMITS.FETCH_RETRIES, allowedOrigins = [] } = {}) {
  assertSafeFetchUrl(url, allowedOrigins);
  let lastErr = null;
  for (let attempt = 0; attempt <= retries; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeout);
    try {
      const res = await fetch(url, { credentials: 'include', signal: ctrl.signal, redirect: 'follow' });
      if (res.url) assertSafeFetchUrl(res.url, allowedOrigins);
      if (!res.ok) {
        clearTimeout(timer);
        throw new HTTPError(res.status, url);
      }
      const declared = Number(res.headers.get('content-length') || 0);
      if (declared > MAX_FETCH_BYTES) {
        clearTimeout(timer);
        throw new Error('الاستجابة أكبر من الحد المسموح (' + Math.round(declared / 1048576) + 'MB)');
      }
      const text = await res.text();
      clearTimeout(timer);
      if (text.length > MAX_FETCH_BYTES) throw new Error('حجم النص يتجاوز الحد المسموح');
      return { status: res.status, text, ct: res.headers.get('content-type') || '' };
    } catch (err) {
      clearTimeout(timer);
      lastErr = err;
      const isServer = err instanceof HTTPError && err.status >= 500;
      if (err instanceof HTTPError && !isServer) throw err;
      if (/محجوب لأمان الشبكة المحلية|بيانات اعتماد|غير صالح للجلب/.test(String(err?.message || ''))) throw err;
      if (attempt === retries) throw err;
      await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
    }
  }
  throw lastErr || new Error('فشل غير معروف');
}

export async function fetchJsonWithSession(url, timeoutMs = LIMITS.FETCH_TIMEOUT_MS, allowedOrigins = []) {
  assertSafeFetchUrl(url, allowedOrigins);
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { credentials: 'include', signal: ctrl.signal, redirect: 'follow' });
    if (res.url) assertSafeFetchUrl(res.url, allowedOrigins);
    return { status: res.status, headers: res.headers, json: () => res.json() };
  } finally {
    clearTimeout(timer);
  }
}
