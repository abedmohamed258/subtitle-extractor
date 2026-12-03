/**
 * ui/shared/theme.js — إدارة المظهر الموحّدة مع منع تسابق النقرات المتتالية وتزامن الصفحات.
 */

import { STORE, DEFAULT_SETTINGS } from '../../core/constants.js';
import { $, toast } from './dom.js';

let currentTheme = 'auto';
let writeChain = Promise.resolve();
let writingLock = 0;

export function applyTheme(theme = currentTheme) {
  currentTheme = theme || 'auto';
  const mode = currentTheme === 'auto'
    ? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')
    : currentTheme;
  document.documentElement.dataset.theme = mode;
  const btn = $('#btn-theme');
  if (btn) btn.title = mode === 'dark' ? 'التبديل إلى الوضع الفاتح' : 'التبديل إلى الوضع الداكن';
  return mode;
}

export async function initTheme({ onSettingsChange } = {}) {
  const isExt = typeof chrome !== 'undefined' && Boolean(chrome.storage?.local);
  matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', () => {
    if (currentTheme === 'auto') applyTheme('auto');
  });
  if (!isExt) {
    applyTheme('auto');
    return;
  }
  try {
    const { settings } = await chrome.storage.local.get([STORE.SETTINGS]);
    applyTheme(settings?.theme || 'auto');
  } catch {
    applyTheme('auto');
  }
  chrome.storage.onChanged?.addListener((ch, area) => {
    if (area !== 'local' || !ch[STORE.SETTINGS]) return;
    if (writingLock === 0 && ch[STORE.SETTINGS].newValue) {
      applyTheme(ch[STORE.SETTINGS].newValue.theme || 'auto');
    }
    if (onSettingsChange) onSettingsChange(ch[STORE.SETTINGS].newValue || {});
  });
}

export function toggleTheme() {
  const curMode = document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
  const next = curMode === 'dark' ? 'light' : 'dark';
  applyTheme(next);
  toast(next === 'dark' ? 'المظهر: داكن' : 'المظهر: فاتح');
  if (typeof chrome !== 'undefined' && chrome.storage?.local) {
    writingLock++;
    writeChain = writeChain.then(async () => {
      try {
        const { settings } = await chrome.storage.local.get([STORE.SETTINGS]);
        await chrome.storage.local.set({ [STORE.SETTINGS]: { ...DEFAULT_SETTINGS, ...(settings || {}), theme: next } });
      } finally {
        setTimeout(() => { writingLock = Math.max(0, writingLock - 1); }, 80);
      }
    });
  }
  return next;
}
