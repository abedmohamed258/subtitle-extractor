/**
 * ui/panel/transcript_viewer.js — عارض النص القابل للبحث والانتقال الزمني.
 */

import { MSG } from '../../core/constants.js';
import { formatDuration } from '../../core/format.js';
import { normalizeText } from '../../core/library.js';
import { $, toast } from '../shared/dom.js';
import { swSend } from '../shared/runtime.js';
import { state } from './state.js';
import { pcBest } from './player_controls_view.js';

const TV_PAGE = 60;
const TV_COPY_ICON = '<svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><path fill="currentColor" d="M5.2 1.5h7.3c.83 0 1.5.67 1.5 1.5v7.3c0 .83-.67 1.5-1.5 1.5h-1.2V4.8c0-.83-.67-1.5-1.5-1.5H5.2V1.5Zm-1.5 2h5.6c.83 0 1.5.67 1.5 1.5v8.5c0 .83-.67 1.5-1.5 1.5H3.7c-.83 0-1.5-.67-1.5-1.5V5c0-.83.67-1.5 1.5-1.5Z"/></svg>';

const tv = { cues: [], norm: [], shown: 0, hits: [] };

export function tvSet(cues) {
  if (tv.cues === cues) return;
  tv.cues = cues;
  tv.norm = cues.map((c) => normalizeText(c.text));
  tvSearchAndRender();
}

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
      const r = await swSend({ type: MSG.SEEK, time: c.start }, state.tabId);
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

function appendMore(list, q) {
  const end = Math.min(tv.hits.length, tv.shown + TV_PAGE);
  for (; tv.shown < end; tv.shown++) list.appendChild(tvRow(tv.cues[tv.hits[tv.shown]]));
  list.querySelector('.tv-more')?.remove();
  if (tv.shown < tv.hits.length) {
    const m = document.createElement('button');
    m.type = 'button';
    m.className = 'btn btn-ghost btn-sm tv-more';
    m.textContent = 'عرض المزيد (' + (tv.hits.length - tv.shown) + ')';
    m.addEventListener('click', () => appendMore(list, q));
    list.appendChild(m);
  }
  $('#tv-stat').textContent = q ? tv.hits.length + ' من ' + tv.cues.length + ' مقطع' : tv.cues.length + ' مقطع';
}

export function tvSearchAndRender() {
  const qEl = $('#tv-q');
  const list = $('#tv-list');
  if (!qEl || !list) return;
  const q = normalizeText(qEl.value);
  tv.hits = [];
  for (let i = 0; i < tv.cues.length; i++) if (!q || tv.norm[i].includes(q)) tv.hits.push(i);
  tv.shown = 0;
  list.textContent = '';
  appendMore(list, q);
}

export function initTranscriptViewer() {
  let tvTimer = null;
  $('#tv-q')?.addEventListener('input', () => {
    clearTimeout(tvTimer);
    tvTimer = setTimeout(tvSearchAndRender, 120);
  });
}
