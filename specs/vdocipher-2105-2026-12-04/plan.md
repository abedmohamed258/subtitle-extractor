# الخطة التقنية — vdocipher-2105-2026-12-04

## Technical Context
- MV3 service worker مع صلاحية `http://*/*` و`https://*/*`، يملك `chrome.webRequest` (مراقبة غير حاجزة).
- محتوى الصفحة يعمل في `content/content_main.js` (عالم ISOLATED، أعلى الإطار).
- خطأ 2105 يصدر من `license.vdocipher.com/auth4`(status 403) بعد أن تُرسل ترويسات Windows؛ أي أن القرار يعتمد على منصة Widevine داخل challenge الترخيص لا على User-Agent.

## Design
1. `background/service_worker.js`: مستمع `webRequest.onCompleted` على `https://license.vdocipher.com/*` يرسل `{type:'subex-vdo-2105'}` إلى `tabId` عند `statusCode >= 400`، مع حماية `runtime.lastError`.
2. `content/content_main.js`: مستمع `chrome.runtime.onMessage` يعرض تنبيهًا ثابتًا بمعرّف `subex-vdo2105-notice`، مرة واحدة لكل تحميل، مع زر إغلاق، وزر اختياري لرابط `youtube.com/watch` إن وُجد في الصفحة.
3. `README.md`: سطران تحت قسم DRM/Linux يوضّحان أن ترويسات Windows لا تكفي وأن الإضافة لا تتجاوز DRM.

## Complexity Tracking
- لا تعديل على `main_world.js`: تمويه المنصة موجود أصلًا ويبقى مفيدًا للمواقع التي تفحص `navigator.platform` فقط، لكنه لا يغيّر نتيجة VdoCipher.
- لا استخدام `webRequestBlocking` (مطلوب صلاحية إضافية ولا يفيد هنا).

## Verification
- `node tests/run_tests.mjs` مع اختبار سلوكي للرسالة/التنبيه.
- تحقق حي على درس الجوهري: التنبيه يظهر بعد Error 2105، دون ادعاء تشغيل الفيديو.
