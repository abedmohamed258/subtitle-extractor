import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const posted = [];
const win = {
  URL,
  location: { origin: 'https://www.youtube.com', hostname: 'www.youtube.com' },
  document: { querySelector: () => null, hidden: false, addEventListener: () => {} },
  CustomEvent: class { constructor(t, o) { this.type = t; this.detail = o.detail; } },
  dispatchEvent: (e) => { if (e.type === 'subex-net') posted.push(JSON.parse(e.detail)); },
  addEventListener: () => {},
  ytInitialPlayerResponse: {
    videoDetails: { videoId: 'abc', title: 'درس تجريبي' },
    captions: {
      playerCaptionsTracklistRenderer: {
        captionTracks: [
          { baseUrl: 'https://www.youtube.com/api/timedtext?v=abc&lang=ar', languageCode: 'ar', kind: 'asr' },
          { baseUrl: 'https://evil.example/x', languageCode: 'en' },
        ],
      },
    },
  },
  fetch: async () => ({ ok: true, text: async () => 'WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nمرحبا\n' }),
  setInterval: (...a) => { const t = setInterval(...a); if (t && t.unref) t.unref(); return t; },
  clearInterval,
};
win.window = win;
vm.createContext(win);
vm.runInContext(fs.readFileSync('content/yt_embed.js', 'utf8'), win);
await new Promise((r) => setTimeout(r, 120));

assert.equal(posted.length, 1, 'يجب التقاط مسار واحد صالح وتجاهل غير يوتيوب');
assert.equal(posted[0].url, 'https://www.youtube.com/api/timedtext/abc.ar.auto.vtt');
assert.ok(posted[0].body.includes('مرحبا'), 'جسم الترجمة يحتوي النص');
console.log('ok - yt_embed_sim:', posted[0].url);
