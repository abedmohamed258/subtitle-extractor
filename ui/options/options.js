/**
 * ui/options/options.js — الإعدادات وإدارة الأذونات والتشخيص.
 */

import { confirmDialog } from '../shared/ui.js';
import { MSG, STORE, DEFAULT_SETTINGS, PLATFORM_DOMAINS } from '../../core/constants.js';
import { SITE_DOMAINS, normalizeHost, isValidHost, sanitizeSites, sanitizeUserSites } from '../../core/settings.js';
import { searchEntries, hitUrl, stampLabel, normalizeText, libAll, libCount, libClear, libToMarkdown, libToZipFiles } from '../../core/library.js';
import { makeZip } from '../../core/zip.js';

const $ = (s) => document.querySelector(s);

const IS_EXT = typeof chrome !== 'undefined' && !!(chrome.runtime && chrome.runtime.id);

function toast(text, cls = 'ok') {
  const el = document.createElement('div');
  el.className = 'toast ' + cls;
  el.textContent = text;
  $('#toast-root').appendChild(el);
  setTimeout(() => el.remove(), 3200);
}

function send(msg) {
  if (!IS_EXT) return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      chrome.runtime.sendMessage(msg, (res) => {
        void chrome.runtime.lastError;
        resolve(res || null);
      });
    } catch {
      resolve(null);
    }
  });
}

async function loadSettings() {
  if (!IS_EXT) return;
  const { settings } = await chrome.storage.local.get([STORE.SETTINGS]);
  const s = { ...DEFAULT_SETTINGS, ...(settings || {}) };
  $('#opt-theme').value = s.theme;
  $('#opt-shim').checked = s.shim !== false;
  $('#opt-compat').checked = s.compatMode === true;
  $('#opt-panelauto').checked = s.panelAuto !== false;
  $('#opt-lang').value = s.langHint || 'ar';
  $('#opt-format').value = s.defaultFormat || 'srt';
  applyTheme(s.theme);
}

let currentTheme = 'auto';
function applyTheme(theme) {
  currentTheme = theme || 'auto';
  const mode = currentTheme === 'auto' ? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : currentTheme;
  document.documentElement.dataset.theme = mode;
}

matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', () => {
  if (currentTheme === 'auto') applyTheme('auto');
});

if (IS_EXT && chrome.storage?.onChanged) {
  chrome.storage.onChanged.addListener((ch, area) => {
    if (area !== 'local') return;
    if (ch[STORE.SETTINGS]?.newValue) {
      const t = ch[STORE.SETTINGS].newValue.theme || 'auto';
      $('#opt-theme').value = t;
      applyTheme(t);
    }
    if (ch[STORE.USER_SITES]) { renderUserSites(); renderSites(); }
    if (ch.playerPrefs) renderVideoDefaults();
  });
}

async function saveSettings(patch) {
  const { settings } = await chrome.storage.local.get([STORE.SETTINGS]);
  const next = { ...DEFAULT_SETTINGS, ...(settings || {}), ...patch };
  await chrome.storage.local.set({ [STORE.SETTINGS]: next });
  return next;
}

$('#opt-theme').addEventListener('change', async (e) => {
  await saveSettings({ theme: e.target.value });
  applyTheme(e.target.value);
});
$('#opt-compat').addEventListener('change', async (e) => {
  await saveSettings({ compatMode: e.target.checked });
});
$('#opt-shim').addEventListener('change', (e) => saveSettings({ shim: e.target.checked }));
$('#opt-panelauto').addEventListener('change', (e) => saveSettings({ panelAuto: e.target.checked }));
$('#opt-lang').addEventListener('change', (e) => saveSettings({ langHint: e.target.value }));
$('#opt-format').addEventListener('change', (e) => saveSettings({ defaultFormat: e.target.value }));

/* ============ الأذونات ============ */
async function renderPermissions() {
  const box = $('#perm-list');
  box.innerHTML = '';
  if (!IS_EXT) {
    box.innerHTML = '<div class="tiny faint">متاح داخل الامتداد فقط</div>';
    return;
  }
  const all = await chrome.permissions.getAll().catch(() => ({ origins: [] }));
  const fixed = new Set((chrome.runtime.getManifest().host_permissions || []));
  const optional = (all.origins || []).filter((o) => {
    if (fixed.has(o)) return false;
    // مطابقة لاحقة دقيقة لاسم المضيف — لا مطابقة نصية تسمح بنطاقات مشابهة خبيثة
    try {
      const host = new URL(o.replace(/\/\*$/, '').replace(/^\*:\/\//, 'https://').replace(/^(https?:\/\/)\*\./, '$1')).hostname.replace(/^www\./, '');
      return !PLATFORM_DOMAINS.some((d) => host === d || host.endsWith('.' + d));
    } catch {
      return true;
    }
  });
  if (!optional.length) {
    box.innerHTML = '<div class="tiny faint">لا توجد صلاحيات مضيف إضافية ممنوحة حاليًا — الوضع الأمثل.</div>';
    return;
  }
  for (const origin of optional) {
    const el = document.createElement('div');
    el.className = 'perm-item';
    const code = document.createElement('code');
    code.textContent = origin;
    const btn = document.createElement('button');
    btn.className = 'btn btn-danger btn-sm';
    btn.textContent = 'سحب';
    btn.addEventListener('click', async () => {
      const ok = await chrome.permissions.remove({ origins: [origin] }).catch(() => false);
      toast(ok ? 'سُحبت الصلاحية' : 'تعذّر السحب', ok ? 'ok' : 'err');
      renderPermissions();
    });
    el.appendChild(code);
    el.appendChild(btn);
    box.appendChild(el);
  }
}

/* ============ التشخيص والسجل ============ */
$('#btn-export-diag').addEventListener('click', async () => {
  const res = await send({ type: MSG.EXPORT_DIAGNOSTICS });
  if (res && res.ok) toast('صُدِّر ملف التشخيص إلى مجلد SubExtract');
  else toast((res && res.error) || 'تعذّر التصدير', 'err');
});

$('#btn-clear-history').addEventListener('click', async () => {
  if (!(await confirmDialog({ title: 'حذف سجل الاستخراج', message: 'يُحذف سجل العمليات فقط، وتبقى المكتبة كما هي.', confirmText: 'حذف السجل', danger: true }))) return;
  const res = await send({ type: MSG.CLEAR_HISTORY });
  toast(res && res.ok ? 'حُذف السجل' : 'تعذّر الحذف', res && res.ok ? 'ok' : 'err');
});

/* ============ منصاتي واختصاراتي + إعدادات لكل موقع ============ */
async function renderUserSites() {
  const box = $('#us-list');
  if (!box || !IS_EXT) return;
  box.innerHTML = '';
  const stored = await chrome.storage.local.get([STORE.USER_SITES]);
  const list = sanitizeUserSites(stored[STORE.USER_SITES]);
  if (!list.length) {
    box.innerHTML = '<div class="tiny faint">لا توجد منصات مضافة بعد. أضف منصتك الأولى بالأعلى أو من النافذة المنبثقة.</div>';
    return;
  }
  for (const u of list) {
    const row = document.createElement('div');
    row.className = 'opt-row';
    const info = document.createElement('div');
    info.className = 'grow';
    const title = document.createElement('b');
    title.className = 'small';
    title.textContent = u.name;
    const sub = document.createElement('div');
    sub.className = 'tiny muted';
    sub.textContent = u.host;
    info.append(title, sub);

    const openLink = document.createElement('a');
    openLink.className = 'btn btn-ghost btn-sm';
    openLink.href = u.url;
    openLink.target = '_blank';
    openLink.rel = 'noopener';
    openLink.textContent = 'فتح';

    const compatBtn = document.createElement('button');
    compatBtn.type = 'button';
    compatBtn.className = 'btn btn-sm ' + (u.compatMode ? 'btn-primary' : 'btn-ghost');
    compatBtn.textContent = u.compatMode ? '✓ توافق Linux' : 'توافق Linux';
    compatBtn.addEventListener('click', async () => {
      const cur = await chrome.storage.local.get([STORE.USER_SITES]);
      const next = sanitizeUserSites(cur[STORE.USER_SITES]).map((x) => x.id === u.id ? { ...x, compatMode: !u.compatMode } : x);
      await chrome.storage.local.set({ [STORE.USER_SITES]: next });
      renderUserSites();
      renderSites();
      toast('تم تحديث إعداد التوافق لـ ' + u.name);
    });

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'btn btn-danger btn-sm';
    delBtn.textContent = 'حذف';
    delBtn.addEventListener('click', async () => {
      const cur = await chrome.storage.local.get([STORE.USER_SITES]);
      const next = sanitizeUserSites(cur[STORE.USER_SITES]).filter((x) => x.id !== u.id);
      await chrome.storage.local.set({ [STORE.USER_SITES]: next });
      renderUserSites();
      renderSites();
      toast('حُذفت ' + u.name);
    });
    row.append(info, openLink, compatBtn, delBtn);
    box.appendChild(row);
  }
}

$('#us-form')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!IS_EXT) return;
  const rawUrl = ($('#us-url')?.value || '').trim();
  const rawName = ($('#us-name')?.value || '').trim();
  const compat = !!$('#us-compat')?.checked;
  const fullUrl = /^https?:\/\//i.test(rawUrl) ? rawUrl : 'https://' + rawUrl;
  let host = '';
  try { host = normalizeHost(new URL(fullUrl).hostname); } catch { host = ''; }
  if (!isValidHost(host)) { toast('أدخل رابطًا أو نطاقًا صحيحًا', 'err'); return; }
  const cur = await chrome.storage.local.get([STORE.USER_SITES]);
  const list = sanitizeUserSites([{ id: 'u-' + Date.now().toString(36), name: rawName || host, url: fullUrl, host, compatMode: compat }, ...(cur[STORE.USER_SITES] || [])]);
  await chrome.storage.local.set({ [STORE.USER_SITES]: list });
  $('#us-name').value = '';
  $('#us-url').value = '';
  $('#us-compat').checked = false;
  renderUserSites();
  renderSites();
  toast('أُضيفت المنصة: ' + (rawName || host));
});

function buildSiteGrid(box, domains, sites, save) {
  box.innerHTML = '';
  if (!domains.length) {
    box.innerHTML = '<div class="tiny faint">أضف منصة بالأعلى أو خصّص نطاقًا هنا لتعديل إعداداته.</div>';
    return;
  }
  box.className = 'site-grid';
  const head = document.createElement('div');
  head.className = 'site-row site-head';
  for (const t of ['الموقع', 'الفقاعة', 'توافق Linux', 'الصيغة', 'اللغة']) { const h = document.createElement('div'); h.textContent = t; head.appendChild(h); }
  box.appendChild(head);
  for (const d of domains) {
    const cur = sites[d] || {};
    const row = document.createElement('div');
    row.className = 'site-row';
    row.dataset.site = d;
    const name = document.createElement('div');
    name.className = 'site-name';
    const b = document.createElement('b');
    b.className = 'small';
    b.textContent = d;
    name.appendChild(b);
    const mk = (cls, opts, val) => {
      const sel = document.createElement('select');
      sel.className = 'select ' + cls;
      for (const [v, t] of opts) { const o = document.createElement('option'); o.value = v; o.textContent = t; sel.appendChild(o); }
      sel.value = val;
      return sel;
    };
    const bubble = mk('site-bubble', [['', 'افتراضي'], ['on', 'تعمل'], ['off', 'متوقفة']], cur.panelAuto === true ? 'on' : cur.panelAuto === false ? 'off' : '');
    const compat = mk('site-compat', [['', 'افتراضي'], ['on', 'مفعّل'], ['off', 'معطّل']], cur.compatMode === true ? 'on' : cur.compatMode === false ? 'off' : '');
    const fmt = mk('site-format', [['', 'افتراضي'], ['srt', 'SRT'], ['vtt', 'VTT'], ['txt', 'TXT'], ['txtt', 'TXT + وقت'], ['md', 'Markdown'], ['json', 'JSON'], ['csv', 'CSV'], ['ass', 'ASS']], cur.defaultFormat || '');
    const lang = mk('site-lang', [['', 'افتراضي'], ['ar', 'العربية'], ['en', 'English'], ['auto', 'تلقائي']], cur.langHint || '');
    bubble.addEventListener('change', () => save(d, { panelAuto: bubble.value === 'on' ? true : bubble.value === 'off' ? false : null }));
    compat.addEventListener('change', () => save(d, { compatMode: compat.value === 'on' ? true : compat.value === 'off' ? false : null }));
    fmt.addEventListener('change', () => save(d, { defaultFormat: fmt.value }));
    lang.addEventListener('change', () => save(d, { langHint: lang.value }));
    row.append(name, bubble, compat, fmt, lang);
    box.appendChild(row);
  }
}

async function renderSites() {
  const box = $('#site-rows');
  const builtinBox = $('#builtin-site-rows');
  if (!box || !IS_EXT) return;
  const stored = await chrome.storage.local.get([STORE.SETTINGS, STORE.USER_SITES]);
  const sites = sanitizeSites((stored[STORE.SETTINGS] || {}).sites);
  const uSites = sanitizeUserSites(stored[STORE.USER_SITES]);
  const save = async (domain, patch) => {
    const cur = await chrome.storage.local.get([STORE.SETTINGS]);
    const all = sanitizeSites((cur[STORE.SETTINGS] || {}).sites);
    const o = { ...(all[domain] || {}), ...patch };
    for (const k of Object.keys(o)) if (o[k] === '' || o[k] == null) delete o[k];
    if (Object.keys(o).length) all[domain] = o; else delete all[domain];
    await saveSettings({ sites: all });
  };
  const builtinSet = new Set(SITE_DOMAINS);
  const userAndCustomDomains = [...new Set([
    ...uSites.map((u) => u.host),
    ...Object.keys(sites).filter((d) => !builtinSet.has(d) || Object.keys(sites[d] || {}).length > 0),
  ])];
  buildSiteGrid(box, userAndCustomDomains, sites, save);
  if (builtinBox) buildSiteGrid(builtinBox, SITE_DOMAINS, sites, save);
}

$('#site-add-btn')?.addEventListener('click', async () => {
  const raw = ($('#site-add-host')?.value || '').trim();
  const full = /^https?:\/\//i.test(raw) ? raw : 'https://' + raw;
  let host = '';
  try { host = normalizeHost(new URL(full).hostname); } catch { host = ''; }
  if (!isValidHost(host)) { toast('أدخل نطاقًا صحيحًا', 'err'); return; }
  const cur = await chrome.storage.local.get([STORE.SETTINGS]);
  const all = sanitizeSites((cur[STORE.SETTINGS] || {}).sites);
  if (!all[host]) all[host] = { panelAuto: true };
  await saveSettings({ sites: all });
  $('#site-add-host').value = '';
  renderSites();
  toast('أُضيف ' + host + ' إلى جدول المواقع');
});

/* ============ مكتبة التفريغ والبحث ============ */
function highlight(text, terms) {
  const frag = document.createDocumentFragment();
  // نبحث بالنص الأصلي: نقارن بعد التوحيد على مستوى الكلمة كي لا يختل الفهرس
  const words = text.split(/(\s+)/);
  for (const w of words) {
    const n = normalizeText(w);
    if (n && terms.some((t) => n.includes(t))) { const m = document.createElement('mark'); m.textContent = w; frag.appendChild(m); } else frag.appendChild(document.createTextNode(w));
  }
  return frag;
}
async function refreshLibStat() {
  try { $('#lib-stat').textContent = (await libCount()) + ' درس محفوظ في المكتبة'; } catch { $('#lib-stat').textContent = ''; }
}
async function runSearch() {
  const q = $('#lib-q').value;
  const out = $('#lib-results');
  out.innerHTML = '';
  if (!q.trim()) return;
  const entries = await libAll();
  const hits = searchEntries(entries, q, { limit: 100 });
  $('#lib-stat').textContent = !entries.length ? 'المكتبة فارغة بعد. كل درس أو قائمة تستخرجها يُحفظ هنا تلقائيًا للبحث.' : hits.length ? hits.length + ' نتيجة من ' + entries.length + ' درس' : 'لا نتائج من ' + entries.length + ' درس. جرّب كلمة أقصر أو بلا تشكيل.';
  const PAGE = 20;
  let shown = 0;
  const more = document.createElement('button');
  more.className = 'btn btn-ghost btn-sm';
  more.style.margin = '8px 0';
  const renderMore = () => {
    for (const h of hits.slice(shown, shown + PAGE)) out.insertBefore(renderHit(h), more);
    shown = Math.min(hits.length, shown + PAGE);
    more.textContent = 'عرض المزيد (' + (hits.length - shown) + ')';
    more.classList.toggle('hidden', shown >= hits.length);
  };
  more.addEventListener('click', renderMore);
  out.appendChild(more);
  renderMore();
}
function renderHit(h) {
  {
    const item = document.createElement('div');
    item.className = 'perm-item lib-hit';
    item.style.cssText = 'flex-direction:column;align-items:flex-start;gap:2px';
    const head = document.createElement('div');
    head.className = 'tiny muted';
    head.textContent = (h.course ? h.course + ' / ' : '') + h.title + ' — ' + stampLabel(h.start);
    const body = document.createElement('div');
    body.className = 'small';
    body.appendChild(highlight(h.text, h.terms));
    item.append(head, body);
    const u = hitUrl(h);
    if (/^https?:\/\//.test(u)) {
      const a = document.createElement('a');
      a.href = u; a.target = '_blank'; a.rel = 'noopener noreferrer'; a.className = 'tiny'; a.textContent = 'فتح';
      item.appendChild(a);
    }
    return item;
  }
}
$('#lib-go').addEventListener('click', runSearch);
$('#lib-q').addEventListener('keydown', (e) => { if (e.key === 'Enter') runSearch(); });
$('#lib-clear').addEventListener('click', async () => {
  if (!(await confirmDialog({ title: 'حذف المكتبة', message: 'سيُحذف كل ما استخرجته وحُفظ محليًا. لا يمكن التراجع.', confirmText: 'حذف المكتبة', danger: true }))) return;
  await libClear();
  $('#lib-q').value = '';
  $('#lib-results').innerHTML = '';
  refreshLibStat();
  toast('حُذفت المكتبة');
});

loadSettings();
renderUserSites();
renderSites();
refreshLibStat();
renderPermissions();
if (!IS_EXT) console.info('[SubExtract] معاينة خارج بيئة الامتداد');


// رقم الإصدار من manifest بدل نص ثابت يتقادم
try {
  const v = document.getElementById('app-ver');
  if (v) v.textContent = chrome.runtime.getManifest().version;
} catch {
  /* لا شيء */
}

$('#lib-export').addEventListener('click', async () => {
  const entries = await libAll();
  if (!entries.length) { $('#lib-stat').textContent = 'المكتبة فارغة، لا شيء للتصدير.'; return; }
  const url = URL.createObjectURL(new Blob([libToMarkdown(entries)], { type: 'text/markdown;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url; a.download = 'library.md'; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  toast('صُدّرت المكتبة في library.md');
});

$('#lib-zip').addEventListener('click', async () => {
  const entries = await libAll();
  if (!entries.length) { $('#lib-stat').textContent = 'المكتبة فارغة، لا شيء للتصدير.'; return; }
  const files = libToZipFiles(entries, { naming: $('#lib-naming').value });
  const url = URL.createObjectURL(new Blob([makeZip(files)], { type: 'application/zip' }));
  const a = document.createElement('a');
  a.href = url; a.download = 'library.zip'; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  $('#lib-stat').textContent = 'صُدّر ' + files.length + ' ملف في library.zip';
  toast('صُدّر ' + files.length + ' ملف في library.zip');
});


/* ============ التحكم في الفيديو: القيم الافتراضية العامة وحذف إعدادات المواقع ============ */
async function renderVideoDefaults() {
  if (!IS_EXT) return;
  const r = await chrome.storage.local.get(['playerPrefs']);
  const prefs = r.playerPrefs || {};
  const g = prefs.global || {};
  const sp = $('#vd-speed'), bo = $('#vd-boost');
  sp.value = g.speed != null ? String(g.speed) : '';
  bo.value = g.boost != null && g.boost > 1 ? String(Math.round(g.boost * 100)) : '';
  const put = async (key, val) => {
    const cur = (await chrome.storage.local.get(['playerPrefs'])).playerPrefs || {};
    cur.global = cur.global || {};
    if (val == null) delete cur.global[key]; else cur.global[key] = val;
    await chrome.storage.local.set({ playerPrefs: cur });
  };
  sp.onchange = async () => {
    const n = Number(sp.value);
    if (sp.value === '' || !isFinite(n)) { sp.value = ''; return put('speed', null); }
    const v = Math.min(4, Math.max(0.25, Math.round(n * 100) / 100));
    sp.value = String(v); await put('speed', v);
  };
  bo.onchange = async () => {
    const n = Number(bo.value);
    if (bo.value === '' || !isFinite(n) || n <= 100) { bo.value = ''; return put('boost', null); }
    const v = Math.min(300, Math.max(100, Math.round(n)));
    bo.value = String(v); await put('boost', v / 100);
  };
  const box = $('#vd-sites');
  box.textContent = '';
  const sites = prefs.sites || {};
  const hosts = Object.keys(sites).filter((h) => Object.keys(sites[h] || {}).length);
  if (!hosts.length) { const e = document.createElement('div'); e.className = 'tiny muted'; e.textContent = 'لا توجد إعدادات خاصة بمواقع بعد.'; box.appendChild(e); return; }
  for (const h of hosts) {
    const s = sites[h];
    const row = document.createElement('div'); row.className = 'opt-row';
    const name = document.createElement('div'); name.className = 'grow';
    const b = document.createElement('b'); b.className = 'small'; b.textContent = h; name.appendChild(b);
    const d = document.createElement('div'); d.className = 'tiny muted';
    const parts = [];
    if (s.speed != null) parts.push('السرعة ' + s.speed + 'x');
    if (s.boost != null && s.boost > 1) parts.push('الصوت ' + Math.round(s.boost * 100) + '%');
    if (s.quality != null) {
      const qStr = s.quality === 'auto' ? 'تلقائي' : String(s.quality).includes('@') ? String(s.quality).split('@')[0] + 'p · ' + (Number(String(s.quality).split('@')[1]) / 1e6).toFixed(2) + 'M' : s.quality + 'p';
      parts.push('الجودة ' + qStr);
    }
    d.textContent = parts.join(' · ') || '—'; name.appendChild(d);
    const btn = document.createElement('button'); btn.className = 'btn btn-ghost btn-sm'; btn.textContent = 'حذف';
    btn.onclick = async () => {
      const cur = (await chrome.storage.local.get(['playerPrefs'])).playerPrefs || {};
      if (cur.sites) delete cur.sites[h];
      await chrome.storage.local.set({ playerPrefs: cur });
      renderVideoDefaults();
    };
    row.append(name, btn); box.appendChild(row);
  }
}
renderVideoDefaults();
