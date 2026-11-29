// اختبار Chrome حقيقي: مسار لوحة النص. www.youtube.com يُوجَّه لخادم HTTPS محلي (شهادة ذاتية).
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
const srv = https.createServer({ key: fs.readFileSync(CERT + '/k.pem'), cert: fs.readFileSync(CERT + '/c.pem') }, (req, res) => {
  const u = new URL(req.url, 'https://www.youtube.com');
  if (u.pathname === '/watch') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); return res.end(page(u.searchParams.get('v'))); }
  if (u.pathname.startsWith('/api/timedtext')) { res.writeHead(200, { 'content-type': 'text/vtt', 'access-control-allow-origin': '*' }); return res.end(''); } // فارغ كما في YouTube الحقيقي
  res.writeHead(200); res.end('<html></html>');
}).listen(PORT);
const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', pipe: true, enableExtensions: [process.env.EXT || '.'],
  args: ['--no-sandbox', '--ignore-certificate-errors', `--host-resolver-rules=MAP www.youtube.com 127.0.0.1:${PORT}`], defaultViewport: { width: 1200, height: 800 } });
const swt = await b.waitForTarget((t) => t.type() === 'service_worker' && t.url().includes('chrome-extension'));
const extId = new URL(swt.url()).host;
const p = await b.newPage();
await p.goto(`chrome-extension://${extId}/ui/options/options.html`);
const ask = (id) => p.evaluate((id) => new Promise((r) => chrome.runtime.sendMessage({ type: 'yt-fetch-one', videoId: id }, r)), id);
let fail = 0;
const chk = (n, c, d) => { console.log((c ? 'ok   ' : 'FAIL ') + n + (d ? ' ' + d : '')); if (!c) fail++; };
const t0 = Date.now();
const r1 = await ask('AAAAAAAAAAA');
chk('panel route returns 3 cues', r1.cues && r1.cues.length === 3, JSON.stringify(r1.cues && r1.cues.map((c) => [c.start, c.text])));
chk('merged label row parsed (9s)', r1.cues && r1.cues[1].start === 9 && r1.cues[1].text === 'الدرس الأول');
chk('duration from player response', r1.duration === 125, String(r1.duration));
chk('source label', /لوحة النص/.test(r1.source || ''), r1.source);
const r2 = await ask('NOCAPTION11');
chk('no captions -> error, no cues', !r2.cues && /لا توجد ترجمة/.test(r2.error || ''), r2.error);
const tabs = await b.pages();
chk('helper tabs closed', tabs.filter((t) => t.url().includes('youtube.com')).length === 0, String(tabs.map((t) => t.url())));
console.log('elapsed ms', Date.now() - t0);
await b.close(); srv.close();
process.exit(fail ? 1 : 0);
