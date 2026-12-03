/**
 * ui/panel/batch_view.js — إدارة دفعات الدورات (LearnDash) وقوائم YouTube وابن الأزهر.
 */

import { MSG } from '../../core/constants.js';
import { GRADE_LABEL } from '../../core/learndash.js';
import { $, escapeHtml, toast, bindRadioGroup } from '../shared/dom.js';
import { swSend } from '../shared/runtime.js';
import { state } from './state.js';

const GRADE_ORDER = ['sec3', 'sec2', 'sec1', 'prep3', 'prep2', 'prep1'];
let ytbId = null;

export async function loadBatchCourses() {
  if (state.batch.loaded || state.batch.loading) return;
  state.batch.loading = true;
  $('#batch-hint').textContent = 'جاري جلب قائمة الدورات من المنصة…';
  const res = await swSend({ type: MSG.BATCH_COURSES }, state.tabId);
  state.batch.loading = false;
  if (!res || res.error) {
    $('#batch-hint').textContent = res?.error === 'not-learndash'
      ? 'وضع الدفعة مدعوم حاليًا لمنصة LearnDash فقط.'
      : 'تعذر جلب قائمة الدورات — تأكد أنك داخل صفحة المنصة في هذا التبويب ثم اضغط تحديث. ' + (res?.error || '');
    return;
  }
  state.batch.loaded = true;
  state.batch.courses = res.courses || [];
  const grades = [...new Set(state.batch.courses.map((c) => c.grade).filter(Boolean))];
  state.batch.grades = grades.sort((a, b) => GRADE_ORDER.indexOf(a) - GRADE_ORDER.indexOf(b));
  state.batch.gradeFilter = state.batch.grades.includes('sec3') ? 'sec3' : (state.batch.grades[0] || 'all');
  $('#batch-hint').textContent = 'جاهز: ' + state.batch.courses.length + ' دورة. اختر الصف ثم الدورات — السحب يتم بصلاحيات حسابك فقط.';
  $('#batch-controls').classList.remove('hidden');
  renderGradePills();
  renderCourseList();
}

function renderGradePills() {
  const box = $('#grade-pills');
  box.innerHTML = '';
  const pills = [{ id: 'all', label: 'الكل' }, ...(state.batch.grades || []).map((g) => ({ id: g, label: GRADE_LABEL[g] || g }))];
  for (const p of pills) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'grade-pill' + (state.batch.gradeFilter === p.id ? ' active' : '');
    b.textContent = p.label;
    b.addEventListener('click', () => { state.batch.gradeFilter = p.id; renderGradePills(); renderCourseList(); });
    box.appendChild(b);
  }
}

function renderCourseList() {
  const list = $('#course-list');
  list.innerHTML = '';
  const f = state.batch.gradeFilter;
  const shown = state.batch.courses.filter((c) => f === 'all' || c.grade === f);
  if (!shown.length) {
    const e = document.createElement('div'); e.className = 'empty'; e.textContent = 'لا دورات بهذا التصنيف — جرّب «الكل»';
    list.appendChild(e);
    return;
  }
  for (const c of shown) {
    const row = document.createElement('label'); row.className = 'course-row';
    const cb = document.createElement('input'); cb.type = 'checkbox'; cb.dataset.courseId = String(c.id); cb.checked = true;
    const t = document.createElement('span'); t.className = 'c-title ellipsis'; t.textContent = c.title;
    row.append(cb, t);
    if (c.grade) {
      const g = document.createElement('span'); g.className = 'c-grade'; g.textContent = GRADE_LABEL[c.grade] || c.grade;
      row.appendChild(g);
    }
    list.appendChild(row);
  }
}

async function startBatch() {
  if (state.batch.running) return;
  const ids = [...document.querySelectorAll('#course-list input[type=checkbox]:checked')].map((i) => Number(i.dataset.courseId)).filter(Boolean);
  if (!ids.length) { toast('حدّد دورة واحدة على الأقل', 'warn'); return; }
  state.batch.running = true;
  state.batch.batchId = null;
  $('#batch-controls').classList.add('hidden');
  $('#batch-result').classList.add('hidden');
  $('#batch-progress').classList.remove('hidden');
  $('#batch-phase').textContent = 'بدء الدفعة…';
  $('#batch-bar').style.width = '0%';
  $('#batch-lesson').textContent = '';
  const res = await swSend({ type: MSG.BATCH_START, courseIds: ids, format: state.batch.format, perLessonSrt: $('#batch-perlesson').checked }, state.tabId);
  if (!res || res.error) {
    state.batch.running = false;
    $('#batch-progress').classList.add('hidden');
    $('#batch-controls').classList.remove('hidden');
    toast((res && res.error) || 'تعذر بدء الدفعة', 'err');
  } else if (res.started) {
    toast('بدأت الدفعة — استمر بالتصفح، التنزيلات ستظهر تدريجيًا');
  }
}

export function renderBatchUpdate(b) {
  state.batch.batchId = b.id || state.batch.batchId;
  const progress = $('#batch-progress');
  if (b.phase === 'done' || b.phase === 'error' || b.phase === 'cancelled') {
    progress.classList.add('hidden');
    state.batch.running = false;
    $('#batch-result').classList.remove('hidden');
    if (b.phase === 'error') { $('#batch-summary').textContent = 'فشل: ' + (b.error || 'سبب غير معروف'); return; }
    const c = b.counts || {};
    $('#batch-summary').innerHTML =
      (b.phase === 'cancelled' ? 'أُوقفت الدفعة — نتيجة جزئية: ' : 'اكتملت الدفعة: ') +
      '<b>' + (b.lessonsDone || 0) + '/' + (b.lessonsTotal || 0) + '</b> درساً · ' +
      '<b>' + (c.withSubs || 0) + '</b> بسابتايتل · ' + (c.withoutSubs || 0) + ' فيديو بلا ترجمة (مسار Whisper) · ' +
      (c.blocked || 0) + ' غير متاح · ' + (c.failed || 0) + ' فشل';
    const files = (b.files || []).map((f) => 'SubExtract/' + f);
    $('#batch-files').innerHTML = files.length
      ? 'نزّلت: <b>' + files.length + '</b> ملفاً: <div>' + files.map((f) => '· ' + escapeHtml(f)).join('<br>') + '</div>'
      : 'لم تُنشأ ملفات — لا ترجمات جاهزة في الدورات المحددة.';
    return;
  }
  progress.classList.remove('hidden');
  const total = b.lessonsTotal || 0, done = b.lessonsDone || 0;
  $('#batch-phase').textContent = b.phase === 'courses' ? 'جلب قائمة الدورات…' : b.phase === 'lessons' ? 'تعداد دروس الدورات…' : b.phase === 'export' ? 'تصدير الملفات…' : 'سحب سابتايتل الدروس';
  $('#batch-count-chip').textContent = done + '/' + total;
  $('#batch-bar').style.width = (total ? Math.round((done / total) * 100) : 0) + '%';
  $('#batch-lesson').textContent = (b.current?.lessonTitle ? (b.current.index || '') + '. ' + b.current.lessonTitle : '') || (b.current?.courseTitle ? 'دورة: ' + b.current.courseTitle : '');
}

export function renderYtBatch(b) {
  ytbId = b.id;
  const more = $('#more-tools');
  if (more) more.open = true;
  const total = b.lessonsTotal || 0, done = b.lessonsDone || 0;
  $('#ytb-chip').textContent = done + '/' + total + (b.etaSec ? ' · متبقي ~' + (b.etaSec >= 90 ? Math.round(b.etaSec / 60) + ' د' : b.etaSec + ' ث') : '') + (b.counts?.retried ? ' · إعادة ' + b.counts.retried : '');
  $('#ytb-bar').style.width = (total ? Math.round((done / total) * 100) : 0) + '%';
  $('#ytb-current').textContent = b.current ? b.current.lessonTitle : '';
  const names = { list: 'جلب القائمة', video: 'سحب الترجمات', export: 'التصدير', done: 'اكتمل', cancelled: 'أُوقف', error: 'فشل' };
  $('#ytb-phase').textContent = names[b.phase] || b.phase;
  if (['done', 'cancelled', 'error'].includes(b.phase)) {
    $('#ytb-progress').classList.add('hidden');
    const box = $('#ytb-result');
    box.classList.remove('hidden');
    const c = b.counts || {};
    box.textContent = b.phase === 'error'
      ? 'فشل: ' + (b.error || 'سبب غير معروف')
      : 'بترجمة: ' + (c.withSubs || 0) + ' · بلا ترجمة: ' + (c.withoutSubs || 0) + (c.drm ? ' (محمي DRM: ' + c.drm + ')' : '') + ' · تعذّر: ' + (c.failed || 0) +
        (b.files?.length ? ' · الملف: ' + b.files.join(', ') : '') + (b.truncated ? ' · أول 100 فيديو فقط' : '');
  }
}

export function initBatchView() {
  $('#btn-batch-start')?.addEventListener('click', startBatch);
  $('#btn-batch-stop')?.addEventListener('click', async () => {
    const r = await swSend({ type: MSG.BATCH_STOP, batchId: state.batch.batchId }, state.tabId);
    toast(r && r.ok ? 'سيتم الإيقاف بعد الدرس الحالي' : 'لا دفعة نشطة', 'warn');
  });
  $('#btn-batch-again')?.addEventListener('click', () => {
    $('#batch-result').classList.add('hidden');
    $('#batch-controls').classList.remove('hidden');
  });
  bindRadioGroup($('#batch-controls .format-pills'), '[data-bformat]', (pill) => {
    state.batch.format = pill.dataset.bformat;
  });

  $('#btn-ytb-start')?.addEventListener('click', async () => {
    const inp = $('#ytb-url');
    let url = (inp?.value || '').trim();
    if (!url && state.pageUrl && /^https?:\/\//.test(state.pageUrl)) {
      url = state.pageUrl;
      if (inp) inp.value = url;
    }
    if (!url) return toast('ألصق رابط القائمة', 'err');
    const more = $('#more-tools');
    if (more) more.open = true;
    $('#ytb-result').classList.add('hidden');
    $('#ytb-progress').classList.remove('hidden');
    $('#ytb-phase').textContent = 'بدء…';
    const r = await swSend({ type: MSG.YT_BATCH_START, url }, state.tabId);
    if (!r || r.error) { $('#ytb-progress').classList.add('hidden'); toast((r && r.error) || 'تعذّر البدء', 'err'); }
  });
  $('#btn-ytb-stop')?.addEventListener('click', async () => {
    const r = await swSend({ type: MSG.YT_BATCH_STOP, batchId: ytbId }, state.tabId);
    toast(r && r.ok ? 'جارٍ إيقاف الدفعة…' : 'لا دفعة نشطة');
  });
}
