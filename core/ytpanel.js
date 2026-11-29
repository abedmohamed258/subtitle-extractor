/**
 * core/ytpanel.js — تحويل صفوف لوحة "Show transcript" في YouTube إلى cues.
 * اللوحة يقرأها أي مشاهد بجلسته: لا تنزيل فيديو ولا تجاوز حماية.
 * صفوف اللوحة نص خام: "m:ss" ثم النص، وأحيانًا تلتصق بتسمية وصول مثل "9 seconds".
 */

const TS_RE = /^((?:\d+:)+\d{2})(?!\d*:)/;
const LABEL_RE = /^\d+ (?:hours?|minutes?|seconds?)(?:, \d+ (?:hours?|minutes?|seconds?))*/;

export function tsToSeconds(ts) {
  const p = String(ts).split(':').map(Number);
  if (!p.length || p.some((x) => !Number.isFinite(x))) return NaN;
  return p.reduce((a, b) => a * 60 + b, 0);
}

/** raw: نص الصف كما هو (innerText). يعيد {start, text} أو null. */
export function parsePanelRow(raw) {
  const lines = String(raw || '').split('\n').map((x) => x.trim()).filter(Boolean);
  if (!lines.length) return null;
  let first = lines[0];
  let rest = lines.slice(1);
  let m = first.match(/^((?:\d+:)+\d{2})$/);
  let ts;
  if (m) ts = m[1];
  else {
    // ملتصق: "0:099 secondsنص" أو "1:05:141 hour, 5 minutes, 14 secondsنص"
    m = first.match(/^((?:\d+:)+\d{2})(\d+ (?:hours?|minutes?|seconds?)(?:, \d+ (?:hours?|minutes?|seconds?))*)(.*)$/s);
    if (!m) return null;
    ts = m[1];
    if (m[3]) rest = [m[3], ...rest];
  }
  // تسمية الوصول المنفصلة ("9 seconds") تُحذف
  if (rest.length && LABEL_RE.test(rest[0]) && rest[0].replace(LABEL_RE, '').trim() === '') rest = rest.slice(1);
  const text = rest.join(' ').replace(/\s+/g, ' ').trim();
  const start = tsToSeconds(ts);
  if (!Number.isFinite(start) || !text) return null;
  return { start, text };
}

/** يبني cues من صفوف خام. end = بداية الصف التالي (أو +5 ث للأخير). */
export function rowsToCues(rows) {
  const parsed = [];
  for (const r of rows || []) {
    const p = parsePanelRow(r);
    if (p) parsed.push(p);
  }
  return parsed.map((p, i) => {
    const nx = parsed[i + 1] ? parsed[i + 1].start : p.start + 5;
    return { start: p.start, end: Math.max(nx, p.start + 1), text: p.text };
  });
}
