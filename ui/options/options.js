/**
 * ui/options/options.js — نقطة دخول صفحة الإعدادات.
 */

import { confirmDialog } from '../shared/ui.js';
import { MSG, STORE, DEFAULT_SETTINGS } from '../../core/constants.js';
import { $, toast, setAppVersion } from '../shared/dom.js';
import { applyTheme, initTheme } from '../shared/theme.js';
import { IS_EXT, swSend } from '../shared/runtime.js';
import { saveSettings, renderUserSites, renderSites, initSiteControls } from './options_sites.js';
import { refreshLibStat, initLibraryControls } from './options_library.js';
import { renderVideoDefaults } from './options_video.js';

async function loadSettings(raw) {
  if (!IS_EXT) return;
  const sObj = raw || (await chrome.storage.local.get([STORE.SETTINGS]))[STORE.SETTINGS];
  const s = { ...DEFAULT_SETTINGS, ...(sObj || {}) };
  $('#opt-theme').value = s.theme;
  $('#opt-shim').checked = s.shim !== false;
  $('#opt-compat').checked = s.compatMode === true;
  $('#opt-panelauto').checked = s.panelAuto !== false;
  $('#opt-lang').value = s.langHint || 'ar';
  $('#opt-format').value = s.defaultFormat || 'srt';
  applyTheme(s.theme);
}

function renderPermissions() {
  const box = $('#perm-list');
  if (!box) return;
  box.innerHTML = IS_EXT
    ? '<div class="tiny faint">صلاحيات العمل: storage، downloads، declarativeNetRequest، scripting — ونطاق العرض http/https العام لالتقاط الترجمات وتشغيل التحكم بالمشغّل محليًا دون إرسال أي بيانات.</div>'
    : '<div class="tiny faint">متاح داخل الامتداد فقط</div>';
}

function bindGeneralSettings() {
  $('#opt-theme')?.addEventListener('change', async (e) => { await saveSettings({ theme: e.target.value }); applyTheme(e.target.value); });
  $('#opt-compat')?.addEventListener('change', (e) => saveSettings({ compatMode: e.target.checked }));
  $('#opt-shim')?.addEventListener('change', (e) => saveSettings({ shim: e.target.checked }));
  $('#opt-panelauto')?.addEventListener('change', (e) => saveSettings({ panelAuto: e.target.checked }));
  $('#opt-lang')?.addEventListener('change', (e) => saveSettings({ langHint: e.target.value }));
  $('#opt-format')?.addEventListener('change', (e) => saveSettings({ defaultFormat: e.target.value }));

  $('#btn-export-diag')?.addEventListener('click', async () => {
    const res = await swSend({ type: MSG.EXPORT_DIAGNOSTICS });
    toast(res && res.ok ? 'صُدِّر ملف التشخيص إلى مجلد SubExtract' : (res?.error || 'تعذّر التصدير'), res && res.ok ? 'ok' : 'err');
  });

  $('#btn-clear-history')?.addEventListener('click', async () => {
    if (!(await confirmDialog({ title: 'حذف سجل الاستخراج', message: 'يُحذف سجل العمليات فقط، وتبقى المكتبة كما هي.', confirmText: 'حذف السجل', danger: true }))) return;
    const res = await swSend({ type: MSG.CLEAR_HISTORY });
    toast(res && res.ok ? 'حُذف السجل' : 'تعذّر الحذف', res && res.ok ? 'ok' : 'err');
  });
}

async function init() {
  setAppVersion();
  bindGeneralSettings();
  initSiteControls();
  initLibraryControls();
  renderPermissions();

  await initTheme({
    onSettingsChange: (next) => {
      loadSettings(next);
      renderUserSites();
      renderSites();
    },
  });

  if (IS_EXT && chrome.storage?.onChanged) {
    chrome.storage.onChanged.addListener((ch, area) => {
      if (area !== 'local') return;
      if (ch[STORE.USER_SITES]) { renderUserSites(); renderSites(); }
      if (ch.playerPrefs) renderVideoDefaults();
    });
  }

  await loadSettings();
  await renderUserSites();
  await renderSites();
  await refreshLibStat();
  await renderVideoDefaults();
}

init().catch((e) => console.warn('[SubExtract options]', e));
