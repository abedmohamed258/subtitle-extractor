/* تنبيه صادق عند رفض VdoCipher لجهاز Linux (Error 2105). */
(() => {
  'use strict';
  if (window.__SUBEX_VDO_NOTICE__) return;

  const safeLink = (href, kind) => {
    try {
      const u = new URL(String(href || ''), location.href);
      if (u.protocol !== 'https:') return '';
      if (kind === 'youtube' && !/(^|\.)youtube\.com$|(^|\.)youtu\.be$/i.test(u.hostname)) return '';
      if (kind === 'support' && !/(^|\.)goharysupport\.com$/i.test(u.hostname)) return '';
      return u.href;
    } catch {
      return '';
    }
  };

  function showSubexVdoNotice(doc = document, win = window) {
    try {
      if (doc.getElementById('subex-vdo2105-notice')) return false;
      const box = doc.createElement('div');
      box.id = 'subex-vdo2105-notice';
      box.setAttribute('role', 'alert');
      box.style.cssText = 'position:fixed;left:16px;bottom:16px;z-index:2147483000;max-width:420px;padding:14px 16px;border-radius:12px;background:#1f2937;color:#f9fafb;font:14px/1.6 sans-serif;box-shadow:0 8px 28px rgba(0,0,0,.35)';
      const title = doc.createElement('div');
      title.style.cssText = 'font-weight:700;margin-bottom:6px';
      title.textContent = 'VdoCipher — خطأ 2105 على Linux';
      const body = doc.createElement('div');
      body.textContent = 'وضع توافق Linux يضبط ترويسات المتصفح فقط، لكن «Error 2105» يأتي من ترخيص DRM (Widevine) ولا يمكن تجاوزه بالواجهة. الحل: Windows/macOS أو VM، أو نسخة غير محمية من المنصة إن وُجدت.';
      const actions = doc.createElement('div');
      actions.style.cssText = 'display:flex;gap:8px;margin-top:10px;flex-wrap:wrap';
      const anchors = [...doc.querySelectorAll('a[href]')];
      const link = safeLink(anchors.find((a) => /youtube\.com\/watch|youtu\.be\//i.test(a.href))?.href, 'youtube');
      const support = safeLink(anchors.find((a) => /goharysupport\.com/i.test(a.href))?.href, 'support');
      if (link) {
        const alt = doc.createElement('button');
        alt.textContent = 'افتح نسخة YouTube';
        alt.onclick = () => win.open(link, '_blank', 'noopener');
        actions.appendChild(alt);
      }
      if (support) {
        const ask = doc.createElement('button');
        ask.textContent = 'اطلب نسخة غير محمية';
        ask.onclick = () => win.open(support, '_blank', 'noopener');
        actions.appendChild(ask);
      }
      const close = doc.createElement('button');
      close.textContent = 'إغلاق';
      close.onclick = () => box.remove();
      actions.appendChild(close);
      box.append(title, body, actions);
      (doc.body || doc.documentElement).appendChild(box);
      return true;
    } catch {
      return false;
    }
  }

  /* Resource Timing يعرض responseStatus-limit في Chrome؛ إن غاب نعتمد على رسالة الخلفية/الإطار العلوي. */
  function watchVdoLicense(doc = document, win = window) {
    const hint = () => [...(win.performance?.getEntriesByType?.('resource') || [])]
      .some((e) => /vdocipher\.com\//i.test(e.name));
    let ticks = 0;
    const timer = win.setInterval(() => {
      ++ticks;
      // لا نعرف عند document_start إن كانت الصفحة تستخدم VdoCipher؛ انتظر حتى 120s ثم أوقف المراقبة إن لم تظهر.
      if (ticks > 80 && !hint()) { win.clearInterval(timer); return; }
      try {
        const timingDenied = [...(win.performance?.getEntriesByType?.('resource') || [])]
          .some((e) => /license\.vdocipher\.com\//i.test(e.name) && Number(e.responseStatus) >= 400);
        // fallback حين يحجب المتصفح responseStatus لمورد cross-origin: نص الخطأ داخل iframe المشغّل.
        const textDenied = hint() && /Error\s*2105|Linux\s*غير\s*مدعوم/i.test((doc.body && doc.body.innerText) || '');
        const denied = timingDenied || textDenied;
        if (denied) {
          win.clearInterval(timer);
          if (win.top === win) showSubexVdoNotice(doc, win);
          else win.parent?.postMessage('subex-vdo-2105', '*');
        }
      } catch { /* لا شيء */ }
      if (ticks > 400) win.clearInterval(timer); // ~10 دقائق
    }, 1500);
  }

  window.addEventListener('message', (e) => {
    if (window.top !== window || e.data !== 'subex-vdo-2105') return;
    // اقبل الرسالة فقط من إطار فعلي في هذه الصفحة ومن أصل آمن.
    const fromFrame = [...(document.querySelectorAll('iframe') || [])].some((f) => f.contentWindow === e.source);
    if (fromFrame && /^https:/i.test(String(e.origin || ''))) showSubexVdoNotice();
  });
  window.__SUBEX_VDO_NOTICE__ = showSubexVdoNotice;
  window.__SUBEX_VDO_WATCH__ = watchVdoLicense;
  window.showSubexVdoNotice = showSubexVdoNotice;
})();
