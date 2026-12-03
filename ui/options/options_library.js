/**
 * ui/options/options_library.js — البحث داخل مكتبة التفريغ المحلية والتصدير.
 */

import { confirmDialog } from '../shared/ui.js';
import { searchEntries, hitUrl, stampLabel, normalizeText, libAll, libCount, libClear, libToMarkdown, libToZipFiles } from '../../core/library.js';
import { makeZip } from '../../core/zip.js';
import { $, toast, downloadBlobText } from '../shared/dom.js';

function highlight(text, terms) {
  const frag = document.createDocumentFragment();
  for (const w of text.split(/(\s+)/)) {
    const n = normalizeText(w);
    if (n && terms.some((t) => n.includes(t))) {
      const m = document.createElement('mark'); m.textContent = w; frag.appendChild(m);
    } else frag.appendChild(document.createTextNode(w));
  }
  return frag;
}

function renderHit(h) {
  const item = document.createElement('div');
  item.className = 'perm-item lib-hit';
  item.style.cssText = 'flex-direction:column;align-items:flex-start;gap:2px';
  const head = document.createElement('div');
  head.className = 'tiny muted';
  head.textContent = (h.course ? h.course + ' / ' : '') + h.title + ' — ' + stampLabel(h.start);
  const body = document.createElement('div');
  body.className = 'small';
  body.appendChild(highlight(h.text, h.terms));
  item.append(head, body);
  const u = hitUrl(h);
  if (/^https?:\/\//.test(u)) {
    const a = document.createElement('a');
    a.href = u; a.target = '_blank'; a.rel = 'noopener noreferrer'; a.className = 'tiny'; a.textContent = 'فتح';
    item.appendChild(a);
  }
  return item;
}

export async function refreshLibStat() {
  try { $('#lib-stat').textContent = (await libCount()) + ' درس محفوظ في المكتبة'; }
  catch { $('#lib-stat').textContent = ''; }
}

async function runSearch() {
  const q = $('#lib-q').value;
  const out = $('#lib-results');
  out.innerHTML = '';
  if (!q.trim()) return;
  const entries = await libAll();
  const hits = searchEntries(entries, q, { limit: 100 });
  $('#lib-stat').textContent = !entries.length
    ? 'المكتبة فارغة بعد. كل درس أو قائمة تستخرجها يُحفظ هنا تلقائيًا للبحث.'
    : hits.length ? hits.length + ' نتيجة من ' + entries.length + ' درس' : 'لا نتائج من ' + entries.length + ' درس. جرّب كلمة أقصر أو بلا تشكيل.';
  const PAGE = 20;
  let shown = 0;
  const more = document.createElement('button');
  more.type = 'button'; more.className = 'btn btn-ghost btn-sm'; more.style.margin = '8px 0';
  const renderMore = () => {
    for (const h of hits.slice(shown, shown + PAGE)) out.insertBefore(renderHit(h), more);
    shown = Math.min(hits.length, shown + PAGE);
    more.textContent = 'عرض المزيد (' + (hits.length - shown) + ')';
    more.classList.toggle('hidden', shown >= hits.length);
  };
  more.addEventListener('click', renderMore);
  out.appendChild(more);
  renderMore();
}

export function initLibraryControls() {
  $('#lib-go')?.addEventListener('click', runSearch);
  $('#lib-q')?.addEventListener('keydown', (e) => { if (e.key === 'Enter') runSearch(); });
  $('#lib-clear')?.addEventListener('click', async () => {
    if (!(await confirmDialog({ title: 'حذف المكتبة', message: 'سيُحذف كل ما استخرجته وحُفظ محليًا. لا يمكن التراجع.', confirmText: 'حذف المكتبة', danger: true }))) return;
    await libClear();
    $('#lib-q').value = '';
    $('#lib-results').innerHTML = '';
    refreshLibStat();
    toast('حُذفت المكتبة');
  });
  $('#lib-export')?.addEventListener('click', async () => {
    const entries = await libAll();
    if (!entries.length) { $('#lib-stat').textContent = 'المكتبة فارغة، لا شيء للتصدير.'; return; }
    downloadBlobText('library.md', libToMarkdown(entries), 'text/markdown;charset=utf-8');
    toast('صُدّرت المكتبة في library.md');
  });
  $('#lib-zip')?.addEventListener('click', async () => {
    const entries = await libAll();
    if (!entries.length) { $('#lib-stat').textContent = 'المكتبة فارغة، لا شيء للتصدير.'; return; }
    const files = libToZipFiles(entries, { naming: $('#lib-naming').value });
    downloadBlobText('library.zip', makeZip(files), 'application/zip');
    $('#lib-stat').textContent = 'صُدّر ' + files.length + ' ملف في library.zip';
    toast('صُدّر ' + files.length + ' ملف في library.zip');
  });
}
