/**
 * core/ytplaylist.js — دوال نقية لدفعة قوائم تشغيل YouTube (قابلة للاختبار في Node).
 * نقرأ فقط ما تعلنه صفحة YouTube لمتصفح المستخدم نفسه: قائمة الفيديوهات ومسارات الترجمة (captionTracks).
 * لا تنزيل فيديو، ولا تجاوز: الفيديو الخاص/المحذوف/بلا ترجمة يظهر كـ«غير متاح».
 */
import { cuesToMarkdown, cleanCues } from './format.js';

export const MAX_PLAYLIST_VIDEOS = 100;

/** يقبل رابط قائمة/فيديو بمعامل list= أو معرّف خام (PL…/UU…/OL…). */
export function parsePlaylistId(input) {
  const s = String(input || '').trim();
  if (/^(PL|UU|OL|FL|LL)[\w-]{10,}$/.test(s)) return s;
  try {
    const u = new URL(s);
    if (!/(^|\.)youtube\.com$/.test(u.hostname)) return null;
    const id = u.searchParams.get('list');
    return id && /^[\w-]{10,64}$/.test(id) ? id : null;
  } catch {
    return null;
  }
}

export function playlistUrl(id) {
  return 'https://www.youtube.com/playlist?list=' + encodeURIComponent(id);
}

export function watchUrl(videoId) {
  return 'https://www.youtube.com/watch?v=' + encodeURIComponent(videoId);
}

function unescapeJsonString(s) {
  try {
    return JSON.parse('"' + s + '"');
  } catch {
    return s;
  }
}

/** قائمة فيديوهات من HTML صفحة قائمة التشغيل: [{id,title}] وعنوان القائمة. */
export function parsePlaylistHtml(html) {
  const text = String(html || '');
  const videos = [];
  const seen = new Set();
  const re = /"playlistVideoRenderer":\{"videoId":"([\w-]{11})"/g;
  let m;
  while ((m = re.exec(text))) {
    if (seen.has(m[1])) continue;
    seen.add(m[1]);
    const chunk = text.slice(m.index, m.index + 1500);
    const t = chunk.match(/"title":\{"runs":\[\{"text":"((?:[^"\\]|\\.)*)"/);
    videos.push({ id: m[1], title: t ? unescapeJsonString(t[1]) : '' });
  }
  const tm = text.match(/<title>([^<]*)<\/title>/i);
  const title = tm ? tm[1].replace(/\s*-\s*YouTube\s*$/i, '').trim() : '';
  return { title, videos: videos.slice(0, MAX_PLAYLIST_VIDEOS), truncated: videos.length > MAX_PLAYLIST_VIDEOS };
}

/** يستخرج كائن ytInitialPlayerResponse من HTML صفحة المشاهدة (مطابقة أقواس واعية بالنصوص). */
export function extractPlayerResponse(html) {
  const text = String(html || '');
  const key = text.indexOf('ytInitialPlayerResponse');
  if (key < 0) return null;
  const start = text.indexOf('{', key);
  if (start < 0) return null;
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
    } else if (ch === '"') inStr = true;
    else if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) {
        try {
          return JSON.parse(text.slice(start, i + 1));
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}

/** أفضل مسار ترجمة: يدوي عربي، يدوي إنجليزي، أي يدوي، ثم تلقائي بنفس الترتيب. */
export function pickCaptionTrack(tracks, prefer = ['ar', 'en']) {
  if (!Array.isArray(tracks) || !tracks.length) return null;
  const valid = tracks.filter((t) => t && typeof t.baseUrl === 'string');
  const score = (t) => {
    const lang = String(t.languageCode || '').toLowerCase().split('-')[0];
    const li = prefer.indexOf(lang);
    const manual = t.kind === 'asr' ? 0 : 1;
    return manual * 10 + (li >= 0 ? prefer.length - li : 0);
  };
  return valid.slice().sort((a, b) => score(b) - score(a))[0] || null;
}

export function isTimedtextUrl(u) {
  try {
    const x = new URL(u);
    return x.protocol === 'https:' && x.hostname === 'www.youtube.com' && x.pathname.startsWith('/api/timedtext');
  } catch {
    return false;
  }
}

/** ملف Markdown واحد للقائمة: عنوان القائمة ثم كل فيديو كقسم. entries: [{title,url,cues}] */
export function buildPlaylistMarkdown(playlistTitle, entries) {
  const done = entries.filter((e) => e.cues && e.cues.length);
  const out = ['# ' + (playlistTitle || 'Playlist'), '', '> عدد الفيديوهات بترجمة: ' + done.length + ' من ' + entries.length, ''];
  done.forEach((e, i) => {
    out.push(cuesToMarkdown(cleanCues(e.cues), (i + 1) + '. ' + (e.title || e.url), { level: 2, source: e.url }));
  });
  return out.join('\n');
}
