/**
 * core/group.js — تجميع المرشّحين المرصودين في «فيديوهات» حقيقية.
 * المشكلة: صفحة واحدة قد تُنتج عشرات المرشّحين لنفس الفيديو (لغات، ترجمة تلقائية، صيغ، معاملات رابط مختلفة)
 * فتُعرض عشرات أزرار «استخراج». هنا: صف واحد لكل فيديو، ومصدر أساسي واحد، والبقية «مصادر أخرى».
 * دوال نقية بلا اعتماد على DOM لتُختبر بالوحدة.
 */

const ID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

/** مفتاح الفيديو الذي يشير إليه عنوان (يوتيوب/فيميو/بنني/عام). */
export function videoKey(url) {
  let u;
  try { u = new URL(url, 'https://x.invalid/'); } catch { return 'raw:' + String(url).slice(0, 80); }
  const host = u.hostname.replace(/^www\./, '').toLowerCase();
  const p = u.pathname;
  if (/(^|\.)youtube(-nocookie)?\.com$/.test(host) || host === 'youtu.be') {
    const v = u.searchParams.get('v') || (p.match(/^\/(?:embed|shorts|live|v)\/([\w-]{11})/) || [])[1] || (p.match(/^\/api\/timedtext\/([\w-]{11})\./) || [])[1] || (host === 'youtu.be' ? p.slice(1, 12) : '');
    if (v) return 'yt:' + v;
  }
  if (/vimeo\.com$/.test(host)) {
    const m = p.match(/\/(?:video|texttrack)\/(\d+)|\/(\d{6,})/);
    if (m) return 'vimeo:' + (m[1] || m[2]);
  }
  if (/mediadelivery\.net$/.test(host)) {
    const m = p.match(/\/(?:embed|play|video)\/\d+\/([0-9a-f-]{36})/i);
    if (m) return 'bunny:' + m[1].toLowerCase();
  }
  if (/b-cdn\.net$/.test(host)) {
    const m = p.match(ID_RE);
    if (m) return 'bunny:' + m[0].toLowerCase();
  }
  const id = p.match(ID_RE);
  if (id) return 'id:' + id[0].toLowerCase();
  // عام: بلا الامتداد وبلا لاحقة لغة/صيغة، وبلا الاستعلام
  let base = p.replace(/\.(vtt|srt|json3?|ttml|xml|txt|m3u8|mpd|mp4|webm|m4a|mp3)$/i, '')
    .replace(/[._-](ar|en|fr|de|es|tr|auto|asr|captions?|subs?|subtitles?)$/i, '')
    .replace(/\/(master|index|playlist|manifest|stream)$/i, '');
  return 'p:' + host + base.toLowerCase();
}

const KIND_SCORE = { subtitle: 0, json: 2, hls: 3, dash: 4, media: 5, other: 6 };

export function scoreCandidate(c, langHint) {
  let s = KIND_SCORE[c.kind] ?? 6;
  if (c.hasBody) s -= 1.5;
  if (c.source === 'track') s -= 0.8;
  if (langHint && c.meta && c.meta.lang && String(c.meta.lang).toLowerCase().startsWith(String(langHint).toLowerCase())) s -= 0.3;
  if (c.meta && /asr|auto/i.test(String(c.meta.label || '') + ' ' + (c.url.includes('kind=asr') ? 'asr' : ''))) s += 0.2;
  return s;
}

const captionish = (c) => c.kind === 'subtitle' || c.kind === 'json' || c.kind === 'hls' || ((c.source === 'embed' || c.source === 'page-link') && videoKey(c.url).startsWith('yt:'));

/**
 * @returns {{videos: Array, others: Array}}
 *  videos: [{key, primary, alts, count}] — فيديوهات فيها مصدر ترجمة محتمل، الأفضل أولًا
 *  others: [{key, primary, alts, count}] — ملفات وسائط بلا ترجمة (فيديو/DASH فقط)
 */
export function groupCandidates(cands, opts = {}) {
  const map = new Map();
  let order = 0;
  for (const c of cands || []) {
    if (!c || !c.url) continue;
    const k = videoKey(c.url);
    let g = map.get(k);
    if (!g) { g = { key: k, items: [], order: order++ }; map.set(k, g); }
    g.items.push(c);
  }
  const groups = [];
  for (const g of map.values()) {
    const seen = new Set();
    const items = g.items
      .filter((c) => { const u = c.url.split('#')[0]; if (seen.has(u)) return false; seen.add(u); return true; })
      .map((c) => ({ c, s: scoreCandidate(c, opts.langHint) }))
      .sort((a, b) => a.s - b.s);
    const isLinkOnly = items.every((x) => x.c.source === 'page-link');
    groups.push({ key: g.key, primary: items[0].c, alts: items.slice(1).map((x) => x.c), count: items.length, best: items[0].s, order: g.order, caption: items.some((x) => captionish(x.c)), isLinkOnly });
  }
  groups.sort((a, b) => Number(a.isLinkOnly) - Number(b.isLinkOnly) || a.best - b.best || a.order - b.order);
  return { videos: groups.filter((g) => g.caption), others: groups.filter((g) => !g.caption) };
}

/** عنوان للعرض: عنوان الصفحة إن كان هناك فيديو واحد، وإلا وصف قصير بالنوع والمعرّف. */
export function groupTitle(g, ctx) {
  const { pageTitle = '', single = false } = ctx || {};
  const idPart = g.key.includes(':') ? g.key.split(':').slice(1).join(':') : '';
  const short = idPart.replace(/^\/\//, '').slice(-14);
  if (single && pageTitle) return pageTitle;
  const named = [g.primary, ...(g.alts || [])].find((c) => c && c.title);
  if (named) return String(named.title);
  if (g.primary && g.primary.meta && g.primary.meta.label) return String(g.primary.meta.label);
  const plat = g.key.startsWith('yt:') ? 'YouTube' : g.key.startsWith('vimeo:') ? 'Vimeo' : g.key.startsWith('bunny:') ? 'Bunny' : '';
  return (plat ? plat + ' · ' : '') + (short || 'فيديو');
}
