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
  '&ndash;': '–',
  '&mdash;': '—',
  '&rsquo;': '’',
  '&lsquo;': '‘',
};

function decodeEntity(ent) {
  if (NAMED_ENTITIES[ent]) return NAMED_ENTITIES[ent];
  const num = ent.match(/^&#(x?[0-9a-fA-F]+);$/);
  if (num) {
    const raw = num[1].toLowerCase().startsWith('x') ? parseInt(num[1].slice(1), 16) : parseInt(num[1], 10);
    if (raw === 38) return '&';
    if (raw > 0 && raw < 0x110000) {
      try {
        return String.fromCodePoint(raw);
      } catch {
        return ent;
      }
    }
  }
  return ent;
}

/** فكّ كيانات HTML النصية والرقمية بأمان دون لمس DOM. */
export function decodeHtmlEntities(s) {
  return String(s || '').replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (e) => decodeEntity(e));
}

/** اسم ملف آمن خالٍ من محارف المسار والتحكم. */
export function safeFileName(s, fallback = 'lesson', maxLen = 80) {
  const n = String(s || '')
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
  return n || fallback;
}

function toSeconds(ts) {
  const m = String(ts).trim().replace(',', '.').match(TS_VALUE);
  if (!m) return NaN;
  const [, h, mm, ss, ms] = m;
  return Number(h || 0) * 3600 + Number(mm) * 60 + Number(ss) + Number(ms.padEnd(3, '0')) / 1000;
}

export function fromSeconds(s, sep) {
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

/** تنظيف نص المؤقت: إزالة الوسوم وطوابع الزمن المضمّنة وفكّ الكيانات. */
export function cleanCueText(text) {
  return String(text || '')
    .replace(/<\/?[^>]+>/g, '')
    .replace(/<\d{2}:\d{2}:\d{2}\.\d{3}>/g, '')
    .replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (e) => decodeEntity(e))
    .replace(/[\u202A-\u202E\u2066-\u2069\u200B\uFEFF]/g, '') // علامات اتجاه/عرض صفري غير مرئية تلوّث البحث والنسخ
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

/** تجاهل أسطر VTT الخاصة بمعاينة الصور المصغرة (مثل thumbnails.jpg#xywh=...). */
function isSpriteCueText(t) {
  return /(?:^|\s)[^\s]+\.(?:jpe?g|png|webp|avif)#xywh=\d+,\d+,\d+,\d+/i.test(t) ||
    /^(?:https?:\/\/|\/)?[^\s]+\.(?:jpe?g|png|webp|avif)(?:#xywh=[\d.,]+)?$/i.test(t);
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
    if (t && !isSpriteCueText(t)) cues.push({ start, end, text: t });
  }
  return dedupeRolling(cues);
}


/**
 * ترجمات YouTube التلقائية "المتدحرجة": كل مؤقت يكرر آخر كلمات المؤقت السابق ثم يضيف جديدًا.
 * نحذف الجزء المكرر من بداية المؤقت التالي (عند تتابعهما زمنيًا فقط)، ونسقط ما لا جديد فيه.
 * الحد: تطابق ثلاث كلمات فأكثر، أو كل كلمات المؤقت السابق (حتى لا نحذف تكرارًا حقيقيًا في الكلام).
 */
export function dedupeRolling(cues) {
  const out = [];
  let tail = []; // آخر كلمات ما أُخرج فعلًا
  for (const c of cues) {
    const words = String(c.text || '').split(/\s+/).filter(Boolean);
    const prev = out[out.length - 1];
    let drop = 0;
    if (prev && c.start <= prev.end + 0.25 && words.length) {
      const max = Math.min(tail.length, words.length);
      for (let k = max; k >= 1; k--) {
        let same = true;
        for (let j = 0; j < k; j++) if (tail[tail.length - k + j] !== words[j]) { same = false; break; }
        if (same && (k >= 3 || k === prev.text.split(/\s+/).filter(Boolean).length)) { drop = k; break; }
      }
    }
    const rest = words.slice(drop);
    if (!rest.length) { if (prev) prev.end = Math.max(prev.end, c.end); continue; }
    const text = drop ? rest.join(' ') : c.text;
    out.push({ ...c, text });
    tail = tail.concat(rest).slice(-12);
  }
  return out;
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
    if (t && !isSpriteCueText(t)) cues.push({ start, end, text: t });
  }
  return dedupeRolling(cues);
}

/** تحليل أي ملف ترجمة نصي حسب امتداده/محتواه. */
export function parseSubtitle(text, hint = '') {
  const t = String(text || '');
  if (/^\uFEFF?WEBVTT/i.test(t) || /\.vtt(\?|$)/i.test(hint)) return parseVtt(t);
  if (/<tt[\s>]/i.test(t) || /\.(ttml|xml|dfxp)(\?|$)/i.test(hint)) return parseTtml(t);
  const trimmed = t.replace(/^\uFEFF/, '').trimStart();
  if (/\.json3?(?:\?|$)/i.test(hint) || trimmed.startsWith('{') || trimmed.startsWith('[')) {
    const jCues = parseJsonSubtitles(t);
    if (jCues.length || /\.json3?(?:\?|$)/i.test(hint)) return jCues;
  }
  return parseSrt(t);
}

function parseJsonTimestamp(val, isMs) {
  if (typeof val === 'number') return Number.isFinite(val) ? (isMs ? val / 1000 : val) : NaN;
  if (typeof val === 'string') {
    const n = Number(val.trim());
    if (Number.isFinite(n) && val.trim() !== '') return isMs ? n / 1000 : n;
    const s = toSeconds(val);
    if (Number.isFinite(s)) return s;
    return ttmlTime(val);
  }
  return NaN;
}

function extractJsonCueList(data) {
  if (Array.isArray(data)) return data;
  if (!data || typeof data !== 'object') return [];
  if (Array.isArray(data.events)) return data.events;
  for (const key of ['cues', 'captions', 'subtitles', 'transcript', 'segments']) {
    if (Array.isArray(data[key])) return data[key];
  }
  return [];
}

function parseJson3Cue(it, nextItem) {
  const startMs = Number(it.tStartMs);
  if (!Number.isFinite(startMs)) return null;
  const start = Math.max(0, startMs / 1000);
  const durMs = Number(it.dDurationMs);
  const nextMs = nextItem && Number.isFinite(Number(nextItem.tStartMs)) ? Number(nextItem.tStartMs) : NaN;
  const end = Number.isFinite(durMs) && durMs > 0
    ? start + durMs / 1000
    : (Number.isFinite(nextMs) && nextMs > startMs ? Math.min(nextMs / 1000, start + 5) : start + 3);
  const raw = it.segs.map((s) => (s && typeof s.utf8 === 'string' ? s.utf8 : '')).join('');
  const text = cleanCueText(raw);
  return text ? { start, end, text } : null;
}

function parseGenericJsonCue(it) {
  const startKey = ['start', 'startTime', 'begin', 'from', 'offset', 'tStartMs', 'startMs'].find((k) => it[k] != null);
  if (!startKey) return null;
  const start = parseJsonTimestamp(it[startKey], startKey.endsWith('Ms'));
  if (!Number.isFinite(start) || start < 0) return null;

  const endKey = ['end', 'endTime', 'to', 'endMs'].find((k) => it[k] != null);
  const durKey = ['dur', 'duration', 'dDurationMs', 'durationMs'].find((k) => it[k] != null);
  let end = endKey ? parseJsonTimestamp(it[endKey], endKey.endsWith('Ms')) : NaN;
  if (!Number.isFinite(end) && durKey) {
    const dur = parseJsonTimestamp(it[durKey], durKey.endsWith('Ms'));
    if (Number.isFinite(dur) && dur >= 0) end = start + dur;
  }
  if (!Number.isFinite(end)) end = start + 3;
  if (end < start) return null;

  const rawText = ['text', 'content', 'caption', 'line', 'utf8'].map((k) => it[k]).find((v) => typeof v === 'string');
  const text = cleanCueText(rawText);
  return text ? { start, end, text } : null;
}

/**
 * تحليل ترجمات JSON (YouTube json3 أو مصفوفات/كائنات {start, end, text}).
 * يعيد [] عند JSON غير صالح أو بلا مقاطع زمنية معروفة.
 */
export function parseJsonSubtitles(text) {
  let data;
  try {
    data = JSON.parse(String(text || '').replace(/^\uFEFF/, ''));
  } catch {
    return [];
  }
  const items = extractJsonCueList(data);
  if (!items.length) return [];

  const cues = [];
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    if (!it || typeof it !== 'object') continue;
    const cue = Array.isArray(it.segs) ? parseJson3Cue(it, items[i + 1]) : parseGenericJsonCue(it);
    if (cue) cues.push(cue);
  }
  return dedupeRolling(cues);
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

/** وقت للعنوان: mm:ss أو h:mm:ss عند تجاوز الساعة. */
export function stampLabel(sec) {
  const t = Math.max(0, Math.floor(sec));
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const s = t % 60;
  const p = (n) => String(n).padStart(2, '0');
  return h ? `${h}:${p(m)}:${p(s)}` : `${p(m)}:${p(s)}`;
}

/**
 * Markdown جاهز للصقه في محادثة AI أو Obsidian: عنوان + سطر مصدر/مدة + أقسام كل دقيقتين
 * بعناوين [mm:ss]، مع إسقاط الأسطر المتكررة المتتالية (شائع في ترجمات Auto).
 * options.level: مستوى عنوان الدرس (1 افتراضيًا)، options.source: رابط الدرس.
 */
export function cuesToMarkdown(cues, title = 'Transcript', options = {}) {
  const lvl = options.level || 1;
  const safeTitle = String(title || 'Transcript').replace(/[\r\n]+/g, ' ').trim() || 'Transcript';
  const out = ['#'.repeat(lvl) + ' ' + safeTitle];
  const last = cues.length ? cues[cues.length - 1].end : 0;
  const meta = [];
  if (options.source) meta.push('المصدر: ' + options.source);
  if (cues.length) meta.push('المدة: ' + stampLabel(last));
  if (meta.length) out.push('', '> ' + meta.join(' | '));
  let bucket = -1;
  let prev = '';
  for (const c of cues) {
    const b = Math.floor(c.start / 120);
    if (b !== bucket) {
      bucket = b;
      out.push('', '#'.repeat(lvl + 1) + ' [' + stampLabel(b * 120) + ']', '');
    }
    const line = c.text.replace(/\s*\n+\s*/g, ' ').trim();
    if (line && line !== prev) out.push(line);
    prev = line;
  }
  return out.join('\n') + '\n';
}

/** تعليمات جاهزة تُضاف أعلى النص عند النسخ للـ AI. */
export const AI_PROMPTS = {
  summary:
    'فيما يلي تفريغ محاضرة (بعناوين زمنية). لخّصها في نقاط مرتبة، واستخرج المفاهيم والتعريفات المهمة، ثم اكتب 10 أسئلة مراجعة مع إجاباتها.\n\n',
  translate:
    'ترجم التفريغ التالي إلى العربية الفصحى المبسطة مع الحفاظ على العناوين الزمنية والمصطلحات العلمية بالإنجليزية بين قوسين.\n\n',
  chapters:
    'قسّم التفريغ التالي إلى فصول بعناوين واضحة (مع وقت بداية كل فصل) واكتب سطرًا يلخص كل فصل.\n\n',
};

/**
 * تنظيف ذكي لنص الترجمة: يحذف وسوم الصوت [موسيقى]/(تصفيق)/♪ وعلامات المتحدث >> ،
 * ويدمج المؤقتات المتداخلة في ترجمات Auto (كل مؤقت يبدأ بنهاية سابقه) ويزيل التكرار.
 */
export function cleanCues(cues) {
  const out = [];
  for (const c of cues) {
    let t = String(c.text || '')
      .replace(/\[[^\]]{0,40}\]|\([^)]{0,40}\)|[♪♫]+/g, (m) => (/^[\[(]\s*(?:موسيقى|تصفيق|ضحك|music|applause|laughter|silence|inaudible)/i.test(m) || /[♪♫]/.test(m) ? '' : m))
      .replace(/^\s*>>+\s*/gm, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (!t) continue;
    const prev = out[out.length - 1];
    if (prev) {
      if (prev.text === t) { prev.end = Math.max(prev.end, c.end); continue; }
      if (t.startsWith(prev.text)) { prev.text = t; prev.end = Math.max(prev.end, c.end); continue; }
      if (prev.text.endsWith(t)) { prev.end = Math.max(prev.end, c.end); continue; }
    }
    out.push({ start: c.start, end: c.end, text: t });
  }
  return out;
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

/** نص مع طوابع زمنية [mm:ss] في بداية كل سطر. */
export function cuesToTxtTimed(cues) {
  return cues
    .map((c) => {
      const t = c.text.split('\n').map((x) => x.trim()).filter(Boolean).join(' ');
      return t ? '[' + stampLabel(c.start) + '] ' + t : '';
    })
    .filter(Boolean)
    .join('\n') + '\n';
}

/** JSON: مصفوفة {start,end,text} بالثواني. */
export function cuesToJson(cues) {
  return JSON.stringify(cues.map((c) => ({ start: Math.round(c.start * 1000) / 1000, end: Math.round(c.end * 1000) / 1000, text: c.text })), null, 2) + '\n';
}

/** CSV (RFC 4180) مع BOM كي يفتح Excel العربية صحيحة. */
export function cuesToCsv(cues) {
  const q = (s) => '"' + String(s).replace(/"/g, '""') + '"';
  return '\uFEFF' + 'start,end,text\r\n' + cues.map((c) => [c.start.toFixed(3), c.end.toFixed(3), q(c.text.replace(/\n/g, ' '))].join(',')).join('\r\n') + '\r\n';
}

/** زمن ASS: h:mm:ss.cc */
function assTime(sec) {
  const t = Math.max(0, Number(sec) || 0);
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const s = Math.floor(t % 60);
  const cs = Math.min(99, Math.round((t - Math.floor(t)) * 100));
  return h + ':' + String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0') + '.' + String(cs).padStart(2, '0');
}

/** ASS (SubStation Alpha v4+): ملف ترجمة يستخدمه VLC و mpv وبرامج المونتاج. */
export function cuesToAss(cues, title = '') {
  const head = [
    '[Script Info]',
    'Title: ' + String(title || 'Subtitles').replace(/[\r\n]+/g, ' '),
    'ScriptType: v4.00+',
    'WrapStyle: 0',
    'ScaledBorderAndShadow: yes',
    'PlayResX: 1920',
    'PlayResY: 1080',
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    'Style: Default,Arial,48,&H00FFFFFF,&H000000FF,&H00000000,&H64000000,0,0,0,0,100,100,0,0,1,3,1,2,60,60,40,1',
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
  ];
  for (const c of cues) {
    // أسطر متعددة داخل المقطع تُفصل بـ \N، والأقواس المعقوفة تُعطَّل لأنها أوامر تنسيق في ASS.
    const text = String(c.text || '')
      .replace(/[\r\n]+/g, '\\N')
      .replace(/\{/g, '(')
      .replace(/\}/g, ')')
      .trim();
    if (!text) continue;
    head.push('Dialogue: 0,' + assTime(c.start) + ',' + assTime(c.end) + ',Default,,0,0,0,,' + text);
  }
  return head.join('\n') + '\n';
}

/**
 * دمج مسارين في مسار واحد ثنائي اللغة: نبني حدود الأزمنة من المسارين،
 * ثم كل فترة تأخذ سطر المسار الأول ثم سطر المسار الثاني.
 */
export function mergeBilingual(cuesA, cuesB) {
  const prep = (list) => (Array.isArray(list) ? list : [])
    .filter((c) => c && Number.isFinite(Number(c.start)) && Number.isFinite(Number(c.end)) && Number(c.end) > Number(c.start))
    .map((c) => ({ start: Number(c.start), end: Number(c.end), text: String(c.text || '').trim() }))
    .filter((c) => c.text);
  const a = prep(cuesA), b = prep(cuesB);
  if (!a.length) return b;
  if (!b.length) return a;
  const bounds = new Set();
  for (const c of a.concat(b)) { bounds.add(Math.round(c.start * 1000)); bounds.add(Math.round(c.end * 1000)); }
  const xs = Array.from(bounds).sort((p, q) => p - q).map((v) => v / 1000);
  const pick = (list, s, e) => list.filter((c) => c.start < e - 0.001 && c.end > s + 0.001).map((c) => c.text);
  const out = [];
  for (let i = 0; i < xs.length - 1; i++) {
    const s = xs[i], e = xs[i + 1];
    if (e - s < 0.05) continue;
    const ta = pick(a, s, e), tb = pick(b, s, e);
    if (!ta.length && !tb.length) continue;
    const text = [ta.join(' ').trim(), tb.join(' ').trim()].filter(Boolean).join('\n');
    const prev = out[out.length - 1];
    if (prev && Math.abs(prev.end - s) < 0.001 && prev.text === text) { prev.end = e; continue; }
    out.push({ start: s, end: e, text });
  }
  return out;
}

/** امتداد الملف لكل صيغة تصدير. */
export function extForFormat(format) { return format === 'txtt' ? 'txt' : (['srt', 'vtt', 'txt', 'md', 'json', 'csv', 'ass'].includes(format) ? format : 'srt'); }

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

/** يقسّم النص إلى أجزاء لا تتجاوز maxChars عند حدود الأسطر. maxChars<=0 يعني جزءًا واحدًا. */
export function chunkText(text, maxChars) {
  const s = String(text || '');
  if (!maxChars || maxChars <= 0 || s.length <= maxChars) return [s];
  const parts = [];
  let cur = '';
  for (let line of s.split('\n')) {
    while (line.length > maxChars) {
      if (cur) { parts.push(cur); cur = ''; }
      let cut = line.lastIndexOf(' ', maxChars);
      if (cut < maxChars * 0.5) cut = maxChars;
      parts.push(line.slice(0, cut));
      line = line.slice(cut).trimStart();
    }
    if (cur.length + line.length + 1 > maxChars) { parts.push(cur); cur = line; }
    else cur = cur ? cur + '\n' + line : line;
  }
  if (cur) parts.push(cur);
  return parts;
}
