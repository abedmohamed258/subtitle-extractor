/**
 * core/profiles.js — ملفات تعريف المنصات الثماني (data-driven).
 *
 * مبدأ الصدق الهندسي: هذه الملفات تحمل أنماطًا عامة شائعة في مواقع WordPress/LMS
 * وليست نقاط نهاية مؤكدة. الحقول apiHints تبدأ فارغة عمدًا، وتُملأ بعد تحقق ميداني
 * عبر وضع التشخيص (تصدير خريطة الشبكة) — راجع docs/ADAPTER_GUIDE.md.
 * الإضافة تعتمد أساسًا على الالتقاط الشبكي العام (HLS/MP4/VTT) لا على هذه الأنماط.
 */

export const PROFILES = [
  {
    id: 'mrmohamedatef',
    lms: 'learndash',
    name: 'Mr Mohamed Atef — محمد عاطف',
    domains: ['mrmohamedatef.com'],
    color: '#1f6f54',
    defaultLang: 'ar',
    courseUrl: /\/(course|courses|lesson|lessons|topic|tutorials?|module|دورة|دورات|درس|دروس|المنهج|الفيديوهات)/i,
    videoSelectors: ['video', 'iframe[src*="player"]', 'iframe[src*="vimeo"]', 'iframe[src*="wistia"]', 'iframe[src*="bunny"]'],
    apiHints: [],
    verified: false,
    notes: 'اسم العرض مشتق من النطاق. أنماط الدورات عامة (WordPress/LMS) وتحتاج تحققًا ميدانيًا.',
  },
  {
    id: 'ibnalazhar',
    name: 'Ibn Al-Azhar — ابن الأزهر',
    domains: ['ibnalazhar.com'],
    color: '#0e7490',
    defaultLang: 'ar',
    courseUrl: /\/(course|courses|lesson|lessons|topic|tutorials?|module|دورة|دورات|درس|دروس|المنهج|الفيديوهات)/i,
    videoSelectors: ['video', 'iframe[src*="player"]', 'iframe[src*="vimeo"]', 'iframe[src*="wistia"]', 'iframe[src*="bunny"]'],
    apiHints: [],
    verified: false,
    notes: 'اسم العرض مشتق من النطاق. أنماط الدورات عامة وتحتاج تحققًا ميدانيًا.',
  },
  {
    id: 'ahmed-elgohary',
    name: 'Ahmed El-Gohary — أحمد الجوهري',
    domains: ['ahmed-elgohary.com'],
    color: '#b45309',
    defaultLang: 'ar',
    courseUrl: /\/(course|courses|lesson|lessons|topic|tutorials?|module|دورة|دورات|درس|دروس|المنهج|الفيديوهات)/i,
    videoSelectors: ['video', 'iframe[src*="player"]', 'iframe[src*="vimeo"]', 'iframe[src*="wistia"]', 'iframe[src*="bunny"]'],
    apiHints: [],
    verified: false,
    notes: 'المنصة المعروفة برفض تشغيل الفيديو على Linux — لذلك تعمل عليها طبقة توافق Linux (تمويه Windows) كأولوية قصوى.',
  },
  {
    id: 'roshdylab',
    name: 'Roshdy Lab — مختبر رشدي',
    domains: ['roshdylab.com'],
    color: '#047857',
    defaultLang: 'ar',
    courseUrl: /\/(course|courses|lesson|lessons|topic|tutorials?|module|lab|دورة|دورات|درس|دروس|المنهج|الفيديوهات)/i,
    videoSelectors: ['video', 'iframe[src*="player"]', 'iframe[src*="vimeo"]', 'iframe[src*="wistia"]', 'iframe[src*="bunny"]'],
    apiHints: [],
    verified: false,
    notes: 'اسم العرض مشتق من النطاق. أنماط الدورات عامة وتحتاج تحققًا ميدانيًا.',
  },
  {
    id: 'abdelmaaboud',
    name: 'Abdelmaaboud — عبد المعبود',
    domains: ['abdelmaaboud.com'],
    color: '#9d174d',
    defaultLang: 'ar',
    courseUrl: /\/(course|courses|lesson|lessons|topic|tutorials?|module|دورة|دورات|درس|دروس|المنهج|الفيديوهات)/i,
    videoSelectors: ['video', 'iframe[src*="player"]', 'iframe[src*="vimeo"]', 'iframe[src*="wistia"]', 'iframe[src*="bunny"]'],
    apiHints: [],
    verified: false,
    notes: 'اسم العرض مشتق من النطاق. أنماط الدورات عامة وتحتاج تحققًا ميدانيًا.',
  },
  {
    id: 'selahelazharybooks',
    name: 'Selah El-Azhary Books — كتب صلاح الأزهري',
    domains: ['selahelazharybooks.com'],
    color: '#6d28d9',
    defaultLang: 'ar',
    courseUrl: /\/(course|courses|lesson|lessons|topic|tutorials?|module|book|books|دورة|دورات|درس|دروس|كتاب|كتب|المنهج|الفيديوهات)/i,
    videoSelectors: ['video', 'iframe[src*="player"]', 'iframe[src*="vimeo"]', 'iframe[src*="wistia"]', 'iframe[src*="bunny"]'],
    apiHints: [],
    verified: false,
    notes: 'اسم العرض مشتق من النطاق. أنماط الدورات عامة وتحتاج تحققًا ميدانيًا.',
  },
  {
    id: 'faresaamer',
    name: 'Fares Amer — فارس عامر',
    domains: ['faresaamer.com'],
    color: '#1d4ed8',
    defaultLang: 'ar',
    courseUrl: /\/(my-courses|course|courses|lesson|lessons|topic|tutorials?|module|دورة|دورات|درس|دروس|المنهج|الفيديوهات)/i,
    videoSelectors: ['video', 'iframe[src*="player"]', 'iframe[src*="vimeo"]', 'iframe[src*="youtube"]', 'iframe[src*="mediadelivery"]', 'iframe[src*="bunny"]'],
    apiHints: [],
    verified: false,
    notes: 'منصة Angular (SPA)؛ لوحظ وجود إطارات/مشغلات مضمنة وتحتاج تحققًا ميدانيًا لمسار الترجمة.',
  },
  {
    id: 'elabakra',
    name: 'Elabakra — العباقرة',
    domains: ['elabakra.com'],
    color: '#a8601f',
    defaultLang: 'ar',
    courseUrl: /\/(course|courses|offer|lesson|lessons|video|videos)/i,
    videoSelectors: ['video', 'iframe[src*="player"]', 'iframe[src*="vimeo"]', 'iframe[src*="youtube"]', 'iframe[src*="mediadelivery"]', 'iframe[src*="bunny"]'],
    apiHints: [],
    verified: false,
    notes: 'منصة Nuxt (SPA) بمشغّل Plyr؛ الدرس يُفتح داخل نافذة منبثقة في /course/N. المشغّلات المحتملة من حزمة الموقع: YouTube وVimeo وBunny (غير مؤكد على دروس فعلية).',
  },

];

/** إرجاع ملف تعريف المنصة لعنوان URL، أو null. */
export function getProfileForUrl(url) {
  let host = '';
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
  const bare = host.replace(/^www\./, '');
  return (
    PROFILES.find((p) => p.domains.some((d) => bare === d || bare.endsWith('.' + d))) || null
  );
}

/** تحقق بنيوي يُستخدم في الاختبارات. يرمي عند أول خلل. */
export function validateProfiles(profiles = PROFILES) {
  if (profiles.length < 6) throw new Error('يتوقع 6 ملفات تعريف على الأقل');
  const ids = new Set();
  const domains = new Set();
  const domainRe = /^(?!-)[a-z0-9-]+(\.[a-z0-9-]+)+$/i;
  for (const p of profiles) {
    for (const key of ['id', 'name', 'domains', 'color', 'defaultLang', 'courseUrl', 'videoSelectors', 'apiHints', 'verified', 'notes']) {
      if (!(key in p)) throw new Error(`الملف ${p.id || '؟'} ينقصه الحقل ${key}`);
    }
    if (ids.has(p.id)) throw new Error(`معرّف مكرر: ${p.id}`);
    ids.add(p.id);
    if (!(p.courseUrl instanceof RegExp)) throw new Error(`courseUrl ليس RegExp في ${p.id}`);
    if (!Array.isArray(p.videoSelectors) || p.videoSelectors.length === 0) throw new Error(`videoSelectors فارغ في ${p.id}`);
    if (!Array.isArray(p.apiHints)) throw new Error(`apiHints ليس مصفوفة في ${p.id}`);
    for (const d of p.domains) {
      if (!domainRe.test(d)) throw new Error(`نطاق غير صالح: ${d}`);
      if (domains.has(d)) throw new Error(`نطاق مكرر: ${d}`);
      domains.add(d);
    }
    if (!/^#[0-9a-f]{6}$/i.test(p.color)) throw new Error(`لون غير صالح في ${p.id}`);
  }
  return true;
}
