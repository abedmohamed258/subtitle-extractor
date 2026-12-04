# الخطة التقنية — quality-truth-2026-12-04

## Technical Context
- MV3 Chrome extension، JavaScript ES modules، بلا bundler.
- مصدر الجودة: `content/player_main.js` → `subex-pc-state` → `content/player_controls.js` → `chrome.storage.session['pc:<tabId>']` → `ui/panel/player_controls_view.js`.
- الحالة الحالية: القائمة ديناميكية بالفعل، لكن `pcBest()` يختار الإطار الأكبر مساحة لا الإطار الذي يحمل الجودات.
- القيود: لا إعادة هيكلة، لا مكتبات جديدة، لا تعديل `AGENTS.md`، الحفاظ على إصلاحات 2026-12-04.

## Constitution Check
- أقل فرق ممكن: 6 ملفات كحد أقصى، كل تعديل ≤15 سطرًا ما لم يكن اختبارًا.
- أي منطق غير تافه ⇒ اختبار سلوكي في `tests/run_tests.mjs`.
- لا كتم أخطاء: إبقاء مسارات الاحتياط كما هي دون كتم صامت جديد.

## Design
1. `pcBest()`: انسخ منطق ترتيب `resolveVideoFrameId` محليًا (أولوية `quality.available.length`، ثم إطار غير علوي، ثم المساحة) — لا استيراد من background لأن اللوحة تعمل في إطار امتداد منفصل.
2. `apply()`: عند تغيّر `key` صفّر `attempts`؛ لا تغيير في `appliedKey` ولا في حاجز `force`.
3. `hlsManifestLevels`: صفّره في مستمع `emptied` الموجود أصلًا للفيديو.
4. `applyBoost`: اربط `ctx.onstatechange` مرة عند إنشاء السياق ليستأنف عند `suspended`.
5. `manifest.json`: أضف `*://www.youtube.com/shorts/*` و`*://m.youtube.com/shorts/*` للمجموعتين اللتين تشملان youtube.
6. `README.md`: قسم تشخيص قصير لتعارض `Enhancer for YouTube` (`qualityembeds=tiny`) مع تفضيل الجودة المحفوظ.

## Complexity Tracking
- تكرار ترتيب الإطارات في اللوحة مبرّر: لا يمكن استيراد دالة الخلفية دون نقلها إلى ملف مشترك يغيّر حزمة background.
- تأجيل Vimeo adapter يمنع تضخيم النطاق إلى 60 سطرًا من postMessage بلا قدرة اختبار حي.

## Verification
- `node tests/run_tests.mjs` (محلي، L4).
- متصفح حي: `browse` مع `world:"main"`/`frame` على `elabakra.com/course/48`؛ فتح اللوحة، قراءة أزرار الجودة، وتبديل درس.
