// اختبار Chrome حقيقي: مسار لوحة النص. www.youtube.com يُوجَّه لخادم HTTPS محلي (شهادة ذاتية).
import https from 'https';
import fs from 'fs';
import puppeteer from 'puppeteer-core';
const CERT = process.env.CERT || '/tmp/cert';
const PORT = 8443;
const page = (id) => {
  const mode = id.slice(5);
  const pr = { playabilityStatus: { status: 'OK' }, videoDetails: { title: 'multi ' + id, videoId: id, lengthSeconds: '60' }, captions: { playerCaptionsTracklistRenderer: { captionTracks: [{ baseUrl: 'https://www.youtube.com/api/timedtext?v=' + id + '&lang=en', languageCode: 'en', kind: 'asr' }, { baseUrl: 'https://www.youtube.com/api/timedtext?v=' + id + '&lang=ar', languageCode: 'ar', kind: 'asr' }] } } };
  return `<html><head><title>multi ${id} - YouTube</title></head><body>
<div id="movie_player"></div><video></video>
<div id="description-inline-expander"><tp-yt-paper-button id="expand">more</tp-yt-paper-button></div>
<script>
var ytInitialPlayerResponse = ${JSON.stringify(pr)};
document.querySelector('#movie_player').getPlayerResponse = () => ytInitialPlayerResponse;
const MODE = ${JSON.stringify(mode)};
const mk = (rows) => { document.getElementById('host')?.remove(); const host = document.createElement('div'); host.id = 'host'; document.body.appendChild(host);
  rows.forEach(([t, x]) => { const e = document.createElement('transcript-segment-view-model'); e.innerText = t + String.fromCharCode(10) + x; host.appendChild(e); }); };
document.getElementById('expand').onclick = () => { const b = document.createElement('button'); b.setAttribute('aria-label', 'Show transcript');
  b.onclick = () => setTimeout(() => { mk([['0:00', 'hello and welcome'], ['0:09', 'first lesson'], ['1:05', 'the end']]);
    if (MODE !== 'NOSELE') { const c = document.createElement('button'); c.setAttribute('aria-label', 'Language: English (auto-generated)'); c.innerText = 'English (auto-generated)';
      c.onclick = () => { const m = document.createElement('div'); m.id = 'menu'; const o1 = document.createElement('div'); o1.setAttribute('role', 'menuitem'); o1.innerText = 'English (auto-generated)';
        m.appendChild(o1); if (MODE === 'WITHSE') { const o2 = document.createElement('div'); o2.setAttribute('role', 'menuitem'); o2.innerText = 'العربية (تلقائي)'; o2.onclick = () => { m.remove(); setTimeout(() => mk([['0:00', 'بسم الله'], ['0:09', 'الدرس الأول'], ['1:05', 'نهاية']]), 300); }; m.appendChild(o2); }
        document.body.appendChild(m); };
      document.body.appendChild(c); } }, 400);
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
const a = await ask('MULTIWITHSE');
chk('multi-track: Arabic picked from the language menu', a.cues && /بسم الله/.test(a.cues[0].text) && /اختيرت العربية/.test(a.source), JSON.stringify([a.source, a.error]));
const n1 = await ask('MULTINOSELE');
chk('no selector: falls back to default language, still returns cues', n1.cues && /hello/.test(n1.cues[0].text) && /تعذّر اختيار العربية/.test(n1.source), JSON.stringify([n1.source, n1.error]));
const n2 = await ask('MULTINOARAB');
chk('selector but no Arabic option: falls back to default', n2.cues && /hello/.test(n2.cues[0].text) && /تعذّر/.test(n2.source), JSON.stringify([n2.source, n2.error]));
await b.close(); srv.close();
process.exit(fail ? 1 : 0);
