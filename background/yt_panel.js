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
    for (let i = 0; i < 25 && !document.querySelector('#movie_player, video'); i++) await sleep(500);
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
    let clickedBtn = null;
    if (!rowsEl().length) {
      let btn = finder();
      // زر «عرض النص» يُرسم متأخرًا عن المشغّل: ننتظر ونوسّع الوصف بدل محاولة واحدة
      for (let i = 0; i < 20 && !btn; i++) {
        const more = document.querySelector('#description-inline-expander #expand, tp-yt-paper-button#expand, #expand');
        if (more && !more.__subexExpanded) { more.__subexExpanded = true; try { more.click(); } catch { /* لا شيء */ } }
        await sleep(700);
        btn = finder();
      }
      if (!btn) { out.reason = 'no-transcript-button'; return out; }
      btn.click();
      clickedBtn = btn;
    }
    let last = -1;
    let stable = 0;
    for (let i = 0; i < 25; i++) {
      await sleep(700);
      const n = rowsEl().length;
      if (n > 0 && n === last) { stable++; if (stable >= 3) break; } else stable = 0;
      last = n;
      // النقرة الأولى قد تذهب لتفعيل اللوحة فقط: نعيدها مرة واحدة إن بقيت اللوحة فارغة
      if (n === 0 && i === 10 && clickedBtn) { try { clickedBtn.click(); } catch { /* لا شيء */ } }
    }
    out.rows = rowsEl().map((e) => e.innerText);
    out.picker = 'not-needed';
    try {
      // فيديو متعدد المسارات: لو الصفوف الحالية ليست عربية وفيه مسار عربي نحاول اختيار العربية من قائمة لغة اللوحة. أي فشل = نبقي الافتراضي.
      const isAr = (arr) => { const t = arr.slice(0, 12).join(' '); const ar = (t.match(/[\u0600-\u06FF]/g) || []).length; const la = (t.match(/[A-Za-z]/g) || []).length; return ar > la; };
      const langs = new Set((out.kinds || []).map((k) => k.split(':')[0].toLowerCase()));
      if (out.rows.length && langs.size > 1 && [...langs].some((l) => /^ar/.test(l)) && !isAr(out.rows)) {
        const panel = document.querySelector('ytd-engagement-panel-section-list-renderer[target-id*="transcript"]') || document;
        const ctrl = [...panel.querySelectorAll('button, [role=button], [aria-haspopup], yt-dropdown-menu tp-yt-paper-button')].find((e) => !/close|إغلاق/i.test(e.getAttribute('aria-label') || '') && /language|اللغة|auto-generated|English|\(.*\)/i.test((e.getAttribute('aria-label') || '') + ' ' + (e.innerText || '')) && e.tagName !== 'MACRO-MARKERS-PANEL-ITEM-VIEW-MODEL' && !e.closest('transcript-segment-view-model'));
        if (!ctrl) out.picker = 'no-selector';
        else {
          ctrl.click(); await sleep(700);
          const item = [...document.querySelectorAll('[role=menuitem], [role=option], tp-yt-paper-item, a.yt-simple-endpoint')].find((e) => /^\s*(العربية|Arabic)/i.test(e.innerText || ''));
          if (!item) { out.picker = 'no-arabic'; try { ctrl.click(); } catch { /* لا شيء */ } }
          else {
            item.click();
            let last2 = -1, st2 = 0;
            for (let i = 0; i < 20; i++) { await sleep(700); const n = rowsEl().length; if (n > 0 && n === last2) { st2++; if (st2 >= 2) break; } else st2 = 0; last2 = n; }
            const rows2 = rowsEl().map((e) => e.innerText);
            if (rows2.length && (isAr(rows2) || rows2.join('\n') !== out.rows.join('\n'))) { out.rows = rows2; out.picker = 'selected-ar'; } else out.picker = 'select-failed';
          }
        }
      }
    } catch { out.picker = 'error'; }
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

export function fetchYtTranscriptPanel(videoId, { timeoutMs = 65000 } = {}) {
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
        res.error = r.reason === 'no-transcript-button' || r.reason === 'no-rows' ? 'لا توجد ترجمة' : 'تعذّر قراءة لوحة النص (قد يكون تصميم الصفحة تغيّر). أعد المحاولة';
        return res;
      }
      const cues = rowsToCues(r.rows);
      if (!cues.length) { res.error = 'ترجمة فارغة'; return res; }
      res.cues = cues;
      const first = (r.kinds || [])[0] || '';
      res.source = 'لوحة النص' + (first ? ' ' + first.replace(':asr', ' (تلقائي)').replace(':man', '') : '');
      if (r.picker === 'selected-ar') {
        const arKind = (r.kinds || []).find((k) => /^ar\b/i.test(k)) || '';
        res.source = 'لوحة النص ar' + (arKind.endsWith(':asr') ? ' (تلقائي)' : '') + ' · اختيرت العربية';
      } else if (r.picker === 'no-selector' || r.picker === 'no-arabic' || r.picker === 'select-failed') res.source += ' · لغة اللوحة الافتراضية (تعذّر اختيار العربية)';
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
