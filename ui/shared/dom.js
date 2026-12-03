/**
 * ui/shared/dom.js — دوال واجهة مشتركة (DOM/توست/نسخ/إصدار).
 */

export const $ = (s) => document.querySelector(s);

export function escapeHtml(s) {
  return String(s || '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export function toast(text, cls = 'ok') {
  const root = $('#toast-root');
  if (!root) return;
  const el = document.createElement('div');
  el.className = 'toast ' + cls;
  el.textContent = text;
  root.appendChild(el);
  setTimeout(() => el.remove(), 3400);
}

export async function copyText(text, okMsg = 'تم النسخ') {
  try {
    await navigator.clipboard.writeText(text);
    toast(okMsg);
    return true;
  } catch {
    toast('تعذّر النسخ — انسخ يدويًا', 'err');
    return false;
  }
}

export function setAppVersion(selector = '#app-ver') {
  try {
    const v = $(selector);
    if (v && chrome.runtime?.getManifest) v.textContent = chrome.runtime.getManifest().version;
  } catch { /* خارج الامتداد */ }
}

export function downloadBlobText(filename, content, mimeType) {
  const url = URL.createObjectURL(new Blob([content], { type: mimeType }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export function bindRadioGroup(container, itemSelector, onPick) {
  if (!container) return;
  const select = (pill) => {
    const items = [...container.querySelectorAll(itemSelector)];
    for (const p of items) {
      p.classList.toggle('active', p === pill);
      p.setAttribute('aria-checked', p === pill ? 'true' : 'false');
    }
    onPick(pill);
  };
  container.addEventListener('click', (e) => {
    const pill = e.target.closest(itemSelector);
    if (pill) select(pill);
  });
  container.addEventListener('keydown', (e) => {
    const pill = e.target.closest(itemSelector);
    if (!pill) return;
    const items = [...container.querySelectorAll(itemSelector)];
    const idx = items.indexOf(pill);
    if (idx < 0) return;
    let next = -1;
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') next = (idx + 1) % items.length;
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') next = (idx - 1 + items.length) % items.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = items.length - 1;
    else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); select(pill); return; }
    if (next >= 0) {
      e.preventDefault();
      items[next].focus();
      select(items[next]);
    }
  });
}
