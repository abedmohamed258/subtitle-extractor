/**
 * core/ibn.js — دوال نقية لمنصة ابن الأزهر (ibnalazhar.com): فهم روابط الكورس والدروس ومشغّل الدرس.
 * الواجهة: تطبيق SPA. صفحة الكورس /userprofile/courses/course/N فيها أزرار أقسام "(x/50)"،
 * ويكشف الضغط على القسم روابط الدروس /sections/S/video/V. صفحة الدرس فيها iframe لـ YouTube أو Bunny.
 */
export function parseIbnCourseUrl(input) {
  try {
    const u = new URL(String(input || '').trim());
    if (!/(^|\.)ibnalazhar\.com$/.test(u.hostname)) return null;
    const m = /\/userprofile\/courses?\/course\/(\d+)/.exec(u.pathname) || /\/userprofile\/course\/(\d+)/.exec(u.pathname);
    if (!m) return null;
    return { id: m[1], url: 'https://' + u.hostname + '/userprofile/courses/course/' + m[1] };
  } catch {
    return null;
  }
}

/** يصنّف iframe الدرس: {kind:'youtube', videoId} | {kind:'bunny'} | {kind:'other'}. */
export function classifyIbnPlayer(src) {
  const s = String(src || '');
  const y = /^https:\/\/(?:www\.)?youtube(?:-nocookie)?\.com\/embed\/([\w-]{11})(?:[?#/]|$)/.exec(s);
  if (y) return { kind: 'youtube', videoId: y[1] };
  if (/^https:\/\/iframe\.mediadelivery\.net\//.test(s)) return { kind: 'bunny' };
  return { kind: 'other' };
}

/** يُحقن في صفحة الكورس (عالم MAIN): يفتح كل الأقسام ويجمع الدروس. يعيد {title, lessons:[{url,title}]}. بلا شبكة إضافية سوى تفاعل الصفحة نفسها. */
export async function ibnCollectLessonsInPage() {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const all = new Map();
  const clicked = new Set();
  const norm = (t) => String(t || '').replace(/\s+/g, ' ').trim();
  const grab = () => document.querySelectorAll('button').forEach((b) => {
    const a = b.querySelector('a[href*="/video/"]');
    if (a && !all.has(a.href)) all.set(a.href, norm(b.innerText).replace(/\s*مشاهدة\s*$/, ''));
  });
  for (let i = 0; i < 80; i++) {
    const btn = [...document.querySelectorAll('button')].find((b) => /\(\d+\/\d+\)/.test(b.innerText) && !clicked.has(norm(b.innerText)));
    if (!btn) {
      const more = [...document.querySelectorAll('button')].find((b) => /^عرض المزيد/.test(norm(b.innerText)) && !clicked.has('more'));
      if (more) { clicked.add('more'); more.click(); await sleep(1500); continue; }
      break;
    }
    clicked.add(norm(btn.innerText));
    btn.click();
    await sleep(2200);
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
