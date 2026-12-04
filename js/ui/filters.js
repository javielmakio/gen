/**
 * filters.js — Filtro de familiares por etiquetas (apellidos, lugar y país de
 * nacimiento): panel desplegable con las etiquetas y barra de filtros activos.
 */
import { html, $, normalize } from '../utils/dom.js';
import { icon } from './icons.js';
import { TAG_KINDS, buildTagIndex, tagSelectionSize } from '../core/tags.js';

let openPanel = null;

export function closeFilterPanel() {
  openPanel?.close();
}

/** Abre (o cierra, si ya está abierto) el panel de etiquetas bajo `anchor`. */
export function toggleFilterPanel(app, anchor) {
  if (openPanel) return closeFilterPanel();
  const pop = document.createElement('div');
  pop.className = 'filter-pop';
  pop.setAttribute('role', 'dialog');
  pop.setAttribute('aria-label', 'Filtrar por etiquetas');
  document.body.appendChild(pop);
  let query = '';

  const place = () => {
    const r = anchor.getBoundingClientRect();
    const w = Math.min(380, window.innerWidth - 16);
    pop.style.width = `${w}px`;
    pop.style.top = `${r.bottom + 8}px`;
    pop.style.left = `${Math.max(8, Math.min(r.right - w, window.innerWidth - w - 8))}px`;
  };

  const render = () => {
    const index = buildTagIndex(app.store.graph.persons);
    const sel = app.ui.tags;
    const q = normalize(query);
    const section = (kind) => {
      const all = index[kind];
      const items = all.filter((t) => !q || normalize(`${t.label} ${t.sub}`).includes(q));
      const shown = q ? items : items.slice(0, 40);
      return html`<section class="fp-sec">
        <h4>${TAG_KINDS[kind].label} <span class="count">${all.length}</span></h4>
        ${shown.length
          ? html`<div class="chips">${shown.map((t) => html`<button type="button" class="tag-chip ${sel[kind].has(t.key) ? 'on' : ''}" data-kind="${kind}" data-key="${t.key}" aria-pressed="${sel[kind].has(t.key)}">
              <span>${t.label}</span>${t.sub && (kind === 'place' || kind === 'live') ? html`<span class="tc-sub">${t.sub}</span>` : ''}<span class="tc-n">${t.count}</span></button>`)}</div>
            ${items.length > shown.length ? html`<p class="muted small">Y ${items.length - shown.length} más: escribe arriba para encontrarlas.</p>` : ''}`
          : html`<p class="muted small">${all.length ? 'Ninguna coincide.' : kind === 'surname' ? 'Aún no hay apellidos registrados.' : kind === 'team' ? 'Aún no hay equipos registrados.' : 'Aún no hay lugares registrados.'}</p>`}
      </section>`;
    };
    const n = tagSelectionSize(sel);
    pop.innerHTML = String(html`
      <header class="fp-head">
        <div class="fp-search">${icon('search', 15)}<input type="search" placeholder="Buscar etiqueta…" value="${query}" aria-label="Buscar etiqueta"></div>
      </header>
      <div class="fp-body">${section('surname')}${section('team')}${section('place')}${section('country')}${section('live')}</div>
      <footer class="fp-foot">
        <span class="muted small">${n ? `${app.ui.tagMatches.size} persona${app.ui.tagMatches.size === 1 ? '' : 's'}` : 'Elige una o varias etiquetas'}</span>
        <span class="spacer"></span>
        <button type="button" class="btn btn-ghost btn-sm" data-clear ${n ? '' : 'disabled'}>Limpiar</button>
        <button type="button" class="btn btn-primary btn-sm" data-done>Listo</button>
      </footer>`);
    const input = $('input', pop);
    input.addEventListener('input', () => {
      query = input.value;
      const pos = input.selectionStart;
      render();
      const again = $('input', pop);
      again.focus();
      again.setSelectionRange(pos, pos);
    });
  };

  pop.addEventListener('click', (e) => {
    const chip = e.target.closest('.tag-chip');
    if (chip) {
      const set = app.ui.tags[chip.dataset.kind];
      if (set.has(chip.dataset.key)) set.delete(chip.dataset.key);
      else set.add(chip.dataset.key);
      app.applyTags({ fit: true });
      const scroll = $('.fp-body', pop).scrollTop;
      render();
      $('.fp-body', pop).scrollTop = scroll;
      return;
    }
    if (e.target.closest('[data-clear]')) {
      app.clearTags();
      render();
    }
    if (e.target.closest('[data-done]')) close();
  });

  const off = (e) => {
    if (!pop.contains(e.target) && !anchor.contains(e.target)) close();
  };
  const onKey = (e) => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      close();
    }
  };
  function close() {
    pop.remove();
    document.removeEventListener('pointerdown', off, true);
    document.removeEventListener('keydown', onKey, true);
    window.removeEventListener('resize', place);
    anchor.setAttribute('aria-expanded', 'false');
    openPanel = null;
  }
  openPanel = { close };
  anchor.setAttribute('aria-expanded', 'true');
  render();
  place();
  document.addEventListener('pointerdown', off, true);
  document.addEventListener('keydown', onKey, true);
  window.addEventListener('resize', place);
  setTimeout(() => $('input', pop)?.focus(), 30);
}

/** Barra flotante con los filtros activos (sobre el lienzo o el mapa). */
export function renderTagBar(app) {
  const bar = app.dom.tagBar;
  const sel = app.ui.tags;
  const n = tagSelectionSize(sel);
  bar.hidden = !n;
  if (!n) return;
  const index = buildTagIndex(app.store.graph.persons);
  const label = (kind, key) => index[kind].find((t) => t.key === key)?.label || key.split('|')[0];
  const chips = [];
  for (const kind of Object.keys(TAG_KINDS)) for (const key of sel[kind]) chips.push(html`<span class="tag-chip on sm">${TAG_KINDS[kind].one}: ${label(kind, key)}<button type="button" class="tc-x" data-untag="${kind}" data-key="${key}" aria-label="Quitar">${icon('x', 12)}</button></span>`);
  const m = app.ui.tagMatches.size;
  bar.innerHTML = String(html`${icon('filter', 15)}<b>${m}</b><span class="muted">${m === 1 ? 'persona' : 'personas'}</span>${chips}
    <button type="button" class="link-btn" data-act="clear-tags">Quitar filtros</button>`);
}
