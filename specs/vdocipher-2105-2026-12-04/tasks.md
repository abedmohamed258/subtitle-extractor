# المهام — vdocipher-2105-2026-12-04

| # | المهمة | الملف | الحالة |
|---|---|---|---|
| US1 | رصد 403 من license.vdocipher.com عبر Resource Timing (بدل webRequest) | `content/vdo_notice.js` | منجز |
| US2 | تنبيه واضح داخل الصفحة بلا ادعاء تجاوز DRM | `content/vdo_notice.js` · `content/content_main.js` | منجز |
| US3 | زر نسخة YouTube إن وُجد رابط في الصفحة | `content/vdo_notice.js` | منجز |
| US4 | توثيق القيد + اختبار سلوكي | `README.md` · `tests/run_tests.mjs` | منجز |
| US5 | كولاب يبقى محظورًا لمصدر DRM + إعداد جاهز | `background/colab_handoff.js` · `tests/run_tests.mjs` | منجز |
| US6 | منع `captions:[]` الفارغ من أن يصير مرشح ترجمة | `core/classify.js` · `tests/run_tests.mjs` | منجز |
| R1 | مراجعة وفحص حي | — | منجز جزئيًا: التنبيه ظهر حيًا؛ الفيديو ذاته ما زال مرفوضًا من DRM |

## Deviation Log
- محاولة أول استخدمت `chrome.webRequest.onCompleted` في service worker ولم تُطلق (الطلب يصدر من سياق DRM); استُبدلت بمراقبة `PerformanceResourceTiming.responseStatus` في الصفحة — لا صلاحية إضافية ولا افتراضات.
- لا يمكن تشغيل فيديو VdoCipher على Linux دون تغيير شهادة Widevine؛ هذا تجاوز DRM مرفوض. الإضافة تكتشف وتشرح بدل الادعاء.
