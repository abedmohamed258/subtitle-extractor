/**
 * core/format.js — تحليل وبناء ملفات الترجمات (VTT/SRT/TXT).
 * نقية تمامًا: قابلة للاختبار في Node.
 */

const TS_LINE = /^((?:\d{1,3}:)?\d{1,2}:\d{2}[.,]\d{1,3})\s*-->\s*((?:\d{1,3}:)?\d{1,2}:\d{2}[.,]\d{1,3})(.*)$/;
const TS_VALUE = /^(?:(\d{1,3}):)?(\d{1,2}):(\d{2})[.,](\d{1,3})$/;

const NAMED_ENTITIES = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&apos;': "'",
  '&#39;': "'",
  '&nbsp;': ' ',
};

function toSeconds(ts) {
  const m = String(ts).trim().replace(',', '.').match(TS_VALUE);
  if (!m) return NaN;
  const [, h, mm, ss, ms] = m;
  return Number(h || 0) * 3600 + Number(mm) * 60 + Number(ss) + Number(ms.padEnd(3, '0')) / 1000;
}

function fromSeconds(s, sep) {
  if (!isFinite(s) || s < 0) s = 0;
  // حساب المللي كعدد صحيح أولًا يمنع حالة 1000ms بعد التقريب
  const totalMs = Math.round(s * 1000);
  const h = Math.floor(totalMs / 3600000);
  const m = Math.floor((totalMs % 3600000) / 60000);
  const sec = Math.floor((totalMs % 60000) / 1000);
  const ms = totalMs % 1000;
  const pad = (n, w) => String(n).padStart(w, '0');
  return `${pad(h, 2)}:${pad(m, 2)}:${pad(sec, 2)}${sep}${pad(ms, 3)}`;
}

function decodeEntity(ent) {
  if (NAMED_ENTITIES[ent]) return NAMED_ENTITIES[ent];
  const num = ent.match(/^&#(x?[0-9a-fA-F]+);$/);
  if (num) {
    const code = num[1].startsWith('x') ? parseInt(num[1].slice(1), 16) : parseInt(num[1], 10);
    if (code > 0 && code < 0x110000) {
      try {
        return String.fromCodePoint(code);
      } catch {
        return ent;
      }
    }
  }
  return ent;
}

/** تنظيف نص المؤقت: إزالة الوسوم وطوابع الزمن المضمّنة وفكّ الكيانات. */
export function cleanCueText(text) {
  return String(text || '')
    .replace(/<\/?[^>]+>/g, '')
    .replace(/<\d{2}:\d{2}:\d{2}\.\d{3}>/g, '')
    .replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (e) => decodeEntity(e))
    .replace(/[ \t]+/g, ' ')
    .replace(/\s*\n\s*/g, '\n')
    .trim();
}

function parseBlocks(text) {
  return String(text || '')
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')
    .split(/\n{2,}/)
    .map((b) => b.split('\n').filter((l) => l.trim() !== ''))
    .filter((lines) => lines.length > 0);
}

/** تحليل WebVTT — يدوس NOTE/STYLE/REGION ومعرّفات المؤقتات وX-TIMESTAMP-MAP في الترويسة. */
export function parseVtt(text) {
  const cues = [];
  for (const lines of parseBlocks(text)) {
    let i = 0;
    if (/^WEBVTT/i.test(lines[0])) i = 1;
    if (i >= lines.length) continue;
    if (/^(NOTE|STYLE|REGION|TYPE)\b/i.test(lines[i])) continue;
    // قد يسبق الطابع الزمني سطر معرّف (بلا "-->")
    if (!TS_LINE.test(lines[i]) && i + 1 < lines.length && TS_LINE.test(lines[i + 1])) i += 1;
    const m = lines[i].match(TS_LINE);
    if (!m) continue;
    const start = toSeconds(m[1]);
    const end = toSeconds(m[2]);
    if (!isFinite(start) || !isFinite(end) || end < start) continue;
    const t = cleanCueText(lines.slice(i + 1).join('\n'));
    if (t) cues.push({ start, end, text: t });
  }
  return cues;
}

/** تحليل SRT — متسامح مع الأسطر الفارغة والأرقام المكررة. */
export function parseSrt(text) {
  const cues = [];
  for (const lines of parseBlocks(text)) {
    let i = 0;
    if (!TS_LINE.test(lines[i]) && i + 1 < lines.length && TS_LINE.test(lines[i + 1])) i += 1;
    const m = lines[i]?.match(TS_LINE);
    if (!m) continue;
    const start = toSeconds(m[1]);
    const end = toSeconds(m[2]);
    if (!isFinite(start) || !isFinite(end) || end < start) continue;
    const t = cleanCueText(lines.slice(i + 1).join('\n'));
    if (t) cues.push({ start, end, text: t });
  }
  return cues;
}

/** تحليل أي ملف ترجمة نصي حسب امتداده/محتواه. */
export function parseSubtitle(text, hint = '') {
  const t = String(text || '');
  if (/^\uFEFF?WEBVTT/i.test(t) || /\.vtt(\?|$)/i.test(hint)) return parseVtt(t);
  if (/<tt[\s>]/i.test(t) || /\.(ttml|xml|dfxp)(\?|$)/i.test(hint)) return parseTtml(t);
  return parseSrt(t);
}

function ttmlTime(v) {
  const s = String(v || '').trim();
  let m = s.match(/^(\d+):(\d{2}):(\d{2})(?:[.,](\d+))?$/);
  if (m) return +m[1] * 3600 + +m[2] * 60 + +m[3] + (m[4] ? +('0.' + m[4]) : 0);
  m = s.match(/^([\d.]+)(ms|s|m|h)$/);
  if (m) return +m[1] * { ms: 0.001, s: 1, m: 60, h: 3600 }[m[2]];
  return NaN;
}

/** محلل TTML/DFXP بسيط: عناصر <p begin end> مع <br/>. */
export function parseTtml(text) {
  const cues = [];
  const re = /<p\b([^>]*)>([\s\S]*?)<\/p>/gi;
  let m;
  while ((m = re.exec(String(text || '')))) {
    const b = /begin="([^"]+)"/.exec(m[1]);
    const e = /end="([^"]+)"/.exec(m[1]);
    const d = /dur="([^"]+)"/.exec(m[1]);
    if (!b) continue;
    const start = ttmlTime(b[1]);
    const end = e ? ttmlTime(e[1]) : start + (d ? ttmlTime(d[1]) : 0);
    if (!isFinite(start) || !isFinite(end)) continue;
    const body = m[2].replace(/<br\s*\/?>/gi, '\n');
    const txt = cleanCueText(body);
    if (txt) cues.push({ start, end, text: txt });
  }
  return cues;
}

/** Markdown لـ Obsidian / للصق في محادثة AI: عنوان + أقسام زمنية كل دقيقتين. */
export function cuesToMarkdown(cues, title = 'Transcript') {
  const out = ['# ' + title, ''];
  let bucket = -1;
  for (const c of cues) {
    const b = Math.floor(c.start / 120);
    if (b !== bucket) {
      bucket = b;
      const mm = String(Math.floor((b * 120) / 60)).padStart(2, '0');
      out.push('', '## ' + mm + ':00', '');
    }
    out.push(c.text.replace(/\n+/g, ' '));
  }
  return out.join('\n') + '\n';
}

export function cuesToSrt(cues) {
  return (
    cues
      .map((c, i) => `${i + 1}\n${fromSeconds(c.start, ',')} --> ${fromSeconds(c.end, ',')}\n${c.text}`)
      .join('\n\n') + '\n'
  );
}

export function cuesToVtt(cues) {
  return (
    'WEBVTT\n\n' +
    cues.map((c) => `${fromSeconds(c.start, '.')} --> ${fromSeconds(c.end, '.')}\n${c.text}`).join('\n\n') +
    '\n'
  );
}

/** نص خام: إسقاط الأسطر المكررة المتتالية (شائع في ترجمات Auto). */
export function cuesToTxt(cues) {
  const out = [];
  for (const c of cues) {
    for (const line of c.text.split('\n')) {
      const t = line.trim();
      if (t && out[out.length - 1] !== t) out.push(t);
    }
  }
  return out.join('\n') + '\n';
}

/** دمج مجموعات مؤقتات: فرز زمني + إزالة التطابق التام. */
export function mergeCues(arraysOrCues) {
  const flat = Array.isArray(arraysOrCues[0]) ? arraysOrCues.flat() : arraysOrCues.slice();
  const seen = new Set();
  const out = [];
  for (const c of flat) {
    if (!c || !isFinite(c.start) || !isFinite(c.end)) continue;
    const key = `${c.start.toFixed(3)}|${c.end.toFixed(3)}|${c.text}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(c);
  }
  out.sort((a, b) => a.start - b.start || a.end - b.end);
  return out;
}

/**
 * قراءة X-TIMESTAMP-MAP من ترويسة مقطع VTT ضمن HLS.
 * الصيغة: LOCAL:00:00:00.000,MPEGTS:900000 (قد يتبادل الترتيب).
 * تُرجع الإزاحة بالثواني التي تُضاف على أزمنة المقطع المحلية.
 */
export function parseTimestampMap(raw) {
  if (!raw) return null;
  const local = raw.match(/LOCAL:((?:\d{1,3}:)?\d{2}:\d{2}[.,]\d{3})/i);
  const mpegts = raw.match(/MPEGTS:(\d+)/i);
  if (!local || !mpegts) return null;
  const localSec = toSeconds(local[1]);
  if (!isFinite(localSec)) return null;
  return Number(mpegts[1]) / 90000 - localSec;
}

export function applyTimestampMap(cues, offsetSec) {
  if (!isFinite(offsetSec) || offsetSec === 0 || !Array.isArray(cues)) return cues;
  return cues.map((c) => ({ ...c, start: Math.max(0, c.start + offsetSec), end: Math.max(0, c.end + offsetSec) }));
}

/** تنسيق مدة للعرض في الواجهة. */
export function formatDuration(sec) {
  if (!isFinite(sec) || sec < 0) sec = 0;
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = Math.floor(sec % 60);
  const pad = (n) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}
