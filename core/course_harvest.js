/**
 * core/course_harvest.js — حصّاد عام لاكتشاف الدروس وتوسيع الأقسام على أي منصة تعليمية.
 * خالٍ من الكلمات الجامدة ومن أي اعتماد على chrome.* ليعمل داخل Node (للاختبار) أو داخل الصفحة (MAIN).
 */

export function isYouTubePlaylistUrl(input) {
  try {
    const u = new URL(String(input || '').trim());
    if (!/(^|\.)(youtube\.com|youtu\.be)$/i.test(u.hostname)) return false;
    return u.pathname === '/playlist' || u.searchParams.has('list');
  } catch {
    return false;
  }
}

/**
 * يُحقن داخل الصفحة لتوسيع كل الأقسام المطوية وجمع روابط الدروس بهيكلة ذكية عامة.
 * لا يعتمد على قائمة أسماء منصات ولا كلمات شرح محددة؛ يتجنّب الهيدر والفوتر وأزرار التنقل العام.
 */
export async function expandAndCollectCourseInPage() {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const norm = (t) => String(t || '').replace(/\s+/g, ' ').trim();
  const inShell = (el) => Boolean(el && el.closest && el.closest('header, nav, footer, iframe.subex-panel, .subex-bubble, [role="dialog"]'));

  const isSafeExpandable = (el) => {
    if (!el || inShell(el) || el.disabled) return false;
    const txt = norm(el.innerText || el.getAttribute?.('aria-label') || '');
    if (!txt || txt.length > 140) return false;
    // استبعاد أزرار القوائم/الحساب/اللغة/الامتحان/فتح PDF وليس عناوين الدروس
    if (/^(عرض أقل|إغلاق|خروج|تسجيل|التالي|السابق)$/i.test(txt)) return false;
    if (/(تسجيل الدخول|تسجيل الخروج|الإشعارات|تغيير اللغة|المظهر|فتح الملف|أمتحن|ابدأ الاختبار|تحميل الملف|PDF)/i.test(txt)) return false;
    if (/\.(pdf|zip|png|jpe?g)\b/i.test(txt)) return false;
    return true;
  };

  // 1) انتظار ترطيب تطبيقات SPA (React / Next / Vue) بعد اكتمال التحميل المبدئي
  for (let w = 0; w < 14; w++) {
    const ready = document.querySelector(
      'main a[href], [class*="course"] a[href], [class*="lesson"] a[href], button[aria-expanded], details > summary, [class*="curriculum"] button'
    );
    if (ready) break;
    await sleep(450);
  }

  // 2) توسيع كل الأقسام المطوية (<details>, [aria-expanded="false"], .accordion-button.collapsed)
  const expanded = new Set();
  for (let pass = 0; pass < 120; pass++) {
    let target = null;
    for (const d of document.querySelectorAll('details:not([open])')) {
      if (!inShell(d) && !d.dataset.subexExp) {
        d.dataset.subexExp = '1';
        d.open = true;
        target = d;
        break;
      }
    }
    if (!target) {
      const candidates = [
        ...document.querySelectorAll('button[aria-expanded="false"], [role="button"][aria-expanded="false"], .accordion-button.collapsed, [data-bs-toggle="collapse"].collapsed, [data-toggle="collapse"].collapsed'),
        ...[...document.querySelectorAll('[class*="header-row" i], [class*="unit" i][class*="header" i], [class*="chapter" i][class*="header" i]')].filter(
          (el) => typeof getComputedStyle !== 'function' || getComputedStyle(el).cursor === 'pointer'
        ),
      ];
      target = candidates.find((b) => {
        if (!isSafeExpandable(b) || b.dataset.subexExp) return false;
        const key = norm(b.innerText).slice(0, 80);
        return !expanded.has(key);
      }) || null;
      if (target) {
        target.dataset.subexExp = '1';
        expanded.add(norm(target.innerText).slice(0, 80));
        try { target.click(); } catch { /* تجاهل */ }
      }
    }
    if (!target) {
      const showMore = [...document.querySelectorAll('button, a[role="button"]')].find((b) =>
        !inShell(b) && !b.dataset.subexMore && /^(?:عرض المزيد|المزيد|load more|show more|see all)/i.test(norm(b.innerText))
      );
      if (showMore) {
        showMore.dataset.subexMore = '1';
        try { showMore.click(); } catch { /* تجاهل */ }
        await sleep(900);
        continue;
      }
      break;
    }
    await sleep(650);
  }

  // 3) جمع الروابط الدالة على الدروس بالتحليل الهيكلي العام
  const IGNORE_PATH_RE = /^\/(?:|home|login|register|signup|signin|logout|privacy|terms|faq|teachers|instructors|about|contact|cart|checkout|filter|search|profile|settings|notifications)\/?$/i;
  const LESSON_PATH_RE = /\/(?:video|lesson|lessons|watch|lecture|lectures|unit|units|topic|topics|module|modules|chapter|chapters|episode|episodes|session|sessions|class|play|view|learn|sections\/\d+\/video)\b/i;
  const FILE_OR_HASH_RE = /\.(?:pdf|zip|rar|png|jpe?g|webp|gif|svg|docx?|xlsx?|pptx?)(?:$|[?#])/i;

  const rawLinks = [];
  const seenUrl = new Set();
  for (const a of document.querySelectorAll('a[href]')) {
    if (inShell(a)) continue;
    let u;
    try { u = new URL(a.href, location.href); } catch { continue; }
    if (u.protocol !== 'https:' && u.protocol !== 'http:') continue;
    if (FILE_OR_HASH_RE.test(u.pathname)) continue;
    const isYt = /(^|\.)(youtube(?:-nocookie)?\.com|youtu\.be)$/i.test(u.hostname);
    const sameOrigin = u.origin === location.origin;
    if (!sameOrigin && !isYt) continue;
    if (sameOrigin) {
      if (IGNORE_PATH_RE.test(u.pathname)) continue;
      if (u.pathname === location.pathname && u.hash) continue;
    }
    const cleanHref = u.origin + u.pathname + u.search;
    if (seenUrl.has(cleanHref)) continue;
    seenUrl.add(cleanHref);

    const card = a.closest('li, article, tr, button, [role="listitem"], div') || a;
    const title = norm(a.innerText || a.getAttribute('aria-label') || card.innerText)
      .replace(/\s*(?:مشاهدة|عرض|انت هنا|watch|play|open)\s*$/i, '')
      .slice(0, 140) || 'درس';
    const segs = u.pathname.split('/').filter(Boolean);
    const sig = isYt ? 'yt' : '/' + segs.map((s) => (/^\d+$/.test(s) ? '{n}' : s)).join('/');
    rawLinks.push({ url: cleanHref, title, isYt, sig, depth: segs.length, hasLessonWord: LESSON_PATH_RE.test(u.pathname) });
  }

  // تحديد النمط الهيكلي الغالب للدروس داخل الصفحة (دون افتراض اسم منصة)
  const sigCounts = new Map();
  for (const l of rawLinks) sigCounts.set(l.sig, (sigCounts.get(l.sig) || 0) + 1);
  const scored = rawLinks.filter((l) => l.isYt || l.hasLessonWord || (sigCounts.get(l.sig) || 0) >= 3 || l.depth >= 3);
  const picked = (scored.length ? scored : rawLinks).slice(0, 120);

  // إحصاء أزرار الدروس في الصفحات التي تعتمد التوجيه بالـ JavaScript فقط دون <a href>
  const buttonLessons = [];
  if (!picked.length) {
    for (const b of document.querySelectorAll('main button, [class*="course"] button, [class*="lesson"] button, [class*="curriculum"] button')) {
      if (!isSafeExpandable(b)) continue;
      const t = norm(b.innerText);
      if (/(?:مشاهدة|انت هنا|watch|play|درس|محاضرة|فيديو|حل|مراجعة|شرح)/i.test(t) && !/فتح الملف|امتح/i.test(t)) {
        buttonLessons.push(t.slice(0, 120));
      }
    }
  }

  const h = document.querySelector('h1, [class*="course-title"], h2');
  return {
    title: norm(h && h.innerText) || norm(document.title),
    origin: location.origin,
    url: location.href,
    lessons: picked.map(({ url, title, isYt }) => ({ url, title, isYt })),
    buttonOnlyCount: buttonLessons.length,
  };
}
