/**
 * ui/shared/ui.js — عناصر واجهة مخصصة بدل عناصر المتصفح الافتراضية:
 *  - enhanceSelect: قائمة منسدلة مخصصة تحل محل <select> (الـ select الأصلي يبقى مصدر الحقيقة ويُطلق change).
 *  - confirmDialog: نافذة تأكيد مخصصة بدل window.confirm.
 *  - أي <select> يُضاف لاحقًا يُحسَّن تلقائيًا.
 * لا اعتماد على مكتبات. كل النصوص تُدرج بـ textContent.
 */

const DESC = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value');
let openMenu = null;

function closeMenu() {
  if (!openMenu) return;
  const { menu, btn } = openMenu;
  menu.remove();
  btn.setAttribute('aria-expanded', 'false');
  openMenu = null;
}

export function enhanceSelect(sel) {
  if (!sel || sel.dataset.cs === '1' || sel.multiple) return;
  sel.dataset.cs = '1';
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'cs-btn ' + (sel.className || '');
  btn.setAttribute('aria-haspopup', 'listbox');
  btn.setAttribute('aria-expanded', 'false');
  const al = sel.getAttribute('aria-label');
  if (al) btn.setAttribute('aria-label', al);
  if (sel.getAttribute('style')) btn.setAttribute('style', sel.getAttribute('style'));
  const label = document.createElement('span');
  label.className = 'cs-label';
  const chev = document.createElement('span');
  chev.className = 'cs-chev';
  chev.setAttribute('aria-hidden', 'true');
  btn.append(label, chev);
  sel.classList.add('cs-native');
  sel.tabIndex = -1;
  sel.setAttribute('aria-hidden', 'true');
  sel.after(btn);

  const sync = () => {
    const o = sel.options[sel.selectedIndex];
    label.textContent = o ? o.textContent : '';
    btn.disabled = sel.disabled;
  };
  Object.defineProperty(sel, 'value', { configurable: true, get() { return DESC.get.call(sel); }, set(v) { DESC.set.call(sel, v); sync(); } });
  sel.addEventListener('change', sync);
  new MutationObserver(sync).observe(sel, { childList: true, subtree: true, attributes: true, attributeFilter: ['disabled', 'selected'] });
  sync();

  const choose = (i) => {
    if (i < 0 || i >= sel.options.length || sel.options[i].disabled) return;
    const changed = sel.selectedIndex !== i;
    sel.selectedIndex = i;
    sync();
    if (changed) { sel.dispatchEvent(new Event('input', { bubbles: true })); sel.dispatchEvent(new Event('change', { bubbles: true })); }
  };

  const open = () => {
    if (openMenu && openMenu.btn === btn) { closeMenu(); return; }
    closeMenu();
    const menu = document.createElement('div');
    menu.className = 'cs-menu';
    menu.setAttribute('role', 'listbox');
    menu.dir = document.documentElement.dir || 'rtl';
    let active = sel.selectedIndex;
    const items = [];
    [...sel.options].forEach((o, i) => {
      const it = document.createElement('div');
      it.className = 'cs-opt' + (i === sel.selectedIndex ? ' sel' : '') + (o.disabled ? ' dis' : '');
      it.setAttribute('role', 'option');
      it.setAttribute('aria-selected', i === sel.selectedIndex ? 'true' : 'false');
      it.textContent = o.textContent;
      it.addEventListener('mousedown', (e) => e.preventDefault());
      it.addEventListener('click', () => { choose(i); closeMenu(); btn.focus(); });
      it.addEventListener('mousemove', () => setActive(i));
      menu.appendChild(it); items.push(it);
    });
    const setActive = (i) => { active = i; items.forEach((x, k) => x.classList.toggle('act', k === i)); if (items[i]) items[i].scrollIntoView({ block: 'nearest' }); };
    document.body.appendChild(menu);
    const r = btn.getBoundingClientRect();
    menu.style.minWidth = Math.max(r.width, 140) + 'px';
    const mh = Math.min(menu.scrollHeight, 280);
    const below = window.innerHeight - r.bottom;
    const top = below >= mh + 8 || below >= r.top ? r.bottom + 4 : Math.max(8, r.top - mh - 4);
    menu.style.top = top + 'px';
    const w = menu.offsetWidth;
    const left = Math.min(Math.max(8, (document.documentElement.dir === 'ltr' ? r.left : r.right - w)), window.innerWidth - w - 8);
    menu.style.left = left + 'px';
    btn.setAttribute('aria-expanded', 'true');
    openMenu = { menu, btn, setActive, get active() { return active; }, count: items.length };
    setActive(sel.selectedIndex);
  };

  btn.addEventListener('click', open);
  btn.addEventListener('keydown', (e) => {
    if (!openMenu || openMenu.btn !== btn) {
      if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(e.key)) { e.preventDefault(); open(); }
      return;
    }
    if (e.key === 'Escape') { e.preventDefault(); closeMenu(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); openMenu.setActive(Math.min(openMenu.count - 1, openMenu.active + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); openMenu.setActive(Math.max(0, openMenu.active - 1)); }
    else if (e.key === 'Home') { e.preventDefault(); openMenu.setActive(0); }
    else if (e.key === 'End') { e.preventDefault(); openMenu.setActive(openMenu.count - 1); }
    else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); choose(openMenu.active); closeMenu(); }
    else if (e.key === 'Tab') closeMenu();
  });
}

document.addEventListener('mousedown', (e) => { if (openMenu && !openMenu.menu.contains(e.target) && !openMenu.btn.contains(e.target)) closeMenu(); }, true);
window.addEventListener('blur', closeMenu);
window.addEventListener('resize', closeMenu);
window.addEventListener('scroll', (e) => { if (openMenu && !openMenu.menu.contains(e.target)) closeMenu(); }, true);

export function enhanceAll(root = document) {
  for (const s of root.querySelectorAll('select')) enhanceSelect(s);
}

export function confirmDialog({ title = 'تأكيد', message = '', confirmText = 'تأكيد', cancelText = 'إلغاء', danger = false } = {}) {
  return new Promise((resolve) => {
    const prev = document.activeElement;
    const back = document.createElement('div');
    back.className = 'dlg-back';
    const dlg = document.createElement('div');
    dlg.className = 'dlg';
    dlg.setAttribute('role', 'alertdialog');
    dlg.setAttribute('aria-modal', 'true');
    dlg.dir = document.documentElement.dir || 'rtl';
    const h = document.createElement('div'); h.className = 'dlg-title'; h.textContent = title;
    const p = document.createElement('div'); p.className = 'dlg-msg'; p.textContent = message;
    const row = document.createElement('div'); row.className = 'dlg-row';
    const ok = document.createElement('button'); ok.type = 'button'; ok.className = 'btn ' + (danger ? 'btn-danger' : 'btn-primary'); ok.textContent = confirmText;
    const no = document.createElement('button'); no.type = 'button'; no.className = 'btn btn-ghost'; no.textContent = cancelText;
    row.append(ok, no);
    dlg.append(h, p, row); back.appendChild(dlg); document.body.appendChild(back);
    const done = (v) => { document.removeEventListener('keydown', key, true); back.remove(); try { prev && prev.focus && prev.focus(); } catch { /* لا شيء */ } resolve(v); };
    const key = (e) => {
      if (e.key === 'Escape') { e.preventDefault(); done(false); }
      else if (e.key === 'Tab') { e.preventDefault(); (document.activeElement === ok ? no : ok).focus(); }
    };
    document.addEventListener('keydown', key, true);
    ok.addEventListener('click', () => done(true));
    no.addEventListener('click', () => done(false));
    back.addEventListener('mousedown', (e) => { if (e.target === back) done(false); });
    no.focus();
  });
}

new MutationObserver((muts) => {
  for (const m of muts) for (const n of m.addedNodes) {
    if (n.nodeType !== 1) continue;
    if (n.tagName === 'SELECT') enhanceSelect(n); else if (n.querySelectorAll) enhanceAll(n);
  }
}).observe(document.documentElement, { childList: true, subtree: true });
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => enhanceAll()); else enhanceAll();
