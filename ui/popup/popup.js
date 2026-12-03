/**
 * ui/popup/popup.js — نافذة الأداة: حالة الصفحة الحالية + استخراج سريع + اختصارات المنصات.
 */

import '../shared/ui.js';
import { MSG, STORE, DEFAULT_SETTINGS } from '../../core/constants.js';
import { normalizeHost, isValidHost, sanitizeSites, sanitizeUserSites, resolveSitePref } from '../../core/settings.js';
import { groupCandidates, groupTitle } from '../../core/group.js';
import { $, escapeHtml, toast, copyText, setAppVersion } from '../shared/dom.js';
import { initTheme, toggleTheme } from '../shared/theme.js';
import { swSend } from '../shared/runtime.js';
import { candBadges } from '../shared/candidates.js';

const state = { status: null, tabId: null, candidates: [], userSites: [], settings: { ...DEFAULT_SETTINGS }, currentHost: '' };
let pollIv = null;

function stopPoll() {
  if (pollIv) { clearInterval(pollIv); pollIv = null; }
}

async function showWelcomeOnce() {
  try {
    const o = await chrome.storage.local.get('onboarded');
    if (o.onboarded) return;
    $('#welcome-card')?.classList.remove('hidden');
    $('#btn-welcome-ok')?.addEventListener('click', () => {
      $('#welcome-card')?.classList.add('hidden');
      chrome.storage.local.set({ onboarded: true });
    });
  } catch { /* لا شيء */ }
}

function renderEmpty(title, sub) {
  $('#page-card')?.classList.add('hidden');
  $('#candidates-card')?.classList.add('hidden');
  $('#empty-card')?.classList.remove('hidden');
  $('#empty-title').textContent = title;
  $('#empty-sub').textContent = sub;
  $('#status-line').textContent = 'اختر منصة أو افتح درسًا';
  $('#btn-open-panel').disabled = true;
}

function renderShortcuts() {
  const box = $('#platform-chips');
  const emptyEl = $('#shortcuts-empty');
  if (!box) return;
  box.innerHTML = '';
  const items = state.userSites || [];
  emptyEl?.classList.toggle('hidden', items.length > 0);
  for (const s of items) {
    const eff = resolveSitePref(s.host, state.settings, items);
    const a = document.createElement('a');
    a.className = 'site'; a.href = s.url; a.target = '_blank'; a.rel = 'noopener'; a.title = s.host;
    const nm = document.createElement('span'); nm.className = 'site-name'; nm.textContent = s.name;
    a.appendChild(nm);
    if (eff.compatMode) {
      const b = document.createElement('span'); b.className = 'tiny faint'; b.textContent = 'Linux';
      a.appendChild(b);
    }
    box.appendChild(a);
  }
}

function renderSiteQuickBar() {
  const host = state.currentHost;
  const bar = $('#site-quick-bar');
  if (!bar) return;
  bar.classList.toggle('hidden', !host);
  if (!host) return;
  const isPinned = state.userSites.some((u) => u.host === host);
  const eff = resolveSitePref(host, state.settings, state.userSites);

  const pinBtn = $('#btn-pin-site');
  const compatBtn = $('#btn-site-compat');
  const bubbleBtn = $('#btn-site-bubble');
  if (pinBtn) { pinBtn.classList.toggle('on', isPinned); pinBtn.textContent = isPinned ? '✓ في منصاتي' : '+ أضف لمنصاتي'; }
  if (compatBtn) { compatBtn.classList.toggle('on', eff.compatMode); compatBtn.textContent = eff.compatMode ? '✓ توافق Linux' : 'توافق Linux'; }
  if (bubbleBtn) { bubbleBtn.classList.toggle('on', eff.panelAuto); bubbleBtn.textContent = eff.panelAuto ? '✓ الفقاعة' : 'الفقاعة متوقفة'; }
}

function renderCandidates(st) {
  const list = $('#candidate-list');
  list.innerHTML = '';
  if (!state.candidates.length) {
    $('#cand-count').textContent = '0';
    const d = document.createElement('div');
    d.className = 'empty';
    d.innerHTML = '<div class="big"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><rect x="3" y="5" width="18" height="14" rx="2.5"/><path d="M7 14h5M7 10.5h3M15 10.5h2M15 14h2"/></svg></div><div>لم يُرصد فيديو بعد</div><div class="tiny faint">شغّل الفيديو في الصفحة 5-10 ثوانٍ ثم حدّث هذه النافذة</div>';
    list.appendChild(d);
    return;
  }

  const langHint = st.settings?.langHint || 'ar';
  const { videos, others } = groupCandidates(state.candidates, { langHint });
  const mainAll = videos.length ? videos : others;
  const active = mainAll.filter((g) => !g.isLinkOnly);
  const links = mainAll.filter((g) => g.isLinkOnly);
  const groups = active.length ? active : links;
  $('#cand-count').textContent = String(groups.length);
  const single = groups.length === 1;
  const ctx = { pageTitle: st.context?.title || '', single };

  for (const g of groups.slice(0, 4)) {
    const c = g.primary;
    const titleText = groupTitle(g, ctx);
    const el = document.createElement('div');
    el.className = 'cand';
    el.innerHTML = `
      <div class="small ellipsis" style="font-weight:600;margin-bottom:4px" title="${escapeHtml(titleText)}">${escapeHtml(titleText)}</div>
      <div class="row wrap" style="gap:5px">${candBadges(c, g.count).join('')}</div>
      <div class="row-actions">
        <button type="button" class="btn ${single ? 'btn-primary' : 'btn-ghost'} btn-sm grow" data-act="extract" ${c.drmSuspected ? 'disabled' : ''}>${single ? 'استخراج الترجمة الآن' : 'استخراج الترجمات'}</button>
        <button type="button" class="btn-icon" data-act="copy" title="نسخ الرابط" aria-label="نسخ الرابط">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>
        </button>
      </div>`;
    el.querySelector('[data-act="extract"]').addEventListener('click', async () => {
      const ex = await swSend({ type: MSG.EXTRACT, candidateId: c.id }, state.tabId);
      if (ex && ex.error) { toast(ex.error, 'err'); return; }
      toast('بدأ الاستخراج…');
      if (state.tabId != null) {
        const op = await swSend({ type: MSG.OPEN_PANEL }, state.tabId);
        if (op && !op.ok) { toast('افتح صفحة ويب عادية (http/https) لتشغيل اللوحة', 'err'); return; }
      }
      window.close();
    });
    el.querySelector('[data-act="copy"]').addEventListener('click', () => copyText(c.url, 'نُسخ الرابط'));
    list.appendChild(el);
  }
}

function renderJob(job) {
  const box = $('#quick-result');
  box.innerHTML = '';
  if (!job) return;
  const el = document.createElement('div');
  if (job.status === 'done') { el.className = 'chip chip-ok'; el.textContent = 'آخر نتيجة: ' + (job.tracks || []).length + ' مسار ترجمة — افتح اللوحة للتنزيل'; }
  else if (job.status === 'needs-input') { el.className = 'chip chip-warn'; el.textContent = job.handoff?.drmBlocked ? 'فيديو محمي بـ DRM — لا ترجمة متاحة' : 'لا ترجمة جاهزة — افتح اللوحة للتفاصيل'; }
  else if (job.status === 'failed') { el.className = 'chip chip-danger'; el.textContent = 'فشل الاستخراج: ' + (job.error || ''); }
  else { el.className = 'chip chip-accent'; el.textContent = 'جارٍ الاستخراج…'; }
  box.appendChild(el);
}

function render(st) {
  state.userSites = sanitizeUserSites(st?.userSites);
  renderShortcuts();
  if (!st || st.error === 'no-tab' || !st.context || !st.onSupportedSite) {
    state.currentHost = '';
    return renderEmpty('افتح صفحة درس في أي منصة أو موقع فيديو', 'الإضافة تعمل تلقائيًا على أي موقع تعليمي أو مشغّل ويب');
  }
  $('#empty-card').classList.add('hidden');
  $('#page-card').classList.remove('hidden');
  $('#candidates-card').classList.remove('hidden');
  $('#btn-open-panel').disabled = false;

  const u = st.context.url || '', t = st.context.title || '';
  let host = '';
  try { host = normalizeHost(new URL(u).hostname); } catch { host = ''; }
  state.currentHost = host;
  const rawUrl = !t || t === u || /^https?:\/\//.test(t);
  $('#page-title').textContent = rawUrl ? ((st.platform && st.platform.name) || host || '—') : t;
  const urlEl = $('#page-url');
  urlEl.textContent = host;
  urlEl.classList.toggle('hidden', !host || (!rawUrl && host === t));
  $('#platform-dot').style.background = st.platform ? st.platform.color : 'var(--accent)';
  $('#status-line').textContent = st.platform ? st.platform.name : (state.currentHost || 'جاهز');

  renderSiteQuickBar();
  state.candidates = st.candidates || [];
  renderCandidates(st);
  renderJob(st.job);
}

async function refresh(forceRescan = false) {
  const st = await swSend({ type: MSG.GET_STATUS, forceRescan }, state.tabId);
  state.status = st;
  render(st);
}

function bindActions() {
  $('#btn-theme')?.addEventListener('click', toggleTheme);
  $('#btn-options')?.addEventListener('click', () => chrome.runtime.openOptionsPage());
  $('#btn-close-popup')?.addEventListener('click', () => window.close());
  $('#btn-refresh-pop')?.addEventListener('click', () => refresh(true));

  $('#btn-pin-site')?.addEventListener('click', async () => {
    if (!state.currentHost || !state.status?.context?.url) return;
    const stored = await chrome.storage.local.get([STORE.USER_SITES]);
    let list = sanitizeUserSites(stored[STORE.USER_SITES]);
    if (list.some((u) => u.host === state.currentHost)) {
      list = list.filter((u) => u.host !== state.currentHost);
      toast('أُزيل من منصاتي');
    } else {
      let origin = 'https://' + state.currentHost + '/';
      try { origin = new URL(state.status.context.url).origin + '/'; } catch { /* لا شيء */ }
      const label = state.status.platform?.name || state.currentHost;
      list = sanitizeUserSites([{ id: 'u-' + Date.now().toString(36), name: label, url: origin, host: state.currentHost }, ...list]);
      toast('أُضيف إلى منصاتي');
    }
    await chrome.storage.local.set({ [STORE.USER_SITES]: list });
  });

  $('#btn-site-compat')?.addEventListener('click', async () => {
    if (!state.currentHost) return;
    const eff = resolveSitePref(state.currentHost, state.settings, state.userSites);
    const nextVal = !eff.compatMode;
    const stored = await chrome.storage.local.get([STORE.SETTINGS]);
    const s = { ...DEFAULT_SETTINGS, ...(stored[STORE.SETTINGS] || {}) };
    const sites = sanitizeSites(s.sites);
    sites[state.currentHost] = { ...(sites[state.currentHost] || {}), compatMode: nextVal };
    await chrome.storage.local.set({ [STORE.SETTINGS]: { ...s, sites } });
    toast((nextVal ? 'فُعّل' : 'أُوقف') + ' توافق Linux لهذا الموقع — أعد تحميل الصفحة');
  });

  $('#btn-site-bubble')?.addEventListener('click', async () => {
    if (!state.currentHost) return;
    const eff = resolveSitePref(state.currentHost, state.settings, state.userSites);
    const nextVal = !eff.panelAuto;
    const stored = await chrome.storage.local.get([STORE.SETTINGS]);
    const s = { ...DEFAULT_SETTINGS, ...(stored[STORE.SETTINGS] || {}) };
    const sites = sanitizeSites(s.sites);
    sites[state.currentHost] = { ...(sites[state.currentHost] || {}), panelAuto: nextVal };
    await chrome.storage.local.set({ [STORE.SETTINGS]: { ...s, sites } });
    toast(nextVal ? 'فُعّلت الفقاعة التلقائية هنا' : 'أُوقفت الفقاعة التلقائية هنا');
  });

  $('#btn-toggle-add')?.addEventListener('click', () => { $('#quick-add-form')?.classList.toggle('hidden'); $('#qa-name')?.focus(); });
  $('#qa-cancel')?.addEventListener('click', () => $('#quick-add-form')?.classList.add('hidden'));
  $('#quick-add-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const rawUrl = ($('#qa-url')?.value || '').trim();
    const rawName = ($('#qa-name')?.value || '').trim();
    const fullUrl = /^https?:\/\//i.test(rawUrl) ? rawUrl : 'https://' + rawUrl;
    let host = '';
    try { host = normalizeHost(new URL(fullUrl).hostname); } catch { host = ''; }
    if (!isValidHost(host)) { toast('أدخل رابطًا أو نطاقًا صحيحًا', 'err'); return; }
    const stored = await chrome.storage.local.get([STORE.USER_SITES]);
    const list = sanitizeUserSites([{ id: 'u-' + Date.now().toString(36), name: rawName || host, url: fullUrl, host }, ...(stored[STORE.USER_SITES] || [])]);
    await chrome.storage.local.set({ [STORE.USER_SITES]: list });
    $('#qa-name').value = ''; $('#qa-url').value = '';
    $('#quick-add-form').classList.add('hidden');
    toast('حُفظت المنصة في اختصاراتك');
  });

  $('#btn-open-panel')?.addEventListener('click', async () => {
    if (state.tabId != null) {
      const r = await swSend({ type: MSG.OPEN_PANEL }, state.tabId);
      if (r && !r.ok) { toast('افتح صفحة ويب عادية (http/https) لتشغيل اللوحة', 'err'); return; }
    }
    window.close();
  });
}

async function init() {
  setAppVersion();
  bindActions();
  await initTheme({
    onSettingsChange: (next) => {
      state.settings = { ...DEFAULT_SETTINGS, ...(next || {}) };
      renderShortcuts();
      renderSiteQuickBar();
    },
  });

  const { settings, userSites } = await chrome.storage.local.get([STORE.SETTINGS, STORE.USER_SITES]).catch(() => ({}));
  state.settings = { ...DEFAULT_SETTINGS, ...(settings || {}) };
  state.userSites = sanitizeUserSites(userSites);

  chrome.storage.onChanged?.addListener((ch, area) => {
    if (area === 'local' && ch[STORE.USER_SITES]) {
      state.userSites = sanitizeUserSites(ch[STORE.USER_SITES].newValue);
      renderShortcuts();
      renderSiteQuickBar();
    }
  });

  showWelcomeOnce();
  const forced = new URLSearchParams(location.search).get('tab');
  const tab = forced ? { id: Number(forced) } : (await chrome.tabs.query({ active: true, currentWindow: true }).catch(() => []))[0];
  if (!tab || tab.id == null || !Number.isFinite(tab.id)) return renderEmpty('تعذّر تحديد التبويب الحالي', '');
  state.tabId = tab.id;
  const st = await swSend({ type: MSG.GET_STATUS }, state.tabId);
  state.status = st;
  render(st);
  if (st?.onSupportedSite && !(st.candidates?.length)) {
    let tries = 0;
    pollIv = setInterval(async () => {
      tries++;
      await refresh();
      if ((state.candidates?.length) || tries >= 4) stopPoll();
    }, 1200);
  }
  chrome.tabs.onUpdated.addListener((tabId, info) => {
    if (tabId === state.tabId && info.status === 'complete') refresh();
  });
  window.addEventListener('pagehide', stopPoll);
}

init().catch((e) => console.warn('[SubExtract popup]', e));
