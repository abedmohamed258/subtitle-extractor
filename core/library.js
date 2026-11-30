/**
 * core/library.js — مكتبة التفريغ المحلية والبحث فيها (IndexedDB داخل الإضافة فقط، لا شبكة).
 * كل نص تستخرجه (دفعة، قائمة YouTube، تنزيل من اللوحة) يُحفظ هنا للبحث لاحقًا.
 */
import { cleanCues } from './format.js';

const DB_NAME = 'subex-library';
const STORE_NAME = 'entries';
const MAX_ENTRY_CHARS = 1_500_000;

/** توحيد عربي للبحث: حذف التشكيل والتطويل، توحيد الألف والياء والتاء المربوطة، وأحرف صغيرة للاتينية. */
export function normalizeText(s) {
  return String(s || '')
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export function stampLabel(sec) {
  const t = Math.max(0, Math.floor(sec || 0));
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const s = t % 60;
  const p = (n) => String(n).padStart(2, '0');
  return h ? `${h}:${p(m)}:${p(s)}` : `${p(m)}:${p(s)}`;
}

/** يبني سجلاً قابلاً للتخزين. cues: [{start,end,text}] */
export function makeEntry({ title, course = '', url = '', videoId = '', source = '', duration = null, cues }) {
  const lines = [];
  let chars = 0;
  let src = cues || [];
  try { src = cleanCues(src); } catch { /* نبقي الأصل */ }
  for (const c of src) {
    const text = String(c.text || '').replace(/\s*\n+\s*/g, ' ').trim();
    if (!text) continue;
    chars += text.length + 8;
    if (chars > MAX_ENTRY_CHARS) break;
    lines.push(Math.round(c.start) + '\t' + text);
  }
  if (!lines.length) return null;
  const key = videoId ? 'yt:' + videoId : 'u:' + (url || title);
  return { id: key, title: String(title || '').slice(0, 300), course: String(course || '').slice(0, 300), url: String(url || ''), videoId, source: String(source || ''), duration: duration || null, lines, addedAt: Date.now() };
}

/** بحث: كل الكلمات يجب أن تظهر في نفس المقطع (ترتيب غير مهم). */
export function searchEntries(entries, query, { limit = 200 } = {}) {
  const terms = normalizeText(query).split(' ').filter(Boolean);
  if (!terms.length) return [];
  const hits = [];
  for (const e of entries) {
    const titleN = normalizeText(e.title + ' ' + e.course);
    const titleHit = terms.every((t) => titleN.includes(t));
    for (const line of e.lines) {
      const tab = line.indexOf('\t');
      const start = Number(line.slice(0, tab));
      const text = line.slice(tab + 1);
      const n = normalizeText(text);
      if (terms.every((t) => n.includes(t))) {
        hits.push({ id: e.id, title: e.title, course: e.course, url: e.url, videoId: e.videoId, start, text, terms, score: terms.reduce((a, t) => a + (n.split(t).length - 1), 0) + (titleHit ? 1 : 0) });
        if (hits.length >= limit * 5) break;
      }
    }
  }
  hits.sort((a, b) => b.score - a.score || a.title.localeCompare(b.title) || a.start - b.start);
  return hits.slice(0, limit);
}

/** رابط يفتح الدرس عند اللحظة (يوتيوب يدعم t=). */
export function hitUrl(h) {
  if (h.videoId) return 'https://www.youtube.com/watch?v=' + h.videoId + '&t=' + Math.max(0, Math.floor(h.start)) + 's';
  return h.url || '';
}

/* ============ IndexedDB ============ */
function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE_NAME, { keyPath: 'id' });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
const tx = async (mode, fn) => {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const t = db.transaction(STORE_NAME, mode);
    const st = t.objectStore(STORE_NAME);
    let result;
    Promise.resolve(fn(st)).then((r) => { result = r; }, reject);
    t.oncomplete = () => { db.close(); resolve(result); };
    t.onerror = () => { db.close(); reject(t.error); };
    t.onabort = () => { db.close(); reject(t.error); };
  });
};
const reqP = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

export async function libPut(args) {
  const e = makeEntry(args);
  if (!e) return false;
  await tx('readwrite', (st) => { st.put(e); });
  return true;
}
export const libAll = () => tx('readonly', (st) => reqP(st.getAll()));
export const libCount = () => tx('readonly', (st) => reqP(st.count()));
export const libClear = () => tx('readwrite', (st) => { st.clear(); });
export const libDelete = (id) => tx('readwrite', (st) => { st.delete(id); });

/** يجلب مدخلًا محفوظًا بمعرّف فيديو YouTube ويعيده كـ cues قابلة للتصدير (لاستئناف دفعة أُوقفت دون إعادة السحب). */
export async function libCuesForVideo(videoId) {
  if (!videoId) return null;
  const all = await libAll();
  const e = all.find((x) => x.id === 'yt:' + videoId);
  if (!e || !e.lines || !e.lines.length) return null;
  const cues = e.lines.map((ln, i, a) => {
    const [t, ...rest] = ln.split('\t');
    const start = Number(t) || 0;
    const next = a[i + 1] ? Number(a[i + 1].split('\t')[0]) : start + 4;
    return { start, end: Math.max(start + 1, next), text: rest.join('\t') };
  });
  return { cues, title: e.title, duration: e.duration || null, source: (e.source || 'المكتبة') };
}

/** يصدّر المكتبة كلها في ملف Markdown واحد مجمّعًا حسب الكورس. */
export function libToMarkdown(entries) {
  const sorted = [...entries].sort((a, b) => (a.course || '').localeCompare(b.course || '', 'ar') || (a.addedAt || 0) - (b.addedAt || 0));
  const out = ['# مكتبة التفريغ', ''];
  let cur = null;
  for (const e of sorted) {
    if ((e.course || '') !== cur) { cur = e.course || ''; out.push('## ' + (cur || 'بدون كورس'), ''); }
    out.push('### ' + (e.title || 'بدون عنوان'));
    if (e.url) out.push(e.url);
    out.push('');
    for (const l of e.lines || []) {
      const i = l.indexOf('\t');
      out.push('[' + stampLabel(Number(l.slice(0, i))) + '] ' + l.slice(i + 1));
    }
    out.push('');
  }
  return out.join('\n');
}

/** يزيل التكرار: نفس videoId أو نفس (الكورس + العنوان بعد التوحيد)؛ يُبقي الأحدث. */
export function dedupeEntries(entries) {
  const best = new Map();
  for (const e of entries) {
    const k = e.videoId ? 'v:' + e.videoId : 't:' + normalizeText(e.course) + '|' + normalizeText(e.title);
    const cur = best.get(k);
    if (!cur || (e.addedAt || 0) >= (cur.addedAt || 0)) best.set(k, e);
  }
  return [...best.values()];
}

const safeName = (s) => String(s || '').replace(/[\\/:*?"<>|\u0000-\u001F]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'بدون عنوان';

/** ملفات ZIP: مجلد لكل كورس، ملف .md لكل درس. naming: 'numbered' (01 - عنوان) أو 'title'. */
export function libToZipFiles(entries, { naming = 'numbered' } = {}) {
  const byCourse = new Map();
  for (const e of dedupeEntries(entries).sort((a, b) => (a.addedAt || 0) - (b.addedAt || 0))) {
    const c = safeName(e.course || 'بدون كورس');
    if (!byCourse.has(c)) byCourse.set(c, []);
    byCourse.get(c).push(e);
  }
  const files = [];
  for (const [course, list] of byCourse) {
    const used = new Set();
    list.forEach((e, i) => {
      let base = (naming === 'numbered' ? String(i + 1).padStart(2, '0') + ' - ' : '') + safeName(e.title);
      while (used.has(base)) base += '_';
      used.add(base);
      const body = ['# ' + (e.title || ''), e.url || '', ''].concat((e.lines || []).map((l) => { const k = l.indexOf('\t'); return '[' + stampLabel(Number(l.slice(0, k))) + '] ' + l.slice(k + 1); })).join('\n');
      files.push({ name: course + '/' + base + '.md', text: body });
    });
  }
  return files;
}
