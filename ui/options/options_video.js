/**
 * ui/options/options_video.js — القيم الافتراضية العامة للتحكم بالفيديو وإعدادات المواقع.
 */

import { $ } from '../shared/dom.js';
import { IS_EXT } from '../shared/runtime.js';

function formatQualityPref(q) {
  if (q === 'auto') return 'تلقائي';
  const s = String(q);
  if (s.includes('@')) {
    const [h, b] = s.split('@');
    return h + 'p · ' + (Number(b) / 1e6).toFixed(2) + 'M';
  }
  return s + 'p';
}

export async function renderVideoDefaults() {
  if (!IS_EXT) return;
  const r = await chrome.storage.local.get(['playerPrefs']);
  const prefs = r.playerPrefs || {};
  const g = prefs.global || {};
  const sp = $('#vd-speed'), bo = $('#vd-boost');
  sp.value = g.speed != null ? String(g.speed) : '';
  bo.value = g.boost != null && g.boost > 1 ? String(Math.round(g.boost * 100)) : '';

  const put = async (key, val) => {
    const cur = (await chrome.storage.local.get(['playerPrefs'])).playerPrefs || {};
    cur.global = cur.global || {};
    if (val == null) delete cur.global[key]; else cur.global[key] = val;
    await chrome.storage.local.set({ playerPrefs: cur });
  };
  sp.onchange = async () => {
    const n = Number(sp.value);
    if (sp.value === '' || !isFinite(n)) { sp.value = ''; return put('speed', null); }
    const v = Math.min(4, Math.max(0.25, Math.round(n * 100) / 100));
    sp.value = String(v); await put('speed', v);
  };
  bo.onchange = async () => {
    const n = Number(bo.value);
    if (bo.value === '' || !isFinite(n) || n <= 100) { bo.value = ''; return put('boost', null); }
    const v = Math.min(300, Math.max(100, Math.round(n)));
    bo.value = String(v); await put('boost', v / 100);
  };

  const box = $('#vd-sites');
  box.textContent = '';
  const sites = prefs.sites || {};
  const hosts = Object.keys(sites).filter((h) => Object.keys(sites[h] || {}).length);
  if (!hosts.length) {
    const e = document.createElement('div'); e.className = 'tiny muted'; e.textContent = 'لا توجد إعدادات خاصة بمواقع بعد.';
    box.appendChild(e);
    return;
  }
  for (const h of hosts) {
    const s = sites[h];
    const row = document.createElement('div'); row.className = 'opt-row';
    const name = document.createElement('div'); name.className = 'grow';
    const b = document.createElement('b'); b.className = 'small'; b.textContent = h; name.appendChild(b);
    const d = document.createElement('div'); d.className = 'tiny muted';
    const parts = [];
    if (s.speed != null) parts.push('السرعة ' + s.speed + 'x');
    if (s.boost != null && s.boost > 1) parts.push('الصوت ' + Math.round(s.boost * 100) + '%');
    if (s.quality != null) parts.push('الجودة ' + formatQualityPref(s.quality));
    d.textContent = parts.join(' · ') || '—'; name.appendChild(d);
    const btn = document.createElement('button'); btn.type = 'button'; btn.className = 'btn btn-ghost btn-sm'; btn.textContent = 'حذف';
    btn.onclick = async () => {
      const cur = (await chrome.storage.local.get(['playerPrefs'])).playerPrefs || {};
      if (cur.sites) delete cur.sites[h];
      await chrome.storage.local.set({ playerPrefs: cur });
    };
    row.append(name, btn); box.appendChild(row);
  }
}
