/**
 * ui/popup/popup.js — نافذة الأداة: حالة الصفحة الحالية + استخراج سريع.
 * كل الاتصال بالخلفية يتم عبر الرسائل (لا صلاحيات إضافية).
 */

import '../shared/ui.js';
import { MSG } from '../../core/constants.js';
import { PROFILES } from '../../core/profiles.js';
import { groupCandidates, groupTitle } from '../../core/group.js';

const $ = (s) => document.querySelector(s);

const KIND_LABEL = {
  hls: 'بث HLS',
  dash: 'DASH',
  media: 'فيديو',
  subtitle: 'ترجمة',
  json: 'JSON',
  other: 'أخرى',
};

const state = { status: null, tabId: null, candidates: [] };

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
});

$('#btn-theme').addEventListener('click', async () => {
  const order = ['auto', 'light', 'dark'];
  const next = order[(order.indexOf(state.theme || 'auto') + 1) % order.length];
  state.theme = next;
  applyTheme(next);
  const { settings } = await chrome.storage.local.get(['settings']);
  chrome.storage.local.set({ settings: { ...(settings || {}), theme: next } });
  toast(next === 'auto' ? 'المظهر: تلقائي' : next === 'dark' ? 'المظهر: داكن' : 'المظهر: فاتح');
});

$('#btn-options').addEventListener('click', () => chrome.runtime.openOptionsPage());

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
  // انعكاس التحديثات اللحظية (مرشّحون جدد أثناء بقاء النافذة مفتوحة)
  chrome.tabs.onUpdated.addListener((tabId, info) => {
    if (tabId === state.tabId && info.status === 'complete') refresh();
  });
}

async function refresh() {
  const st = await send({ type: MSG.GET_STATUS, tabId: state.tabId });
  state.status = st;
  render(st);
}

function render(st) {
  if (!st || st.error === 'no-tab' || !st.context) {
    return renderEmpty('افتح صفحة درس في إحدى المنصات المدعومة', 'الامتداد يعمل فقط داخل مواقع المنصات المدعومة');
  }
  if (!st.onSupportedSite) {
    return renderEmpty('هذا الموقع غير مدعوم', 'الصفحات المدعومة هي مواقع المنصات المدعومة فقط');
  }
  $('#empty-card').classList.add('hidden');
  $('#page-card').classList.remove('hidden');
  $('#candidates-card').classList.remove('hidden');

  {
    const u = st.context.url || ''; const t = st.context.title || '';
    let host = '';
    try { host = new URL(u).hostname; } catch { host = ''; }
    const rawUrl = !t || t === u || /^https?:\/\//.test(t);
    const name = (st.platform && st.platform.name) || host || '—';
    $('#page-title').textContent = rawUrl ? name : t;
    const el = $('#page-url');
    el.textContent = host;
    el.classList.toggle('hidden', !host || (!rawUrl && host === t));
  }
  $('#platform-dot').style.background = st.platform ? st.platform.color : 'var(--faint)';
  $('#status-line').textContent = st.platform ? st.platform.name : 'مدعوم';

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
  $('#status-line').textContent = 'غير مدعوم';
  $('#platform-chips').innerHTML = '';
  for (const p of PROFILES) {
    const host = p.domains[0];
    const label = p.name.includes('—') ? p.name.split('—')[1].trim() : p.name;
    const a = document.createElement('a');
    a.className = 'site';
    a.href = 'https://' + host + '/';
    a.target = '_blank';
    a.rel = 'noopener';
    a.title = host;
    const nm = document.createElement('span');
    nm.className = 'site-name';
    nm.textContent = label;
    a.appendChild(nm);
    $('#platform-chips').appendChild(a);
  }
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

  const langHint = (st.settings && st.settings.langHint) || 'ar';
  const { videos, others } = groupCandidates(state.candidates, { langHint });
  const groups = videos.length ? videos : others;
  $('#cand-count').textContent = String(groups.length);
  const single = groups.length === 1;
  const ctx = { pageTitle: (st.context && st.context.title) || '', single };

  for (const g of groups.slice(0, 5)) {
    const c = g.primary;
    const el = document.createElement('div');
    el.className = 'cand';
    const badges = [`<span class="badge-kind k-${escapeHtml(c.kind)}">${escapeHtml(KIND_LABEL[c.kind] || c.kind)}</span>`];
    if (c.drmSuspected) badges.push('<span class="chip chip-danger"><bdi>DRM</bdi></span>');
    if (c.source === 'track') badges.push('<span class="chip">مسار مضمّن</span>');
    if (c.source === 'embed') badges.push('<span class="chip"><bdi>YouTube</bdi></span>');
    if (c.source === 'iframe') badges.push('<span class="chip">إطار مضمّن</span>');
    if (c.source === 'dom') badges.push('<span class="chip"><bdi>DOM</bdi></span>');
    if (c.meta && c.meta.width) badges.push(`<span class="chip"><bdi dir="ltr">${Number(c.meta.width)}×${Number(c.meta.height)}</bdi></span>`);
    if (c.hasBody) badges.push('<span class="chip chip-ok">جسم ملتقط</span>');
    if (g.count > 1) badges.push(`<span class="chip">${g.count} مصادر</span>`);
    el.innerHTML = `
      <div class="small ellipsis" style="font-weight:600;margin-bottom:4px">${escapeHtml(groupTitle(g, ctx))}</div>
      <div class="row wrap" style="gap:5px">${badges.join('')}</div>
      <span class="cand-url">${escapeHtml(c.url)}</span>
      <div class="row-actions">
        <button class="btn ${single ? 'btn-primary' : 'btn-ghost'} btn-sm grow" data-act="extract" ${c.drmSuspected ? 'disabled' : ''}>استخراج الترجمات</button>
        <button class="btn-icon" data-act="copy" title="نسخ الرابط" aria-label="نسخ الرابط">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>
        </button>
      </div>`;
    el.querySelector('[data-act="extract"]').addEventListener('click', () => {
      send({ type: MSG.EXTRACT, candidateId: c.id, tabId: state.tabId });
      toast('بدأ الاستخراج… تابع النتيجة في اللوحة');
      // افتح اللوحة قبل إغلاق النافذة — المؤقتات تُلغى عند إغلاق popup
      if (state.tabId != null) {
        chrome.tabs.sendMessage(state.tabId, { type: MSG.OPEN_PANEL }, () => void chrome.runtime.lastError);
      }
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
    chrome.tabs.sendMessage(state.tabId, { type: MSG.OPEN_PANEL }, () => void chrome.runtime.lastError);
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
