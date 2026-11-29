/**
 * ui/options/options.js — الإعدادات وإدارة الأذونات والتشخيص.
 */

import { MSG, STORE, DEFAULT_SETTINGS } from '../../core/constants.js';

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

function applyTheme(theme) {
  const mode = theme === 'auto' ? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : theme;
  document.documentElement.dataset.theme = mode;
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
  const PLATFORM_DOMAINS_SET = ['mrmohamedatef.com', 'ibnalazhar.com', 'ahmed-elgohary.com', 'roshdylab.com', 'abdelmaaboud.com', 'selahelazharybooks.com', 'faresaamer.com'];
  const optional = (all.origins || []).filter((o) => {
    // مطابقة لاحقة دقيقة لاسم المضيف — لا مطابقة نصية تسمح بنطاقات مشابهة خبيثة
    try {
      const host = new URL(o.replace(/\/\*$/, '')).hostname.replace(/^www\./, '');
      return !PLATFORM_DOMAINS_SET.some((d) => host === d || host.endsWith('.' + d));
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
  const res = await send({ type: MSG.CLEAR_HISTORY });
  toast(res && res.ok ? 'حُذف السجل' : 'تعذّر الحذف', res && res.ok ? 'ok' : 'err');
});

loadSettings();
renderPermissions();
if (!IS_EXT) console.info('[SubExtract] معاينة خارج بيئة الامتداد');
