/**
 * ui/panel/panel.js — نقطة دخول اللوحة الكاملة وتجميع الوحدات.
 */

import { hasOpenMenu } from '../shared/ui.js';
import { MSG } from '../../core/constants.js';
import { $, toast, setAppVersion } from '../shared/dom.js';
import { applyTheme, initTheme, toggleTheme } from '../shared/theme.js';
import { IS_EXT, swSend, connectPanelPort } from '../shared/runtime.js';
import { state, resetJobSelections } from './state.js';
import { renderStatus, renderCandidates, renderHistory, extractBestCandidate } from './candidates_view.js';
import { renderJob, initResultView } from './result_view.js';
import { pcInit } from './player_controls_view.js';
import { initBatchView, renderBatchUpdate, renderYtBatch } from './batch_view.js';
import { initProbeView } from './probe_view.js';
import { initTranscriptViewer } from './transcript_viewer.js';

function bindDrag() {
  const handle = $('#drag-handle');
  let last = null;
  handle?.addEventListener('pointerdown', (e) => {
    if (e.target.closest('.btn-icon')) return;
    last = { x: e.clientX, y: e.clientY };
    handle.setPointerCapture(e.pointerId);
  });
  handle?.addEventListener('pointermove', (e) => {
    if (!last) return;
    const dx = e.clientX - last.x, dy = e.clientY - last.y;
    last = { x: e.clientX, y: e.clientY };
    parent.postMessage({ type: 'panel-drag', dx, dy }, '*');
  });
  handle?.addEventListener('pointerup', () => (last = null));
  handle?.addEventListener('pointercancel', () => (last = null));
}

function onPush(msg) {
  if (msg.type === MSG.JOB_UPDATE && msg.job) {
    if (msg.job.id && msg.job.id !== state.lastJobId) resetJobSelections(msg.job.id);
    state.job = msg.job;
    renderJob();
  } else if (msg.type === MSG.CANDIDATES) {
    state.candidates = msg.candidates || [];
    renderCandidates();
  } else if (msg.type === 'panel-extract') {
    extractBestCandidate();
  } else if (msg.type === MSG.BATCH_UPDATE && msg.batch) {
    if (msg.batch.kind === 'yt' || msg.batch.kind === 'ibn' || msg.batch.kind === 'universal') renderYtBatch(msg.batch);
    else renderBatchUpdate(msg.batch);
  }
}

function loadDemo() {
  applyTheme('auto');
  $('#page-title').textContent = 'الدرس 3: أساسيات المحادثة';
  $('#platform-name').textContent = 'منصة تعليمية (معاينة)';
  $('#platform-dot').style.background = '#0e7490';
  state.candidates = [
    { id: 'd1', url: 'https://cdn.example.com/lessons/03/master.m3u8', kind: 'hls', source: 'net', hasBody: true, meta: { width: 1920, height: 1080 } },
    { id: 'd2', url: 'https://cdn.example.com/lessons/03/sub-ar.vtt', kind: 'subtitle', source: 'net', hasBody: true },
    { id: 'd3', url: 'https://cdn.example.com/lessons/03/video-720p.mp4', kind: 'media', source: 'dom', meta: { width: 1280, height: 720 } },
  ];
  state.status = { eme: [] };
  state.job = {
    id: 'demo', status: 'done', source: 'hls-subs', title: 'الدرس 3: أساسيات المحادثة',
    trace: [{ id: 'dom-tracks', ok: false }, { id: 'sniffed-subs', ok: false }, { id: 'hls-subs', ok: true }],
    tracks: [{ lang: 'ar', label: 'عربي', cues: Array.from({ length: 240 }, (_, i) => ({ start: i * 4, end: i * 4 + 3.5, text: 'نص تجريبي للمعاينة ' + (i + 1) })) }],
  };
  state.trackIndex = 0;
  renderCandidates();
  renderJob();
  renderHistory([]);
}

async function resolveTabId() {
  let isEmbedded = false;
  try { isEmbedded = window.top !== window; } catch { isEmbedded = true; }
  if (isEmbedded) {
    const me = await swSend({ type: MSG.WHOAMI });
    if (me && typeof me.tabId === 'number') return me.tabId;
  }
  const qTab = Number(new URLSearchParams(location.search).get('tab') || 0) || null;
  if (qTab) return qTab;
  const tabs = await chrome.tabs.query({ active: true, currentWindow: true }).catch(() => []);
  return tabs[0] && typeof tabs[0].id === 'number' ? tabs[0].id : null;
}

async function init() {
  bindDrag();
  initResultView();
  initBatchView();
  initProbeView();
  initTranscriptViewer();
  setAppVersion();

  $('#btn-theme')?.addEventListener('click', toggleTheme);
  $('#btn-collapse')?.addEventListener('click', () => parent.postMessage({ type: 'panel-collapse' }, '*'));
  $('#btn-close')?.addEventListener('click', () => parent.postMessage({ type: 'panel-close' }, '*'));
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !document.querySelector('.dlg-back') && !hasOpenMenu()) {
      parent.postMessage({ type: 'panel-collapse' }, '*');
    }
  });
  $('#btn-refresh')?.addEventListener('click', async () => {
    const st = await swSend({ type: MSG.GET_STATUS, forceRescan: true }, state.tabId);
    if (st && !st.error) { renderStatus(st); toast('تم التحديث'); }
    else toast('تعذّر تحديث الحالة', 'err');
  });

  if (!IS_EXT) { loadDemo(); return; }
  await initTheme();
  state.tabId = await resolveTabId();
  connectPanelPort(state.tabId, onPush);
  const st = await swSend({ type: MSG.GET_STATUS }, state.tabId);
  renderStatus(st);
  await pcInit();
}

init().catch((e) => console.warn('[SubExtract panel]', e));
