/**
 * ui/panel/probe_view.js — تشخيص بنية الصفحة داخل تبويب الأدوات الإضافية.
 */

import { MSG } from '../../core/constants.js';
import { $, toast, copyText, downloadBlobText } from '../shared/dom.js';
import { swSend } from '../shared/runtime.js';
import { state } from './state.js';

let probeJson = '';

export function initProbeView() {
  $('#btn-probe')?.addEventListener('click', async () => {
    const res = await swSend({ type: MSG.PROBE_STRUCTURE }, state.tabId);
    if (!res || !res.ok) { toast('تعذّر قراءة بنية الصفحة. حدّث الصفحة وأعد المحاولة.', 'err'); return; }
    probeJson = JSON.stringify(res.data, null, 1);
    const out = $('#probe-out');
    out.value = probeJson; out.classList.remove('hidden');
    $('#btn-probe-save')?.classList.remove('hidden');
    $('#btn-probe-copy')?.classList.remove('hidden');
    const n = (res.data.repeatedGroups || []).reduce((a, g) => a + g.count, 0);
    toast('جُمعت البنية (' + n + ' عنصر مكرر). راجعها ثم احفظها.');
  });

  $('#btn-probe-save')?.addEventListener('click', () => {
    if (!probeJson) return;
    downloadBlobText('page-structure.json', probeJson, 'application/json');
    toast('حُفظ ملف البنية');
  });

  $('#btn-probe-copy')?.addEventListener('click', async () => {
    if (!(await copyText(probeJson))) $('#probe-out')?.select();
  });
}
