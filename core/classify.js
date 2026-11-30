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

/** أنواع النتائج: sensitive | hls | dash | subtitle | media | json | other */
export function urlKind(url, contentType = '') {
  if (!url || typeof url !== 'string') return 'other';
  if (SENSITIVE.test(url)) return 'sensitive';
  const ct = String(contentType).toLowerCase();
  if (/mpegurl/.test(ct) || HLS_EXT.test(url)) return 'hls';
  if (/dash\+xml/.test(ct) || DASH_EXT.test(url)) return 'dash';
  if (/^text\/vtt|application\/x-subtitle/.test(ct) || SUB_EXT.test(url)) return 'subtitle';
  if (/^(video|audio)\//.test(ct) || MEDIA_EXT.test(url)) return 'media';
  if (/json/.test(ct) || JSON_EXT.test(url)) return 'json';
  return 'other';
}

/** هل الاستجابة نصية تستحق التقاط جسدها (manifest/ترجمة/JSON فقط — لا فيديو)? */
export function isTextual(url, contentType = '') {
  const ct = String(contentType).toLowerCase();
  if (/\.(m3u8|mpd|vtt|srt|ass|ttml|json)(?:$|[?#])/i.test(url)) return true;
  return /mpegurl|dash\+xml|text\/vtt|x-subtitle|\/json|^text\//.test(ct);
}

export function isSensitiveUrl(url) {
  return SENSITIVE.test(String(url || ''));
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
/** مسارات JSON واجهة (أيقونات/خطوط/ترجمة الواجهة/تحليلات): ليست ترجمة فيديو. */
const NOISE_JSON_PATH = /(\/(icons?|lucide|fonts?|locales?|i18n|lang|analytics|telemetry|collect|beacon|tracking|pixel)\b|manifest\.json|\/lucide[.\-])/i;
export function isNoiseUrl(url, kind) {
  try {
    const u = new URL(url);
    if (NOISE_HOST.test(u.hostname)) return true;
    if (kind === 'json' && NOISE_JSON_PATH.test(u.pathname)) return true;
    if (/(^|\.)youtube(-nocookie)?\.com$/i.test(u.hostname)) {
      if (kind === 'subtitle') return false;
      return true; // على YouTube لا نعرض إلا مسارات الترجمة
    }
  } catch {
    /* لا شيء */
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
