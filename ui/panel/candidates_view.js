/**
 * ui/panel/candidates_view.js — عرض حالة الصفحة والمرشّحين والسجل.
 */

import { MSG } from '../../core/constants.js';
import { groupCandidates, groupTitle } from '../../core/group.js';
import { normalizeHost } from '../../core/settings.js';
import { $, escapeHtml, toast, copyText } from '../shared/dom.js';
import { candBadges } from '../shared/candidates.js';
import { swSend } from '../shared/runtime.js';
import { state, resetJobSelections } from './state.js';
import { renderJob } from './result_view.js';
import { pcRender } from './player_controls_view.js';
import { loadBatchCourses } from './batch_view.js';

function displayUrl(url, max = 64) {
  const u = String(url || '');
  if (u.length <= max) return u;
  return u.slice(0, Math.ceil(max * 0.55)) + '…' + u.slice(-Math.floor(max * 0.38));
}

export function renderStats() {
  const candsEl = $('#stat-cands-n');
  if (candsEl) candsEl.textContent = String(state.candidates.length);
  $('#stat-eme')?.classList.toggle('hidden', !(state.status?.eme?.length));
  $('#stat-ready')?.classList.toggle('hidden', !state.candidates.some((c) => c.kind === 'subtitle' || c.kind === 'json' || c.source === 'track'));
}

async function extractCandidate(c) {
  resetJobSelections(null);
  const res = await swSend({ type: MSG.EXTRACT, candidateId: c.id }, state.tabId);
  if (res && res.error) toast(res.error, 'err');
  else {
    state.job = { status: 'running', trace: [] };
    renderJob();
    toast('بدأ الاستخراج…');
  }
}

function groupRow(g, ctx) {
  const c = g.primary;
  const el = document.createElement('div');
  el.className = 'cand' + (ctx.hero ? ' cand-hero' : '');
  const titleText = groupTitle(g, ctx);
  const badges = candBadges(c, g.count);
  const heroLabel = ctx.hero ? `<div class="hero-tag">${c.kind === 'subtitle' || c.kind === 'json' || c.hasBody ? '▶ الفيديو الحالي · ترجمة جاهزة' : '▶ الفيديو الحالي'}</div>` : '';
  const btnText = ctx.hero ? 'استخراج الترجمة الآن' : 'استخراج الترجمات';
  el.innerHTML = `
    ${heroLabel}
    <div class="cand-title ellipsis" title="${escapeHtml(titleText)}">${escapeHtml(titleText)}</div>
    <div class="meta-row">${badges.join('')}</div>
    <span class="cand-url" title="${escapeHtml(c.url)}">${escapeHtml(displayUrl(c.url))}</span>
    <div class="row-actions">
      <button type="button" class="btn ${ctx.single || ctx.hero ? 'btn-primary' : 'btn-ghost'} btn-sm grow" data-act="extract" ${c.drmSuspected ? 'disabled title="محتوى محمي DRM"' : ''}>${btnText}</button>
      <button type="button" class="btn-icon" data-act="copy" title="نسخ الرابط" aria-label="نسخ الرابط">
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/></svg>
      </button>
    </div>`;
  el.querySelector('[data-act="extract"]').addEventListener('click', () => extractCandidate(c));
  el.querySelector('[data-act="copy"]').addEventListener('click', () => copyText(c.url));
  if (g.alts.length) {
    const d = document.createElement('details'); d.className = 'alts';
    d.innerHTML = `<summary>مصادر أخرى لنفس الفيديو (${g.alts.length})</summary>`;
    const MAXALT = 20;
    g.alts.slice(0, MAXALT).forEach((a) => {
      const r = document.createElement('div'); r.className = 'alt-row';
      r.innerHTML = `<div class="meta-row">${candBadges(a, 0).join('')}</div><span class="cand-url" title="${escapeHtml(a.url)}">${escapeHtml(displayUrl(a.url))}</span><div class="row-actions"><button type="button" class="btn btn-ghost btn-sm grow" data-act="extract" ${a.drmSuspected ? 'disabled' : ''}>استخرج من هذا المصدر</button></div>`;
      r.querySelector('[data-act="extract"]').addEventListener('click', () => extractCandidate(a));
      d.appendChild(r);
    });
    if (g.alts.length > MAXALT) {
      const t = document.createElement('div'); t.className = 'tiny faint'; t.textContent = `+ ${g.alts.length - MAXALT} مصادر مشابهة مخفية`;
      d.appendChild(t);
    }
    el.appendChild(d);
  }
  return el;
}

export function renderCandidates() {
  const list = $('#candidate-list');
  list.innerHTML = '';
  $('#cand-count').textContent = String(state.candidates.length);
  $('#sniff-hint')?.classList.toggle('hidden', state.candidates.length > 0);
  renderStats();

  const drmBanner = $('#drm-banner');
  if (drmBanner) {
    const v = state.candidates.find((c) => c.drmVendor);
    drmBanner.classList.toggle('hidden', !v);
    if (v) drmBanner.textContent = 'هذا الفيديو يعمل بمشغّل محمي بـ DRM (' + (v.drmVendor === 'vdocipher' ? 'VdoCipher — قد يفرض خطأ 2105 على نظام Linux مباشرة من وحدة Widevine' : 'DRM') + '). لا توجد ترجمة منشورة يمكن استخراجها منه، والإضافة لا تتجاوز حماية DRM أو تنزّل الفيديو.';
  }
  if (!state.candidates.length) {
    list.innerHTML = '<div class="empty"><div class="big"><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><rect x="3" y="5" width="18" height="14" rx="2.5"/><path d="M7 14h5M7 10.5h3M15 10.5h2M15 14h2"/></svg></div><div>لم تُرصد ترجمة بعد</div><div class="tiny faint">شغّل الفيديو بضع ثوانٍ، وفعّل CC إن وُجد. إن بقيت فارغة فغالبًا لا توجد ترجمة منشورة.</div></div>';
    return;
  }

  const { videos, others } = groupCandidates(state.candidates, { langHint: state.langHint });
  const mainAll = videos.length ? videos : others;
  const activeList = mainAll.filter((g) => !g.isLinkOnly);
  const linkList = mainAll.filter((g) => g.isLinkOnly);
  const shownList = activeList.length ? activeList : linkList;
  const hiddenLinks = activeList.length ? linkList : [];
  const extraOthers = videos.length ? others : [];

  $('#cand-count').textContent = String(shownList.length);
  const single = shownList.length === 1;
  const ctx = { pageTitle: state.pageTitle || '', single, hero: activeList.length > 0 };
  const FIRST = 4;
  shownList.slice(0, FIRST).forEach((g, idx) => list.appendChild(groupRow(g, { ...ctx, hero: activeList.length > 0 && idx === 0 })));
  if (shownList.length > FIRST) {
    const d = document.createElement('details'); d.className = 'alts more-videos';
    d.innerHTML = `<summary>فيديوهات أخرى (${shownList.length - FIRST})</summary>`;
    shownList.slice(FIRST).forEach((g) => d.appendChild(groupRow(g, { ...ctx, hero: false })));
    list.appendChild(d);
  }
  if (hiddenLinks.length) {
    const d = document.createElement('details'); d.className = 'alts';
    d.innerHTML = `<summary>فيديوهات وروابط أخرى في الصفحة (${hiddenLinks.length})</summary>`;
    hiddenLinks.forEach((g) => d.appendChild(groupRow(g, { pageTitle: '', single: false, hero: false })));
    list.appendChild(d);
  }
  if (extraOthers.length) {
    const d = document.createElement('details'); d.className = 'alts';
    d.innerHTML = `<summary>ملفات وسائط بلا ترجمة ظاهرة (${extraOthers.length})</summary>`;
    extraOthers.forEach((g) => d.appendChild(groupRow(g, { pageTitle: '', single: false, hero: false })));
    list.appendChild(d);
  }
}

export function renderHistory(list) {
  const box = $('#history-list');
  box.innerHTML = '';
  if (!list.length) {
    box.innerHTML = '<div class="tiny faint center" style="padding:8px">لا سجل بعد</div>';
    return;
  }
  for (const item of list.slice(0, 8)) {
    const el = document.createElement('div'); el.className = 'hist-item';
    const st = item.source ? 'done' : 'needs';
    const when = new Date(item.ts).toLocaleString('ar', { hour: '2-digit', minute: '2-digit', day: 'numeric', month: 'numeric' });
    el.innerHTML = `<span class="hist-st ${st}"></span><div class="grow ellipsis">${escapeHtml(item.title || item.platform || '—')}</div><span class="tiny faint">${when}</span>`;
    box.appendChild(el);
  }
}

export function renderStatus(st) {
  state.status = st || null;
  if (!st || !st.context) {
    $('#page-title').textContent = 'غير متاح';
    $('#platform-name').textContent = 'افتح صفحة ويب عادية (http/https)';
    $('#platform-dot').style.background = 'var(--danger)';
    return;
  }
  state.pageUrl = st.context.url || '';
  state.pageTitle = st.context.title || '';
  $('#page-title').textContent = state.pageTitle || state.pageUrl;
  let host = '';
  try { host = normalizeHost(new URL(state.pageUrl).hostname); } catch { host = ''; }
  if (st.platform) {
    $('#platform-name').textContent = st.platform.name;
    $('#platform-dot').style.background = st.platform.color;
    $('#platform-note').textContent = st.platform.custom ? 'منصة محفوظة في اختصاراتك — التحكم والاستخراج فعّالان' : 'يعمل تلقائيًا على هذا الموقع';
  } else if (st.onSupportedSite) {
    $('#platform-name').textContent = host || 'صفحة الويب الحالية';
    $('#platform-dot').style.background = 'var(--accent)';
    $('#platform-note').textContent = 'يعمل تلقائيًا على أي مشغّل فيديو في هذه الصفحة';
  } else {
    $('#platform-name').textContent = 'صفحة متصفح داخلية';
    $('#platform-dot').style.background = 'var(--muted)';
    $('#platform-note').textContent = '';
  }

  const lang = st.settings?.langHint || 'ar';
  state.langHint = lang;
  $('#lang-chip').lastChild.textContent = lang === 'ar' ? 'عربي' : lang === 'en' ? 'English' : 'تلقائي';
  if (st.settings?.defaultFormat && ['srt', 'vtt', 'txt', 'txtt', 'md', 'json', 'csv', 'ass'].includes(st.settings.defaultFormat)) {
    state.format = st.settings.defaultFormat;
    for (const p of $('#format-pills').children) {
      p.classList.toggle('active', p.dataset.format === state.format);
      p.setAttribute('aria-checked', p.dataset.format === state.format ? 'true' : 'false');
    }
  }
  state.candidates = st.candidates || [];
  state.job = st.job || null;
  if (st.job?.id && st.job.id !== state.lastJobId) resetJobSelections(st.job.id);
  renderStats();
  renderCandidates();
  renderJob();
  renderHistory(st.history || []);
  pcRender();
  const isLearnDash = st.platform?.lms === 'learndash';
  $('#batch-card')?.classList.toggle('hidden', !isLearnDash);
  if (isLearnDash) loadBatchCourses();
}

export function extractBestCandidate() {
  const btn = document.querySelector('.cand [data-act="extract"]');
  if (btn && !btn.disabled) btn.click();
}
