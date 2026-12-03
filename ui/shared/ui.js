/**
 * ui/shared/ui.js — قوائم منسدلة مخصّصة متوافقة مع قارئات الشاشة + نافذة تأكيد.
 */

let openMenu = null;
let uidSeq = 0;
const selectObservers = new WeakMap();

export function hasOpenMenu() {
  return Boolean(openMenu);
}

export function closeMenu() {
  if (!openMenu) return;
  openMenu.menu.remove();
  openMenu.btn.setAttribute('aria-expanded', 'false');
  openMenu.btn.removeAttribute('aria-activedescendant');
  openMenu = null;
}

export function enhanceSelect(sel) {
  if (!sel || sel.dataset.cs) return;
  sel.dataset.cs = '1';
  const DESC = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value');
  sel.classList.add('cs-native');
  sel.tabIndex = -1;
  sel.setAttribute('aria-hidden', 'true');

  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'cs-btn';
  btn.setAttribute('aria-haspopup', 'listbox');
  btn.setAttribute('aria-expanded', 'false');
  const labelText = sel.getAttribute('aria-label') || sel.title || '';
  if (labelText) btn.setAttribute('aria-label', labelText);
  const txt = document.createElement('span');
  txt.className = 'cs-label';
  const chev = document.createElement('span');
  chev.className = 'cs-chev';
  chev.setAttribute('aria-hidden', 'true');
  btn.append(txt, chev);
  sel.parentNode.insertBefore(btn, sel.nextSibling);

  const sync = () => {
    const opt = sel.options[sel.selectedIndex];
    txt.textContent = opt ? opt.textContent : '';
    btn.disabled = sel.disabled;
  };
  Object.defineProperty(sel, 'value', { configurable: true, get() { return DESC.get.call(sel); }, set(v) { DESC.set.call(sel, v); sync(); } });
  sel.addEventListener('change', sync);
  const mo = new MutationObserver(sync);
  mo.observe(sel, { childList: true, subtree: true, attributes: true, attributeFilter: ['disabled', 'selected'] });
  selectObservers.set(sel, mo);
  sync();

  const choose = (i) => {
    if (i < 0 || i >= sel.options.length || sel.options[i].disabled) return;
    const changed = sel.selectedIndex !== i;
    sel.selectedIndex = i;
    sync();
    if (changed) {
      sel.dispatchEvent(new Event('input', { bubbles: true }));
      sel.dispatchEvent(new Event('change', { bubbles: true }));
    }
  };

  const nextEnabled = (from, step) => {
    const len = sel.options.length;
    if (!len) return -1;
    let i = from;
    for (let c = 0; c < len; c++) {
      i += step;
      if (i < 0 || i >= len) return -1;
      if (!sel.options[i].disabled) return i;
    }
    return -1;
  };

  const open = () => {
    if (openMenu && openMenu.btn === btn) { closeMenu(); return; }
    closeMenu();
    const menuId = 'cs-list-' + (++uidSeq);
    const menu = document.createElement('div');
    menu.id = menuId;
    menu.className = 'cs-menu';
    menu.setAttribute('role', 'listbox');
    if (labelText) menu.setAttribute('aria-label', labelText);
    menu.dir = document.documentElement.dir || 'rtl';

    let active = sel.selectedIndex >= 0 ? sel.selectedIndex : nextEnabled(-1, 1);
    const items = [];
    [...sel.options].forEach((o, i) => {
      const it = document.createElement('div');
      it.id = menuId + '-opt-' + i;
      it.className = 'cs-opt' + (i === sel.selectedIndex ? ' sel' : '') + (o.disabled ? ' dis' : '');
      it.setAttribute('role', 'option');
      it.setAttribute('aria-selected', i === sel.selectedIndex ? 'true' : 'false');
      if (o.disabled) it.setAttribute('aria-disabled', 'true');
      it.textContent = o.textContent;
      it.addEventListener('mousedown', (e) => e.preventDefault());
      it.addEventListener('click', () => { if (!o.disabled) { choose(i); closeMenu(); btn.focus(); } });
      it.addEventListener('mousemove', () => { if (!o.disabled) setActive(i); });
      menu.appendChild(it);
      items.push(it);
    });

    const setActive = (i) => {
      if (i < 0 || i >= items.length || sel.options[i]?.disabled) return;
      active = i;
      items.forEach((x, k) => x.classList.toggle('act', k === i));
      if (items[i]) {
        btn.setAttribute('aria-activedescendant', items[i].id);
        items[i].scrollIntoView({ block: 'nearest' });
      }
    };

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
    btn.setAttribute('aria-controls', menuId);
    openMenu = { menu, btn, setActive, nextEnabled, get active() { return active; }, count: items.length };
    if (active >= 0) setActive(active);
  };

  btn.addEventListener('click', open);
  btn.addEventListener('keydown', (e) => {
    if (!openMenu || openMenu.btn !== btn) {
      if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(e.key)) { e.preventDefault(); open(); }
      return;
    }
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeMenu(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); openMenu.setActive(nextEnabled(openMenu.active, 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); openMenu.setActive(nextEnabled(openMenu.active, -1)); }
    else if (e.key === 'Home') { e.preventDefault(); openMenu.setActive(nextEnabled(-1, 1)); }
    else if (e.key === 'End') { e.preventDefault(); openMenu.setActive(nextEnabled(openMenu.count, -1)); }
    else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); choose(openMenu.active); closeMenu(); }
    else if (e.key === 'Tab') closeMenu();
  });
}

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && openMenu) {
    e.preventDefault();
    e.stopPropagation();
    const b = openMenu.btn;
    closeMenu();
    try { b.focus(); } catch { /* تجاهل */ }
  }
}, true);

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
    const id = 'dlg-' + (++uidSeq);
    const back = document.createElement('div');
    back.className = 'dlg-back';
    const dlg = document.createElement('div');
    dlg.className = 'dlg';
    dlg.setAttribute('role', 'alertdialog');
    dlg.setAttribute('aria-modal', 'true');
    dlg.setAttribute('aria-labelledby', id + '-t');
    dlg.setAttribute('aria-describedby', id + '-m');
    dlg.dir = document.documentElement.dir || 'rtl';
    const h = document.createElement('div'); h.id = id + '-t'; h.className = 'dlg-title'; h.textContent = title;
    const p = document.createElement('div'); p.id = id + '-m'; p.className = 'dlg-msg'; p.textContent = message;
    const row = document.createElement('div'); row.className = 'dlg-row';
    const ok = document.createElement('button'); ok.type = 'button'; ok.className = 'btn ' + (danger ? 'btn-danger' : 'btn-primary'); ok.textContent = confirmText;
    const no = document.createElement('button'); no.type = 'button'; no.className = 'btn btn-ghost'; no.textContent = cancelText;
    row.append(ok, no);
    dlg.append(h, p, row); back.appendChild(dlg); document.body.appendChild(back);
    const done = (v) => { document.removeEventListener('keydown', key, true); back.remove(); try { prev && prev.focus && prev.focus(); } catch { /* لا شيء */ } resolve(v); };
    const key = (e) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); done(false); }
      else if (e.key === 'Tab') { e.preventDefault(); (document.activeElement === ok ? no : ok).focus(); }
    };
    document.addEventListener('keydown', key, true);
    ok.addEventListener('click', () => done(true));
    no.addEventListener('click', () => done(false));
    back.addEventListener('mousedown', (e) => { if (e.target === back) done(false); });
    no.focus();
  });
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => enhanceAll()); else enhanceAll();
