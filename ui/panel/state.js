/**
 * ui/panel/state.js — الحالة المركزية المشتركة لوحدات اللوحة.
 */

export const state = {
  tabId: null,
  status: null,
  pageUrl: '',
  pageTitle: '',
  candidates: [],
  job: null,
  jobKey: '',
  lastJobId: null,
  tracks: [],
  trackIndex: 0,
  secondIndex: null,
  aiKey: '',
  aiPart: 0,
  format: 'srt',
  langHint: 'ar',
  batch: { loaded: false, loading: false, courses: [], grades: [], gradeFilter: 'sec3', format: 'md', running: false, batchId: null },
};

export function resetJobSelections(newId = null) {
  state.lastJobId = newId;
  state.trackIndex = 0;
  state.secondIndex = null;
  state.aiKey = '';
  state.aiPart = 0;
  const dualOn = document.getElementById('dual-on');
  if (dualOn) dualOn.checked = false;
}

export function baseNameFromJob(job) {
  let t = (job?.title || '').trim();
  if ((!t || t === '…') && state.pageTitle) t = String(state.pageTitle).trim();
  if (!t || t === '…') {
    try {
      t = decodeURIComponent(new URL(job?.pageUrl || '').pathname.split('/').filter(Boolean).pop() || '');
    } catch { t = ''; }
  }
  t = String(t).replace(/[\\/:*?"<>|#%&{}$!'@+`=]/g, ' ').replace(/\s+/g, ' ').trim();
  return (t || 'subtitles').slice(0, 60);
}
