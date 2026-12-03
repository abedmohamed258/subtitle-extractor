/**
 * core/learndash.js — محول LearnDash/WordPress لمحمد عاطف (نقية، تُختبر في Node).
 *
 * مبنية على تحقق ميداني حقيقي بتاريخ 2026-11-29 (راجع docs/MRMATEF_LIVEDROP.md):
 *  - GET /wp-json/ldlms/v1/sfwd-courses?per_page=100          → عام بلا دخول (47 دورة عند الفحص).
 *  - GET /wp-json/ldlms/v1/sfwd-lessons?course=<id>&orderby=menu_order → يتطلب جلسة دخول (401 للزوار).
 *  - GET /wp-json/wp/v2/search?subtype=sfwd-lessons&per_page=100 → عام: عناوين الدروس ومعرفاتها.
 *  - صفحات الدروس نفسها محمية بجلسة — أي سحب يتم فقط بصلاحيات حساب المستخدم، بلا أي تجاوز.
 *
 * ملاحظة النقاء: كل الدوال تستقبل fetchJson/fetchText محقونة، فلا تعتمد على chrome.*
 * ولا على DOMParser (بيئة service worker بلا DOM) — التحليل بالتعبيرات النمطية المقيدة.
 */

/* ============ تطبيع النص العربي ============ */

const ARABIC_DIGITS = '٠١٢٣٤٥٦٧٨٩';
const PERSIAN_DIGITS = '۰۱۲۳۴۵۶۷۸۹';

/** تطبيع عام: أرقام عربية/فارسية → لاتينية، حذف التشكيل، توحيد الهمزات والفراغات. */
export function normalizeAr(s) {
  return String(s || '')
    .replace(/[٠-٩]/g, (d) => String(ARABIC_DIGITS.indexOf(d)))
    .replace(/[۰-۹]/g, (d) => String(PERSIAN_DIGITS.indexOf(d)))
    .replace(/[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ـ/g, '')
    .replace(/[\u200c\u200d\u200e\u200f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** تطبيع رخو للفرز والمطابقة: يوحّد ث/ت أيضًا (محاكاة النطق المصري: تالتة = ثالثة). */
function looseAr(s) {
  return normalizeAr(s)
    .replace(/ة/g, 'ه')
    .replace(/[ثذظ]/g, (c) => ({ ث: 'ت', ذ: 'د', ظ: 'ز' })[c]);
}

/** تقسيم إلى رموز كلمات (كلمات عربية/لاتينية وأرقام) بعد التطبيع. */
function tokens(s) {
  return looseAr(s)
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
}

/* ============ ترميز الصفوف ============ */

/** أرقام الترتيب الشائعة في العناوين → رمز صف موحد. */
const ORDINAL_TOKENS = new Map(
  [
    // الصف الثالث / تالتة / الثالثة / 3
    ['3', 'g3'], ['الثالث', 'g3'], ['الثالثه', 'g3'], ['التالت', 'g3'], ['التالته', 'g3'],
    ['ثالثه', 'g3'], ['تالته', 'g3'], ['تالت', 'g3'],
    // الثاني
    ['2', 'g2'], ['الثاني', 'g2'], ['الثانيه', 'g2'], ['التاني', 'g2'], ['تاني', 'g2'], ['تانيه', 'g2'], ['ثانيه', 'g2'],
    // الأول
    ['1', 'g1'], ['الاول', 'g1'], ['الاولي', 'g1'], ['اولي', 'g1'], ['واحد', 'g1'],
    // المرحلة
    ['ثانوي', 'sec'], ['ثانويه', 'sec'], ['ثانويه', 'sec'],
    ['اعدادي', 'prep'], ['الاعدادي', 'prep'], ['ع', 'prep'], ['ا', 'prep'],
    // بكالوريا
    ['بكالوريا', 'bac'], ['البكالوريا', 'bac'],
  ].map(([k, v]) => [normalizeMapKey(k), v])
);

function normalizeMapKey(k) {
  // مفاتيح الخريطة نفسها تُطبع بنفس منطق tokens
  return looseAr(k).replace(/\s+/g, ' ');
}

/** رمز الرمز الواحد: يجرّب المفتاح كما هو ثم بعد تجريد «ال» التعريف. */
function tokenCode(t) {
  return ORDINAL_TOKENS.get(t) || ORDINAL_TOKENS.get(t.replace(/^ال(?=\p{L}{2})/u, '')) || null;
}

const GRADE_CODE = {
  g3_sec: 'sec3',
  g2_sec: 'sec2',
  g1_sec: 'sec1',
  g3_prep: 'prep3',
  g2_prep: 'prep2',
  g1_prep: 'prep1',
  g3_bac: 'bac3',
};

/** استنتاج الصف من عنوان دورة. يعيد 'sec3' مثلًا أو null. */
export function gradeOfTitle(title) {
  const toks = tokens(title);
  const codes = toks.map((t) => tokenCode(t));
  const has = (c) => codes.includes(c);
  // ترتيب الفحص يهم: "بكالوريا" قبل "اعدادي" قبل "ثانوي"
  if (has('g3') && has('bac')) return GRADE_CODE.g3_bac;
  if (has('g2') && has('bac')) return 'bac2';
  if (has('g1') && has('bac')) return 'bac1';
  if (has('g3') && has('sec')) return GRADE_CODE.g3_sec;
  if (has('g2') && has('sec')) return GRADE_CODE.g2_sec;
  if (has('g1') && has('sec')) return GRADE_CODE.g1_sec;
  if (has('g3') && has('prep')) return GRADE_CODE.g3_prep;
  if (has('g2') && has('prep')) return GRADE_CODE.g2_prep;
  if (has('g1') && has('prep')) return GRADE_CODE.g1_prep;
  return null;
}

/** أسماء عرض الصفوف للواجهة. */
export const GRADE_LABEL = {
  sec3: 'تالتة ثانوي',
  sec2: 'تانية ثانوي',
  sec1: 'أولى ثانوي',
  prep3: 'تالتة إعدادي',
  prep2: 'تانية إعدادي',
  prep1: 'أولى إعدادي',
  bac3: 'بكالوريا 3',
  bac2: 'بكالوريا 2',
  bac1: 'بكالوريا 1',
};

/* ============ نقاط النهاية ============ */

export function coursesUrl(origin, page = 1) {
  return `${origin}/wp-json/ldlms/v1/sfwd-courses?per_page=100&orderby=title&order=asc&page=${page}`;
}

export function lessonsUrl(origin, courseId, page = 1) {
  return `${origin}/wp-json/ldlms/v1/sfwd-lessons?course=${courseId}&per_page=100&orderby=menu_order&order=asc&page=${page}`;
}

export function lessonsSearchUrl(origin, query, page = 1) {
  return `${origin}/wp-json/wp/v2/search?per_page=100&subtype=sfwd-lessons&search=${encodeURIComponent(query)}&_embed=0&page=${page}`;
}

/** تطبيع استجابة sfwd-courses إلى قائمة {id,title,url}. */
export function normalizeCourses(items) {
  if (!Array.isArray(items)) return [];
  return items
    .filter((c) => c && typeof c.id === 'number' && c.title && typeof c.title.rendered === 'string')
    .map((c) => ({
      id: c.id,
      title: decodeEntities(c.title.rendered),
      url: typeof c.link === 'string' ? c.link : '',
      grade: gradeOfTitle(decodeEntities(c.title.rendered)),
      modified: c.modified || '',
    }));
}

/** تطبيع استجابة sfwd-lessons إلى قائمة مرتبة {id,title,url,menuOrder}. */
export function normalizeLessons(items) {
  if (!Array.isArray(items)) return [];
  return items
    .filter((l) => l && typeof l.id === 'number' && l.title && typeof l.title.rendered === 'string')
    .map((l) => ({
      id: l.id,
      title: decodeEntities(l.title.rendered),
      url: typeof l.link === 'string' ? l.link : '',
      menuOrder: typeof l.menu_order === 'number' ? l.menu_order : 0,
    }))
    .sort((a, b) => a.menuOrder - b.menuOrder || a.id - b.id);
}

/** تطبيع نتائج wp/v2/search إلى دروس محتملة. */
export function normalizeSearchResults(items) {
  if (!Array.isArray(items)) return [];
  return items
    .filter((r) => r && r.id && typeof r.url === 'string' && r.subtype === 'sfwd-lessons')
    .map((r) => ({ id: r.id, title: decodeEntities(r.title || ''), url: r.url, menuOrder: 0 }));
}

function decodeEntities(s) {
  return String(s || '')
    .replace(/&#[0-9]+;/g, (m) => {
      try {
        return String.fromCodePoint(Number(m.slice(2, -1)));
      } catch {
        return m;
      }
    })
    .replace(/&#x[0-9a-f]+;/gi, (m) => {
      try {
        return String.fromCodePoint(parseInt(m.slice(3, -1), 16));
      } catch {
        return m;
      }
    })
    .replace(/&amp;/g, '&')
    .replace(/&#038;|&#8211;|&ndash;/g, '–')
    .replace(/&#8217;|&rsquo;/g, '’')
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
}

/* ============ جلب الكتالوج والدروس (بحقن fetchJson) ============ */

/**
 * جلب كل دورات LearnDash من الأصل. يتبع الصفحات حتى 3 صفحات (سقف أمان).
 * fetchJson(url) يجب أن يعيد {status, headers:{get(name)}, json}.
 */
export async function listCourses(origin, fetchJson) {
  const all = [];
  for (let page = 1; page <= 3; page++) {
    const res = await fetchJson(coursesUrl(origin, page));
    if (res.status === 401 || res.status === 403) {
      const err = new Error('كتالوج الدورات يتطلب تسجيل دخول على المنصة');
      err.status = res.status;
      throw err;
    }
    if (res.status >= 500) throw new Error('المنصة تعطي ' + res.status + ' — أعد المحاولة لاحقًا');
    const items = await res.json();
    if (!Array.isArray(items) || !items.length) break;
    all.push(...normalizeCourses(items));
    const totalPages = Number(res.headers.get('x-wp-totalpages') || 1);
    if (page >= totalPages || page >= 3) break;
  }
  return all;
}

/**
 * جلب دروس دورة عبر REST (يتطلب جلسة دخول — تعمل بصلاحيات المستخدم فقط).
 * عند 401 نرجّع { lessons: [], authRequired: true, hint } بدل الرمي كي نجرّب مسار البحث العام.
 */
export async function listLessons(origin, courseId, fetchJson) {
  try {
    const res = await fetchJson(lessonsUrl(origin, courseId));
    if (res.status === 401 || res.status === 403) {
      return { lessons: [], authRequired: true };
    }
    if (res.status >= 500) throw new Error('HTTP ' + res.status);
    const items = await res.json();
    if (!Array.isArray(items)) return { lessons: [] };
    return { lessons: normalizeLessons(items) };
  } catch (e) {
    return { lessons: [], error: String(e && e.message || e) };
  }
}

/**
 * مسار احتياطي عام: بحث wp/v2 عن دروس مرتبطة بعنوان الدورة.
 * يعمل بدون جلسة (عناوين الدروس عامة) — صفحات الدروس نفسها تبقى محمية.
 * الاستعلام: كلمات الصف/الرقم فقط (نمط بحث WordPress عبارة كاملة)، ثم تقارب الرموز.
 */
export async function listLessonsViaSearch(origin, courseTitle, fetchJson) {
  // رموز أصلية (بلا تطبيع رخو) للاستعلام المرسل للسيرفر، مع مقارنة رخوة للكشف
  const rawToks = normalizeAr(courseTitle)
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
  const meaningful = rawToks.filter((t) => tokenCode(looseAr(t)));
  const queries = [];
  if (meaningful.length) queries.push(meaningful.join(' '));
  if (meaningful.length > 1) queries.push(meaningful[0]);

  let raw = [];
  for (const q of queries) {
    raw = [];
    for (let page = 1; page <= 4; page++) {
      const res = await fetchJson(lessonsSearchUrl(origin, q, page));
      if (res.status !== 200) break;
      const items = await res.json();
      if (!Array.isArray(items) || !items.length) break;
      raw.push(...normalizeSearchResults(items));
      const totalPages = Number(res.headers.get('x-wp-totalpages') || 1);
      if (page >= totalPages) break;
    }
    if (raw.length) break; // أول استعلام يعيد نتائج يكفي
  }

  // إزالة التكرار ثم تقارب الرموز مع عنوان الدورة (أفضل ما يمكن بلا ربط مباشر)
  const seen = new Set();
  const unique = raw.filter((l) => (seen.has(l.id) ? false : (seen.add(l.id), true)));
  const courseSet = new Set(tokens(courseTitle));
  const scored = unique
    .map((l) => ({ l, score: tokens(l.title).filter((t) => courseSet.has(t)).length }))
    .filter((x) => x.score >= 1)
    .sort((a, b) => b.score - a.score);
  return scored.map((x) => x.l).slice(0, 200);
}

/* ============ تحليل صفحة درس (بلا DOMParser — تعبيرات مقيدة) ============ */

const ATTR_RE = (name) => new RegExp(`${name}\\s*=\\s*("([^"]*)"|\'([^\']*)\'|([^\\s>]+))`, 'i');

function attr(tag, name) {
  const m = tag.match(ATTR_RE(name));
  if (!m) return '';
  return m[2] || m[3] || m[4] || '';
}

/** تحليل HTML صفحة درس: مسارات ترجمة/إطارات/فيديوهات + كشف إعادة توجيه الدخول. */
export function parseLessonDoc(html, baseUrl) {
  const out = {
    ok: true,
    blocked: false,
    blockedReason: '',
    title: '',
    tracks: [],
    iframes: [],
    videos: [],
    subtitleUrls: [],
  };
  if (typeof html !== 'string' || !html) {
    out.ok = false;
    return out;
  }

  const titleM = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  if (titleM) out.title = decodeEntities(titleM[1]).trim();

  // كشف صفحة الدخول: LearnDash يعيد صفحة تسجيل الدخول عند فقدان الصلاحية
  const t = looseAr(out.title + ' ' + html.slice(0, 4000));
  if (out.title.includes('الدخول لحسابك') || /user-signin|wp-login\.php|تسجيل الدخول/.test(t.slice(0, 600))) {
    out.blocked = true;
    out.blockedReason = 'المنصة أعادت صفحة تسجيل الدخول — هذا الدرس غير متاح لحسابك الحالي';
    return out;
  }

  const abs = (u) => {
    try {
      return new URL(u, baseUrl).href;
    } catch {
      return u;
    }
  };

  const isSubNoise = (u) => /\/(?:thumbnails?|thumbs?|storyboards?|sprites?)(?:[-_.]?\w*)?\.(?:vtt|srt)(?:$|[?#])/i.test(String(u || ''));

  // مسارات <track> المضمنة في المشغل (تستبعد metadata/chapters وملفات المصغرات)
  for (const m of html.matchAll(/<track\b[^>]*>/gi)) {
    const tag = m[0];
    const src = attr(tag, 'src');
    if (!src) continue;
    if (attr(tag, 'kind') && !/subtitles|captions/i.test(attr(tag, 'kind'))) continue;
    const absUrl = abs(src);
    if (isSubNoise(absUrl)) continue;
    out.tracks.push({ src: absUrl, lang: attr(tag, 'srclang') || '', label: attr(tag, 'label') || '' });
  }

  // إطارات المشغلات
  for (const m of html.matchAll(/<iframe\b[^>]*>/gi)) {
    const src = attr(m[0], 'src');
    if (src) out.iframes.push(abs(src));
  }

  // وسوم الفيديو والمصادر
  for (const m of html.matchAll(/<(?:video|source|embed)\b[^>]*>/gi)) {
    const src = attr(m[0], 'src') || attr(m[0], 'data-src');
    if (src) out.videos.push(abs(src));
  }

  // روابط ترجمة صريحة (vtt/srt) في أي سياق نصي
  const subRe = /["'(=\s]((?:https?:\/\/|\/)[^\s"'()<>]*?\.(?:vtt|srt))(?=[\s"'<>?)&]|$)/gi;
  for (const m of html.matchAll(subRe)) {
    const u = abs(m[1]);
    if (!isSubNoise(u) && !out.subtitleUrls.includes(u)) out.subtitleUrls.push(u);
  }

  // بيانات مشغلات JSON (VdoCipher/bunny ونحوها تظهر أحيانًا في نصوص)
  for (const m of html.matchAll(/"(https?:\\?\/\\?\/[^"\\]*?\.(?:vtt|srt))"/gi)) {
    const u = m[1].replace(/\\\//g, '/').replace(/\\u002f/gi, '/');
    if (!isSubNoise(u) && !out.subtitleUrls.includes(u)) out.subtitleUrls.push(u);
  }

  return out;
}

/** هل الدرس يحتوي مؤشرات فيديو بلا ترجمة؟ (لتجميع قائمة مسار Whisper لاحقًا) */
export function lessonNeedsAsr(parsed) {
  if (!parsed || !parsed.ok || parsed.blocked) return false;
  const hasSubs = parsed.tracks.length > 0 || parsed.subtitleUrls.length > 0;
  const hasVideo = parsed.iframes.length > 0 || parsed.videos.length > 0;
  return hasVideo && !hasSubs;
}

/** روابط الفيديو المرشحة من الدرس (لعرضها في بيان المسار). */
export function lessonVideoUrls(parsed) {
  if (!parsed || !parsed.ok) return [];
  const media = parsed.videos.filter((u) => /\.(mp4|m3u8|mpd|webm|mkv|mov)/i.test(u));
  const embeds = parsed.iframes.filter((u) =>
    /youtube\.com\/embed|youtu\.be|player\.vimeo\.com|bunny|wistia|vdocipher|jwplayer|player\?/i.test(u)
  );
  return [...media, ...embeds];
}

/* ============ أسماء الملفات ============ */

/** اسم ملف آمن من عنوان عربي. */
export function safeFileName(s, fallback = 'lesson') {
  const n = String(s || '')
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 72);
  return n || fallback;
}

/* ============ مسار احتياطي بلا REST: صفحة حساب الطالب وصفحات الدورات ============ */

/** الدورات المفعّلة من صفحة البروفايل (روابط «شوف الكورس»). تُرجع [{id,title,url,grade}] بمعرفات ثابتة بالترتيب. */
export function parseProfileCourses(html, origin) {
  const text = String(html || '');
  const out = [];
  const seen = new Set();
  const re = /<a\b[^>]*href=["']([^"']*\/courses\/[^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = re.exec(text))) {
    if (!/(?:شوف الكورس|عرض الكورس|ادخل الكورس|Continue\s*Study|Resume\s*Course|Start\s*Course|متابعة)/i.test(m[2].replace(/<[^>]+>/g, ' '))) continue;
    let url;
    try {
      url = new URL(m[1], origin).href;
    } catch {
      continue;
    }
    if (seen.has(url)) continue;
    seen.add(url);
    let title = '';
    try {
      title = decodeURIComponent(new URL(url).pathname.split('/').filter(Boolean).pop() || '').replace(/-/g, ' ');
    } catch {
      /* لا شيء */
    }
    out.push({ id: out.length + 1, title: title || 'دورة ' + (out.length + 1), url, grade: 'sec3', fromProfile: true });
  }
  return out;
}

/** دروس دورة من صفحة الدورة: روابط /lessons/ فريدة بالترتيب. */
export function parseCourseLessons(html, courseUrl) {
  const out = [];
  const seen = new Set();
  const re = /<a\b[^>]*href=["']([^"']*\/lessons\/[^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = re.exec(String(html || '')))) {
    let url;
    try {
      url = new URL(m[1], courseUrl).href;
    } catch {
      continue;
    }
    url = url.split('#')[0];
    if (seen.has(url) || /\/topics?\//.test(url)) continue;
    seen.add(url);
    const rawText = m[2].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    const genericCta = /^(افتح الحص[ةه]|افتح الدرس|فتح|عرض|مشاهدة|continue study|view lesson)$/i.test(rawText);
    const title = (!genericCta && rawText) || decodeURIComponent(url.split('/lessons/')[1] || '').replace(/[/-]+/g, ' ').trim();
    out.push({ id: out.length + 1, title, url });
  }
  return out;
}
