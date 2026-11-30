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
const lesson = '<html><body><div id=app><h1>الكيمياء</h1><button id=open>اتزان 1</button></div><script>document.getElementById("open").onclick=()=>{const m=document.createElement("div");m.id="modal";m.innerHTML="<iframe src=https://www.youtube.com/embed/AAAAAAAAAAA width=640 height=360></iframe>";document.body.appendChild(m);history.pushState({},"","/course/63#lesson")}</script></body></html>';
const srv = https.createServer({ key: fs.readFileSync(CERT + '/k.pem'), cert: fs.readFileSync(CERT + '/c.pem') }, (req, res) => {
  const host = (req.headers.host || '').split(':')[0];
  const u = new URL(req.url, 'https://' + host);
  const ok = (b, ct = 'text/html; charset=utf-8') => { res.writeHead(200, { 'content-type': ct, 'access-control-allow-origin': '*' }); res.end(b); };
  if (host === 'elabakra.com') return ok(lesson);
  if (u.pathname.startsWith('/embed/')) return ok(embed(u.pathname.split('/')[2]));
  if (u.pathname === '/watch') return ok(page(u.searchParams.get('v')));
  if (u.pathname.startsWith('/api/timedtext')) return ok('', 'text/vtt');
  ok('<html></html>');
}).listen(PORT);
const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', pipe: true, enableExtensions: [process.env.EXT || '.'],
  args: ['--no-sandbox', '--ignore-certificate-errors', `--host-resolver-rules=MAP www.youtube.com 127.0.0.1:${PORT}, MAP elabakra.com 127.0.0.1:${PORT}`], defaultViewport: { width: 1200, height: 800 } });
const swt = await b.waitForTarget((t) => t.type() === 'service_worker' && t.url().includes('chrome-extension'));
const extId = new URL(swt.url()).host;
let fail = 0;
const chk = (n, c, d) => { console.log((c ? 'ok   ' : 'FAIL ') + n + (d ? ' ' + d : '')); if (!c) fail++; };

const lp = await b.newPage();
await lp.goto('https://elabakra.com/course/63', { waitUntil: 'domcontentloaded' });
await lp.click('#open');
const op = await b.newPage();
await op.goto(`chrome-extension://${extId}/ui/options/options.html`);
const tabId = await op.evaluate(async () => (await chrome.tabs.query({ url: 'https://elabakra.com/*' }))[0].id);
let c = null;
for (let i = 0; i < 20 && !c; i++) {
  await new Promise((r) => setTimeout(r, 1500));
  // الرسالة من صفحة الإضافة تحمل tabId الخاص بها، لذا نطلب الحالة بإرسالها من داخل صفحة المنصة نفسها (كما تفعل النافذة المضمّنة)
  const st = await op.evaluate((tabId) => new Promise((r) => chrome.runtime.sendMessage({ type: 'get-status', tabId, _t: 1 }, r)), tabId);
  c = ((st && st.candidates) || []).find((x) => /timedtext/.test(x.url) && x.hasBody) || null;
}
chk('candidate from empty embed caption appears with a body', !!c);
const st0 = await op.evaluate((tabId) => new Promise((r) => chrome.runtime.sendMessage({ type: 'get-status', tabId, _t: 1 }, r)), tabId);
chk('page recognised as supported site (popup would not say unsupported)', st0 && st0.onSupportedSite === true, JSON.stringify({s: st0 && st0.onSupportedSite}));
const pages = await b.pages();
chk('helper tabs closed', pages.filter((t) => /youtube\.com\/watch/.test(t.url())).length === 0);
await b.close(); srv.close();
process.exit(fail ? 1 : 0);
