/**
 * background/yt_panel.js — قراءة نص الفيديو من لوحة "Show transcript" في YouTube.
 * YouTube لم يعد يقدّم ملف الترجمة (timedtext) لطلب مباشر بلا رمز المشغّل، لكن اللوحة
 * التي يفتحها أي مشاهد تعمل. نفتح تبويبًا خلفيًا بجلسة المستخدم، نوقف التشغيل فورًا،
 * نفتح اللوحة ونقرأ صفوفها، ثم نغلق التبويب. لا تنزيل فيديو ولا تسجيل ولا تجاوز حماية.
 */
import { rowsToCues } from '../core/ytpanel.js';

/* تُحقن داخل صفحة الفيديو: يجب أن تكون ذاتية بلا أي مرجع خارجي. */
async function panelScraper() {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const rowsEl = () => [...document.querySelectorAll('transcript-segment-view-model')];
  const out = { ok: false, title: '', rows: [], dur: null, kinds: null, videoId: null, reason: '' };
  try {
    for (let i = 0; i < 40 && !document.querySelector('#movie_player, video'); i++) await sleep(500);
    const v = document.querySelector('video');
    if (v) { try { v.muted = true; v.pause(); } catch { /* لا شيء */ } }
    const mp = document.querySelector('#movie_player');
    try {
      const pr = mp && mp.getPlayerResponse && mp.getPlayerResponse();
      if (pr) {
        out.videoId = pr.videoDetails && pr.videoDetails.videoId;
        out.dur = pr.videoDetails && Number(pr.videoDetails.lengthSeconds);
        const tr = pr.captions && pr.captions.playerCaptionsTracklistRenderer && pr.captions.playerCaptionsTracklistRenderer.captionTracks;
        out.kinds = Array.isArray(tr) ? tr.map((t) => (t.languageCode || '') + ':' + (t.kind === 'asr' ? 'asr' : 'man')) : [];
      }
    } catch { /* لا شيء */ }
    if (!out.dur && v && isFinite(v.duration)) out.dur = Math.round(v.duration);
    out.title = (document.title || '').replace(/ - YouTube$/, '');
    const finder = () => [...document.querySelectorAll('button, yt-button-shape button')].find((b) => /show transcript|عرض النص|إظهار النص|النص المكتوب/i.test((b.getAttribute('aria-label') || '') + ' ' + (b.innerText || '')));
    if (!rowsEl().length) {
      let btn = finder();
      if (!btn) {
        const more = document.querySelector('#description-inline-expander #expand, tp-yt-paper-button#expand, #expand');
        if (more) { more.click(); await sleep(800); btn = finder(); }
      }
      if (!btn) { out.reason = 'no-transcript-button'; return out; }
      btn.click();
    }
    let last = -1;
    let stable = 0;
    for (let i = 0; i < 40; i++) {
      await sleep(700);
      const n = rowsEl().length;
      if (n > 0 && n === last) { stable++; if (stable >= 3) break; } else stable = 0;
      last = n;
    }
    out.rows = rowsEl().map((e) => e.innerText);
    out.ok = out.rows.length > 0;
    if (!out.ok) out.reason = 'no-rows';
  } catch (e) {
    out.reason = String((e && e.message) || e);
  }
  return out;
}

const tabLoaded = (tabId, timeoutMs) => new Promise((resolve) => {
  let done = false;
  const fin = () => { if (!done) { done = true; chrome.tabs.onUpdated.removeListener(l); clearTimeout(t); resolve(); } };
  const l = (id, info) => { if (id === tabId && info.status === 'complete') fin(); };
  chrome.tabs.onUpdated.addListener(l);
  const t = setTimeout(fin, timeoutMs);
  chrome.tabs.get(tabId, (tab) => { if (tab && tab.status === 'complete') fin(); });
});

let busy = Promise.resolve();

/** يقرأ نص فيديو واحد: {title, cues, source, duration, error}. يُسلسل الطلبات (تبويب واحد في كل مرة). */
export const helperTabs = new Set();

export function fetchYtTranscriptPanel(videoId, { timeoutMs = 45000 } = {}) {
  const run = async () => {
    const res = { title: '', cues: null, source: null, duration: null, error: null };
    if (!/^[\w-]{11}$/.test(String(videoId || ''))) { res.error = 'معرّف فيديو غير صالح'; return res; }
    let tabId = null;
    try {
      const tab = await chrome.tabs.create({ url: 'https://www.youtube.com/watch?v=' + videoId, active: false });
      helperTabs.add(tab.id);
      tabId = tab.id;
      await tabLoaded(tabId, 20000);
      const exec = await Promise.race([
        chrome.scripting.executeScript({ target: { tabId }, func: panelScraper, world: 'MAIN' }),
        new Promise((_, rej) => setTimeout(() => rej(new Error('مهلة قراءة اللوحة')), timeoutMs)),
      ]);
      const r = exec && exec[0] && exec[0].result;
      if (!r) throw new Error('لا نتيجة من الصفحة');
      res.title = r.title || '';
      res.duration = r.dur || null;
      if (r.videoId && r.videoId !== videoId) throw new Error('الصفحة لم تحمّل الفيديو المطلوب');
      if (!r.ok) {
        res.error = r.reason === 'no-transcript-button' || r.reason === 'no-rows' ? 'لا توجد ترجمة' : 'تعذر قراءة اللوحة: ' + r.reason;
        return res;
      }
      const cues = rowsToCues(r.rows);
      if (!cues.length) { res.error = 'ترجمة فارغة'; return res; }
      res.cues = cues;
      const first = (r.kinds || [])[0] || '';
      res.source = 'لوحة النص' + (first ? ' ' + first.replace(':asr', ' (تلقائي)').replace(':man', '') : '');
    } catch (e) {
      res.error = (e && e.message) || String(e);
    } finally {
      if (tabId != null) { helperTabs.delete(tabId); try { await chrome.tabs.remove(tabId); } catch { /* أُغلق */ } }
    }
    return res;
  };
  const p = busy.then(run, run);
  busy = p.catch(() => {});
  return p;
}
