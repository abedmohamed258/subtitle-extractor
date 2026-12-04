# المهام — quality-truth-2026-12-04

| # | المهمة | الملف | وكيل | الحالة |
|---|---|---|---|---|
| US1 | وحّد اختيار إطار اللوحة مع مصدر الجودة (FR-001) | `ui/panel/player_controls_view.js` | implementer/مباشر · `opencode/hy4-flash-free#high` | منجز |
| US2 | صفّر `attempts` عند تغيّر مصدر الفيديو (FR-002) | `content/player_main.js` | implementer/مباشر · `opencode/hy4-flash-free#high` | منجز |
| US3 | صفّر `hlsManifestLevels` عند `emptied` (FR-003) | `content/player_main.js` | implementer/مباشر · `opencode/hy4-flash-free#high` | منجز |
| US4 | استئناف `AudioContext` عند `statechange` (FR-004) | `content/player_controls.js` | implementer/مباشر · `opencode/hy4-flash-free#high` | منجز |
| US5 | مسارات YouTube `/shorts` (FR-005) | `manifest.json` | implementer/مباشر · `opencode/hy4-flash-free#high` | منجز |
| US6 | اختبارات سلوكية + ملاحظة README (FR-006) | `tests/run_tests.mjs` · `README.md` | implementer/مباشر · `opencode/hy4-flash-free#high` | منجز |
| R1 | مراجعة مستقلة + بوابة التحقق | — | reviewer · `opencode/hy4-flash-free#high` | تمت المراجعة (UNVERIFIABLE) + أُصلحت اعتراضاتها |
| L1 | تحقق حي على العباقرة (الجودات + درس ثانٍ) | — | orchestrator + `browse` | منجز جزئيًا: مستويات الفيديو وتبديل الجودة حيًا؛ واجهة اللوحة بقيت غير قابلة للفحص الآلي |

## ملاحظات
- بوابة التحقق في هذه البيئة أخطأت سابقًا بـ `expected substring not found` رغم خروج فعلي؛ يُسجَّل ذلك في التقرير ولا يُعاد تدوير المحاولات.
- أي انحراف عن المواصفة يُدوَّن هنا قبل التسليم.

## Deviation Log
- وكيل التنفيذ `hy4-flash-free#high` أنجز التعديلات ثم توقّف بحدّ الاستخدام المجاني؛ أكملتُ التنفيذ والتصحيح مباشرةً بعد فشلين متتاليين للوكلاء، مع مراجعة مستقلة لاحقة.
- المراجع اعترض على انحراف ترتيب `pcBest()` عن `resolveVideoFrameId`؛ صُحّح إلى نفس الأوزان (`100/20/10-or-1/count`) مع اختبار سلوكي.
- فحص واجهة اللوحة نفسها آليًا تعذّر (إطار الامتداد يظهر في CDP لكنه لا يُعرض عبر `browse`؛ حقن الإطار يدويًا يفصل التاب). اكتفينا بمصدر الجودات الحي (`subex-pc-state`) + اختبار `pcBest` + نجاح تبديل الجودة فعليًا.
- اختبار العدّاد الأصلي افترض حجبًا بعد المحاولة الأولى؛ صُحّح إلى `blocked+3` لأن أول نداء كان `force` ولا يزيد العدّاد.
