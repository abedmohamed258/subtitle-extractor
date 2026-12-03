/**
 * ui/options/options_sites.js — إدارة اختصارات المنصات وجدول الإعدادات لكل موقع.
 */

import { enhanceAll } from '../shared/ui.js';
import { STORE, DEFAULT_SETTINGS } from '../../core/constants.js';
import { SITE_DOMAINS, normalizeHost, isValidHost, sanitizeSites, sanitizeUserSites, resolveSitePref } from '../../core/settings.js';
import { $, toast } from '../shared/dom.js';
import { IS_EXT } from '../shared/runtime.js';

export async function saveSettings(patch) {
  const { settings } = await chrome.storage.local.get([STORE.SETTINGS]);
  const next = { ...DEFAULT_SETTINGS, ...(settings || {}), ...patch };
  await chrome.storage.local.set({ [STORE.SETTINGS]: next });
  return next;
}

export async function renderUserSites() {
  const box = $('#us-list');
  if (!box || !IS_EXT) return;
  box.innerHTML = '';
  const stored = await chrome.storage.local.get([STORE.USER_SITES, STORE.SETTINGS]);
  const list = sanitizeUserSites(stored[STORE.USER_SITES]);
  const settings = { ...DEFAULT_SETTINGS, ...(stored[STORE.SETTINGS] || {}) };
  if (!list.length) {
    box.innerHTML = '<div class="tiny faint">لا توجد منصات مضافة بعد. أضف منصتك الأولى بالأعلى أو من النافذة المنبثقة.</div>';
    return;
  }
  for (const u of list) {
    const eff = resolveSitePref(u.host, settings, list);
    const row = document.createElement('div');
    row.className = 'opt-row';
    const info = document.createElement('div');
    info.className = 'grow';
    const title = document.createElement('b'); title.className = 'small'; title.textContent = u.name;
    const sub = document.createElement('div'); sub.className = 'tiny muted'; sub.textContent = u.host;
    info.append(title, sub);

    const openLink = document.createElement('a');
    openLink.className = 'btn btn-ghost btn-sm';
    openLink.href = u.url; openLink.target = '_blank'; openLink.rel = 'noopener'; openLink.textContent = 'فتح';

    const compatBtn = document.createElement('button');
    compatBtn.type = 'button';
    compatBtn.className = 'btn btn-sm ' + (eff.compatMode ? 'btn-primary' : 'btn-ghost');
    compatBtn.textContent = eff.compatMode ? '✓ توافق Linux' : 'توافق Linux';
    compatBtn.addEventListener('click', async () => {
      const nextCompat = !eff.compatMode;
      const cur = await chrome.storage.local.get([STORE.USER_SITES, STORE.SETTINGS]);
      const nextSitesList = sanitizeUserSites(cur[STORE.USER_SITES]).map((x) => x.id === u.id ? { ...x, compatMode: nextCompat } : x);
      const sObj = { ...DEFAULT_SETTINGS, ...(cur[STORE.SETTINGS] || {}) };
      const siteMap = sanitizeSites(sObj.sites);
      siteMap[u.host] = { ...(siteMap[u.host] || {}), compatMode: nextCompat };
      await chrome.storage.local.set({ [STORE.USER_SITES]: nextSitesList, [STORE.SETTINGS]: { ...sObj, sites: siteMap } });
      toast('تم تحديث إعداد التوافق لـ ' + u.name);
    });

    const delBtn = document.createElement('button');
    delBtn.type = 'button'; delBtn.className = 'btn btn-danger btn-sm'; delBtn.textContent = 'حذف';
    delBtn.addEventListener('click', async () => {
      const cur = await chrome.storage.local.get([STORE.USER_SITES]);
      const next = sanitizeUserSites(cur[STORE.USER_SITES]).filter((x) => x.id !== u.id);
      await chrome.storage.local.set({ [STORE.USER_SITES]: next });
      toast('حُذفت ' + u.name);
    });
    row.append(info, openLink, compatBtn, delBtn);
    box.appendChild(row);
  }
}

function buildSiteGrid(box, domains, sites, save) {
  box.innerHTML = '';
  if (!domains.length) {
    box.innerHTML = '<div class="tiny faint">أضف منصة بالأعلى أو خصّص نطاقًا هنا لتعديل إعداداته.</div>';
    return;
  }
  box.className = 'site-grid';
  const head = document.createElement('div');
  head.className = 'site-row site-head';
  for (const t of ['الموقع', 'الفقاعة', 'توافق Linux', 'الصيغة', 'اللغة']) {
    const h = document.createElement('div'); h.textContent = t; head.appendChild(h);
  }
  box.appendChild(head);
  const mkSelect = (cls, opts, val, label) => {
    const sel = document.createElement('select');
    sel.className = 'select ' + cls;
    sel.setAttribute('aria-label', label);
    for (const [v, t] of opts) { const o = document.createElement('option'); o.value = v; o.textContent = t; sel.appendChild(o); }
    sel.value = val;
    return sel;
  };
  for (const d of domains) {
    const cur = sites[d] || {};
    const row = document.createElement('div');
    row.className = 'site-row'; row.dataset.site = d;
    const name = document.createElement('div'); name.className = 'site-name';
    const b = document.createElement('b'); b.className = 'small'; b.textContent = d; name.appendChild(b);
    const bubble = mkSelect('site-bubble', [['', 'افتراضي'], ['on', 'تعمل'], ['off', 'متوقفة']], cur.panelAuto === true ? 'on' : cur.panelAuto === false ? 'off' : '', d + ' — الفقاعة');
    const compat = mkSelect('site-compat', [['', 'افتراضي'], ['on', 'مفعّل'], ['off', 'معطّل']], cur.compatMode === true ? 'on' : cur.compatMode === false ? 'off' : '', d + ' — توافق Linux');
    const fmt = mkSelect('site-format', [['', 'افتراضي'], ['srt', 'SRT'], ['vtt', 'VTT'], ['txt', 'TXT'], ['txtt', 'TXT + وقت'], ['md', 'Markdown'], ['json', 'JSON'], ['csv', 'CSV'], ['ass', 'ASS']], cur.defaultFormat || '', d + ' — الصيغة');
    const lang = mkSelect('site-lang', [['', 'افتراضي'], ['ar', 'العربية'], ['en', 'English'], ['auto', 'تلقائي']], cur.langHint || '', d + ' — اللغة');
    bubble.addEventListener('change', () => save(d, { panelAuto: bubble.value === 'on' ? true : bubble.value === 'off' ? false : null }));
    compat.addEventListener('change', () => save(d, { compatMode: compat.value === 'on' ? true : compat.value === 'off' ? false : null }));
    fmt.addEventListener('change', () => save(d, { defaultFormat: fmt.value }));
    lang.addEventListener('change', () => save(d, { langHint: lang.value }));
    row.append(name, bubble, compat, fmt, lang);
    box.appendChild(row);
  }
  enhanceAll(box);
}

export async function renderSites() {
  const box = $('#site-rows');
  const builtinBox = $('#builtin-site-rows');
  if (!box || !IS_EXT) return;
  const stored = await chrome.storage.local.get([STORE.SETTINGS, STORE.USER_SITES]);
  const sites = sanitizeSites((stored[STORE.SETTINGS] || {}).sites);
  const uSites = sanitizeUserSites(stored[STORE.USER_SITES]);
  const save = async (domain, patch) => {
    const cur = await chrome.storage.local.get([STORE.SETTINGS]);
    const all = sanitizeSites((cur[STORE.SETTINGS] || {}).sites);
    const o = { ...(all[domain] || {}), ...patch };
    for (const k of Object.keys(o)) if (o[k] === '' || o[k] == null) delete o[k];
    if (Object.keys(o).length) all[domain] = o; else delete all[domain];
    await saveSettings({ sites: all });
  };
  const builtinSet = new Set(SITE_DOMAINS);
  const customDomains = [...new Set([
    ...uSites.map((u) => u.host),
    ...Object.keys(sites).filter((d) => !builtinSet.has(d) || Object.keys(sites[d] || {}).length > 0),
  ])];
  buildSiteGrid(box, customDomains, sites, save);
  if (builtinBox) buildSiteGrid(builtinBox, SITE_DOMAINS, sites, save);
}

export function initSiteControls() {
  $('#us-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!IS_EXT) return;
    const rawUrl = ($('#us-url')?.value || '').trim();
    const rawName = ($('#us-name')?.value || '').trim();
    const compat = Boolean($('#us-compat')?.checked);
    const fullUrl = /^https?:\/\//i.test(rawUrl) ? rawUrl : 'https://' + rawUrl;
    let host = '';
    try { host = normalizeHost(new URL(fullUrl).hostname); } catch { host = ''; }
    if (!isValidHost(host)) { toast('أدخل رابطًا أو نطاقًا صحيحًا', 'err'); return; }
    const cur = await chrome.storage.local.get([STORE.USER_SITES]);
    const list = sanitizeUserSites([{ id: 'u-' + Date.now().toString(36), name: rawName || host, url: fullUrl, host, compatMode: compat }, ...(cur[STORE.USER_SITES] || [])]);
    await chrome.storage.local.set({ [STORE.USER_SITES]: list });
    $('#us-name').value = ''; $('#us-url').value = ''; $('#us-compat').checked = false;
    toast('أُضيفت المنصة: ' + (rawName || host));
  });

  $('#site-add-btn')?.addEventListener('click', async () => {
    const raw = ($('#site-add-host')?.value || '').trim();
    const full = /^https?:\/\//i.test(raw) ? raw : 'https://' + raw;
    let host = '';
    try { host = normalizeHost(new URL(full).hostname); } catch { host = ''; }
    if (!isValidHost(host)) { toast('أدخل نطاقًا صحيحًا', 'err'); return; }
    const cur = await chrome.storage.local.get([STORE.SETTINGS]);
    const all = sanitizeSites((cur[STORE.SETTINGS] || {}).sites);
    if (!all[host]) all[host] = { panelAuto: true };
    await saveSettings({ sites: all });
    $('#site-add-host').value = '';
    toast('أُضيف ' + host + ' إلى جدول المواقع');
  });
}
