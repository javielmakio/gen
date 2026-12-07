/**
 * panels.js — Panel lateral de la persona seleccionada y navegador de
 * generaciones (con filtros e indicador de generaciones completadas).
 */
import { html, raw } from '../utils/dom.js';
import { icon } from './icons.js';
import { avatarHTML } from './components.js';
import { fullName, lifespan, isIncomplete, birthPlaceLabel } from '../core/model.js';
import { relationship, generationLabel } from '../core/kinship.js';
import { genColor, genNumber } from './treeRenderer.js';

const SIB = { full: '', half: 'medio', step: 'hermanastro' };

/** Panel lateral derecho. */
export function renderSidePanel(app) {
  const id = app.ui.selected;
  const g = app.store.graph;
  const p = id && g.person(id);
  const panel = app.dom.panel;
  panel.classList.toggle('open', !!p);
  if (!p) {
    panel.innerHTML = '';
    return;
  }
  const homeId = app.meta.homePersonId;
  const rel = homeId && homeId !== id ? relationship(g, homeId, id) : null;
  const G = g.relativeGroups(id);
  const chips = (list, labelFn = () => '') => list.map((x) => {
    const q = g.person(x.id);
    return html`<button type="button" class="person-chip" data-goto="${x.id}" title="${fullName(q)}">${avatarHTML(q, app.photoUrl, 22)}<span>${q.firstName || fullName(q)}</span>${labelFn(x) ? html`<em>${labelFn(x)}</em>` : ''}</button>`;
  });
  const group = (title, list, labelFn) => (list.length ? html`<div class="sp-group"><h4>${title}</h4><div class="chips">${chips(list, labelFn)}</div></div>` : '');
  const anc = g.ancestors(id).size;
  const desc = g.descendants(id).size;
  const mode = app.ui.hlMode;
  const seg = (value, label, ic) => html`<button type="button" class="seg-btn ${mode === value ? 'active' : ''}" data-hl="${value}" title="${label}">${icon(ic, 15)}<span>${label}</span></button>`;

  panel.innerHTML = String(html`
    <div class="sp-head">
      <button type="button" class="icon-btn sp-close" data-act="close" aria-label="Cerrar panel">${icon('x', 18)}</button>
      ${p.photoId && app.photoUrl(p.photoId)
        ? html`<button type="button" class="sp-avatar" data-act="view-photo" title="Ver foto en grande">${avatarHTML(p, app.photoUrl, 120)}</button>`
        : html`<div class="sp-avatar">${avatarHTML(p, app.photoUrl, 120)}</div>`}
      <h3>${fullName(p)}</h3>
      ${p.nickname ? html`<div class="muted">“${p.nickname}”</div>` : ''}
      <div class="sp-meta">${[lifespan(p), birthPlaceLabel(p)].filter(Boolean).join(' · ')}</div>
      ${homeId === id ? html`<span class="badge badge-blue">${icon('star', 12)} Persona principal</span>` : rel && rel.type !== 'none' ? html`<span class="badge">${rel.label} de ${g.person(homeId)?.firstName}</span>` : ''}
      ${isIncomplete(p) ? html`<span class="badge badge-amber">Datos incompletos</span>` : ''}
    </div>
    ${p.description ? html`<p class="sp-desc">${p.description}</p>` : ''}
    <div class="sp-actions">
      <button type="button" class="btn btn-primary btn-sm" data-act="open">${icon('user', 15)} Abrir ficha</button>
      ${app.canEdit ? html`<button type="button" class="btn btn-ghost btn-sm" data-act="add">${icon('plus', 15)} Agregar familiar</button>` : ''}
    </div>
    <div class="sp-section">
      <h4>Resaltar en el árbol</h4>
      <div class="seg-group">${seg('lineage', 'Línea', 'lineage')}${seg('ancestors', `Antepasados (${anc})`, 'arrowUp')}${seg('descendants', `Descendientes (${desc})`, 'arrowDown')}${seg('none', 'Nada', 'eye')}</div>
    </div>
    <div class="sp-section">
      ${group('Padres', G.parents, (x) => (x.kind === 'adopted' ? 'adoptivo' : x.kind === 'foster' ? 'acogida' : ''))}
      ${group('Parejas', G.partners, (x) => (['divorced', 'separated'].includes(x.union.status) ? 'ex' : ''))}
      ${group('Hijos', G.children, (x) => (x.kind === 'adopted' ? 'adoptivo' : ''))}
      ${group('Hermanos', G.siblings, (x) => SIB[x.type])}
      ${group('Abuelos', G.grandparents)}
      ${group('Tíos', G.uncles)}
      ${group('Primos', G.cousins)}
      ${group('Nietos', G.grandchildren)}
      ${!G.parents.length && !G.partners.length && !G.children.length && !G.siblings.length ? html`<p class="muted small">Todavía no tiene familiares conectados. Usa "Agregar familiar".</p>` : ''}
    </div>
    <div class="sp-foot">
      <button type="button" class="link-btn" data-act="center">${icon('target', 14)} Centrar</button>
      ${homeId !== id ? html`<button type="button" class="link-btn" data-act="home">${icon('star', 14)} Hacer principal</button>` : ''}
      <span class="muted small sp-hint">↑↓←→ para navegar</span>
    </div>`);
}

/**
 * Navegador de generaciones (izquierda): lista de generaciones con su
 * número de integrantes, filtro de visibilidad y, para la línea directa de la
 * persona principal, cuántos antepasados se conocen de los esperados.
 */
export function renderGenerationRail(app) {
  const rail = app.dom.rail;
  const L = app.layout;
  if (!L || !L.nodes.size) {
    rail.innerHTML = '';
    return;
  }
  const g = app.store.graph;
  const counts = new Map();
  for (const n of L.nodes.values()) counts.set(n.level, (counts.get(n.level) || 0) + 1);
  const home = L.homeId;
  const anc = home ? g.ancestors(home, 4) : new Map();
  const known = new Map();
  for (const [aid, d] of anc) known.set(-d, (known.get(-d) || 0) + 1);

  // Indicador global: generaciones 1-5 de la línea directa con al menos una persona.
  let registered = 0;
  let complete = 0;
  for (let off = -4; off <= 0; off++) {
    if (off === 0 ? counts.get(0) : known.get(off)) registered++;
    if (off === 0 || (known.get(off) || 0) >= 2 ** -off) complete++;
  }

  const rows = [];
  for (let lv = L.minLevel; lv <= L.maxLevel; lv++) {
    const gen = genNumber(L, lv);
    const filtered = app.ui.hiddenLevels.has(lv);
    const expected = lv < 0 && lv >= -4 ? 2 ** -lv : 0;
    const k = known.get(lv) || 0;
    rows.push(html`<li class="gen-row ${filtered ? 'off' : ''}">
      <button type="button" class="gen-go" data-level="${lv}" title="Ir a esta generación">
        <span class="gen-dot" style="${raw(`background:${genColor(gen)}`)}"></span>
        <span class="gen-text"><b>Gen ${gen}</b><span>${generationLabel(lv)}</span></span>
        <span class="gen-count">${counts.get(lv) || 0}</span>
      </button>
      ${expected ? html`<div class="gen-progress" title="${k} de ${expected} ${generationLabel(lv).toLowerCase()} directos conocidos"><div style="${raw(`width:${Math.min(100, (k / expected) * 100)}%`)}"></div><span>${k}/${expected}</span></div>` : ''}
      <button type="button" class="icon-btn sm gen-eye" data-filter="${lv}" title="${filtered ? 'Mostrar' : 'Ocultar'} esta generación">${icon('eye', 14)}</button>
    </li>`);
  }
  rail.innerHTML = String(html`
    <div class="rail-head">
      <span>${icon('layers', 15)} Generaciones</span>
      <button type="button" class="icon-btn sm rail-collapse" data-act="rail-toggle" title="Ocultar panel">${icon('chevronLeft', 15)}</button>
    </div>
    <div class="rail-summary" title="Generaciones de la línea directa de la persona principal (de tatarabuelos a su generación)">
      <div class="rs-num"><b>${registered}</b>/5</div>
      <div class="rs-text">generaciones registradas<br><span class="muted">${complete} completas</span></div>
    </div>
    <ul class="gen-list">${rows}</ul>
    ${app.ui.hiddenLevels.size ? html`<button type="button" class="link-btn rail-reset" data-act="show-all">Mostrar todas</button>` : ''}`);
}
