# مستخرج الترجمات — SubExtract (v2.1.0)

> **ملخص البنية الحالية:** امتداد Chrome (MV3) عام يعمل على **أي منصة تعليمية أو مشغّل ويب (`http/https`)** — بدون تقييد بمواقع محددة، مع 8 ملفات تعريف مرجعية جاهزة وميزة «منصاتي واختصاراتي» المخصّصة، وتحكم متكامل في المشغّل (السرعة، تضخيم الصوت حتى 300%، الجودة وتثبيت مسار HLS، صورة داخل صورة)، ووضع توافق Linux، ومكتبة بحث عربية محلية، ومسار تفريغ صوتي لملفاتك عبر Whisper على Google Colab. لا تنزيل فيديو ولا تجاوز DRM.

## المنصات والعمل الشامل

يعمل الالتقاط الشبكي ومراقبة `<track>` / `video.textTracks` وYouTube المضمّن والتحكم بالمشغّل على **كل مواقع الويب (`http://*/*` و`https://*/*`)**، مع ملفات تعريف مرجعية مدمجة لـ 8 منصات في `core/profiles.js` ودعم دفعات LearnDash (`mrmohamedatef.com`) ودفعات كورسات ابن الأزهر والجوهري (`ibnalazhar.com` / `ahmed-elgohary.com`) وقوائم YouTube.

## التثبيت (Load Unpacked)

1. حمّل مجلد `subtitle-extractor`.
2. افتح `chrome://extensions` في Chrome وفعّل **Developer mode** (وضع المطوّر).
3. اضغط **Load unpacked** واختر مجلد `subtitle-extractor`.
4. ثبّت الأيقونة في شريط الأدوات. يعمل على Chrome/Edge/Brave إصدار 116 أو أحدث.

## الاستخدام في 4 خطوات

1. **سجّل دخولك** إلى المنصة واشترك في الكورس.
2. افتح صفحة الدرس وشغّل الفيديو **5–10 ثوانٍ** — تظهر فقاعة «ترجمة الفيديو متاحة» أو «أدوات المشغّل جاهزة».
3. اضغط الفقاعة (أو أيقونة الإضافة) لفتح اللوحة:
   - قائمة الفيديوهات والملفات المكتشفة مجمّعة حول الفيديو النشط.
   - زر **استخراج الترجمة الآن**: يجرب **5 مستويات** بترتيب الأولوية حسب المرشّح المختار:
     `dom-tracks` ← `sniffed-subs` ← `hls-subs` ← `platform-api` ← `yt-watch`.
   - عند النجاح: اختر المسار (مع خيار الترجمة الثنائية والتنظيف الذكي)، عاين النص وابحث فيه مع الانتقال الزمني، ثم نزّل بأي من 8 صيغ (`SRT`, `VTT`, `TXT`, `TXT وقت`, `JSON`, `CSV`, `ASS`, `Markdown`) أو انسخ لـ AI.
4. للتسجيلات الصوتية الخاصة أو عند غياب الترجمة المنشورة: قسـم **«عندك تسجيل صوتي بنفسك؟»** يتيح تنزيل دفتر `colab/Whisper_Audio_To_Subtitles.ipynb` مجانًا على T4 GPU.

## خصوصيتك وأمنك

- لا قراءة للكوكيز (`document.cookie` / `chrome.cookies` غير موجودة نهائيًا).
- لا إرسال لأي خادم خارجي — المعالجة والبحث (`IndexedDB`) محليًا على جهازك فقط.
- صلاحيات MV3 أربع فقط (`storage`, `downloads`, `declarativeNetRequest`, `scripting`) مع نطاق عرض عام `http://*/*` و`https://*/*`.
- التحقق من المرسل (`isExtSender`) على كل أوامر الخلفية ومنافذ اللوحة، ومنع SSRF للشبكات الخاصة في `http_client.js`.
- التفاصيل الكاملة في [`SECURITY_PRIVACY.md`](./SECURITY_PRIVACY.md).

## وضع توافق Linux

بعض المنصات ترفض التشغيل على Linux عبر فحص `User-Agent` أو `navigator.platform`:
- تفعيله per-site أو عامًا يضيف قواعد `declarativeNetRequest` جلسية وسكربت `content/compat_force.js` في عالم `MAIN` عند `document_start`.
- **حد DRM موثق:** خطأ `Error 2105` من VdoCipher يصدر عن وحدة Widevine CDM نفسها على Linux، ولا تتجاوزه الإضافة.

## بنية المشروع (معيارية بعد المراجعة المعمارية)

```
subtitle-extractor/
├── manifest.json            # MV3 — 4 صلاحيات + http/https + content_scripts
├── content/
│   ├── compat_force.js      # تمويه platform/userAgentData المبكر على Linux
│   ├── main_world.js        # التمويه + fetch/XHR + تثبيت HLS + رصد SPA/EME
│   ├── yt_embed.js          # استخراج مسارات YouTube داخل الإطارات المضمّنة
│   ├── embed_tracks.js      # مسح video.textTracks في المشغّلات المضمّنة
│   ├── content_main.js      # عالم ISOLATED: DOM/tracks + الفقاعة وحقن اللوحة
│   ├── player_main.js       # محوّلات جودة المشغّلات (hls/dash/shaka/plyr/yt/bunny)
│   └── player_controls.js   # السرعة وتضخيم الصوت وPiP وربط جودة المشغّل
├── background/
│   ├── service_worker.js    # نقطة الدخول وموجّه الرسائل المعياري (routes Map)
│   ├── panel_ports.js       # منافذ اللوحة الموثقة ودفع الملخصات
│   ├── tab_injector.js      # الحقن الآمن للإطارات وإعادة المسح
│   ├── handlers/            # capture / extraction / player / batch
│   ├── jobs.js              # منسق الاستخراج والسجل والتنزيل
│   ├── extraction_levels.js # المستويات الخمسة لاستخراج الترجمات
│   ├── http_client.js       # عميل الشبكة مع حماية SSRF وحد البايتات
│   ├── keepalive.js         # إبقاء عامل الخدمة حيًا أثناء المهام
│   ├── colab_handoff.js     # خطة الفيديو وتجهيز تسليم Colab
│   ├── sniffer_store.js     # مخزن الحالة + chrome.storage.session
│   ├── rules_engine.js      # قواعد dNR المتسلسلة + compat_force.js
│   ├── batch.js             # دفعة LearnDash
│   ├── ibn_batch.js         # دفعة ابن الأزهر والجوهري
│   ├── yt_batch.js          # دفعة قوائم YouTube
│   ├── yt_panel.js          # قراءة لوحة Show transcript عند الحاجة
│   └── tab_wait.js          # انتظار تحميل التبويب مع مراقبة الإغلاق
├── core/                    # وحدات نقية قابلة للاختبار في Node
│   ├── constants.js / settings.js / classify.js / format.js
│   ├── group.js / pipeline.js / profiles.js / models.js
│   ├── learndash.js / library.js / ytplaylist.js / ytpanel.js / ibn.js / zip.js
├── ui/
│   ├── shared/              # base.css / ui.js / dom.js / theme.js / runtime.js / candidates.js
│   ├── panel/               # panel.html / panel.css + state/views معزولة
│   ├── popup/               # popup.html / popup.css / popup.js
│   └── options/             # options.html / options.css + sites/library/video modules
├── colab/                   # Whisper_T4_Subtitles.ipynb + Whisper_Audio_To_Subtitles.ipynb
├── tests/                   # 81 اختبارًا في run_tests.mjs + yt_embed_sim.mjs + validate_nb.py
└── docs/                    # الأدلة والمصفوفات وتوثيق الأمن والحدود
```

## الاختبارات

```bash
node tests/run_tests.mjs     # 81/81 اختبار وحدة وتكامل
node tests/yt_embed_sim.mjs  # محاكاة التقاط مشغّل YouTube
python3 tests/validate_nb.py # فحص JSON وبناء الجملة لدفتري Colab
```

## حدود الاستخدام الأخلاقية

الامتداد مصمم ليعمل **حصريًا** على المحتوى الذي اشتركت به. لا يتجاوز دروب الدفع ولا حمايات DRM ولا يوفر أي آلية للوصول إلى محتوى غير مصرح به.
