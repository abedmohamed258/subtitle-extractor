/**
 * core/constants.js — الثوابت المشتركة.
 * نقية تمامًا: لا تعتمد على chrome.* حتى تعمل داخل Node للاختبارات.
 */

export const PLATFORM_DOMAINS = [
  'mrmohamedatef.com',
  'ibnalazhar.com',
  'ahmed-elgohary.com',
  'roshdylab.com',
  'abdelmaaboud.com',
  'selahelazharybooks.com',
  'faresaamer.com',
  'elabakra.com',
];

/** أنماط المطابقة الكاملة (نطاق + نطاق فرعي) لكل منصة — تُستخدم في الاختبارات للتحقق من تطابق manifest. */
export const MATCH_PATTERNS = PLATFORM_DOMAINS.flatMap((d) => [
  `*://${d}/*`,
  `*://*.${d}/*`,
]);

/** أنواع الرسائل بين مكوّنات الإضافة (SW / صفحات الإضافة). */
export const MSG = {
  PAGE_CONTEXT: 'page-context',
  NET: 'net',
  DOM: 'dom',
  EME: 'eme',
  WHOAMI: 'whoami',
  GET_STATUS: 'get-status',
  EXTRACT: 'extract',
  CANDIDATES: 'candidates-updated',
  JOB_UPDATE: 'job-update',
  OPEN_PANEL: 'open-panel',
  VIDEO_PLAN: 'video-plan',
  COLAB_HANDOFF: 'colab-handoff',
  DOWNLOAD_NOTEBOOK: 'download-notebook',
  DOWNLOAD_SUBS: 'download-subs',
  EXPORT_DIAGNOSTICS: 'export-diagnostics',
  CLEAR_HISTORY: 'clear-history',
  BATCH_COURSES: 'batch-courses',
  BATCH_START: 'batch-start',
  BATCH_STOP: 'batch-stop',
  BATCH_UPDATE: 'batch-update',
  YT_BATCH_START: 'yt-batch-start',
  YT_BATCH_STOP: 'yt-batch-stop',
  YT_FETCH_ONE: 'yt-fetch-one',
  PC_APPLY: 'pc-apply',
  PC_PIP: 'pc-pip',
  PC_ACTION: 'pc-action',
  PC_RELOAD_FRAME: 'pc-reload-frame',
  PC_STATUS: 'pc-status',
  PROBE_STRUCTURE: 'probe-structure',
  SEEK: 'seek',
};

/**
 * أسماء أحداث DOM المشتركة بين عالم MAIN وعالم ISOLATED داخل الصفحة.
 * ملاحظة تزامن: سكربتا المحتوى (classic scripts) يكرران هذه القيم حرفيًا،
 * لأنهما لا يستطيعان استيراد الوحدات. أي تعديل هنا يجب أن ينعكس هناك.
 */
export const PAGE_EVENTS = {
  NET: 'subex-net',
  EME: 'subex-eme',
  TOGGLE: 'subex-shim-toggle',
};

/** حدود تشغيلية صارمة لحماية الذاكرة والخصوصية. */
export const LIMITS = {
  MAX_NET_ENTRIES_PER_TAB: 600,
  MAX_SHIM_BODY_BYTES: 2 * 1024 * 1024,
  NET_FLUSH_MS: 600,
  DOM_SCAN_DEBOUNCE_MS: 800,
  HISTORY_MAX: 100,
  HLS_MAX_SEGMENTS: 3000,
  HLS_CONCURRENCY: 6,
  FETCH_TIMEOUT_MS: 20000,
  FETCH_RETRIES: 1,
};

/** مفاتيح التخزين. */
export const STORE = {
  SETTINGS: 'settings',
  USER_SITES: 'userSites',
  HISTORY: 'history',
  BOOKMARKS: 'videoBookmarks',
  PANEL_DISMISSED: 'panelDismissed',
};

/** الإعدادات الافتراضية. */
export const DEFAULT_SETTINGS = {
  theme: 'auto',
  shim: true,
  defaultFormat: 'srt',
  langHint: 'ar',
  panelAuto: true,
  compatMode: false,
};

export const PLATFORM_MATCH_RE = new RegExp(
  '(^|\\.)(' + PLATFORM_DOMAINS.map((d) => d.replace(/\./g, '\\.')).join('|') + ')$',
  'i'
);

/** هل عنوان الصفحة صفحة ويب صالحة يمكن للإضافة العمل عليها (أي منصة http/https)؟ */
export function isSupportedPageUrl(url) {
  let u;
  try {
    u = new URL(String(url || ''));
  } catch {
    return false;
  }
  return u.protocol === 'http:' || u.protocol === 'https:';
}
