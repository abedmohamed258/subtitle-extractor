/**
 * ui/panel/player_controls_view.js — تحكم الفيديو داخل اللوحة (السرعة/التضخيم/الجودة/PiP).
 */

import { MSG } from '../../core/constants.js';
import { normalizeHost, siteKeyForHost } from '../../core/settings.js';
import { $, toast } from '../shared/dom.js';
import { IS_EXT, swSend } from '../shared/runtime.js';
import { state } from './state.js';

const PC_SPEEDS = [0.75, 1, 1.25, 1.5, 1.75, 2, 2.5];
const PC_BOOSTS = [[1, 'إيقاف'], [1.5, '150%'], [2, '200%'], [3, '300%']];
const r2 = (x) => Math.round(Number(x) * 100) / 100;

export const pc = { prefs: {}, scope: 'site', host: '', frames: {}, inited: false, lastKey: '' };
const pcTimers = {};

function pcHost() {
  try { return normalizeHost(new URL(state.pageUrl || '').hostname); } catch { return ''; }
}

function pcSiteMatch(sites, host) {
  if (!sites || !host) return {};
  const key = siteKeyForHost(host, sites);
  return (key && (sites[key] || sites['www.' + key])) || {};
}

function pcEffective() {
  const host = pc.host || pcHost();
  const g = pc.prefs?.global || {};
  const sv = pcSiteMatch(pc.prefs?.sites, host);
  return { speed: sv.speed ?? g.speed ?? null, boost: sv.boost ?? g.boost ?? null, quality: sv.quality ?? g.quality ?? null };
}

export function pcBest() {
  let best = null;
  for (const f of Object.values(pc.frames || {})) {
    if (f && f.hasVideo && (!best || (f.width * f.height) > (best.width * best.height))) best = f;
  }
  return best;
}

async function pcSave(key, value) {
  const host = pc.host || pcHost();
  const p = pc.prefs || {};
  p.global = p.global || {};
  p.sites = p.sites || {};
  if (pc.scope === 'global') p.global[key] = value;
  else {
    if (!host) return;
    p.sites[host] = { ...(p.sites[host] || {}), [key]: value };
  }
  pc.prefs = p;
  await chrome.storage.local.set({ playerPrefs: p });
  swSend({ type: MSG.PC_APPLY }, state.tabId).catch(() => {});
  pcRender(true);
}

function pcSeg(el, items, current, onPick) {
  el.textContent = '';
  for (const [val, label] of items) {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'seg-b'; b.textContent = label; b.dir = 'auto';
    b.setAttribute('aria-pressed', current != null && String(current) === String(val) ? 'true' : 'false');
    b.addEventListener('click', () => onPick(val));
    el.appendChild(b);
  }
}

function pcFineSet(rangeSel, numSel, v) {
  const r = $(rangeSel), n = $(numSel);
  if (r && document.activeElement !== r) r.value = String(v);
  if (n && document.activeElement !== n) n.value = String(v);
}

function bindFineControl({ rangeSel, numSel, key, toPref, lo, hi }) {
  const r = $(rangeSel), n = $(numSel);
  if (!r || !n) return;
  const commit = (raw) => {
    let v = Number(raw);
    if (!Number.isFinite(v)) return;
    v = Math.min(hi, Math.max(lo, v));
    r.value = String(v);
    if (document.activeElement !== n) n.value = String(v);
    clearTimeout(pcTimers[key]);
    pcTimers[key] = setTimeout(() => pcSave(key, toPref(v)), 150);
  };
  r.addEventListener('input', () => { n.value = r.value; commit(r.value); });
  n.addEventListener('input', () => commit(n.value));
  n.addEventListener('change', () => {
    const v = Math.min(hi, Math.max(lo, Number(n.value) || lo));
    n.value = String(v); r.value = String(v); commit(v);
  });
}

function boostNoteText(bs) {
  if (!bs) return 'مُوقَف افتراضيًا. يعمل بعد أول نقرة داخل الفيديو، ولا يعمل مع الفيديو المحمي بـ DRM.';
  if (bs.status === 'on') return 'التضخيم يعمل (' + Math.round(bs.level * 100) + '%). مع حدّ يمنع التشويه.';
  if (bs.status === 'wait-gesture') return 'اضغط مرة داخل الفيديو ليبدأ التضخيم (قيد من المتصفح).';
  if (String(bs.status).startsWith('blocked:drm')) return 'غير متاح: الفيديو محمي بـ DRM والمتصفح يمنع معالجة صوته.';
  if (String(bs.status).startsWith('blocked:cross-origin')) return 'غير متاح هنا: مصدر الصوت من نطاق آخر وكان التضخيم سيُصمّت الفيديو.';
  if (bs.status === 'error') return 'تعذّر تشغيل التضخيم على هذا المشغّل.';
  if (bs.possible === 'nosrc') return 'لا يوجد مصدر فيديو مباشر بعد. شغّل الفيديو ثم أعد المحاولة.';
  if (bs.possible !== true && bs.possible) return 'قد لا يعمل هنا.';
  return 'مُوقَف افتراضيًا. يعمل بعد أول نقرة داخل الفيديو، ولا يعمل مع الفيديو المحمي بـ DRM.';
}

export function pcRender(force = false) {
  if (!$('#pc-card')) return;
  const host = pc.host || pcHost();
  const e = pcEffective();
  const best = pcBest();
  const hasDrmOnly = !best && state.candidates?.some((c) => c.drmSuspected || c.drmVendor);
  const snapKey = JSON.stringify([host, pc.scope, e, best, hasDrmOnly]);
  if (!force && snapKey === pc.lastKey) return;
  pc.lastKey = snapKey;

  $('#pc-status').textContent = !best
    ? (hasDrmOnly ? 'المشغّل محمي بـ DRM أو متوقف (لم يُنشئ المتصفح مسار فيديو قابلًا للتحكم).' : 'لم يُكتشف فيديو في هذه الصفحة بعد. شغّل الدرس ثم عُد هنا.')
    : 'فيديو مكتشف · السرعة الحالية ' + best.speed + 'x · الدقة ' + (best.height ? best.height + 'p' : '—');

  pcSeg($('#pc-speed'), PC_SPEEDS.map((x) => [x, '\u200E' + x + 'x']), e.speed != null ? e.speed : best?.speed ?? null, (v) => pcSave('speed', v));
  pcSeg($('#pc-boost'), PC_BOOSTS, e.boost != null ? e.boost : 1, (v) => pcSave('boost', v));
  pcFineSet('#pc-speed-range', '#pc-speed-num', r2(e.speed != null ? e.speed : best?.speed ?? 1));
  pcFineSet('#pc-boost-range', '#pc-boost-num', Math.round((e.boost != null ? e.boost : 1) * 100));
  $('#pc-boost-note').textContent = boostNoteText(best?.boost);

  renderQualitySection(best, e, host);
  pcSeg($('#pc-scope'), [['site', host || 'هذا الموقع'], ['global', 'كل المواقع']], pc.scope, (v) => { pc.scope = v; pcRender(true); });
}

function renderQualitySection(best, e, host) {
  const q = best?.quality;
  const qEl = $('#pc-quality');
  const qn = $('#pc-quality-note');
  const pinBtn = $('#pc-pin-apply');
  if (q && q.kind === 'adapter' && q.available?.length) {
    const cur = e.quality == null ? 'auto' : e.quality;
    const lv = q.available.map((x) => (typeof x === 'number' ? { h: x, b: 0 } : x));
    const dup = new Map();
    for (const x of lv) dup.set(x.h, (dup.get(x.h) || 0) + 1);
    const items = [['auto', 'تلقائي'], ...lv.map((x) => {
      const multi = dup.get(x.h) > 1 && x.b;
      return [multi ? x.h + '@' + x.b : x.h, x.h + 'p' + (multi ? ' · ' + (x.b / 1e6).toFixed(2) + 'M' : '')];
    })];
    pcSeg(qEl, items, cur, (v) => pcSave('quality', v === 'auto' ? 'auto' : (String(v).includes('@') ? String(v) : Number(v))));
    if (q.pinFallback) {
      qn.textContent = 'المشغّل مغلق المصدر (بدون واجهة جودات): اختر الجودة ثم اضغط «تطبيق الجودة وإعادة تشغيل المشغّل» لتثبيتها.';
      pinBtn?.classList.remove('hidden');
    } else {
      qn.textContent = 'المشغّل: ' + q.adapter + ' · الآن: ' + (q.current ? q.current + 'p' : '—') + (q.auto ? ' (تلقائي)' : '') + (q.drm ? ' · محمي DRM' : '');
      pinBtn?.classList.add('hidden');
    }
    return;
  }
  qEl.textContent = '';
  pinBtn?.classList.add('hidden');
  let why = 'لم يُكشف مشغّل يعرض مستوياته للإضافات.';
  if (/vimeo/.test(host) || (best && /vimeo/.test(best.host || ''))) why = 'مشغّل Vimeo لا يعرض مستوياته للإضافات.';
  if (q?.drm) why = 'فيديو محمي بـ DRM: لا تحكم بالجودة.';
  qn.textContent = best ? why + ' الدقة الحالية فقط: ' + (best.height ? best.height + 'p' : '—') + '.' : 'تظهر الجودة بعد اكتشاف فيديو.';
}

export async function pcInit() {
  if (!IS_EXT || !$('#pc-card') || pc.inited) return;
  pc.inited = true;
  const r = await chrome.storage.local.get(['playerPrefs']);
  pc.prefs = r.playerPrefs || {};
  pc.host = pcHost();
  const key = 'pc:' + state.tabId;
  try { pc.frames = (await chrome.storage.session.get(key))[key] || {}; } catch { pc.frames = {}; }

  bindFineControl({ rangeSel: '#pc-speed-range', numSel: '#pc-speed-num', key: 'speed', toPref: r2, lo: 0.25, hi: 4 });
  bindFineControl({ rangeSel: '#pc-boost-range', numSel: '#pc-boost-num', key: 'boost', toPref: (v) => r2(v / 100), lo: 100, hi: 300 });
  pcRender(true);

  chrome.storage.onChanged.addListener((ch, area) => {
    if (area === 'local' && ch.playerPrefs) { pc.prefs = ch.playerPrefs.newValue || {}; pcRender(); }
    if (area === 'session' && ch[key]) { pc.frames = ch[key].newValue || {}; pcRender(); }
  });

  $('#pc-reset')?.addEventListener('click', async () => {
    const p = pc.prefs || {};
    const host = pc.host || pcHost();
    if (pc.scope === 'global') delete p.global; else if (p.sites) delete p.sites[host];
    await chrome.storage.local.set({ playerPrefs: p });
    pc.prefs = p;
    swSend({ type: MSG.PC_APPLY }, state.tabId).catch(() => {});
    toast('أُعيد الضبط.');
    pcRender(true);
  });

  $('#pc-pip')?.addEventListener('click', async () => {
    const btn = $('#pc-pip');
    const r = await swSend({ type: MSG.PC_PIP }, state.tabId);
    if (!r || !r.ok) { toast('تعذر تشغيل صورة داخل صورة (تأكد من وجود فيديو نشط)', 'err'); return; }
    if (btn) {
      btn.setAttribute('aria-pressed', r.active ? 'true' : 'false');
      btn.textContent = r.active ? 'إنهاء نافذة الفيديو' : 'صورة داخل صورة';
    }
    toast(r.active ? 'فُتحت نافذة الفيديو العائمة' : 'أُغلقت نافذة الفيديو العائمة');
  });

  $('#pc-pin-apply')?.addEventListener('click', async () => {
    const r = await swSend({ type: MSG.PC_RELOAD_FRAME }, state.tabId);
    if (r && r.ok) toast('جارٍ إعادة تشغيل المشغّل بالجودة المختارة…');
    else toast('تعذّر إعادة تحميل إطار المشغّل', 'err');
  });
}
