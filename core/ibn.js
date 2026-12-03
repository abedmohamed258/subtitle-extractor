/**
 * core/ibn.js — دوال نقية لمنصتي ابن الأزهر والجوهري (ibnalazhar.com / ahmed-elgohary.com):
 * فهم روابط الكورس والدروس ومشغّل الدرس.
 */
/** يتحقق إن كان النطاق تابعًا لابن الأزهر أو أحمد الجوهري. */
export function isIbnHost(host) {
  return /(^|\.)(ibnalazhar|ahmed-elgohary)\.com$/i.test(String(host || ''));
}

export function parseIbnCourseUrl(input) {
  try {
    const u = new URL(String(input || '').trim());
    if (!isIbnHost(u.hostname)) return null;
    const m = /\/userprofile\/courses?\/course\/(\d+)/.exec(u.pathname) || /\/userprofile\/course\/(\d+)/.exec(u.pathname);
    if (!m) return null;
    return { id: m[1], url: 'https://' + u.hostname + '/userprofile/courses/course/' + m[1] };
  } catch {
    return null;
  }
}

/** يصنّف مشغّل الدرس: {kind:'youtube', videoId} | {kind:'bunny'} | {kind:'drm', vendor} | {kind:'other'}. */
export function classifyIbnPlayer(src) {
  const s = String(src || '');
  const y = /^https:\/\/(?:www\.|m\.)?youtube(?:-nocookie)?\.com\/(?:embed\/([\w-]{11})|watch\?(?:[^#]*&)?v=([\w-]{11}))|^https:\/\/youtu\.be\/([\w-]{11})(?:[?#/]|$)/.exec(s);
  if (y) return { kind: 'youtube', videoId: y[1] || y[2] || y[3] };
  if (/^https:\/\/(?:iframe|player)\.mediadelivery\.net\//.test(s)) return { kind: 'bunny' };
  if (/^https:\/\/(?:[^/]+\.)?vdocipher\.com\//i.test(s)) return { kind: 'drm', vendor: 'vdocipher' };
  return { kind: 'other' };
}

/** يُحقن في صفحة الكورس (عالم MAIN): ينتظر ترطيب الصفحة ويفتح كل الأقسام ويجمع الدروس. يعيد {title, lessons:[{url,title}]}. */
export async function ibnCollectLessonsInPage() {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const all = new Map();
  const clicked = new Set();
  const norm = (t) => String(t || '').replace(/\s+/g, ' ').trim();
  const inShell = (el) => Boolean(el && el.closest && el.closest('header, nav, footer'));

  // انتظار تحميل محتوى React/Next.js SPA بعد اكتمال التحميل المبدئي
  for (let w = 0; w < 14; w++) {
    if (document.querySelector('a[href*="/video/"], button[aria-expanded="false"], button[aria-expanded="true"]')) break;
    await sleep(500);
  }

  const grab = () => document.querySelectorAll('a[href*="/video/"]').forEach((a) => {
    try {
      const u = new URL(a.href, location.href);
      if (u.protocol !== 'https:' || u.origin !== location.origin) return;
      if (all.has(u.href)) return;
      const btn = a.closest('button');
      const raw = norm((btn ? btn.innerText : a.parentElement?.innerText) || a.innerText).replace(/\s*(?:مشاهدة|عرض|انت هنا)\s*$/, '');
      all.set(u.href, raw || 'درس');
    } catch { /* رابط غير صالح */ }
  });
  grab();

  for (let i = 0; i < 140; i++) {
    const btns = [...document.querySelectorAll('button')];
    // 1) أزرار الأقسام مثل (13/115) أو أي قسم مطوي داخل المحتوى الرئيسي
    let btn = btns.find((b) => !inShell(b) && /\(\d+\/\d+\)/.test(b.innerText) && !clicked.has('sec:' + norm(b.innerText)) && b.getAttribute('aria-expanded') !== 'true');
    if (!btn) {
      btn = btns.find((b) => {
        if (inShell(b)) return false;
        const txt = norm(b.innerText);
        if (!txt || b.getAttribute('aria-expanded') !== 'false') return false;
        if (/^(عرض المزيد|عرض أقل)$|عرض باقي التفاصيل|الكتاب|تسجيل|خروج|فتح الملف/.test(txt)) return false;
        return !clicked.has('sub:' + txt) && !b.dataset.subexClicked;
      });
    }
    if (!btn) {
      const more = btns.find((b) => !inShell(b) && /^عرض المزيد/.test(norm(b.innerText)) && !b.dataset.subexMore);
      if (more) { more.dataset.subexMore = '1'; more.click(); await sleep(1200); grab(); continue; }
      break;
    }
    const label = norm(btn.innerText);
    clicked.add('sec:' + label);
    clicked.add('sub:' + label);
    btn.dataset.subexClicked = '1';
    btn.click();
    await sleep(1100);
    grab();
  }
  grab();
  const h = document.querySelector('h1,h2');
  return { title: norm(h && h.innerText), lessons: [...all].map(([url, title]) => ({ url, title })) };
}

/** رسالة خطأ مفهومة بالعربية: نص عربي يمر كما هو، وأي نص تقني/إنجليزي يُغلَّف برسالة عامة مع التفصيل مختصرًا. */
export function arabicError(e) {
  const m = String((e && e.message) || e || '').trim();
  if (/[\u0600-\u06FF]/.test(m)) return m;
  if (/No tab with id|Cannot access|cannot be scripted|frame was removed|Receiving end/i.test(m)) return 'تعذّر الوصول لصفحة الدرس (أُغلقت أو تغيّرت). أعد المحاولة.';
  if (/timeout|timed out/i.test(m)) return 'انتهت المهلة قبل اكتمال تحميل الصفحة. أعد المحاولة.';
  return 'خطأ غير متوقع' + (m ? ' (' + m.slice(0, 80) + ')' : '');
}

/** أخطاء مؤقتة تستحق إعادة المحاولة (شبكة/مهلة/ضغط)، لا غياب الترجمة. */
export function isTransientError(msg) {
  const m = String(msg || '');
  if (!m) return false;
  if (/^(لا توجد|ترجمة فارغة|غير متاح|لم أجد مشغّلًا|مسار ترجمة غير متوقع)/.test(m)) return false;
  return /تعذر|تعذّر|مهلة|timeout|timed out|fetch|network|HTTP (429|5\d\d)|No tab|Receiving end|frame was removed|خطأ غير متوقع/i.test(m);
}

/** يعيد تشغيل fn حتى tries مرات. fn يرجع نتيجة؛ shouldRetry(result) أو الاستثناء يحدد الإعادة. onRetry(attempt). */
export async function retryAsync(fn, { tries = 3, baseMs = 1500, shouldRetry = () => false, onRetry = null, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  let last, err;
  for (let a = 1; a <= tries; a++) {
    err = null;
    try { last = await fn(a); } catch (e) { err = e; last = undefined; }
    const again = err ? isTransientError((err && err.message) || err) : shouldRetry(last, a);
    if (!again || a === tries) break;
    if (onRetry) onRetry(a);
    await sleep(baseMs * a);
  }
  if (err) throw err;
  return last;
}

/** الوقت المتبقي بالثواني: متوسط ما مضى على كل درس منجز. null قبل أول درس. */
export function etaSeconds(startedAt, done, total, now = Date.now()) {
  if (!done || !startedAt || total <= done) return done && total <= done ? 0 : null;
  return Math.round(((now - startedAt) / done) * (total - done) / 1000);
}
