/**
 * ui/panel/panel.js — اللوحة الكاملة داخل الصفحة.
 *
 * بنية المراسلة (بعد مراجعة محكمة الأمن):
 *  - كل الطلبات إلى الخلفية عبر chrome.runtime مباشرة (اللوحة صفحة إضافة)
 *    مع تمرير tabId من معامل الرابط — لا مُرحّل عبر نافذة الصفحة، فلا يمكن
 *    لأي سكربت في المنصة تزوير الرسائل أو قراءة نصوص الترجمات.
 *  - التحديثات اللحظية عبر منفذ chrome.runtime.connect('panel:<tabId>').
 *  - القناة الوحيدة عبر الأصل هي أوامر الواجهة (سحب/طي/إغلاق) فقط.
 *
 * وضع المعاينة: عند فتح panel.html مباشرة (بلا chrome.runtime) تُعرض بيانات
 * تجريبية — للمراجعة البصرية للتصميم (UI Review Loop).
 */

import '../shared/ui.js';
import { groupCandidates, groupTitle } from '../../core/group.js';
import { MSG } from '../../core/constants.js';
import { formatDuration, cuesToMarkdown, cleanCues, chunkText, AI_PROMPTS } from '../../core/format.js';
import { normalizeText } from '../../core/library.js';
import { suggestModel, MODEL_MATRIX } from '../../core/models.js';
import { GRADE_LABEL } from '../../core/learndash.js';

const $ = (s) => document.querySelector(s);

const IS_EXT = typeof chrome !== 'undefined' && !!(chrome.runtime && chrome.runtime.id);
const TAB_ID = Number(new URLSearchParams(location.search).get('tab') || 0) || null;

function runExtract() {
  const btn = document.querySelector('.cand [data-act="extract"]');
  if (btn && !btn.disabled) btn.click();
}

const KIND_LABEL = { hls: 'بث HLS', dash: 'DASH', media: 'فيديو', subtitle: 'ترجمة', json: 'JSON', other: 'أخرى' };
const LEVEL_LABEL = {
  'dom-tracks': 'مسارات المشغّل المضمنة',
  'sniffed-subs': 'ترجمات ملتقطة من الشبكة',
  'hls-subs': 'مسارات ترجمة HLS',
  'platform-api': 'نقاط نهاية المنصة',
};

const MAX_DOWNLOAD_BYTES = 2 * 1024 * 1024 * 1024; // سقف تنزيل في الذاكرة: 2GB

const state = {
  status: null,
  candidates: [],
  job: null,
  trackIndex: 0,
  secondIndex: null,
  format: 'srt',
  theme: 'auto',
  handoff: null,
  downloadBusy: false,
  batch: { loaded: false, courses: [], gradeFilter: 'sec3', format: 'md', running: false },
};

/* ============ الاتصال المباشر بالخلفية ============ */
function swSend(msg) {
  if (!IS_EXT) return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      chrome.runtime.sendMessage(TAB_ID != null ? { ...msg, tabId: TAB_ID } : msg, (res) => {
        void chrome.runtime.lastError;
        resolve(res || null);
      });
    } catch {
      resolve(null);
    }
  });
}

function connectPort() {
  if (!IS_EXT || TAB_ID == null) return;
  try {
    const port = chrome.runtime.connect({ name: 'panel:' + TAB_ID });
    port.onMessage.addListener((m) => {
      if (m && m.type === 'panel-push' && m.msg) onPush(m.msg);
    });
    // نبظ دوري يبقي المنفذ والخدمة نشطة أثناء عمل اللوحة
    setInterval(() => {
      try {
        port.postMessage({ t: Date.now() });
      } catch {
        /* المنفذ مات */
      }
    }, 25000);
  } catch {
    /* لا شيء */
  }
}

function onPush(msg) {
  if (msg.type === MSG.JOB_UPDATE && msg.job) {
    state.job = msg.job;
    if (msg.job.handoff) state.handoff = msg.job.handoff;
    renderJob();
  } else if (msg.type === MSG.CANDIDATES) {
    state.candidates = msg.candidates || [];
    renderCandidates();
  } else if (msg.type === 'panel-extract') {
    runExtract();
  } else if (msg.type === MSG.BATCH_UPDATE && msg.batch) {
    if (msg.batch.kind === 'yt') renderYtBatch(msg.batch);
    else renderBatchUpdate(msg.batch);
  }
}

/* ============ توست ============ */
function toast(text, cls = 'ok') {
  const el = document.createElement('div');
  el.className = 'toast ' + cls;
  el.textContent = text;
  $('#toast-root').appendChild(el);
  setTimeout(() => el.remove(), 3400);
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    toast('تم النسخ');
  } catch {
    toast('تعذّر النسخ — انسخ يدويًا', 'err');
  }
}

/* ============ المظهر ============ */
function applyTheme() {
  const mode = state.theme === 'auto' ? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : state.theme;
  document.documentElement.dataset.theme = mode;
}

// إعادة التطبيق لحظيًا عند تغيّر مظهر النظام واللوحة مفتوحة
matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', () => {
  if (state.theme === 'auto') applyTheme();
});

$('#btn-theme').addEventListener('click', async () => {
  const order = ['auto', 'light', 'dark'];
  state.theme = order[(order.indexOf(state.theme) + 1) % order.length];
  applyTheme();
  if (IS_EXT) {
    const { settings } = await chrome.storage.local.get(['settings']);
    chrome.storage.local.set({ settings: { ...(settings || {}), theme: state.theme } });
  }
});

/* ============ السحب والطي والإغلاق ============ */
(function bindDrag() {
  const handle = $('#drag-handle');
  let last = null;
  handle.addEventListener('pointerdown', (e) => {
    if (e.target.closest('.btn-icon')) return;
    last = { x: e.clientX, y: e.clientY };
    handle.setPointerCapture(e.pointerId);
  });
  handle.addEventListener('pointermove', (e) => {
    if (!last) return;
    const dx = e.clientX - last.x;
    const dy = e.clientY - last.y;
    last = { x: e.clientX, y: e.clientY };
    parent.postMessage({ type: 'panel-drag', dx, dy }, '*');
  });
  handle.addEventListener('pointerup', () => (last = null));
  handle.addEventListener('pointercancel', () => (last = null));
})();

$('#btn-collapse').addEventListener('click', () => parent.postMessage({ type: 'panel-collapse' }, '*'));
$('#btn-close').addEventListener('click', () => parent.postMessage({ type: 'panel-close' }, '*'));

/* ============ العرض ============ */
function escapeHtml(s) {
  return String(s || '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/** قصّ ذكي للرابط: يحافظ على البداية (المضيف) والنهاية (اسم الملف/الرمز). */
function displayUrl(url, max = 64) {
  const u = String(url || '');
  if (u.length <= max) return u;
  const head = Math.ceil(max * 0.55);
  const tail = Math.floor(max * 0.38);
  return u.slice(0, head) + '…' + u.slice(-tail);
}

function renderStats() {
  const n = state.candidates.length;
  const candsEl = document.getElementById('stat-cands-n');
  if (candsEl) candsEl.textContent = String(n);
  const emeEl = document.getElementById('stat-eme');
  if (emeEl) emeEl.classList.toggle('hidden', !(state.status && state.status.eme && state.status.eme.length));
  const readyEl = document.getElementById('stat-ready');
  if (readyEl) readyEl.classList.toggle('hidden', !state.candidates.some((c) => c.kind === 'subtitle' || c.source === 'track'));
}

function renderStatus(st) {
  if (!st || !st.context) {
    $('#page-title').textContent = 'غير متاح';
    $('#platform-name').textContent = 'هذه الصفحة خارج المنصات المدعومة';
    $('#platform-dot').style.background = 'var(--danger)';
    return;
  }
  $('#page-title').textContent = st.context.title || st.context.url;
  window.__pcUrl = st.context.url || ''; window.__pcTitle = st.context.title || '';
  if (typeof pcRender === 'function') setTimeout(pcRender, 0);
  if (st.platform) {
    $('#platform-name').textContent = st.platform.name;
    $('#platform-dot').style.background = st.platform.color;
    $('#platform-note').textContent = st.platform.verified
      ? 'ملف تعريف مُتحقق ميدانيًا'
      : 'ملف تعريف عام (وضع الالتقاط الشبكي يعمل بغض النظر عنه)';
  }
  const lang = (st.settings && st.settings.langHint) || 'ar';
  state.langHint = lang;
  $('#lang-chip').lastChild.textContent = lang === 'ar' ? 'عربي' : lang === 'en' ? 'English' : 'تلقائي';
  if (st.settings && st.settings.defaultFormat && ['srt', 'vtt', 'txt', 'txtt', 'md', 'json', 'csv', 'ass'].includes(st.settings.defaultFormat)) {
    state.format = st.settings.defaultFormat;
    for (const p of $('#format-pills').children) {
      p.classList.toggle('active', p.dataset.format === state.format);
      p.setAttribute('aria-checked', p.dataset.format === state.format ? 'true' : 'false');
    }
  }
  state.candidates = st.candidates || [];
  state.job = st.job || null;
  if (st.job && st.job.handoff) state.handoff = st.job.handoff;
  renderStats();
  renderCandidates();
  renderJob();
  renderHandoff();
  renderHistory(st.history || []);
  maybeShowBatchCard(st);
}

/** إظهار بطاقة الدفعة للمنصات التي بُني لها محول تحقق ميدانيًا (محمد عاطف/LearnDash). */
function maybeShowBatchCard(st) {
  const isLearnDash = !!(st.platform && st.platform.id === 'mrmohamedatef');
  $('#batch-card').classList.toggle('hidden', !isLearnDash);
  if (isLearnDash) {
    loadBatchCourses();
  }
}

function renderCandidates() {
  const list = $('#candidate-list');
  list.innerHTML = '';
  $('#cand-count').textContent = String(state.candidates.length);
  $('#sniff-hint').classList.toggle('hidden', state.candidates.length > 0);
  renderStats();

  const drmBanner = $('#drm-banner');
  if (drmBanner) {
    const v = state.candidates.find((c) => c.drmVendor);
    drmBanner.classList.toggle('hidden', !v);
    if (v) drmBanner.textContent = 'هذا الفيديو يعمل بمشغّل محمي بـ DRM (' + (v.drmVendor === 'vdocipher' ? 'VdoCipher' : 'DRM') + '). لا توجد ترجمة منشورة يمكن استخراجها منه، والإضافة لا تتجاوز الحماية ولا تنزّل الفيديو. إن لم يعمل على جهازك (مثل لينكس) فهذا شرط من مزوّد الحماية: استخدم ويندوز أو ماك مع Chrome، أو اسأل دعم المنصة.';
  }
  if (!state.candidates.length) {
    list.innerHTML = '<div class="empty"><div class="big"><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><rect x="3" y="5" width="18" height="14" rx="2.5"/><path d="M7 14h5M7 10.5h3M15 10.5h2M15 14h2"/></svg></div><div>لم تُرصد ترجمة بعد</div><div class="tiny faint">شغّل الفيديو بضع ثوانٍ، وفعّل CC إن وُجد. إن بقيت فارغة فغالبًا لا توجد ترجمة منشورة.</div></div>';
    return;
  }

  const { videos, others } = groupCandidates(state.candidates, { langHint: state.langHint });
  $('#cand-count').textContent = String(videos.length || others.length);
  const single = videos.length === 1;
  const ctx = { pageTitle: window.__pcTitle || '', single };
  const FIRST = 5;
  videos.slice(0, FIRST).forEach((g) => list.appendChild(groupRow(g, ctx)));
  if (videos.length > FIRST) {
    const d = document.createElement('details'); d.className = 'alts more-videos';
    d.innerHTML = `<summary>فيديوهات أخرى (${videos.length - FIRST})</summary>`;
    videos.slice(FIRST).forEach((g) => d.appendChild(groupRow(g, ctx)));
    list.appendChild(d);
  }
  if (others.length) {
    const d = document.createElement('details'); d.className = 'alts';
    d.innerHTML = `<summary>ملفات وسائط بلا ترجمة ظاهرة (${others.length})</summary>`;
    others.forEach((g) => d.appendChild(groupRow(g, { pageTitle: '', single: false })));
    list.appendChild(d);
  }
}

function candBadges(c) {
  const w = Number(c.meta && c.meta.width) || 0;
  const h = Number(c.meta && c.meta.height) || 0;
  const badges = [
    `<span class="badge-kind k-${escapeHtml(c.kind)}">${KIND_LABEL[c.kind] ? escapeHtml(KIND_LABEL[c.kind]) : escapeHtml(c.kind)}</span>`,
  ];
  if (c.drmSuspected) badges.push('<span class="chip chip-danger"><bdi>DRM</bdi></span>');
  if (c.source === 'track') badges.push('<span class="chip">مسار مضمّن</span>');
  if (c.source === 'dom') badges.push('<span class="chip"><bdi>DOM</bdi></span>');
  if (w && h) badges.push(`<span class="chip"><bdi dir="ltr">${w}×${h}</bdi></span>`);
  if (c.meta && c.meta.lang) badges.push(`<span class="chip"><bdi>${escapeHtml(c.meta.lang)}</bdi></span>`);
  if (c.hasBody) badges.push('<span class="chip chip-ok">مضمّن</span>');
  return badges;
}

async function extractCandidate(c) {
  const res = await swSend({ type: MSG.EXTRACT, candidateId: c.id });
  if (res && res.error) toast(res.error, 'err');
  else {
    state.job = { status: 'running', trace: [] };
    renderJob();
    toast('بدأ الاستخراج…');
  }
}

/** صف واحد لكل فيديو: العنوان + إجراء واحد، والمصادر البديلة مطويّة. */
function groupRow(g, ctx) {
  const c = g.primary;
  const el = document.createElement('div');
  el.className = 'cand';
  const badges = candBadges(c);
  if (g.count > 1) badges.push(`<span class="chip">${g.count} مصادر</span>`);
  el.innerHTML = `
    <div class="cand-title ellipsis" title="">${escapeHtml(groupTitle(g, ctx))}</div>
    <div class="meta-row">${badges.join('')}</div>
    <span class="cand-url" title="${escapeHtml(c.url)}">${escapeHtml(displayUrl(c.url))}</span>
    <div class="row-actions">
      <button class="btn ${ctx.single ? 'btn-primary' : 'btn-ghost'} btn-sm" data-act="extract" ${c.drmSuspected ? 'disabled title="محتوى محمي DRM"' : ''}>استخراج الترجمات</button>
      <button class="btn-icon" data-act="copy" title="نسخ الرابط" aria-label="نسخ الرابط">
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
      r.innerHTML = `<div class="meta-row">${candBadges(a).join('')}</div><span class="cand-url" title="${escapeHtml(a.url)}">${escapeHtml(displayUrl(a.url))}</span><div class="row-actions"><button class="btn btn-ghost btn-sm grow" data-act="extract" ${a.drmSuspected ? 'disabled' : ''}>استخرج من هذا المصدر</button></div>`;
      r.querySelector('[data-act="extract"]').addEventListener('click', () => extractCandidate(a));
      d.appendChild(r);
    });
    if (g.alts.length > MAXALT) { const t = document.createElement('div'); t.className = 'tiny faint'; t.textContent = `+ ${g.alts.length - MAXALT} مصادر مشابهة مخفية`; d.appendChild(t); }
    el.appendChild(d);
  }
  return el;
}

function renderJob() {
  const job = state.job;
  const card = $('#result-card');
  if (!job) {
    card.classList.add('hidden');
    return;
  }
  if (card.classList.contains('hidden')) {
    const anchor = $('#page-card');
    if (anchor && anchor.nextSibling) anchor.parentNode.insertBefore(card, anchor.nextSibling); // النتيجة قريبة من الأعلى، لا في آخر اللوحة
  }
  card.classList.remove('hidden');
  const jobKey = job.status + ':' + (job.tracks ? job.tracks.length : 0);
  if (state.jobKey !== jobKey) {
    state.jobKey = jobKey;
    try { card.scrollIntoView({ behavior: 'smooth', block: 'start' }); } catch { /* لا شيء */ }
    if (job.status === 'done' && job.tracks && job.tracks.length) toast('اكتمل الاستخراج: ' + job.tracks[0].cues.length + ' مقطع');
    else if (job.status === 'needs-input') toast('لا ترجمة جاهزة في هذا الملف', 'err');
    else if (job.status === 'failed') toast('فشل الاستخراج', 'err');
  }
  $('#busy-bar').classList.toggle('hidden', job.status !== 'running');

  const traceList = $('#trace-list');
  traceList.innerHTML = '';
  const seen = new Set();
  for (const t of job.trace || []) {
    if (seen.has(t.id)) continue;
    seen.add(t.id);
    const li = document.createElement('li');
    const st = t.ok ? 'st-ok' : t.error ? 'st-fail' : 'st-skip';
    const icon = t.ok ? '✓' : t.error ? '×' : '–';
    const label = LEVEL_LABEL[t.id] || t.label || t.id;
    const err = t.error ? `<div class="tiny" style="color:var(--danger)">${escapeHtml(t.error)}</div>` : '';
    li.innerHTML = `<span class="st ${st}">${icon}</span><div class="grow">${escapeHtml(label)}${err}</div>`;
    traceList.appendChild(li);
  }
  if (job.status === 'running' && !(job.trace || []).length) {
    const li = document.createElement('li');
    li.innerHTML = '<span class="st st-run">…</span><div>جارٍ الفحص عبر المستويات…</div>';
    traceList.appendChild(li);
  }

  const tracks = job.tracks || [];
  const tracksBox = $('#tracks-box');
  if (job.status === 'done' && tracks.length) {
    tracksBox.classList.remove('hidden');
    $('#result-source').textContent = 'من: ' + (LEVEL_LABEL[job.source] || job.source || '—');
    renderTrackPills(tracks);
    const track = tracks[Math.min(state.trackIndex, tracks.length - 1)];
    $('#cue-count').textContent = track.cues.length + ' مقطع ترجمة';
    const last = track.cues[track.cues.length - 1];
    $('#cue-duration').textContent = 'حتى ' + formatDuration(last ? last.end : 0);
    $('#cue-preview').textContent = track.cues.slice(0, 3).map((c) => c.text.replace(/\s+/g, ' ')).join(' · ');
    tvSet(track.cues);
    const warn = $('#result-warning');
    if (job.warning) {
      warn.textContent = job.warning;
      warn.classList.remove('hidden');
    } else {
      warn.classList.add('hidden');
    }
  } else {
    tracksBox.classList.add('hidden');
    $('#result-warning').classList.add('hidden');
    $('#result-source').textContent =
      job.status === 'needs-input' ? 'لا ترجمة جاهزة' : job.status === 'failed' ? 'فشل' : 'جارٍ…';
  }

  if (job.handoff) {
    state.handoff = job.handoff;
    renderHandoff();
  }
}

function renderTrackPills(tracks) {
  state.tracks = tracks;
  const box = $('#track-pills');
  box.innerHTML = '';
  tracks.forEach((t, i) => {
    const b = document.createElement('button');
    b.className = 'track-pill' + (i === state.trackIndex ? ' active' : '');
    b.type = 'button';
    const nm = document.createElement('span');
    nm.className = 'tp-name';
    nm.dir = 'auto';
    nm.textContent = (t.label || t.lang || 'مسار ' + (i + 1)).slice(0, 28);
    const ct = document.createElement('span');
    ct.className = 'tp-count';
    ct.textContent = String(t.cues.length);
    b.append(nm, ct);
    b.addEventListener('click', () => {
      state.trackIndex = i;
      renderTrackPills(tracks);
      const track = tracks[i];
      $('#cue-count').textContent = track.cues.length + ' مقطع ترجمة';
      const last = track.cues[track.cues.length - 1];
      $('#cue-duration').textContent = 'حتى ' + formatDuration(last ? last.end : 0);
    });
    box.appendChild(b);
  });
  renderDual(tracks);
}

/** المسار الثاني للترجمة الثنائية: يظهر فقط حين يوجد أكثر من مسار واحد. */
function renderDual(tracks) {
  const box = $('#dual-box');
  const on = $('#dual-on');
  const sel = $('#dual-track');
  if (!box) return;
  if (!tracks || tracks.length < 2) {
    box.classList.add('hidden');
    state.secondIndex = null;
    return;
  }
  box.classList.remove('hidden');
  const others = tracks.map((t, i) => i).filter((i) => i !== state.trackIndex);
  if (!others.length) { box.classList.add('hidden'); state.secondIndex = null; return; }
  const keep = state.secondIndex != null && others.includes(state.secondIndex) ? state.secondIndex : others[0];
  sel.textContent = '';
  for (const i of others) {
    const o = document.createElement('option');
    o.value = String(i);
    o.textContent = (tracks[i].label || tracks[i].lang || 'مسار ' + (i + 1)).slice(0, 24);
    sel.appendChild(o);
  }
  sel.value = String(keep);
  state.secondIndex = on.checked ? keep : null;
  $('#dual-sel').classList.toggle('hidden', !on.checked);
  const lab = $('#dual-label');
  if (lab) lab.classList.toggle('hidden', !on.checked);
}

$('#dual-on').addEventListener('change', () => {
  const on = $('#dual-on').checked;
  if (on && state.tracks) renderDual(state.tracks);
  $('#dual-sel').classList.toggle('hidden', !on);
  $('#dual-label').classList.toggle('hidden', !on);
  const picked = Number($('#dual-track').value);
  state.secondIndex = on && Number.isFinite(picked) ? picked : null;
  if (on) toast('سيُنزَّل سطر من كل مسار');
});
$('#dual-track').addEventListener('change', () => {
  const picked = Number($('#dual-track').value);
  if ($('#dual-on').checked) state.secondIndex = Number.isFinite(picked) ? picked : null;
});

$('#format-pills').addEventListener('click', (e) => {
  const pill = e.target.closest('.format-pill');
  if (!pill) return;
  state.format = pill.dataset.format;
  for (const p of $('#format-pills').children) {
    p.classList.toggle('active', p === pill);
    p.setAttribute('aria-checked', p === pill ? 'true' : 'false');
  }
});

$('#btn-download-subs').addEventListener('click', async () => {
  const job = state.job;
  if (!job || !job.tracks || !job.tracks.length) return;
  const res = await swSend({
    type: 'download-subs',
    tracks: job.tracks,
    format: state.format,
    trackIndex: state.trackIndex,
    secondIndex: state.secondIndex,
    baseName: baseNameFromJob(job),
    clean: $('#opt-clean').checked,
  });
  if (res && res.ok) toast('نُزّل: ' + res.name);
  else toast((res && res.error) || 'تعذّر التنزيل', 'err');
});

$('#btn-copy-ai').addEventListener('click', async () => {
  const job = state.job;
  const track = job && job.tracks && job.tracks[Math.min(state.trackIndex || 0, job.tracks.length - 1)];
  if (!track || !track.cues || !track.cues.length) return toast('لا توجد ترجمة للنسخ', 'err');
  const cues = $('#opt-clean').checked ? cleanCues(track.cues) : track.cues;
  const kind = $('#ai-prompt').value;
  const md = cuesToMarkdown(cues, baseNameFromJob(job), { source: job.pageUrl });
  const size = Number($('#ai-chunk').value) || 0;
  const parts = chunkText(md, size);
  const key = baseNameFromJob(job) + '|' + size + '|' + md.length;
  if (state.aiKey !== key) { state.aiKey = key; state.aiPart = 0; }
  const i = state.aiPart % parts.length;
  const head = parts.length > 1 ? `[الجزء ${i + 1} من ${parts.length}] ` + (i === 0 ? 'سألصق لك نصًا طويلًا على أجزاء، لا تردّ قبل آخر جزء.\n\n' : '\n') : '';
  await copyText((i === 0 ? (AI_PROMPTS[kind] || '') : '') + head + parts[i]);
  if (parts.length > 1) { toast(`نُسخ الجزء ${i + 1} من ${parts.length}، اضغط مرة أخرى للتالي`); state.aiPart = i + 1; }
});

$('#btn-nb-audio').addEventListener('click', async () => {
  const r = await swSend({ type: MSG.DOWNLOAD_NOTEBOOK, name: 'audio' });
  toast(r && r.ok ? 'نُزّل النوتبوك' : 'تعذّر التنزيل', r && r.ok ? 'ok' : 'err');
});

/* ============ دفعة قائمة YouTube ============ */
let ytbId = null;
$('#btn-ytb-start').addEventListener('click', async () => {
  const url = $('#ytb-url').value.trim();
  if (!url) return toast('ألصق رابط القائمة', 'err');
  $('#ytb-result').classList.add('hidden');
  $('#ytb-progress').classList.remove('hidden');
  $('#ytb-phase').textContent = 'بدء…';
  const r = await swSend({ type: MSG.YT_BATCH_START, url });
  if (!r || r.error) { $('#ytb-progress').classList.add('hidden'); toast((r && r.error) || 'تعذّر البدء', 'err'); }
});
$('#btn-ytb-stop').addEventListener('click', () => swSend({ type: MSG.YT_BATCH_STOP, batchId: ytbId }));
function renderYtBatch(b) {
  ytbId = b.id;
  const total = b.lessonsTotal || 0, done = b.lessonsDone || 0;
  $('#ytb-chip').textContent = done + '/' + total + (b.etaSec ? ' · متبقي ~' + (b.etaSec >= 90 ? Math.round(b.etaSec / 60) + ' د' : b.etaSec + ' ث') : '') + (b.counts && b.counts.retried ? ' · إعادة ' + b.counts.retried : '');
  $('#ytb-bar').style.width = (total ? Math.round((done / total) * 100) : 0) + '%';
  $('#ytb-current').textContent = b.current ? b.current.lessonTitle : '';
  const names = { list: 'جلب القائمة', video: 'سحب الترجمات', export: 'التصدير', done: 'اكتمل', cancelled: 'أُوقف', error: 'فشل' };
  $('#ytb-phase').textContent = names[b.phase] || b.phase;
  if (['done', 'cancelled', 'error'].includes(b.phase)) {
    $('#ytb-progress').classList.add('hidden');
    const box = $('#ytb-result');
    box.classList.remove('hidden');
    box.textContent = b.phase === 'error'
      ? 'فشل: ' + (b.error || 'سبب غير معروف')
      : 'بترجمة: ' + b.counts.withSubs + ' · بلا ترجمة: ' + b.counts.withoutSubs + ' · تعذّر: ' + b.counts.failed +
        (b.files && b.files.length ? ' · الملف: ' + b.files.join(', ') : '') + (b.truncated ? ' · أول 100 فيديو فقط' : '');
  }
}

function baseNameFromJob(job) {
  let t = (job.title || '').trim();
  if (!t || t === '…') {
    try {
      t = decodeURIComponent(new URL(job.pageUrl || '').pathname.split('/').filter(Boolean).pop() || '');
    } catch {
      t = '';
    }
  }
  t = String(t).replace(/[\\/:*?"<>|#%&{}$!'@+`=]/g, ' ').replace(/\s+/g, ' ').trim();
  return (t || 'subtitles').slice(0, 60);
}

/* ============ تنزيل الفيديو (بث مباشر عبر الإضافة) ============ */
async function downloadVideo(candidate, btn) {
  return toast('تنزيل الفيديو غير مدعوم في v1.1 — الأداة لاستخراج الترجمات فقط', 'err');
  // eslint-disable-next-line no-unreachable
  if (state.downloadBusy) return toast('تنزيل جارٍ بالفعل…', 'err');
  const plan = await swSend({ type: MSG.VIDEO_PLAN, url: candidate.url, candidateId: candidate.id });
  if (!plan) return toast('تعذّر الاتصال بالخلفية', 'err');

  if (plan.mode === 'blocked') {
    renderHandoffNote(plan.reason, true);
    $('#colab-steps').open = false;
    return toast(plan.reason || 'محتوى محمي — لا يمكن تنزيله', 'err');
  }
  if (plan.mode === 'none') {
    renderHandoffNote(plan.reason, false);
    return toast(plan.reason || 'لا يوجد مصدر فيديو قابل للتنزيل', 'err');
  }
  if (plan.mode === 'ytdlp') {
    renderYtDlp(plan.ytDlpCmd);
    $('#colab-steps').open = true;
    toast('بث HLS — استخدم أمر yt-dlp الجاهز بالأسفل');
    return;
  }

  // mode === 'fetch' — بث عبر الإضافة مع تقدم لحظي وسقف حجم وإلغاء
  const origin = plan.originPattern;
  let cdnDomain = null;
  if (origin) {
    const has = await chrome.permissions.contains({ origins: [origin] }).catch(() => true);
    if (!has) {
      const granted = await chrome.permissions.request({ origins: [origin] }).catch(() => false);
      if (!granted) {
        renderYtDlp(plan.ytDlpCmd);
        return toast('بدون صلاحية النطاق لن نقرأ من CDN — استخدم أمر yt-dlp');
      }
    }
    try {
      cdnDomain = new URL(plan.url).hostname;
    } catch {
      cdnDomain = null;
    }
  }

  state.downloadBusy = true;
  const card = btn ? btn.closest('.cand') : null;
  const old = btn ? btn.textContent : '';
  const prog = document.createElement('div');
  prog.className = 'progress';
  prog.innerHTML = '<div style="width:0%"></div>';
  const info = document.createElement('div');
  info.className = 'tiny muted';
  info.style.marginTop = '4px';
  if (card) {
    card.appendChild(prog);
    card.appendChild(info);
  }
  if (cdnDomain) await swSend({ type: 'cdn-rule', action: 'add', domain: cdnDomain });

  const ctrl = new AbortController();
  try {
    const res = await fetch(plan.url, { credentials: 'include', signal: ctrl.signal });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const total = Number(res.headers.get('content-length') || 0);
    if (total > MAX_DOWNLOAD_BYTES) throw new Error('الملف أكبر من 2GB — استخدم yt-dlp');
    const reader = res.body.getReader();
    const chunks = [];
    let received = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      received += value.length;
      if (received > MAX_DOWNLOAD_BYTES) {
        ctrl.abort();
        throw new Error('تجاوز الحد 2GB — استخدم yt-dlp');
      }
      const pct = total ? Math.round((received / total) * 100) : 0;
      prog.firstChild.style.width = (pct || 3) + '%';
      info.textContent =
        (total ? pct + '% — ' : '') +
        (received / 1048576).toFixed(1) +
        ' MB' +
        (total ? ' / ' + (total / 1048576).toFixed(1) + ' MB' : '');
    }
    const blob = new Blob(chunks);
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = plan.filename || 'video.mp4';
    document.body.appendChild(a);
    a.click();
    a.remove();
    const href = a.href;
    setTimeout(() => URL.revokeObjectURL(href), 30000);
    prog.firstChild.style.width = '100%';
    toast('نُزّل الفيديو: ' + a.download);
  } catch (e) {
    toast('فشل التنزيل: ' + (e.message || e) + ' — جرّب أمر yt-dlp', 'err');
    if (plan.ytDlpCmd) renderYtDlp(plan.ytDlpCmd);
  } finally {
    state.downloadBusy = false;
    if (btn) btn.textContent = old;
    prog.remove();
    info.remove();
    if (cdnDomain) await swSend({ type: 'cdn-rule', action: 'clear' });
  }
}

function renderYtDlp(cmd) {
  return; // captions only: no video-download guidance
  if (!cmd) return;
  $('#ytdlp-box').classList.remove('hidden');
  const box = $('#ytdlp-cmd');
  box.textContent = cmd;
  if (!box.querySelector('.btn-copy')) {
    const b = document.createElement('button');
    b.className = 'btn btn-ghost btn-sm btn-copy';
    b.textContent = 'نسخ';
    b.addEventListener('click', () => copyText(box.textContent));
    box.appendChild(b);
  }
}

/* ============ مسار Colab ============ */
function renderHandoffNote(text, danger) {
  let note = $('#handoff-note');
  if (!note) {
    note = document.createElement('div');
    note.id = 'handoff-note';
    note.className = 'small';
    note.style.cssText = 'border-radius:10px;padding:10px 12px;margin:8px 0';
    $('#colab-card').insertBefore(note, $('#colab-card').querySelector('.model-card'));
  }
  note.textContent = text || '';
  note.style.background = danger ? 'var(--danger-soft)' : 'var(--warn-soft)';
  note.style.color = danger ? 'var(--danger)' : 'var(--warn)';
  note.classList.remove('hidden');
}

function renderHandoff() {
  return; // captions only: Colab/Whisper handoff UI removed
  // eslint-disable-next-line no-unreachable
  const h = state.handoff;
  if (!h) return;
  const m = h.model || suggestModel('ar');
  $('#model-name').textContent = 'faster-whisper — ' + m.model;
  $('#model-lang').textContent = m.lang === 'ar' ? 'عربي (لهجات)' : m.lang === 'en' ? 'English' : 'تلقائي';
  $('#model-why').textContent = m.rationale || MODEL_MATRIX[m.lang]?.note || '';
  if (h.videoPlan && (h.videoPlan.mode === 'blocked' || h.videoPlan.mode === 'none') && h.videoPlan.reason) {
    renderHandoffNote(h.videoPlan.reason, h.videoPlan.mode === 'blocked');
  }
  if (h.ytDlpCmd && h.videoPlan && h.videoPlan.mode === 'ytdlp') renderYtDlp(h.ytDlpCmd);
}


/* ============ السجل ============ */
function renderHistory(list) {
  const box = $('#history-list');
  box.innerHTML = '';
  if (!list.length) {
    box.innerHTML = '<div class="tiny faint center" style="padding:8px">لا سجل بعد</div>';
    return;
  }
  for (const item of list.slice(0, 8)) {
    const el = document.createElement('div');
    el.className = 'hist-item';
    const st = item.source ? 'done' : 'needs';
    const when = new Date(item.ts).toLocaleString('ar', { hour: '2-digit', minute: '2-digit', day: 'numeric', month: 'numeric' });
    el.innerHTML = `<span class="hist-st ${st}"></span><div class="grow ellipsis">${escapeHtml(item.title || item.platform || '—')}</div><span class="tiny faint">${when}</span>`;
    box.appendChild(el);
  }
}

$('#btn-refresh').addEventListener('click', async () => {
  const st = await swSend({ type: MSG.GET_STATUS });
  if (st) renderStatus(st);
});

/* ============ وضع الدفعة: سحب سابتايتل الدورة كاملة (محمد عاطف — LearnDash) ============ */

const GRADE_ORDER = ['sec3', 'sec2', 'sec1', 'prep3', 'prep2', 'prep1'];

async function loadBatchCourses() {
  if (state.batch.loaded || state.batch.loading) return;
  state.batch.loading = true;
  $('#batch-hint').textContent = 'جاري جلب قائمة الدورات من المنصة…';
  const res = await swSend({ type: MSG.BATCH_COURSES });
  state.batch.loading = false;
  if (!res || res.error) {
    $('#batch-hint').textContent =
      res && res.error === 'not-learndash'
        ? 'وضع الدفعة مدعوم حاليًا لمنصة محمد عاطف (LearnDash) فقط.'
        : 'تعذر جلب قائمة الدورات — تأكد أنك داخل صفحة المنصة في هذا التبويب ثم اضغط تحديث. ' + ((res && res.error) || '');
    return;
  }
  state.batch.loaded = true;
  state.batch.courses = res.courses || [];
  const grades = [...new Set(state.batch.courses.map((c) => c.grade).filter(Boolean))];
  state.batch.grades = grades.sort((a, b) => GRADE_ORDER.indexOf(a) - GRADE_ORDER.indexOf(b));
  if (state.batch.grades.includes('sec3')) state.batch.gradeFilter = 'sec3';
  $('#batch-hint').textContent =
    'جاهز: ' + state.batch.courses.length + ' دورة ظاهرة لكل المنصة. اختر الصف ثم الدورات — السحب يتم بصلاحيات حسابك فقط.';
  renderGradePills();
  renderCourseList();
}

function renderGradePills() {
  const box = $('#grade-pills');
  box.innerHTML = '';
  const pills = [
    { id: 'all', label: 'الكل' },
    ...(state.batch.grades || []).map((g) => ({ id: g, label: GRADE_LABEL[g] || g })),
  ];
  for (const p of pills) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'grade-pill' + (state.batch.gradeFilter === p.id ? ' active' : '');
    b.textContent = p.label;
    b.addEventListener('click', () => {
      state.batch.gradeFilter = p.id;
      renderGradePills();
      renderCourseList();
    });
    box.appendChild(b);
  }
}

function renderCourseList() {
  const list = $('#course-list');
  list.innerHTML = '';
  const f = state.batch.gradeFilter;
  const shown = state.batch.courses.filter((c) => f === 'all' || c.grade === f);
  if (!shown.length) {
    const e = document.createElement('div');
    e.className = 'empty';
    e.textContent = 'لا دورات بهذا التصنيف — جرّب «الكل»';
    list.appendChild(e);
    return;
  }
  for (const c of shown) {
    const row = document.createElement('label');
    row.className = 'course-row';
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.dataset.courseId = String(c.id);
    cb.checked = true;
    const t = document.createElement('span');
    t.className = 'c-title ellipsis';
    t.textContent = c.title;
    row.append(cb, t);
    if (c.grade) {
      const g = document.createElement('span');
      g.className = 'c-grade';
      g.textContent = GRADE_LABEL[c.grade] || c.grade;
      row.appendChild(g);
    }
    list.appendChild(row);
  }
}

async function startBatch() {
  if (state.batch.running) return;
  const ids = [...document.querySelectorAll('#course-list input[type=checkbox]:checked')]
    .map((i) => Number(i.dataset.courseId))
    .filter(Boolean);
  if (!ids.length) {
    toast('حدّد دورة واحدة على الأقل', 'warn');
    return;
  }
  state.batch.running = true;
  state.batch.batchId = null;
  $('#batch-controls').classList.add('hidden');
  $('#batch-result').classList.add('hidden');
  $('#batch-progress').classList.remove('hidden');
  $('#batch-phase').textContent = 'بدء الدفعة…';
  $('#batch-bar').style.width = '0%';
  $('#batch-lesson').textContent = '';
  const res = await swSend({ type: MSG.BATCH_START, courseIds: ids, format: state.batch.format, perLessonSrt: $('#batch-perlesson').checked });
  if (!res || res.error) {
    state.batch.running = false;
    $('#batch-progress').classList.add('hidden');
    $('#batch-controls').classList.remove('hidden');
    toast((res && res.error) || 'تعذر بدء الدفعة', 'err');
  } else if (res.started) {
    toast('بدأت الدفعة — استمر بالتصفح، التنزيلات ستظهر تدريجيًا', 'ok');
  }
}

function renderBatchUpdate(b) {
  state.batch.batchId = b.id || state.batch.batchId;
  const progress = $('#batch-progress');
  if (b.phase === 'done' || b.phase === 'error' || b.phase === 'cancelled') {
    progress.classList.add('hidden');
    state.batch.running = false;
    const box = $('#batch-result');
    box.classList.remove('hidden');
    if (b.phase === 'error') {
      $('#batch-summary').textContent = 'فشل: ' + (b.error || 'سبب غير معروف');
    } else {
      const c = b.counts || {};
      $('#batch-summary').innerHTML =
        (b.phase === 'cancelled' ? 'أُوقفت الدفعة — نتيجة جزئية: ' : 'اكتملت الدفعة: ') +
        '<b>' + (b.lessonsDone || 0) + '/' + (b.lessonsTotal || 0) + '</b> درساً · ' +
        '<b>' + (c.withSubs || 0) + '</b> بسابتايتل · ' +
        (c.withoutSubs || 0) + ' فيديو بلا ترجمة (مسار Whisper) · ' +
        (c.blocked || 0) + ' غير متاح · ' + (c.failed || 0) + ' فشل';
      const files = (b.files || []).map((f) => 'SubExtract/' + f);
      $('#batch-files').innerHTML = files.length
        ? 'نزّلت: <b>' + files.length + '</b> ملفاً: <div>' + files.map((f) => '· ' + escapeHtml(f)).join('<br>') + '</div>'
        : 'لم تُنشأ ملفات — لا ترجمات جاهزة في الدورات المحددة (جرّب مسار Whisper عبر بيان الأفيديوهات).';
    }
    return;
  }
  progress.classList.remove('hidden');
  const total = b.lessonsTotal || 0;
  const done = b.lessonsDone || 0;
  const pct = total ? Math.round((done / total) * 100) : 0;
  $('#batch-phase').textContent =
    b.phase === 'courses'
      ? 'جلب قائمة الدورات…'
      : b.phase === 'lessons'
        ? 'تعداد دروس الدورات…'
        : b.phase === 'export'
          ? 'تصدير الملفات…'
          : 'سحب سابتايتل الدروس';
  $('#batch-count-chip').textContent = done + '/' + total;
  $('#batch-bar').style.width = pct + '%';
  $('#batch-lesson').textContent =
    (b.current && b.current.lessonTitle ? (b.current.index || '') + '. ' + b.current.lessonTitle : '') ||
    (b.current && b.current.courseTitle ? 'دورة: ' + b.current.courseTitle : '');
}

$('#btn-batch-start').addEventListener('click', startBatch);
$('#btn-batch-stop').addEventListener('click', async () => {
  const r = await swSend({ type: MSG.BATCH_STOP, batchId: state.batch.batchId });
  toast(r && r.ok ? 'سيتم الإيقاف بعد الدرس الحالي' : 'لا دفعة نشطة', 'warn');
});
$('#btn-batch-again').addEventListener('click', () => {
  $('#batch-result').classList.add('hidden');
  $('#batch-controls').classList.remove('hidden');
});
$('#batch-controls').addEventListener('click', (e) => {
  const pill = e.target.closest('[data-bformat]');
  if (!pill) return;
  state.batch.format = pill.dataset.bformat;
  for (const p of document.querySelectorAll('#batch-controls [data-bformat]')) {
    p.classList.toggle('active', p === pill);
    p.setAttribute('aria-checked', p === pill ? 'true' : 'false');
  }
});

/* ============ وضع المعاينة (UI Review Loop) ============ */
function loadDemo() {
  state.theme = 'auto';
  applyTheme();
  $('#page-title').textContent = 'الدرس 3: أساسيات المحادثة المصرية';
  $('#platform-name').textContent = 'Ibn Al-Azhar — ابن الأزهر';
  $('#platform-dot').style.background = '#0e7490';
  state.candidates = [
    { id: 'd1', url: 'https://cdn.ibnalazhar.com/lessons/03/master.m3u8', kind: 'hls', source: 'net', hasBody: true, meta: { width: 1920, height: 1080 } },
    { id: 'd2', url: 'https://cdn.ibnalazhar.com/lessons/03/sub-ar.vtt', kind: 'subtitle', source: 'net', hasBody: true },
    { id: 'd3', url: 'https://cdn.ibnalazhar.com/lessons/03/video-720p.mp4', kind: 'media', source: 'dom', meta: { width: 1280, height: 720 } },
  ];
  state.status = { eme: [] };
  state.job = {
    id: 'demo',
    status: 'done',
    source: 'hls-subs',
    title: 'الدرس 3: أساسيات المحادثة المصرية',
    trace: [
      { id: 'dom-tracks', ok: false },
      { id: 'sniffed-subs', ok: false },
      { id: 'hls-subs', ok: true },
    ],
    tracks: [{ lang: 'ar', label: 'عربي', cues: Array.from({ length: 240 }, (_, i) => ({ start: i * 4, end: i * 4 + 3.5, text: 'نص تجريبي للمعاينة ' + (i + 1) })) }],
  };
  state.trackIndex = 0;
  state.handoff = null;
  state.batch.courses = [
    { id: 34935, title: '3 ثانوي – شهر 8', grade: 'sec3' },
    { id: 35470, title: '3 ثانوي – شهر 9', grade: 'sec3' },
    { id: 35687, title: '3 ثانوي – شهر 10', grade: 'sec3' },
    { id: 35878, title: '3 ثانوي – شهر 11', grade: 'sec3' },
  ];
  state.batch.grades = ['sec3', 'sec2', 'sec1'];
  state.batch.loaded = true;
  $('#batch-card').classList.remove('hidden');
  $('#batch-controls').classList.remove('hidden');
  $('#batch-verified').classList.remove('hidden');
  $('#batch-hint').textContent = 'بيانات تجريبية للمعاينة: دورات تالتة ثانوي الحقيقية على منصة محمد عاطف.';
  renderGradePills();
  renderCourseList();
  renderCandidates();
  renderJob();
  renderHistory([]);
}

/* ============ الإقلاع ============ */
async function init() {
  if (!IS_EXT) {
    loadDemo();
    return;
  }
  const { settings } = await chrome.storage.local.get(['settings']).catch(() => ({ settings: null }));
  state.theme = settings?.theme || 'auto';
  applyTheme();
  connectPort();
  const st = await swSend({ type: MSG.GET_STATUS });
  renderStatus(st);
}

init().catch((e) => console.warn('[SubExtract panel]', e));


// رقم الإصدار من manifest بدل نص ثابت يتقادم
try {
  const v = document.getElementById('app-ver');
  if (v) v.textContent = chrome.runtime.getManifest().version;
} catch {
  /* لا شيء */
}


/* ============ تشخيص بنية الصفحة ============ */
let probeJson = '';
$('#btn-probe').addEventListener('click', async () => {
  const res = await swSend({ type: 'probe-structure' });
  if (!res || !res.ok) { toast('تعذّر قراءة بنية الصفحة. حدّث الصفحة وأعد المحاولة.', 'err'); return; }
  probeJson = JSON.stringify(res.data, null, 1);
  const out = $('#probe-out');
  out.value = probeJson; out.classList.remove('hidden');
  $('#btn-probe-save').classList.remove('hidden'); $('#btn-probe-copy').classList.remove('hidden');
  const n = (res.data.repeatedGroups || []).reduce((a, g) => a + g.count, 0);
  toast('جُمعت البنية (' + n + ' عنصر مكرر). راجعها ثم احفظها.');
});
$('#btn-probe-save').addEventListener('click', () => {
  if (!probeJson) return;
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([probeJson], { type: 'application/json' }));
  a.download = 'page-structure.json'; document.body.appendChild(a); a.click(); a.remove();
});
$('#btn-probe-copy').addEventListener('click', async () => {
  try { await navigator.clipboard.writeText(probeJson); toast('تم النسخ'); } catch { $('#probe-out').select(); toast('حدّد النص وانسخه يدويًا', 'err'); }
});


/* ============ التحكم بالفيديو ============ */
const PC_SPEEDS = [0.75, 1, 1.25, 1.5, 2, 3];
const PC_BOOSTS = [[1, 'إيقاف'], [1.5, '150%'], [2, '200%'], [3, '300%']];
const r2 = (x) => Math.round(Number(x) * 100) / 100;
const PC_Q_LABEL_OLD = { auto: 'تلقائي', tiny: '144p', small: '240p', medium: '360p', large: '480p', hd720: '720p', hd1080: '1080p', hd1440: '1440p', hd2160: '4K', highres: 'أعلى' };
const pc = { prefs: {}, scope: 'site', host: '', frames: {} };

function pcHost() {
  try { return new URL(window.__pcUrl || '').hostname; } catch { return ''; }
}
function pcEffective() {
  const host = pc.host || pcHost();
  const g = (pc.prefs && pc.prefs.global) || {};
  const sv = (pc.prefs && pc.prefs.sites && pc.prefs.sites[host]) || {};
  return { speed: sv.speed ?? g.speed ?? null, boost: sv.boost ?? g.boost ?? null, quality: sv.quality ?? g.quality ?? null };
}
function pcBest() {
  let best = null;
  for (const f of Object.values(pc.frames || {})) if (f && f.hasVideo && (!best || (f.width * f.height) > (best.width * best.height))) best = f;
  return best;
}
async function pcSave(key, value) {
  const host = pc.host || pcHost();
  const p = pc.prefs || {};
  p.global = p.global || {}; p.sites = p.sites || {};
  if (pc.scope === 'global') p.global[key] = value;
  else { if (!host) return; p.sites[host] = { ...(p.sites[host] || {}), [key]: value }; }
  pc.prefs = p;
  await chrome.storage.local.set({ playerPrefs: p });
  pcRender();
}
function pcSeg(el, items, current, onPick, disabled) {
  el.textContent = '';
  for (const [val, label] of items) {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'seg-b'; b.textContent = label; b.dir = 'auto';
    const on = current != null && String(current) === String(val);
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
    if (disabled) b.disabled = true;
    b.addEventListener('click', () => onPick(val));
    el.appendChild(b);
  }
}
let pcTimer = null;
function pcFineSet(rangeSel, numSel, v) {
  const r = $(rangeSel), n = $(numSel);
  if (document.activeElement !== r) r.value = String(v);
  if (document.activeElement !== n) n.value = String(v);
}
function pcBindFine() {
  const hook = (rangeSel, numSel, key, toPref, fromInput, lo, hi) => {
    const r = $(rangeSel), n = $(numSel);
    const commit = (raw) => {
      let v = Number(raw); if (!Number.isFinite(v)) return;
      v = Math.min(hi, Math.max(lo, v));
      r.value = String(v); if (document.activeElement !== n) n.value = String(v);
      clearTimeout(pcTimer); pcTimer = setTimeout(() => pcSave(key, toPref(v)), 150);
    };
    r.addEventListener('input', () => { n.value = r.value; commit(r.value); });
    n.addEventListener('input', () => commit(n.value));
    n.addEventListener('change', () => { let v = Math.min(hi, Math.max(lo, Number(n.value) || lo)); n.value = String(v); r.value = String(v); commit(v); });
  };
  hook('#pc-speed-range', '#pc-speed-num', 'speed', (v) => r2(v), null, 0.25, 4);
  hook('#pc-boost-range', '#pc-boost-num', 'boost', (v) => r2(v / 100), null, 100, 300);
}

function pcRender() {
  if (!$('#pc-card')) return;
  const e = pcEffective();
  const best = pcBest();
  const st = $('#pc-status');
  if (!best) st.textContent = 'لم يُكتشف فيديو في هذه الصفحة بعد. شغّل الدرس ثم عُد هنا.';
  else st.textContent = 'فيديو مكتشف · السرعة الحالية ' + best.speed + 'x · الدقة ' + (best.height ? best.height + 'p' : '—');
  pcSeg($('#pc-speed'), PC_SPEEDS.map((x) => [x, '\u200E' + x + 'x']), e.speed != null ? e.speed : (best ? best.speed : null), (v) => pcSave('speed', v));
  pcSeg($('#pc-boost'), PC_BOOSTS, e.boost != null ? e.boost : 1, (v) => pcSave('boost', v));
  pcFineSet('#pc-speed-range', '#pc-speed-num', r2(e.speed != null ? e.speed : (best ? best.speed : 1)));
  pcFineSet('#pc-boost-range', '#pc-boost-num', Math.round((e.boost != null ? e.boost : 1) * 100));
  const bn = $('#pc-boost-note');
  const bs = best && best.boost;
  let msg = 'مُوقَف افتراضيًا. يعمل بعد أول نقرة داخل الفيديو، ولا يعمل مع الفيديو المحمي بـ DRM.';
  if (bs) {
    if (bs.status === 'on') msg = 'التضخيم يعمل (' + Math.round(bs.level * 100) + '%). مع حدّ يمنع التشويه.';
    else if (bs.status === 'wait-gesture') msg = 'اضغط مرة داخل الفيديو ليبدأ التضخيم (قيد من المتصفح).';
    else if (String(bs.status).startsWith('blocked:drm')) msg = 'غير متاح: الفيديو محمي بـ DRM والمتصفح يمنع معالجة صوته.';
    else if (String(bs.status).startsWith('blocked:cross-origin')) msg = 'غير متاح هنا: مصدر الصوت من نطاق آخر وكان التضخيم سيُصمّت الفيديو.';
    else if (bs.status === 'error') msg = 'تعذّر تشغيل التضخيم على هذا المشغّل.';
    else if (bs.possible === 'nosrc') msg = 'لا يوجد مصدر فيديو مباشر بعد. شغّل الفيديو ثم أعد المحاولة.';
    else if (bs.possible !== true && bs.possible) msg = 'قد لا يعمل هنا.';
  }
  bn.textContent = msg;
  const q = best && best.quality;
  const qEl = $('#pc-quality'); const qn = $('#pc-quality-note');
  if (q && q.kind === 'adapter' && q.available && q.available.length) {
    const cur = e.quality == null ? 'auto' : e.quality;
    const lv = q.available.map((x) => (typeof x === 'number' ? { h: x, b: 0 } : x));
    const dup = new Map(); for (const x of lv) dup.set(x.h, (dup.get(x.h) || 0) + 1);
    const items = [['auto', 'تلقائي'], ...lv.map((x) => {
      const multi = dup.get(x.h) > 1 && x.b;
      return [multi ? x.h + '@' + x.b : x.h, x.h + 'p' + (multi ? ' · ' + (x.b / 1e6).toFixed(2) + 'M' : '')];
    })];
    pcSeg(qEl, items, cur, (v) => pcSave('quality', v === 'auto' ? 'auto' : (String(v).includes('@') ? String(v) : Number(v))));
    qn.textContent = 'المشغّل: ' + q.adapter + '. المشغّل الآن: ' + (q.current ? q.current + 'p' : '—') + (q.auto ? ' (تلقائي)' : '') + '. المعروض هو الفعلي وقد يتجاهل المشغّل الطلب.' + (q.drm ? ' الفيديو محمي بـ DRM وقد يمنع المشغّل التغيير.' : '');
  } else {
    qEl.textContent = '';
    const hostN = pc.host || pcHost();
    let why = 'لم يُكشف مشغّل يعرض مستوياته للإضافات.';
    if (/vimeo/.test(hostN) || (best && /vimeo/.test(best.host || ''))) why = 'مشغّل Vimeo لا يعرض مستوياته للإضافات.';
    if (q && q.drm) why = 'فيديو محمي بـ DRM: لا تحكم بالجودة.';
    qn.textContent = best ? why + ' الدقة الحالية فقط: ' + (best.height ? best.height + 'p' : '—') + '. غيّرها من قائمة المشغّل نفسه.' : 'تظهر الجودة بعد اكتشاف فيديو.';
  }
  const host = pc.host || pcHost();
  pcSeg($('#pc-scope'), [['site', host || 'هذا الموقع'], ['global', 'كل المواقع']], pc.scope, (v) => { pc.scope = v; pcRender(); });
}
async function pcInit() {
  if (!IS_EXT || !$('#pc-card')) return;
  const r = await chrome.storage.local.get(['playerPrefs']);
  pc.prefs = r.playerPrefs || {};
  pc.host = pcHost();
  const key = 'pc:' + TAB_ID;
  try { pc.frames = (await chrome.storage.session.get(key))[key] || {}; } catch { pc.frames = {}; }
  pcBindFine();
  pcRender();
  chrome.storage.onChanged.addListener((ch, area) => {
    if (area === 'local' && ch.playerPrefs) { pc.prefs = ch.playerPrefs.newValue || {}; pcRender(); }
    if (area === 'session' && ch[key]) { pc.frames = ch[key].newValue || {}; pcRender(); }
  });
  $('#pc-reset').addEventListener('click', async () => {
    const p = pc.prefs || {}; const host = pc.host || pcHost();
    if (pc.scope === 'global') delete p.global; else if (p.sites) delete p.sites[host];
    await chrome.storage.local.set({ playerPrefs: p }); pc.prefs = p; toast('أُعيد الضبط. أعد تحميل الصفحة لإرجاع السرعة الأصلية.'); pcRender();
  });
}
setTimeout(pcInit, 600);


/* فتح «أدوات إضافية» تلقائيًا عندما يعمل شيء بداخلها */
(() => {
  const more = document.getElementById('more-tools');
  const pr = document.getElementById('ytb-progress');
  if (!more || !pr) return;
  new MutationObserver(() => { if (!pr.classList.contains('hidden')) more.open = true; }).observe(pr, { attributes: true, attributeFilter: ['class'] });
})();


/* ============ عارض النص مع بحث ============ */
const tv = { cues: [], norm: [], shown: 0, hits: [] };
const TV_PAGE = 60;
function tvSet(cues) {
  if (tv.cues === cues) return;
  tv.cues = cues;
  tv.norm = cues.map((c) => normalizeText(c.text));
  tvRender(true);
}
function tvRender(reset) {
  const q = normalizeText($('#tv-q').value);
  const list = $('#tv-list');
  if (reset) { tv.hits = []; for (let i = 0; i < tv.cues.length; i++) if (!q || tv.norm[i].includes(q)) tv.hits.push(i); tv.shown = 0; list.textContent = ''; }
  const end = Math.min(tv.hits.length, tv.shown + TV_PAGE);
  for (; tv.shown < end; tv.shown++) list.appendChild(tvRow(tv.cues[tv.hits[tv.shown]]));
  const old = list.querySelector('.tv-more'); if (old) old.remove();
  if (tv.shown < tv.hits.length) {
    const m = document.createElement('button'); m.type = 'button'; m.className = 'btn btn-ghost btn-sm tv-more';
    m.textContent = 'عرض المزيد (' + (tv.hits.length - tv.shown) + ')';
    m.addEventListener('click', () => tvRender(false));
    list.appendChild(m);
  }
  $('#tv-stat').textContent = q ? tv.hits.length + ' من ' + tv.cues.length + ' مقطع' : tv.cues.length + ' مقطع';
}
const TV_COPY_ICON = '<svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><path fill="currentColor" d="M5.2 1.5h7.3c.83 0 1.5.67 1.5 1.5v7.3c0 .83-.67 1.5-1.5 1.5h-1.2V4.8c0-.83-.67-1.5-1.5-1.5H5.2V1.5Zm-1.5 2h5.6c.83 0 1.5.67 1.5 1.5v8.5c0 .83-.67 1.5-1.5 1.5H3.7c-.83 0-1.5-.67-1.5-1.5V5c0-.83.67-1.5 1.5-1.5Z"/></svg>';
function tvRow(c) {
  const row = document.createElement('div'); row.className = 'tv-row';
  const go = document.createElement('button');
  go.type = 'button'; go.className = 'tv-t'; go.textContent = formatDuration(c.start);
  const x = document.createElement('button');
  x.type = 'button'; x.className = 'tv-x'; x.textContent = c.text.replace(/\s+/g, ' ');
  const cp = document.createElement('button');
  cp.type = 'button'; cp.className = 'tv-cp'; cp.title = 'نسخ السطر'; cp.setAttribute('aria-label', 'نسخ السطر');
  cp.innerHTML = TV_COPY_ICON;
  const copy = async () => {
    try { await navigator.clipboard.writeText(x.textContent); toast('نُسخ السطر'); }
    catch { toast('تعذّر النسخ', 'err'); }
  };
  const jump = async () => {
    if (pcBest()) {
      const r = await swSend({ type: MSG.SEEK, time: c.start });
      if (r && r.ok) { toast('انتقل إلى ' + formatDuration(c.start)); return; }
    }
    copy();
  };
  const label = pcBest() ? 'انتقل إلى ' + formatDuration(c.start) : 'انقر لنسخ السطر';
  go.title = label; x.title = label;
  go.addEventListener('click', jump);
  x.addEventListener('click', jump);
  cp.addEventListener('click', copy);
  row.append(go, x, cp);
  return row;
}
let tvTimer = null;
$('#tv-q').addEventListener('input', () => { clearTimeout(tvTimer); tvTimer = setTimeout(() => tvRender(true), 120); });

/* فتح اللوحة باختصار لوحة المفاتيح مع بدء الاستخراج فورًا (panel.html?auto=1) */
if (IS_EXT && new URLSearchParams(location.search).get('auto') === '1') {
  const tryStart = (tries) => {
    const btn = document.querySelector('.cand [data-act="extract"]');
    if (btn && !btn.disabled) { btn.click(); return; }
    if (tries > 0) setTimeout(() => tryStart(tries - 1), 800);
  };
  setTimeout(() => tryStart(6), 1200);
}
