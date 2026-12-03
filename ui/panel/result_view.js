/**
 * ui/panel/result_view.js — عرض نتيجة الاستخراج والمسارات والتنزيل والنسخ.
 */

import { MSG } from '../../core/constants.js';
import { formatDuration, cuesToMarkdown, cleanCues, chunkText, AI_PROMPTS } from '../../core/format.js';
import { enhanceAll } from '../shared/ui.js';
import { $, escapeHtml, toast, copyText, bindRadioGroup } from '../shared/dom.js';
import { LEVEL_LABEL } from '../shared/candidates.js';
import { swSend } from '../shared/runtime.js';
import { state, baseNameFromJob } from './state.js';
import { tvSet } from './transcript_viewer.js';

function applySelectedTrack(track) {
  if (!track || !track.cues) return;
  $('#cue-count').textContent = track.cues.length + ' مقطع ترجمة';
  const last = track.cues[track.cues.length - 1];
  $('#cue-duration').textContent = 'حتى ' + formatDuration(last ? last.end : 0);
  $('#cue-preview').textContent = track.cues.slice(0, 3).map((c) => c.text.replace(/\s+/g, ' ')).join(' · ');
  tvSet(track.cues);
  state.aiKey = '';
  state.aiPart = 0;
}

function renderNeedsInput(job) {
  const box = $('#needs-input-box');
  if (!box) return;
  if (job.status !== 'needs-input') { box.classList.add('hidden'); return; }
  box.classList.remove('hidden');
  const h = job.handoff;
  const drm = Boolean(h?.drmBlocked);
  $('#needs-input-msg').textContent = drm
    ? (h?.videoPlan?.reason || 'محتوى محمي بـ DRM')
    : 'لم تُعثر على ترجمة منشورة لهذا الفيديو. إن كان لديك تسجيل شخصي أو ملف صوت مسموح، يمكنك تفريغه بنوتبوك Whisper.';
  $('#btn-goto-audio')?.classList.toggle('hidden', drm);
}

function renderDual(tracks) {
  const box = $('#dual-box');
  const on = $('#dual-on');
  const sel = $('#dual-track');
  if (!box || !on || !sel) return;
  const others = (tracks || []).map((_, i) => i).filter((i) => i !== state.trackIndex);
  if (!tracks || tracks.length < 2 || !others.length) {
    box.classList.add('hidden');
    state.secondIndex = null;
    return;
  }
  box.classList.remove('hidden');
  const keep = state.secondIndex != null && others.includes(state.secondIndex) ? state.secondIndex : others[0];
  sel.textContent = '';
  for (const i of others) {
    const o = document.createElement('option');
    o.value = String(i);
    o.textContent = (tracks[i].label || tracks[i].lang || 'مسار ' + (i + 1)).slice(0, 24);
    sel.appendChild(o);
  }
  sel.value = String(keep);
  enhanceAll(box);
  state.secondIndex = on.checked ? keep : null;
  $('#dual-sel')?.classList.toggle('hidden', !on.checked);
  $('#dual-label')?.classList.toggle('hidden', !on.checked);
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
    nm.className = 'tp-name'; nm.dir = 'auto';
    nm.textContent = (t.label || t.lang || 'مسار ' + (i + 1)).slice(0, 28);
    const ct = document.createElement('span');
    ct.className = 'tp-count'; ct.textContent = String(t.cues.length);
    b.append(nm, ct);
    b.addEventListener('click', () => {
      state.trackIndex = i;
      renderTrackPills(tracks);
      applySelectedTrack(tracks[i]);
    });
    box.appendChild(b);
  });
  renderDual(tracks);
}

function renderTrace(job) {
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
}

export function renderJob() {
  const job = state.job;
  const card = $('#result-card');
  if (!job) { card?.classList.add('hidden'); return; }
  if (card.classList.contains('hidden')) {
    const anchor = $('#page-card');
    if (anchor?.nextSibling) anchor.parentNode.insertBefore(card, anchor.nextSibling);
  }
  card.classList.remove('hidden');
  const jobKey = job.status + ':' + (job.tracks ? job.tracks.length : 0);
  if (state.jobKey !== jobKey) {
    state.jobKey = jobKey;
    try { card.scrollIntoView({ behavior: 'smooth', block: 'start' }); } catch { /* لا شيء */ }
    if (job.status === 'done' && job.tracks?.length) toast('اكتمل الاستخراج: ' + job.tracks[0].cues.length + ' مقطع');
    else if (job.status === 'needs-input') toast('لا ترجمة جاهزة في هذا الملف', 'err');
    else if (job.status === 'failed') toast('فشل الاستخراج', 'err');
  }
  $('#busy-bar')?.classList.toggle('hidden', job.status !== 'running');
  renderTrace(job);

  const tracks = job.tracks || [];
  const tracksBox = $('#tracks-box');
  if (job.status === 'done' && tracks.length) {
    tracksBox.classList.remove('hidden');
    $('#needs-input-box').classList.add('hidden');
    $('#result-source').textContent = 'من: ' + (LEVEL_LABEL[job.source] || job.source || '—');
    state.trackIndex = Math.min(state.trackIndex, tracks.length - 1);
    renderTrackPills(tracks);
    applySelectedTrack(tracks[state.trackIndex]);
    const warn = $('#result-warning');
    warn.textContent = job.warning || '';
    warn.classList.toggle('hidden', !job.warning);
  } else {
    tracksBox.classList.add('hidden');
    $('#result-warning').classList.add('hidden');
    $('#result-source').textContent = job.status === 'needs-input' ? 'لا ترجمة جاهزة' : job.status === 'failed' ? 'فشل' : 'جارٍ…';
    renderNeedsInput(job);
  }
}

export function initResultView() {
  $('#dual-on')?.addEventListener('change', () => {
    const on = $('#dual-on').checked;
    if (on && state.tracks) renderDual(state.tracks);
    $('#dual-sel')?.classList.toggle('hidden', !on);
    $('#dual-label')?.classList.toggle('hidden', !on);
    const picked = Number($('#dual-track').value);
    state.secondIndex = on && Number.isFinite(picked) ? picked : null;
    if (on) toast('سيُنزَّل سطر من كل مسار');
  });

  $('#dual-track')?.addEventListener('change', () => {
    const picked = Number($('#dual-track').value);
    if ($('#dual-on')?.checked) state.secondIndex = Number.isFinite(picked) ? picked : null;
  });

  bindRadioGroup($('#format-pills'), '.format-pill', (pill) => {
    state.format = pill.dataset.format;
  });

  $('#btn-download-subs')?.addEventListener('click', async () => {
    const job = state.job;
    if (!job?.tracks?.length) return;
    const res = await swSend({
      type: MSG.DOWNLOAD_SUBS, tracks: job.tracks, format: state.format,
      trackIndex: state.trackIndex, secondIndex: state.secondIndex,
      baseName: baseNameFromJob(job), pageUrl: job.pageUrl || state.pageUrl || '',
      clean: $('#opt-clean').checked,
    }, state.tabId);
    if (res && res.ok) toast('نُزّل: ' + res.name);
    else toast((res && res.error) || 'تعذّر التنزيل', 'err');
  });

  const launchSmartColab = async () => {
    const h = state.job?.handoff;
    const url = h?.videoPlan?.url && !h?.drmBlocked ? h.videoPlan.url : '';
    let refOrigin = h?.refererUrl || '';
    try { if (!refOrigin && state.pageUrl) refOrigin = new URL(state.pageUrl).origin + '/'; } catch { /* لا شيء */ }
    const config = url ? {
      url,
      audioUrl: h?.audioUrl || '',
      referer: refOrigin,
      lang: h?.langHint || 'ar',
      title: (state.pageTitle || state.job?.title || 'lesson').slice(0, 80),
    } : null;

    if (config) await copyText(JSON.stringify(config), 'جارٍ فتح Colab وتعبئة بيانات الدرس…');
    const r = await swSend({ type: MSG.DOWNLOAD_NOTEBOOK, openColab: true, autoFill: Boolean(config), config }, state.tabId);
    if (!r || !r.ok) {
      toast((r && r.error) || 'تعذر تجهيز نوتبوك Colab', 'err');
      return;
    }
    if (r.mode === 'github') {
      toast(r.filled
        ? 'فُتح Colab وتعبأت بيانات الدرس تلقائيًا — اضغط Run all (Ctrl+F9) فقط!'
        : (config ? 'فُتح Colab ونُسخ رابط الدرس — الصقه في INPUT ثم اضغط Ctrl+F9' : 'فُتح نوتبوك Colab الجاهز مباشرة'));
      if (r.openedTab) return;
    } else {
      const lbl = r.filename ? ' (' + r.filename + ')' : '';
      toast(config
        ? 'نُزّل النوتبوك معبّأً بالدرس' + lbl + ' — ارفعه في Colab ثم اضغط Ctrl+F9'
        : 'نُزّل النوتبوك' + lbl + ' — ارفعه في Colab');
    }
    try { window.open(r.colabUrl || 'https://colab.research.google.com/', '_blank', 'noopener'); } catch { /* تجاهل */ }
  };

  $('#btn-goto-audio')?.addEventListener('click', launchSmartColab);
  $('#btn-open-colab')?.addEventListener('click', launchSmartColab);

  $('#btn-copy-ai')?.addEventListener('click', async () => {
    const job = state.job;
    const track = job?.tracks?.[Math.min(state.trackIndex || 0, (job?.tracks?.length || 1) - 1)];
    if (!track?.cues?.length) return toast('لا توجد ترجمة للنسخ', 'err');
    const cues = $('#opt-clean').checked ? cleanCues(track.cues) : track.cues;
    const kind = $('#ai-prompt').value;
    const md = cuesToMarkdown(cues, baseNameFromJob(job), { source: job.pageUrl });
    const size = Number($('#ai-chunk').value) || 0;
    const parts = chunkText(md, size);
    const key = baseNameFromJob(job) + '|' + size + '|' + md.length;
    if (state.aiKey !== key) { state.aiKey = key; state.aiPart = 0; }
    const i = state.aiPart % parts.length;
    const head = parts.length > 1 ? `[الجزء ${i + 1} من ${parts.length}] ` + (i === 0 ? 'سألصق لك نصًا طويلًا على أجزاء، لا تردّ قبل آخر جزء.\n\n' : '\n') : '';
    const copied = await copyText((i === 0 ? (AI_PROMPTS[kind] || '') : '') + head + parts[i]);
    if (copied && parts.length > 1) { toast(`نُسخ الجزء ${i + 1} من ${parts.length}، اضغط مرة أخرى للتالي`); state.aiPart = i + 1; }
  });

  $('#btn-copy-plain')?.addEventListener('click', async () => {
    const job = state.job;
    const track = job?.tracks?.[Math.min(state.trackIndex || 0, (job?.tracks?.length || 1) - 1)];
    if (!track?.cues?.length) return toast('لا توجد ترجمة للنسخ', 'err');
    const cues = $('#opt-clean').checked ? cleanCues(track.cues) : track.cues;
    await copyText(cues.map((c) => String(c.text || '').replace(/\s+/g, ' ').trim()).filter(Boolean).join('\n'));
  });

  $('#btn-nb-audio')?.addEventListener('click', async () => {
    const r = await swSend({ type: MSG.DOWNLOAD_NOTEBOOK, name: 'audio' }, state.tabId);
    toast(r && r.ok ? 'نُزّل النوتبوك' : 'تعذّر التنزيل', r && r.ok ? 'ok' : 'err');
  });
}
