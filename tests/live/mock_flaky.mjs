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
const COURSE = `<html><body><h1>كورس تجريبي</h1>
<button id="s1">القسم الأول (0/2)</button><button id="s2">القسم الثاني (0/1)</button><div id="list"></div>
<script>
const data = { 'القسم الأول (0/2)': [['/userprofile/courses/course/30/sections/1/video/11','الدرس الأول'],['/userprofile/courses/course/30/sections/1/video/12','الدرس الثاني']], 'القسم الثاني (0/1)': [['/userprofile/courses/course/30/sections/2/video/21','درس بانى']] };
for (const b of document.querySelectorAll('button')) b.onclick = () => { for (const [h,t] of data[b.innerText]) { const x = document.createElement('button'); x.innerHTML = t + ' <a href="' + h + '">مشاهدة</a>'; document.getElementById('list').appendChild(x); } };
</script></body></html>`;
const LESSON = { 11: 'https://www.youtube.com/embed/AAAAAAAAAAA', 12: 'https://iframe.mediadelivery.net/embed/1/x', 21: 'https://www.youtube.com/embed/BBBBBBBBBBB' };
const srv = https.createServer({ key: fs.readFileSync(CERT + '/k.pem'), cert: fs.readFileSync(CERT + '/c.pem') }, (req, res) => {
  const host = (req.headers.host || '').split(':')[0];
  const u = new URL(req.url, 'https://' + host);
  const ok = (b, ct = 'text/html; charset=utf-8') => { res.writeHead(200, { 'content-type': ct, 'access-control-allow-origin': '*' }); res.end(b); };
  if (host === 'ibnalazhar.com') {
    const m = /\/video\/(\d+)/.exec(u.pathname);
    if (m && m[1]==='11' && !globalThis.__hit11) { globalThis.__hit11 = 1; return ok('<html><body>loading</body></html>'); }
    if (m) return ok('<html><body><h1>درس</h1><iframe src="' + LESSON[m[1]] + '"></iframe></body></html>');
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
const r = await op.evaluate((tabId) => new Promise((res) => chrome.runtime.sendMessage({ type: 'yt-batch-start', tabId, url: 'https://ibnalazhar.com/userprofile/courses/course/30', awaitResult: true, fast: true }, res)), tabId);
const bt = r && r.batch;
console.log(JSON.stringify(bt && { phase: bt.phase, error: bt.error, title: bt.title, counts: bt.counts, total: bt.lessonsTotal, res: bt.results, files: bt.files }));
chk('phase done', bt && bt.phase === 'done');
chk('3 lessons discovered over 2 sections', bt && bt.lessonsTotal === 3);
chk('2 YouTube lessons got captions via panel route', bt && bt.counts.withSubs === 2);
chk('bunny lesson reported as gap', bt && bt.counts.withoutSubs === 1);
chk('combined file written', bt && bt.files.length === 1);

const r2 = await op.evaluate((tabId) => new Promise((res) => chrome.runtime.sendMessage({ type: 'yt-batch-start', tabId, url: 'https://ibnalazhar.com/userprofile/courses/course/99', awaitResult: true, fast: true }, res)), tabId);
chk('empty course -> clear error, not a crash', r2 && r2.batch && r2.batch.phase === 'error' && /سجّل الدخول/.test(r2.batch.error || ''), JSON.stringify(r2 && r2.batch && r2.batch.error));
const r3 = await op.evaluate((tabId) => new Promise((res) => chrome.runtime.sendMessage({ type: 'yt-batch-start', tabId, url: 'https://example.com/x', awaitResult: true }, res)), tabId);
chk('bad url -> error phase', r3 && r3.batch && r3.batch.phase === 'error');
await op.evaluate(async () => { const L = await import('../../core/library.js'); await L.libClear(); });
const p4 = op.evaluate((tabId) => new Promise((res) => chrome.runtime.sendMessage({ type: 'yt-batch-start', tabId, url: 'https://ibnalazhar.com/userprofile/courses/course/30', awaitResult: true, fast: true }, res)), tabId);
await new Promise((r) => setTimeout(r, 6800));
await op.evaluate(() => new Promise((res) => chrome.runtime.sendMessage({ type: 'yt-batch-stop' }, res)));
const r4 = await p4;
chk('cancel stops the batch (cancelled phase, fewer than 3 done)', r4 && r4.batch && r4.batch.phase === 'cancelled' && r4.batch.lessonsDone < 3, JSON.stringify(r4 && r4.batch && [r4.batch.phase, r4.batch.lessonsDone]));
const pg = (await b.pages()).map((t) => t.url()); chk('helper tabs closed', pg.filter((u) => /\/watch|video\/|course\//.test(u)).length === 1, JSON.stringify(pg));
await b.close(); srv.close();
process.exit(fail ? 1 : 0);
