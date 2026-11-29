// اختبار Chrome حقيقي: مشغّل YouTube مضمّن في درس منصة يعيد ملف ترجمة فارغًا -> الخلفية تقرأ لوحة النص وتضيف مرشّح VTT.
// (مسار لوحة النص). www.youtube.com يُوجَّه لخادم HTTPS محلي (شهادة ذاتية).
import https from 'https';
import fs from 'fs';
import puppeteer from 'puppeteer-core';
const CERT = process.env.CERT || '/tmp/cert';
const PORT = 8443;
const page = (id) => {
  if (id === 'NOCAPTION11') return '<html><head><title>x - YouTube</title></head><body><div id="movie_player"></div><script>var ytInitialPlayerResponse={"playabilityStatus":{"status":"OK"},"videoDetails":{"title":"x"}};</script></body></html>';
  const pr = { playabilityStatus: { status: 'OK' }, videoDetails: { title: 'درس ' + id, videoId: id, lengthSeconds: '125' }, captions: { playerCaptionsTracklistRenderer: { captionTracks: [{ baseUrl: 'https://www.youtube.com/api/timedtext?v=' + id + '&lang=ar&kind=asr', languageCode: 'ar', kind: 'asr' }] } } };
  return `<html><head><title>درس ${id} - YouTube</title></head><body>
<div id="movie_player"></div><video></video>
<div id="description-inline-expander"><tp-yt-paper-button id="expand">more</tp-yt-paper-button></div>
<script>
var ytInitialPlayerResponse = ${JSON.stringify(pr)};
document.querySelector('#movie_player').getPlayerResponse = () => ytInitialPlayerResponse;
document.querySelector('video').pause = () => { window.__paused = true; };
document.getElementById('expand').onclick = () => { const b = document.createElement('button'); b.setAttribute('aria-label','Show transcript'); b.id='tb';
  b.onclick = () => setTimeout(() => { const host = document.createElement('div'); document.body.appendChild(host);
    const rows = [['0:00','بسم الله'],['0:09','الدرس الأول'],['1:05','نهاية']];
    rows.forEach(([t,x],i) => { const e = document.createElement('transcript-segment-view-model');
      e.innerText = i===1 ? t+'9 seconds'+x : t+'\\n'+x; host.appendChild(e); }); }, 600);
  document.body.appendChild(b); };
</script></body></html>`;
};
const embed = (id) => `<html><head><title>embed</title></head><body><script>
window.ytInitialPlayerResponse = ${JSON.stringify({ playabilityStatus: { status: 'OK' }, videoDetails: { title: 'درس ' + id, videoId: id }, captions: { playerCaptionsTracklistRenderer: { captionTracks: [{ baseUrl: 'https://www.youtube.com/api/timedtext?v=' + id + '&lang=ar&kind=asr', languageCode: 'ar', kind: 'asr' }] } } })};
</script><video></video></body></html>`;
const EMPTY = '<html><body><h1>تسجيل الدخول</h1></body></html>';
const N = Number(process.env.N || 100);
const vid = (n) => 'V' + String(n).padStart(10, '0');
const kindOf = (n) => (n % 10 === 0 ? 'bunny' : n % 13 === 0 ? 'none' : 'yt');
const sections = [0, 1, 2, 3].map((k) => [...Array(N).keys()].filter((n) => n % 4 === k).map((n) => n + 1));
const COURSE = `<html><body><h1>كورس كبير</h1>${sections.map((_, k) => `<button>القسم ${k + 1} (0/${sections[k].length})</button>`).join('')}<div id="list"></div>
<script>
const data = ${JSON.stringify(Object.fromEntries(sections.map((ls, k) => ['القسم ' + (k + 1) + ' (0/' + ls.length + ')', ls.map((n) => ['/userprofile/courses/course/30/sections/' + (k + 1) + '/video/' + n, 'درس ' + n])])))};
for (const b of document.querySelectorAll('button')) b.onclick = () => { for (const [h,t] of data[b.innerText]) { const x = document.createElement('button'); x.innerHTML = t + ' <a href="' + h + '">مشاهدة</a>'; document.getElementById('list').appendChild(x); } };
</script></body></html>`;
const LESSON = (n) => (kindOf(n) === 'bunny' ? 'https://iframe.mediadelivery.net/embed/1/x' : kindOf(n) === 'none' ? 'about:blank' : 'https://www.youtube.com/embed/' + vid(n));
const srv = https.createServer({ key: fs.readFileSync(CERT + '/k.pem'), cert: fs.readFileSync(CERT + '/c.pem') }, (req, res) => {
  const host = (req.headers.host || '').split(':')[0];
  const u = new URL(req.url, 'https://' + host);
  const ok = (b, ct = 'text/html; charset=utf-8') => { res.writeHead(200, { 'content-type': ct, 'access-control-allow-origin': '*' }); res.end(b); };
  if (host === 'ibnalazhar.com') {
    const m = /\/video\/(\d+)/.exec(u.pathname);
    if (m) return ok('<html><body><h1>درس</h1><iframe src="' + LESSON(Number(m[1])) + '"></iframe></body></html>');
    return ok(u.pathname.includes('/course/99') ? EMPTY : COURSE);
  }
  if (u.pathname.startsWith('/embed/')) return ok(embed(u.pathname.split('/')[2]));
  if (u.pathname === '/watch') return ok(page(u.searchParams.get('v')));
  if (u.pathname.startsWith('/api/timedtext')) return ok('', 'text/vtt');
  ok('<html></html>');
}).listen(PORT);
const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', pipe: true, enableExtensions: [process.env.EXT || '.'],
  args: ['--no-sandbox', '--ignore-certificate-errors', `--host-resolver-rules=MAP www.youtube.com 127.0.0.1:${PORT}, MAP ibnalazhar.com 127.0.0.1:${PORT}`], defaultViewport: { width: 1200, height: 800 } });
const swt = await b.waitForTarget((t) => t.type() === 'service_worker' && t.url().includes('chrome-extension'));
const extId = new URL(swt.url()).host;
let fail = 0;
const chk = (n, c, d) => { console.log((c ? 'ok   ' : 'FAIL ') + n + (d ? ' ' + d : '')); if (!c) fail++; };
const lp = await b.newPage();
await lp.goto('https://ibnalazhar.com/userprofile/courses/course/30', { waitUntil: 'domcontentloaded' });
const op = await b.newPage();
await op.goto(`chrome-extension://${extId}/ui/options/options.html`);
const tabId = await op.evaluate(async () => (await chrome.tabs.query({ url: 'https://ibnalazhar.com/*' }))[0].id);
const start = (fast = true) => op.evaluate((tabId) => new Promise((res) => chrome.runtime.sendMessage({ type: 'yt-batch-start', tabId, url: 'https://ibnalazhar.com/userprofile/courses/course/30', awaitResult: true, fast: true }, res)), tabId);
const heap = () => swt.worker().then((w) => w.evaluate(() => (performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1e6) : -1)));
const h0 = await heap();
const t0 = Date.now();
const p1 = start();
await new Promise((r) => setTimeout(r, Number(process.env.STOP_MS || 75000)));
await op.evaluate(() => new Promise((res) => chrome.runtime.sendMessage({ type: 'yt-batch-stop' }, res)));
const r1 = (await p1).batch;
console.log('RUN1', JSON.stringify([r1.phase, r1.lessonsDone, r1.lessonsTotal, Date.now() - t0, 'ms']));
chk('stop mid-batch gives cancelled with partial progress', r1.phase === 'cancelled' && r1.lessonsDone > 0 && r1.lessonsDone < r1.lessonsTotal);
const t1 = Date.now();
const r2 = (await start()).batch;
const h1 = await heap();
console.log('RUN2', JSON.stringify([r2.phase, r2.lessonsDone, r2.counts, Date.now() - t1, 'ms']), 'heapMB', h0, h1);
const want = { bunny: [...Array(N).keys()].filter((i) => kindOf(i + 1) === 'bunny').length, none: [...Array(N).keys()].filter((i) => kindOf(i + 1) === 'none').length };
chk('finished all lessons', r2.phase === 'done' && r2.lessonsDone === N);
chk('captions for every YouTube lesson', r2.counts.withSubs === N - want.bunny - want.none, JSON.stringify(r2.counts));
chk('bunny lessons are gaps, missing player is a failure (partial failure handled)', r2.counts.withoutSubs === want.bunny && r2.counts.failed === want.none);
chk('resume reused saved lessons', (r2.counts.resumed || 0) >= r1.counts.withSubs, 'resumed=' + r2.counts.resumed + ' run1withSubs=' + r1.counts.withSubs);
chk('service worker heap sane (<150MB)', h1 < 150);
const pg = (await b.pages()).map((t) => t.url());
chk('no leftover helper tabs', pg.filter((u) => /watch|video\/|embed/.test(u)).length === 0, JSON.stringify(pg));
await b.close(); srv.close();
process.exit(fail ? 1 : 0);
