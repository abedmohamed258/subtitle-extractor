/**
 * core/classify.js — تصنيف عناصر الشبكة وتحليل HLS/DASH.
 * نقية تمامًا: قابلة للاختبار في Node.
 * ملاحظة تزامن: content/main_world.js يحمل نسخة مصغرة من نفس فلاتر الامتدادات — أبقِهما متزامنين.
 */

const SUB_EXT = /\.(vtt|srt|ass|ssa|ttml|dfxp)(?:$|[?#])/i;
const HLS_EXT = /\.m3u8(?:$|[?#])/i;
const DASH_EXT = /\.mpd(?:$|[?#])/i;
const MEDIA_EXT = /\.(mp4|m4v|webm|mkv|mov|m4s|ts|mp3|m4a|aac|wav|ogg)(?:$|[?#])/i;
const JSON_EXT = /\.json(?:$|[?#])/i;

const SENSITIVE = /(login|logout|signin|sign-in|signup|register|password|passwd|wp-login|checkout|payment|billing|cart|wc-api|woocommerce-api|oauth|token|session|admin)/i;
const SENSITIVE_ENDPOINT = /(?:^|\/)(?:auth|invoice|webhook|otp|csrf|xsrf|credential|secret|stripe|paypal|paymob|fawry|api[_-]?key)(?:\/|$|[._?-])/i;

function hasCredentialsInUrl(url) {
  try {
    const u = new URL(String(url || ''));
    return Boolean(u.username || u.password);
  } catch {
    return false;
  }
}

export function isSensitiveUrl(url) {
  const s = String(url || '');
  return SENSITIVE.test(s) || SENSITIVE_ENDPOINT.test(s) || hasCredentialsInUrl(s);
}

/** أنواع النتائج: sensitive | hls | dash | subtitle | media | json | other */
export function urlKind(url, contentType = '') {
  if (!url || typeof url !== 'string') return 'other';
  if (isSensitiveUrl(url)) return 'sensitive';
  const ct = String(contentType).toLowerCase();
  if (/mpegurl/.test(ct) || HLS_EXT.test(url)) return 'hls';
  if (/dash\+xml/.test(ct) || DASH_EXT.test(url)) return 'dash';
  if (/^text\/vtt|application\/(?:x-subtitle|ttml\+xml)/.test(ct) || SUB_EXT.test(url)) return 'subtitle';
  if (/^(video|audio)\//.test(ct) || MEDIA_EXT.test(url)) return 'media';
  if (/\/api\/timedtext\b/i.test(url)) return /fmt=json3/i.test(url) ? 'json' : 'subtitle';
  if (/json/.test(ct) || JSON_EXT.test(url)) return 'json';
  return 'other';
}

/** هل الاستجابة نصية تستحق التقاط جسدها (manifest/ترجمة/JSON فقط — لا فيديو)? */
export function isTextual(url, contentType = '') {
  const ct = String(contentType).toLowerCase();
  if (/\.(m3u8|mpd|vtt|srt|ass|ssa|ttml|dfxp|json)(?:$|[?#])/i.test(url)) return true;
  return /mpegurl|dash\+xml|text\/vtt|x-subtitle|ttml\+xml|\/json|^text\//.test(ct);
}

/** تحويل UA حقيقي إلى نظيره Windows مع الحفاظ على إصدار Chrome الفعلي. */
export function toWindowsUA(ua) {
  if (!ua) return ua;
  return ua.replace(/\([^)]*\)/, '(Windows NT 10.0; Win64; x64)');
}

/** نسبة الحروف العربية من إجمالي الحروف — تلميح لغة مبكر قبل Whisper. */
export function arabicRatio(text) {
  const t = String(text || '').replace(/[\s\d\s\p{P}]/gu, '');
  if (!t) return 0;
  const ar = (t.match(/[\u0600-\u06FF]/g) || []).length;
  return ar / t.length;
}

/** تحليل ملف M3U8 (رئيسي أو قائمة تشغيل). يرمي خطأ إذا لم يكن M3U8. */
export function parseM3u8(text, baseUrl) {
  if (!text || !/#EXTM3U/.test(text)) throw new Error('ليس ملف M3U8 صالحًا');
  const out = {
    type: /#EXT-X-STREAM-INF:/i.test(text) ? 'master' : 'media',
    variants: [],
    subtitleTracks: [],
    audioTracks: [],
    segments: [],
    drm: null,
    timestampMapRaw: null,
  };
  const lines = text.split(/\r?\n/);

  const attrs = (s) => {
    const o = {};
    const re = /([A-Z0-9-]+)=("[^"]*"|[^,]*)/g;
    let m;
    while ((m = re.exec(s))) o[m[1]] = m[2].replace(/^"|"$/g, '');
    return o;
  };
  const resolve = (u) => {
    try {
      return new URL(u, baseUrl).href;
    } catch {
      return u;
    }
  };
  const nextUri = (from) => {
    for (let j = from + 1; j < lines.length; j++) {
      const l = lines[j].trim();
      if (l && !l.startsWith('#')) return { uri: l, i: j };
      if (l.startsWith('#')) continue;
    }
    return null;
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    if (line.startsWith('#EXT-X-STREAM-INF:')) {
      const a = attrs(line.slice('#EXT-X-STREAM-INF:'.length));
      const n = nextUri(i);
      if (n) {
        i = n.i;
        out.variants.push({
          bandwidth: Number(a.BANDWIDTH) || 0,
          resolution: a.RESOLUTION || '',
          subtitlesGroup: a.SUBTITLES || '',
          uri: resolve(n.uri),
        });
      }
    } else if (line.startsWith('#EXT-X-MEDIA:')) {
      const a = attrs(line.slice('#EXT-X-MEDIA:'.length));
      const t = {
        type: a.TYPE || '',
        groupId: a['GROUP-ID'] || '',
        name: a.NAME || '',
        lang: a.LANGUAGE || '',
        default: a.DEFAULT === 'YES',
        uri: a.URI ? resolve(a.URI) : '',
      };
      if (t.type === 'SUBTITLES') out.subtitleTracks.push(t);
      else if (t.type === 'AUDIO') out.audioTracks.push(t);
    } else if (line.startsWith('#EXTINF:')) {
      const n = nextUri(i);
      if (n) {
        i = n.i;
        out.segments.push({
          dur: parseFloat(line.slice('#EXTINF:'.length)) || 0,
          uri: resolve(n.uri),
        });
      }
    } else if (line.startsWith('#EXT-X-KEY:')) {
      const a = attrs(line.slice('#EXT-X-KEY:'.length));
      const method = (a.METHOD || '').toUpperCase();
      if (method === 'NONE') continue;
      out.drm = method === 'AES-128' ? 'aes-128' : 'drm';
    } else if (line.startsWith('#EXT-X-MAP:')) {
      const a = attrs(line.slice('#EXT-X-MAP:'.length));
      if (a.URI) out.initSegment = resolve(a.URI);
    }
  }

  const tsm = text.match(/X-TIMESTAMP-MAP=([^\s"']+)/i);
  if (tsm) out.timestampMapRaw = tsm[1];
  return out;
}

/** كشف حماية DRM في ملف DASH (وجود ContentProtection). */
export function dashIsProtected(text) {
  return /<ContentProtection/i.test(String(text || ''));
}

/** ضجيج واجهة YouTube/جوجل (أصوات، إيموجي، صور): لا يُعرض كمرشّح. الفيديو نفسه (googlevideo) لا يُعرض أيضًا. */
const NOISE_HOST = /(^|\.)(gstatic\.com|ggpht\.com|googleusercontent\.com|googlevideo\.com|ytimg\.com|doubleclick\.net|google-analytics\.com|googletagmanager\.com|googleapis\.com|iconify\.design|simplesvg\.com|unisvg\.com|openfpcdn\.io|fpjs\.io|sentry\.io|clarity\.ms|hotjar\.com|facebook\.net|cloudflareinsights\.com|jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com|plyr\.io)$/i;
/** مسارات JSON واجهة (أيقونات/خطوط/ترجمة الواجهة/إعدادات الموقع/حالة الصيانة/تحليلات): ليست ترجمة فيديو. */
const NOISE_JSON_PATH = /(\/(icons?|lucide|fonts?|locales?|i18n|lang|analytics|telemetry|collect|beacon|tracking|pixel)\b|manifest\.json|config\.json|site-?settings|feature-?flags|maintenance|version\.json|env\.json|\/lucide[.\-])/i;
/** ملفات VTT للصور المصغرة (مثل Bunny thumbnails.vtt) ليست ترجمة ناطقة. */
const NOISE_SUB_PATH = /(?:^|\/)(?:thumbnails?|thumbs?|storyboards?|sprites?)(?:[-_.]?\w*)?\.(?:vtt|srt)(?:$|[?#])/i;

/**
 * هل هذا الـJSON قد يحمل ترجمة أصلًا؟ أي JSON آخر (إعدادات، i18n، حالة صيانة، أعلام ميزات)
 * لا يُضاف كمرشّح إطلاقًا كي لا يعدّ ترجمات وهمية.
 * التلميح إما من المسار أو من جسم الاستجابة (مفاتيح كابشن/YouTube json3/مقاطع بزمن).
 */
const CAPTION_HINT = /(caption|subtitle|subtitles|closed-?caption|timed?text|transcript|webvtt|\.vtt|\.json3|cues?\b)/i;
export function jsonLooksLikeCaptions(url, body) {
  if (CAPTION_HINT.test(String(url || ''))) return true;
  const s = String(body || '');
  if (!s) return false;
  // مفتاح فارغ (مثل captions:[] في بيانات VdoCipher) ليس ترجمة — لا يُعدّ مرشحًا كاذبًا
  if (/"(captions?|subtitles?|cues?|transcript|timedtext)"\s*:\s*(?!\s*(?:\[\s*\]|\{\s*\}|null\b))/.test(s)) return true;
  if (/"events"\s*:\s*\[/.test(s) && /"tStartMs"\s*:/.test(s) && /"segs"\s*:/.test(s)) return true;
  const timed = /"(start|begin|from|offset|startTime)"\s*:\s*[\d"]/.test(s) && /"(end|to|dur|duration|endTime)"\s*:/.test(s);
  return timed && /"(text|content|caption|line)"\s*:/.test(s);
}

/** ضجيج الرابط؛ يقبل روابط نسبية إذا مُرِّر baseUrl (سياق التبويب). */
export function isNoiseUrl(url, kind, baseUrl) {
  let u = null;
  try {
    u = new URL(String(url || ''), baseUrl || undefined);
  } catch {
    u = null; // رابط نسبي بلا أساس: نكمل بمطابقة النص كما هو
  }
  const host = u ? u.hostname : '';
  const path = u ? u.pathname : String(url || '');
  if (host && NOISE_HOST.test(host)) return true;
  if (kind === 'subtitle' && NOISE_SUB_PATH.test(path)) return true;
  if (kind === 'json' && NOISE_JSON_PATH.test(path)) return true;
  if (host && /(^|\.)youtube(-nocookie)?\.com$/i.test(host)) {
    if (kind === 'subtitle' || (kind === 'json' && /\/api\/timedtext/i.test(path))) return false;
    return true; // على YouTube لا نعرض إلا مسارات الترجمة
  }
  return false;
}

/** مشغّلات DRM تجارية معروفة: لا نستخرج منها شيئًا، ونعرض إشعارًا واضحًا فقط. */
const DRM_VENDORS = [
  ['vdocipher', /(^|\.)vdocipher\.com$/i],
  ['drm-widevine-service', /(^|\.)(widevine\.com|drmtoday\.com|buydrm\.com|keyos\.com|ezdrm\.com)$/i],
];
export function drmVendorOf(url) {
  try {
    const h = new URL(url).hostname;
    for (const [name, re] of DRM_VENDORS) if (re.test(h)) return name;
  } catch {
    /* لا شيء */
  }
  return null;
}

/**
 * تثبيت دقة محددة داخل قائمة HLS رئيسية (#EXT-X-STREAM-INF) للمشغّلات المقفلة:
 * يُبقي الترويسات ومسارات الصوت والترجمة (#EXT-X-MEDIA)، ويُبقي مسار الفيديو الأقرب للدقة/المعدل المطلوب.
 */
export function pinM3u8Variant(text, targetSpec) {
  const rawSpec = String(targetSpec || '').trim();
  const [rawH, rawBw] = rawSpec.split('@');
  const th = Number(rawH);
  const tbw = rawBw ? Number(rawBw) : 0;
  if (!text || !Number.isFinite(th) || th <= 0 || !/#EXT-X-STREAM-INF:/i.test(text)) return text;
  const lines = String(text).split(/\r?\n/);
  const keptHead = [];
  const variants = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^#EXT-X-STREAM-INF:/i.test(line)) {
      let uri = '';
      let j = i + 1;
      while (j < lines.length) {
        const next = lines[j].trim();
        if (next && !next.startsWith('#')) { uri = lines[j]; break; }
        if (/^#EXT-X-(?:STREAM-INF|MEDIA):/i.test(next)) break;
        j++;
      }
      if (uri) {
        const mRes = /RESOLUTION=(\d+)x(\d+)/i.exec(line);
        const mBw = /(?:^|,)BANDWIDTH=(\d+)/i.exec(line);
        const w = mRes ? Number(mRes[1]) : 0;
        const hRaw = mRes ? Number(mRes[2]) : 0;
        const h = w > 0 && hRaw > 0 ? Math.min(w, hRaw) : hRaw;
        variants.push({
          inf: line,
          uri,
          h,
          bw: mBw ? Number(mBw[1]) : 0,
        });
        i = j;
        continue;
      }
    }
    keptHead.push(line);
  }
  if (variants.length <= 1) return text;
  const withH = variants.filter((v) => v.h > 0);
  if (!withH.length) return text;
  const exactH = withH.filter((v) => v.h === th);
  const exact = exactH.length
    ? (tbw > 0 ? exactH.slice().sort((a, b) => Math.abs(a.bw - tbw) - Math.abs(b.bw - tbw))[0] : exactH.slice().sort((a, b) => b.bw - a.bw)[0])
    : null;
  const below = withH.filter((v) => v.h <= th).sort((a, b) => b.h - a.h || b.bw - a.bw)[0];
  const lowest = withH.slice().sort((a, b) => a.h - b.h || a.bw - b.bw)[0];
  const picked = exact || below || lowest;
  return [...keptHead, picked.inf, picked.uri].join('\n');
}
