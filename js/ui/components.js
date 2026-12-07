/**
 * components.js — Piezas de interfaz reutilizables: modales apilables,
 * diálogos de confirmación, notificaciones (toasts), menús desplegables,
 * selector de personas con búsqueda y avatar.
 */
import { html, raw, el, $, escapeHtml } from '../utils/dom.js';
import { icon } from './icons.js';
import { fullName, lifespan, initials } from '../core/model.js';
import { searchPersons } from '../utils/search.js';

/* ─────────────────────────── Modales ─────────────────────────── */

const modalStack = [];

/**
 * Abre un modal. `content` puede ser SafeHTML o un nodo.
 * Devuelve { el, body, close }. Esc o clic fuera lo cierran.
 */
export function openModal({ title = '', content = '', size = 'md', className = '', onClose = null, header = null }) {
  const overlay = el(html`
    <div class="modal-overlay" role="presentation">
      <div class="modal modal-${size} ${className}" role="dialog" aria-modal="true" aria-label="${title}">
        ${header ?? html`<header class="modal-header"><h2>${title}</h2><button class="icon-btn modal-close" type="button" aria-label="Cerrar">${icon('x')}</button></header>`}
        <div class="modal-body"></div>
      </div>
    </div>`);
  const body = $('.modal-body', overlay);
  if (content instanceof Node) body.appendChild(content);
  else body.innerHTML = String(content);
  const prevFocus = document.activeElement;
  let closed = false;
  const close = (result) => {
    if (closed) return;
    closed = true;
    overlay.classList.add('closing');
    overlay.style.pointerEvents = 'none';
    const i = modalStack.indexOf(api);
    if (i >= 0) modalStack.splice(i, 1);
    setTimeout(() => overlay.remove(), 140);
    onClose?.(result);
    prevFocus?.focus?.({ preventScroll: true });
  };
  const api = { el: overlay, body, close, modal: $('.modal', overlay) };
  overlay.addEventListener('pointerdown', (e) => {
    if (e.target === overlay) api._downOutside = true;
  });
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay && api._downOutside) close();
    api._downOutside = false;
    if (e.target.closest('.modal-close')) close();
  });
  document.body.appendChild(overlay);
  modalStack.push(api);
  requestAnimationFrame(() => {
    overlay.classList.add('open');
    const f = overlay.querySelector('[autofocus]') || overlay.querySelector('input:not([type=hidden]):not([type=checkbox]),select,textarea');
    (f || overlay.querySelector('.modal')).focus?.({ preventScroll: true });
  });
  return api;
}

export const topModal = () => modalStack[modalStack.length - 1] || null;
export const hasModal = () => modalStack.length > 0;

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && modalStack.length) {
    const m = topModal();
    if (m.el.querySelector('.picker-list:not([hidden])')) return; // lo gestiona el selector
    e.preventDefault();
    m.close();
  }
});

/** Diálogo de confirmación. Resuelve true/false. */
export function confirmDialog({ title, message, confirmText = 'Confirmar', cancelText = 'Cancelar', danger = false }) {
  return new Promise((resolve) => {
    let result = false;
    const m = openModal({
      title,
      size: 'sm',
      content: html`<p class="confirm-msg">${message}</p>
        <div class="modal-actions">
          <button type="button" class="btn btn-ghost" data-act="cancel">${cancelText}</button>
          <button type="button" class="btn ${danger ? 'btn-danger' : 'btn-primary'}" data-act="ok" autofocus>${confirmText}</button>
        </div>`,
      onClose: () => resolve(result),
    });
    m.body.addEventListener('click', (e) => {
      const act = e.target.closest('[data-act]')?.dataset.act;
      if (!act) return;
      result = act === 'ok';
      m.close();
    });
  });
}

/* ─────────────────────────── Toasts ─────────────────────────── */

export function toast(message, { type = 'info', action = null, duration = 4200 } = {}) {
  let host = $('#toasts');
  if (!host) {
    host = el(html`<div id="toasts" aria-live="polite"></div>`);
    document.body.appendChild(host);
  }
  const t = el(html`<div class="toast toast-${type}">
      <span class="toast-msg">${message}</span>
      ${action ? html`<button type="button" class="toast-action">${action.label}</button>` : ''}
    </div>`);
  host.appendChild(t);
  const remove = () => {
    t.classList.add('leaving');
    setTimeout(() => t.remove(), 200);
  };
  if (action) {
    t.querySelector('.toast-action').addEventListener('click', () => {
      action.fn();
      remove();
    });
  }
  setTimeout(remove, duration);
  requestAnimationFrame(() => t.classList.add('show'));
}

/* ─────────────────────────── Menús ─────────────────────────── */

let openMenuEl = null;
export function closeMenu() {
  openMenuEl?.remove();
  openMenuEl = null;
}

/**
 * Menú desplegable anclado a un elemento.
 * items: [{ label, icon, onClick, danger, disabled, hint } | 'sep' | { header }]
 */
export function showMenu(anchor, items, { align = 'right' } = {}) {
  closeMenu();
  const menu = el(html`<div class="menu" role="menu">${items.map((it, i) => {
    if (it === 'sep') return html`<div class="menu-sep"></div>`;
    if (it.header) return html`<div class="menu-header">${it.header}</div>`;
    return html`<button type="button" role="menuitem" class="menu-item${it.danger ? ' danger' : ''}" data-i="${i}" ${it.disabled ? raw('disabled') : ''}>
      ${it.icon ? icon(it.icon, 16) : html`<span class="icon-spacer"></span>`}<span>${it.label}</span>${it.hint ? html`<kbd>${it.hint}</kbd>` : ''}
    </button>`;
  })}</div>`);
  document.body.appendChild(menu);
  const r = anchor.getBoundingClientRect();
  const mw = menu.offsetWidth;
  const mh = menu.offsetHeight;
  let left = align === 'right' ? r.right - mw : r.left;
  let top = r.bottom + 6;
  if (top + mh > window.innerHeight - 8) top = Math.max(8, r.top - mh - 6);
  left = Math.max(8, Math.min(left, window.innerWidth - mw - 8));
  menu.style.left = `${left}px`;
  menu.style.top = `${top}px`;
  menu.addEventListener('click', (e) => {
    const b = e.target.closest('[data-i]');
    if (!b) return;
    closeMenu();
    items[+b.dataset.i].onClick?.();
  });
  openMenuEl = menu;
  setTimeout(() => {
    const off = (e) => {
      if (!menu.contains(e.target)) {
        closeMenu();
        document.removeEventListener('pointerdown', off, true);
      }
    };
    document.addEventListener('pointerdown', off, true);
  });
  return menu;
}

/* ─────────────────────────── Avatar ─────────────────────────── */

export function avatarHTML(p, photoUrl, size = 32) {
  const url = p?.photoId ? photoUrl(p.photoId) : null;
  const style = raw(`width:${size}px;height:${size}px;font-size:${Math.round(size * 0.36)}px`);
  if (url) return html`<span class="avatar${p.deceased ? ' deceased' : ''}" style="${style}"><img src="${url}" alt=""></span>`;
  const unknown = !p?.firstName && !p?.lastName;
  return html`<span class="avatar${p?.deceased ? ' deceased' : ''}" style="${style}">${unknown ? '?' : initials(p)}</span>`;
}

/** Muestra la fotografía en grande (toque o Escape para cerrar). */
export function showPhoto(url, caption = '') {
  const m = openModal({
    title: caption || 'Fotografía',
    size: 'lg',
    className: 'photo-view',
    content: html`<figure class="pv"><img src="${url}" alt="${caption}"></figure>`,
  });
  m.body.addEventListener('click', () => m.close());
  return m;
}

/* ─────────────────────── Selector de personas ─────────────────────── */

/**
 * Campo de búsqueda con lista desplegable para elegir una persona existente.
 * `getPersons()` devuelve la lista candidata; `onChange(id)` al elegir.
 */
export function createPersonPicker({ getPersons, onChange, placeholder = 'Buscar persona…', photoUrl, initial = null, exclude = () => false }) {
  const root = el(html`<div class="picker">
    <div class="picker-selected" hidden></div>
    <input type="text" class="input picker-input" placeholder="${placeholder}" autocomplete="off">
    <div class="picker-list" role="listbox" hidden></div>
  </div>`);
  const input = $('.picker-input', root);
  const list = $('.picker-list', root);
  const selected = $('.picker-selected', root);
  let value = null;
  let results = [];
  let active = 0;

  const persons = () => getPersons().filter((p) => !exclude(p));
  const setValue = (p) => {
    value = p?.id || null;
    if (p) {
      selected.innerHTML = String(html`${avatarHTML(p, photoUrl, 26)}<span class="picker-name">${fullName(p)}</span><span class="muted">${lifespan(p)}</span><button type="button" class="icon-btn sm picker-clear" aria-label="Cambiar">${icon('x', 14)}</button>`);
      selected.hidden = false;
      input.hidden = true;
    } else {
      selected.hidden = true;
      input.hidden = false;
      input.value = '';
    }
    list.hidden = true;
    onChange?.(value);
  };
  const renderList = () => {
    const q = input.value.trim();
    const all = persons();
    results = q ? searchPersons(all, q, 30) : all.slice().sort((a, b) => fullName(a).localeCompare(fullName(b))).slice(0, 30);
    active = 0;
    list.innerHTML = results.length
      ? String(html`${results.map((p, i) => html`<div class="picker-item${i === 0 ? ' active' : ''}" role="option" data-id="${p.id}">${avatarHTML(p, photoUrl, 24)}<span class="picker-name">${fullName(p)}</span><span class="muted">${lifespan(p)}</span></div>`)}`)
      : '<div class="picker-empty">Sin resultados</div>';
    list.hidden = false;
  };
  input.addEventListener('input', renderList);
  input.addEventListener('focus', renderList);
  input.addEventListener('blur', () => setTimeout(() => (list.hidden = true), 150));
  input.addEventListener('keydown', (e) => {
    if (list.hidden) return;
    const items = list.querySelectorAll('.picker-item');
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      active = (active + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % Math.max(1, items.length);
      items.forEach((it, i) => it.classList.toggle('active', i === active));
      items[active]?.scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (results[active]) setValue(results[active]);
    } else if (e.key === 'Escape') {
      e.stopPropagation();
      list.hidden = true;
    }
  });
  list.addEventListener('mousedown', (e) => {
    const it = e.target.closest('.picker-item');
    if (!it) return;
    e.preventDefault();
    setValue(getPersons().find((p) => p.id === it.dataset.id));
  });
  selected.addEventListener('click', (e) => {
    if (e.target.closest('.picker-clear')) {
      setValue(null);
      input.focus();
    }
  });
  if (initial) setValue(getPersons().find((p) => p.id === initial) || null);
  return { el: root, get value() { return value; }, setValue: (id) => setValue(getPersons().find((p) => p.id === id) || null), focus: () => input.focus() };
}

export { escapeHtml };
