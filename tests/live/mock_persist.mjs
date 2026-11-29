import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
const UD = '/tmp/pt/ud_' + Date.now();
const launch = () => puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', pipe: true, userDataDir: UD, enableExtensions: [process.env.EXT], args: ['--no-sandbox'] });
let fail = 0; const chk = (n, c, d) => { console.log((c ? 'ok   ' : 'FAIL ') + n + (d ? ' ' + d : '')); if (!c) fail++; };
const open = async (b) => { const t = await b.waitForTarget((t) => t.type() === 'service_worker' && t.url().includes('chrome-extension')); const id = new URL(t.url()).host; const p = await b.newPage(); await p.goto(`chrome-extension://${id}/ui/options/options.html`); return p; };
let b = await launch(); let p = await open(b);
// نحاكي مستخدمًا قديمًا: إعدادات بلا المفاتيح الجديدة + مكتبة
await p.evaluate(async () => {
  await chrome.storage.local.set({ settings: { theme: 'dark', defaultFormat: 'md', langHint: 'ar' } });
  const L = await import('../../core/library.js');
  await L.libPut({ title: 'درس محفوظ', course: 'ك', videoId: 'ABCDEFGHIJK', url: 'https://www.youtube.com/watch?v=ABCDEFGHIJK', cues: [{ start: 1, end: 3, text: 'كلام مهم عن المضارع التام' }] });
});
await b.close();
b = await launch(); p = await open(b);
await new Promise((r) => setTimeout(r, 1500));
const st = await p.evaluate(async () => { const o = await chrome.storage.local.get('settings'); const L = await import('../../core/library.js'); return { s: o.settings, n: await L.libCount() }; });
chk('settings survive browser restart', st.s.theme === 'dark' && st.s.defaultFormat === 'md', JSON.stringify(st.s));
chk('library survives browser restart', st.n === 1);
chk('new default keys are filled in for an old settings object', st.s.shim === true && st.s.panelAuto === true && st.s.compatMode === false);
await b.close(); fs.rmSync(UD, { recursive: true, force: true });
process.exit(fail ? 1 : 0);
