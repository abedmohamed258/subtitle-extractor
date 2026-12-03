/**
 * ui/popup/popup.js — نافذة الأداة: حالة الصفحة الحالية + استخراج سريع.
 * كل الاتصال بالخلفية يتم عبر الرسائل (لا صلاحيات إضافية).
 */

import '../shared/ui.js';
import { MSG, STORE, DEFAULT_SETTINGS } from '../../core/constants.js';
import { normalizeHost, isValidHost, sanitizeSites, sanitizeUserSites } from '../../core/settings.js';
import { groupCandidates, groupTitle } from '../../core/group.js';

const $ = (s) => document.querySelector(s);

const KIND_LABEL = {
  hls: 'فيديو (جودات)',
  dash: 'بث فيديو',
  media: 'فيديو',
  subtitle: 'ترجمة',
  json: 'نص ترجمة',
  other: 'أخرى',
};

const state = { status: null, tabId: null, candidates: [], userSites: [], currentHost: '' };

function toast(text, cls = 'ok') {
  const el = document.createElement('div');
  el.className = 'toast ' + cls;
  el.textContent = text;
  $('#toast-root').appendChild(el);
  setTimeout(() => el.remove(), 3200);
}

function send(msg) {
  return new Promise((resolve) => {
    try {
      chrome.runtime.sendMessage(msg, (res) => {
        void chrome.runtime.lastError;
        resolve(res || null);
      });
    } catch {
      resolve(null);
    }
  });
}

/* ============ المظهر ============ */
function applyTheme(theme) {
  const mode = theme === 'auto' ? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : theme;
  document.documentElement.dataset.theme = mode;
  const btn = $('#btn-theme');
  if (btn) {
    btn.title = mode === 'dark' ? 'التبديل إلى الوضع الفاتح' : 'التبديل إلى الوضع الداكن';
  }
}

async function loadTheme() {
  const { settings } = await chrome.storage.local.get(['settings']).catch(() => ({ settings: null }));
  state.theme = settings?.theme || 'auto';
  applyTheme(state.theme);
}

matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', () => {
  if (state.theme === 'auto') applyTheme('auto');
});

chrome.storage.onChanged?.addListener((ch, area) => {
  if (area === 'local' && ch.settings && ch.settings.newValue) {
    state.theme = ch.settings.newValue.theme || 'auto';
    applyTheme(state.theme);
  }
  if (area === 'local' && ch[STORE.USER_SITES]) {
    state.userSites = sanitizeUserSites(ch[STORE.USER_SITES].newValue);
    renderShortcuts();
    renderSiteQuickBar();
  }
});

$('#btn-theme').addEventListener('click', async () => {
  const curMode = document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
  const next = curMode === 'dark' ? 'light' : 'dark';
  state.theme = next;
  applyTheme(next);
  const { settings } = await chrome.storage.local.get(['settings']);
  chrome.storage.local.set({ settings: { ...(settings || {}), theme: next } });
  toast(next === 'dark' ? 'المظهر: داكن' : 'المظهر: فاتح');
});

$('#btn-options').addEventListener('click', () => chrome.runtime.openOptionsPage());
$('#btn-close-popup')?.addEventListener('click', () => window.close());

/* ============ الحالة ============ */
async function showWelcomeOnce() {
  try {
    const o = await chrome.storage.local.get('onboarded');
    if (o.onboarded) return;
    $('#welcome-card').classList.remove('hidden');
    $('#btn-welcome-ok').addEventListener('click', () => {
      $('#welcome-card').classList.add('hidden');
      chrome.storage.local.set({ onboarded: true });
    });
  } catch { /* لا شيء */ }
}

async function init() {
  await loadTheme();
  showWelcomeOnce();
  // ?tab=<id> يسمح بفتح النافذة كصفحة عادية على تبويب محدّد (تشخيص/اختبار)، وإلا فتبويب النافذة الحالي
  const forced = new URLSearchParams(location.search).get('tab');
  const tab = forced ? { id: Number(forced) } : (await chrome.tabs.query({ active: true, currentWindow: true }).catch(() => []))[0];
  if (!tab || tab.id == null || !Number.isFinite(tab.id)) return renderEmpty('تعذّر تحديد التبويب الحالي', '');
  state.tabId = tab.id;
  const st = await send({ type: MSG.GET_STATUS, tabId: state.tabId });
  state.status = st;
  render(st);
  // إعادة فحص سريعة تلقائيًا إن فُتحت النافذة قبل اكتمال التقاط المشغّل
  if (st && st.onSupportedSite && (!st.candidates || !st.candidates.length)) {
    let tries = 0;
    const iv = setInterval(async () => {
      tries++;
      await refresh();
      if ((state.candidates && state.candidates.length) || tries >= 4) clearInterval(iv);
    }, 1200);
  }
  // انعكاس التحديثات اللحظية (مرشّحون جدد أثناء بقاء النافذة مفتوحة)
  chrome.tabs.onUpdated.addListener((tabId, info) => {
    if (tabId === state.tabId && info.status === 'complete') refresh();
  });
}

$('#btn-refresh-pop')?.addEventListener('click', () => refresh(true));

async function refresh(forceRescan = false) {
  const st = await send({ type: MSG.GET_STATUS, tabId: state.tabId, forceRescan });
  state.status = st;
  render(st);
}

function render(st) {
  state.userSites = sanitizeUserSites(st && st.userSites);
  renderShortcuts();
  if (!st || st.error === 'no-tab' || !st.context || !st.onSupportedSite) {
    state.currentHost = '';
    return renderEmpty('افتح صفحة درس في أي منصة أو موقع فيديو', 'الإضافة تعمل تلقائيًا على أي موقع تعليمي أو مشغّل ويب');
  }
  $('#empty-card').classList.add('hidden');
  $('#page-card').classList.remove('hidden');
  $('#candidates-card').classList.remove('hidden');
  $('#btn-open-panel').disabled = false;

  {
    const u = st.context.url || ''; const t = st.context.title || '';
    let host = '';
    try { host = normalizeHost(new URL(u).hostname); } catch { host = ''; }
    state.currentHost = host;
    const rawUrl = !t || t === u || /^https?:\/\//.test(t);
    const name = (st.platform && st.platform.name) || host || '—';
    $('#page-title').textContent = rawUrl ? name : t;
    const el = $('#page-url');
    el.textContent = host;
    el.classList.toggle('hidden', !host || (!rawUrl && host === t));
  }
  $('#platform-dot').style.background = st.platform ? st.platform.color : 'var(--accent)';
  $('#status-line').textContent = st.platform ? st.platform.name : (state.currentHost || 'جاهز');

  renderSiteQuickBar();
  state.candidates = st.candidates || [];
  renderCandidates(st);
  renderJob(st.job);
}

function renderEmpty(title, sub) {
  $('#page-card').classList.add('hidden');
  $('#candidates-card').classList.add('hidden');
  $('#empty-card').classList.remove('hidden');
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
  if (emptyEl) emptyEl.classList.toggle('hidden', items.length > 0);
  for (const s of items) {
    const a = document.createElement('a');
    a.className = 'site';
    a.href = s.url;
    a.target = '_blank';
    a.rel = 'noopener';
    a.title = s.host;
    const nm = document.createElement('span');
    nm.className = 'site-name';
    nm.textContent = s.name;
    a.appendChild(nm);
    if (s.compatMode) {
      const b = document.createElement('span');
      b.className = 'tiny faint';
      b.textContent = 'Linux';
      a.appendChild(b);
    }
    box.appendChild(a);
  }
}

async function renderSiteQuickBar() {
  const host = state.currentHost;
  const bar = $('#site-quick-bar');
  if (!bar) return;
  bar.classList.toggle('hidden', !host);
  if (!host) return;
  const stored = await chrome.storage.local.get([STORE.SETTINGS, STORE.USER_SITES]).catch(() => ({}));
  const sites = sanitizeSites((stored[STORE.SETTINGS] || {}).sites);
  const uSites = sanitizeUserSites(stored[STORE.USER_SITES]);
  const isPinned = uSites.some((u) => u.host === host);
  const cfg = sites[host] || {};
  const gSettings = { ...DEFAULT_SETTINGS, ...(stored[STORE.SETTINGS] || {}) };
  const compatOn = typeof cfg.compatMode === 'boolean' ? cfg.compatMode : gSettings.compatMode === true;
  const bubbleOn = typeof cfg.panelAuto === 'boolean' ? cfg.panelAuto : gSettings.panelAuto !== false;

  const pinBtn = $('#btn-pin-site');
  const compatBtn = $('#btn-site-compat');
  const bubbleBtn = $('#btn-site-bubble');
  if (pinBtn) {
    pinBtn.classList.toggle('on', isPinned);
    pinBtn.textContent = isPinned ? '✓ في منصاتي' : '+ أضف لمنصاتي';
  }
  if (compatBtn) {
    compatBtn.classList.toggle('on', compatOn);
    compatBtn.textContent = compatOn ? '✓ توافق Linux' : 'توافق Linux';
  }
  if (bubbleBtn) {
    bubbleBtn.classList.toggle('on', bubbleOn);
    bubbleBtn.textContent = bubbleOn ? '✓ الفقاعة' : 'الفقاعة متوقفة';
  }
}

$('#btn-pin-site')?.addEventListener('click', async () => {
  if (!state.currentHost || !state.status?.context?.url) return;
  const stored = await chrome.storage.local.get([STORE.USER_SITES]);
  let list = sanitizeUserSites(stored[STORE.USER_SITES]);
  const exists = list.some((u) => u.host === state.currentHost);
  if (exists) {
    list = list.filter((u) => u.host !== state.currentHost);
    toast('أُزيل من منصاتي');
  } else {
    let origin = 'https://' + state.currentHost + '/';
    try { origin = new URL(state.status.context.url).origin + '/'; } catch { /* لا شيء */ }
    const label = (state.status.platform && state.status.platform.name) || state.currentHost;
    list = sanitizeUserSites([{ id: 'u-' + Date.now().toString(36), name: label, url: origin, host: state.currentHost }, ...list]);
    toast('أُضيف إلى منصاتي');
  }
  await chrome.storage.local.set({ [STORE.USER_SITES]: list });
  state.userSites = list;
  renderShortcuts();
  renderSiteQuickBar();
});

$('#btn-site-compat')?.addEventListener('click', async () => {
  if (!state.currentHost) return;
  const stored = await chrome.storage.local.get([STORE.SETTINGS]);
  const s = { ...DEFAULT_SETTINGS, ...(stored[STORE.SETTINGS] || {}) };
  const sites = sanitizeSites(s.sites);
  const cur = sites[state.currentHost] || {};
  const nextVal = !(typeof cur.compatMode === 'boolean' ? cur.compatMode : s.compatMode === true);
  sites[state.currentHost] = { ...cur, compatMode: nextVal };
  await chrome.storage.local.set({ [STORE.SETTINGS]: { ...s, sites } });
  renderSiteQuickBar();
  toast((nextVal ? 'فُعّل' : 'أُوقف') + ' توافق Linux لهذا الموقع — أعد تحميل الصفحة');
});

$('#btn-site-bubble')?.addEventListener('click', async () => {
  if (!state.currentHost) return;
  const stored = await chrome.storage.local.get([STORE.SETTINGS]);
  const s = { ...DEFAULT_SETTINGS, ...(stored[STORE.SETTINGS] || {}) };
  const sites = sanitizeSites(s.sites);
  const cur = sites[state.currentHost] || {};
  const nextVal = !(typeof cur.panelAuto === 'boolean' ? cur.panelAuto : s.panelAuto !== false);
  sites[state.currentHost] = { ...cur, panelAuto: nextVal };
  await chrome.storage.local.set({ [STORE.SETTINGS]: { ...s, sites } });
  renderSiteQuickBar();
  toast(nextVal ? 'فُعّلت الفقاعة التلقائية هنا' : 'أُوقفت الفقاعة التلقائية هنا');
});

$('#btn-toggle-add')?.addEventListener('click', () => {
  $('#quick-add-form')?.classList.toggle('hidden');
  $('#qa-name')?.focus();
});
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
  state.userSites = list;
  $('#qa-name').value = '';
  $('#qa-url').value = '';
  $('#quick-add-form').classList.add('hidden');
  renderShortcuts();
  renderSiteQuickBar();
  toast('حُفظت المنصة في اختصاراتك');
});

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

  const langHint = (st.settings && st.settings.langHint) || 'ar';
  const { videos, others } = groupCandidates(state.candidates, { langHint });
  const mainAll = videos.length ? videos : others;
  const active = mainAll.filter((g) => !g.isLinkOnly);
  const links = mainAll.filter((g) => g.isLinkOnly);
  const groups = active.length ? active : links;
  $('#cand-count').textContent = String(groups.length);
  const single = groups.length === 1;
  const ctx = { pageTitle: (st.context && st.context.title) || '', single };

  for (const g of groups.slice(0, 4)) {
    const c = g.primary;
    const el = document.createElement('div');
    el.className = 'cand';
    const badges = [`<span class="badge-kind k-${escapeHtml(c.kind)}">${escapeHtml(KIND_LABEL[c.kind] || c.kind)}</span>`];
    if (c.drmSuspected) badges.push('<span class="chip chip-danger"><bdi>DRM</bdi></span>');
    if (c.source === 'track') badges.push('<span class="chip">ترجمة مدمجة</span>');
    if (c.source === 'embed') badges.push('<span class="chip"><bdi>YouTube</bdi></span>');
    if (c.source === 'iframe') badges.push('<span class="chip">مشغّل مدمج</span>');
    if (c.meta && c.meta.width) badges.push(`<span class="chip"><bdi dir="ltr">${Number(c.meta.width)}×${Number(c.meta.height)}</bdi></span>`);
    if (c.hasBody) badges.push('<span class="chip chip-ok">جاهزة</span>');
    if (g.count > 1) badges.push(`<span class="chip">${g.count} مصادر</span>`);
    el.innerHTML = `
      <div class="small ellipsis" style="font-weight:600;margin-bottom:4px">${escapeHtml(groupTitle(g, ctx))}</div>
      <div class="row wrap" style="gap:5px">${badges.join('')}</div>
      <div class="row-actions">
        <button class="btn ${single ? 'btn-primary' : 'btn-ghost'} btn-sm grow" data-act="extract" ${c.drmSuspected ? 'disabled' : ''}>${single ? 'استخراج الترجمة الآن' : 'استخراج الترجمات'}</button>
        <button class="btn-icon" data-act="copy" title="نسخ الرابط" aria-label="نسخ الرابط">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>
        </button>
      </div>`;
    el.querySelector('[data-act="extract"]').addEventListener('click', async () => {
      send({ type: MSG.EXTRACT, candidateId: c.id, tabId: state.tabId });
      toast('بدأ الاستخراج…');
      if (state.tabId != null) await send({ type: MSG.OPEN_PANEL, tabId: state.tabId });
      window.close();
    });
    el.querySelector('[data-act="copy"]').addEventListener('click', async () => {
      await navigator.clipboard.writeText(c.url).catch(() => {});
      toast('نُسخ الرابط');
    });
    list.appendChild(el);
  }
}

function renderJob(job) {
  const box = $('#quick-result');
  box.innerHTML = '';
  if (!job) return;
  const el = document.createElement('div');
  if (job.status === 'done') {
    el.className = 'chip chip-ok';
    el.textContent = 'آخر نتيجة: ' + (job.tracks || []).length + ' مسار ترجمة — افتح اللوحة للتنزيل';
  } else if (job.status === 'needs-input') {
    el.className = 'chip chip-warn';
    el.textContent = job.handoff && job.handoff.drmBlocked
      ? 'فيديو محمي بـ DRM — لا ترجمة متاحة'
      : 'لا ترجمة جاهزة — افتح اللوحة للتفاصيل';
  } else if (job.status === 'failed') {
    el.className = 'chip chip-danger';
    el.textContent = 'فشل الاستخراج: ' + (job.error || '');
  } else {
    el.className = 'chip chip-accent';
    el.textContent = 'جارٍ الاستخراج…';
  }
  box.appendChild(el);
}

$('#btn-open-panel').addEventListener('click', async () => {
  if (state.tabId != null) {
    const r = await send({ type: MSG.OPEN_PANEL, tabId: state.tabId });
    if (r && !r.ok) {
      toast('افتح صفحة ويب عادية (http/https) لتشغيل اللوحة', 'err');
      return;
    }
  }
  window.close();
});

function escapeHtml(s) {
  return String(s || '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

init().catch((e) => console.warn('[SubExtract popup]', e));

// رقم الإصدار من manifest
try {
  const v = document.getElementById('app-ver');
  if (v) v.textContent = chrome.runtime.getManifest().version;
} catch {
  /* لا شيء */
}
