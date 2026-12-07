/**
 * personModal.js — Ficha completa de una persona.
 *
 * Pestañas: Información · Relaciones · Editar.
 * Acciones: agregar padre/madre/pareja/hijo/hermano, cambiar foto,
 * persona principal, archivar/restaurar y eliminar.
 * Se actualiza sola si el árbol cambia mientras está abierta.
 */
import { html, raw, el, $ } from '../utils/dom.js';
import { icon } from './icons.js';
import { openModal, confirmDialog, toast, avatarHTML, showMenu, showPhoto } from './components.js';
import { personFieldsHTML, wirePersonFields, readPersonFields } from './personForm.js';
import { fullName, lifespan, age,  isIncomplete, birthPlaceLabel, livePlaceLabel, formatDate, telHref, whatsappHref, UNION_STATUS, CHILD_KINDS } from '../core/model.js';
import { relationship } from '../core/kinship.js';
import * as R from '../core/relations.js';
import { openAddRelative } from './addRelative.js';
import { booksListHTML, handleBookClick } from './books.js';
import { pickFile } from '../utils/dom.js';
import { cropImage } from './cropper.js';

const SIB_LABEL = (type, g) => {
  const o = (stem) => (g === 'M' ? `${stem}o` : g === 'F' ? `${stem}a` : `${stem}o/a`);
  if (type === 'half') return `${g === 'F' ? 'media' : 'medio'} ${o('herman')}`;
  return type === 'step' ? o('hermanastr') : o('herman');
};

export function openPersonModal(app, personId, { tab = 'info' } = {}) {
  const ro = !app.canEdit; // modo solo lectura (visitantes)
  let current = ro && tab === 'edit' ? 'info' : tab;
  const root = el(html`<div class="person-modal-inner"></div>`);
  const m = openModal({ title: 'Ficha', content: root, size: 'lg', className: 'person-modal', header: '', onClose: () => app.store.removeEventListener('change', onChange) });
  const onChange = () => {
    if (!app.store.fullGraph.person(personId)) return m.close();
    if (current !== 'edit') render();
  };
  app.store.addEventListener('change', onChange);

  const person = () => app.store.fullGraph.person(personId);

  function render() {
    const p = person();
    if (!p) return;
    const g = app.store.graph;
    const a = age(p);
    const rel = app.meta.homePersonId && app.meta.homePersonId !== p.id && !p.archived ? relationship(g, app.meta.homePersonId, p.id) : null;
    const home = g.person(app.meta.homePersonId);
    root.innerHTML = String(html`
      <header class="pm-header">
        ${ro
          ? p.photoId
            ? html`<button type="button" class="pm-avatar" data-act="view-photo" title="Ver foto en grande">${avatarHTML(p, app.photoUrl, 120)}</button>`
            : html`<div class="pm-avatar">${avatarHTML(p, app.photoUrl, 120)}</div>`
          : html`<button type="button" class="pm-avatar" data-act="photo" title="Fotografía">${avatarHTML(p, app.photoUrl, 120)}<span class="pm-avatar-edit">${icon('camera', 15)}</span></button>`}
        <div class="pm-title">
          <h2>${fullName(p)}</h2>
          <div class="pm-sub">
            ${p.nickname ? html`<span>“${p.nickname}”</span>` : ''}
            ${lifespan(p) ? html`<span>${lifespan(p)}</span>` : ''}
            ${a != null ? html`<span>${p.deceased ? `falleció a los ${a} años` : `${a} años`}</span>` : ''}
          </div>
          <div class="pm-badges">
            ${app.meta.homePersonId === p.id ? html`<span class="badge badge-blue">${icon('star', 12)} Persona principal</span>` : ''}
            ${rel && rel.type !== 'none' ? html`<span class="badge">${rel.label} de ${home?.firstName || 'la persona principal'}</span>` : ''}
            ${p.deceased ? html`<span class="badge badge-dec">✝ Fallecido/a</span>` : ''}
            ${isIncomplete(p) ? html`<span class="badge badge-amber">Datos incompletos</span>` : ''}
            ${p.archived ? html`<span class="badge badge-gray">${icon('archive', 12)} Archivado</span>` : ''}
          </div>
        </div>
        <button class="icon-btn modal-close" type="button" aria-label="Cerrar">${icon('x')}</button>
      </header>
      ${p.archived || ro ? '' : html`<div class="pm-quick">
        <span class="muted small">Agregar:</span>
        <button type="button" class="chip-btn" data-add="parent" data-gender="M">${icon('plus', 13)} Padre</button>
        <button type="button" class="chip-btn" data-add="parent" data-gender="F">${icon('plus', 13)} Madre</button>
        <button type="button" class="chip-btn" data-add="partner">${icon('heart', 13)} Pareja</button>
        <button type="button" class="chip-btn" data-add="child">${icon('plus', 13)} Hijo/a</button>
        <button type="button" class="chip-btn" data-add="sibling">${icon('plus', 13)} Hermano/a</button>
      </div>`}
      <nav class="tabs" role="tablist">
        <button type="button" role="tab" class="tab ${current === 'info' ? 'active' : ''}" data-tab="info">Información</button>
        <button type="button" role="tab" class="tab ${current === 'relations' ? 'active' : ''}" data-tab="relations">Relaciones</button>
        ${ro ? '' : html`<button type="button" role="tab" class="tab ${current === 'edit' ? 'active' : ''}" data-tab="edit">${icon('edit', 14)} Editar</button>`}
      </nav>
      <div class="pm-content">${current === 'info' ? infoHTML(p) : current === 'relations' ? relationsHTML(p) : ''}</div>
      <footer class="pm-footer">
        ${p.archived ? '' : html`<button type="button" class="btn btn-ghost btn-sm" data-act="home" ${app.meta.homePersonId === p.id ? raw('disabled') : ''}>${icon('star', 15)} Persona principal</button>
        <button type="button" class="btn btn-ghost btn-sm" data-act="locate">${icon('target', 15)} Ver en el árbol</button>`}
        <span class="spacer"></span>
        ${ro ? '' : html`<button type="button" class="btn btn-ghost btn-sm" data-act="archive">${icon(p.archived ? 'restore' : 'archive', 15)} ${p.archived ? 'Restaurar' : 'Archivar'}</button>
        <button type="button" class="btn btn-ghost btn-sm danger" data-act="delete">${icon('trash', 15)} Eliminar</button>`}
      </footer>`);
    if (current === 'edit') renderEdit(p);
  }

  function infoHTML(p) {
    const row = (label, value) => (value ? html`<div class="info-row"><dt>${label}</dt><dd>${value}</dd></div>` : '');
    const g = app.store.graph;
    const groups = g.has(p.id) ? g.relativeGroups(p.id) : null;
    const summary = groups
      ? [
          [groups.parents.length, 'progenitor', 'progenitores'],
          [groups.partners.length, 'pareja', 'parejas'],
          [groups.children.length, 'hijo/a', 'hijos'],
          [groups.siblings.length, 'hermano/a', 'hermanos'],
          [groups.grandchildren.length, 'nieto/a', 'nietos'],
        ].filter(([n]) => n).map(([n, s, pl]) => `${n} ${n === 1 ? s : pl}`).join(' · ')
      : '';
    return html`
      ${p.description ? html`<p class="pm-desc">${p.description}</p>` : (ro ? '' : html`<p class="pm-desc muted">Sin descripción. <a href="#" data-tab="edit">Agregar una</a>.</p>`)}
      <dl class="info-grid">
        ${row('Nombre', p.firstName)}
        ${row('Primer apellido', p.lastName)}
        ${row('Segundo apellido', p.lastName2)}
        ${row('Apodo', p.nickname)}
        ${row('Género', { M: 'Masculino', F: 'Femenino', X: 'Otro / no especificado' }[p.gender])}
        ${row('Nacimiento', [formatDate(p.birthDay, p.birthMonth, p.birthYear), birthPlaceLabel(p)].filter(Boolean).join(' · '))}
        ${p.deceased ? '' : row('Vive en', livePlaceLabel(p))}
        ${p.deceased ? row('Fallecimiento', [formatDate(p.deathDay, p.deathMonth, p.deathYear) || 'Fecha desconocida', p.deathPlace].filter(Boolean).join(' · ')) : ''}
        ${row('Ocupación', p.occupation)}
        ${row('Equipo de fútbol', p.team ? html`<span class="team-val">⚽ ${p.team}</span>` : '')}
        ${!p.deceased && p.phone ? row('Contacto', html`<span class="contact-val"><a href="${telHref(p.phone)}" class="contact-tel">${p.phone}</a><a href="${whatsappHref(p.phone)}" target="_blank" rel="noopener noreferrer" class="wa-btn" title="Escribir por WhatsApp">WhatsApp</a></span>`) : ''}
        ${row('Familia', summary)}
      </dl>
      ${isIncomplete(p) ? html`<p class="muted small">${icon('info', 13)} Faltan datos: ${[!p.firstName && 'nombre', !p.lastName && 'primer apellido', !p.birthYear && 'año de nacimiento', !(p.birthPlace || p.birthCountry) && 'lugar de nacimiento'].filter(Boolean).join(', ')}.</p>` : ''}
      ${booksListHTML(app, p)}`;
  }

  function relationsHTML(p) {
    const g = app.store.graph;
    if (!g.has(p.id)) return html`<p class="muted">Esta persona está archivada: restáurala para ver y editar sus relaciones.</p>`;
    const G = g.relativeGroups(p.id);
    const homeId = app.meta.homePersonId;
    const rowFor = (id, extra = '', actions = '') => {
      const q = g.person(id);
      if (!q) return '';
      const rel = homeId && homeId !== id ? relationship(g, homeId, id) : null;
      return html`<li class="rel-row">
        <button type="button" class="rel-person" data-goto="${id}">${avatarHTML(q, app.photoUrl, 32)}
          <span class="rel-text"><span class="rel-name">${fullName(q)}</span><span class="muted small">${[lifespan(q), rel && rel.type !== 'none' && rel.type !== 'self' ? `${rel.label} de ${g.person(homeId)?.firstName}` : homeId === id ? 'persona principal' : ''].filter(Boolean).join(' · ')}</span></span>
        </button>
        ${extra}
        <span class="rel-actions">${actions}</span>
      </li>`;
    };
    const unlinkBtn = (act, id, title) => ro ? '' : html`<button type="button" class="icon-btn sm" data-unlink="${act}" data-id="${id}" title="${title}">${icon('unlink', 15)}</button>`;
    const kindSelect = (linkId, kind) => ro ? (kind !== 'biological' ? html`<span class="muted small">${CHILD_KINDS[kind]}</span>` : '') : html`<select class="input input-xs" data-kind="${linkId}" title="Tipo de filiación">${Object.entries(CHILD_KINDS).map(([v, l]) => html`<option value="${v}" ${v === kind ? raw('selected') : ''}>${l}</option>`)}</select>`;
    const statusSelect = (u) => ro ? html`<span class="muted small">${UNION_STATUS[u.status]?.label || ''}</span>` : html`<select class="input input-xs" data-status="${u.id}" title="Estado de la relación">${Object.entries(UNION_STATUS).map(([v, s]) => html`<option value="${v}" ${v === u.status ? raw('selected') : ''}>${s.label}</option>`)}</select>`;

    const section = (title, items, empty, addRel, gender) => html`<section class="rel-group">
      <header><h4>${title} <span class="count">${items.length}</span></h4>${addRel && !ro ? html`<button type="button" class="link-btn" data-add="${addRel}" ${gender ? raw(`data-gender="${gender}"`) : ''}>${icon('plus', 13)} Agregar</button>` : ''}</header>
      ${items.length ? html`<ul>${items}</ul>` : html`<p class="muted small">${empty}</p>`}
    </section>`;

    const parentLinks = new Map(g.parentUnions(p.id).map(({ union, link }) => [union.id, link]));
    return html`<div class="rel-groups">
      ${section('Padres', G.parents.map((x) => rowFor(x.id, kindSelect(parentLinks.get(x.unionId).id, x.kind), unlinkBtn('parent', x.id, 'Quitar como progenitor'))), 'Sin padres registrados.', 'parent')}
      ${section('Parejas', G.partners.map((x) => rowFor(x.id, statusSelect(x.union), unlinkBtn('partner', x.id, 'Eliminar relación de pareja'))), 'Sin parejas registradas.', 'partner')}
      ${section('Hijos', G.children.map((x) => rowFor(x.id, html`<span class="muted small">${x.otherParents.length ? `con ${g.person(x.otherParents[0]).firstName || fullName(g.person(x.otherParents[0]))}` : ''}${x.kind !== 'biological' ? ` · ${CHILD_KINDS[x.kind].toLowerCase()}` : ''}</span>`, unlinkBtn('child', x.id, 'Quitar como hijo/a'))), 'Sin hijos registrados.', 'child')}
      ${section('Hermanos', G.siblings.map((x) => rowFor(x.id, html`<span class="badge ${x.type === 'full' ? '' : 'badge-gray'}">${SIB_LABEL(x.type, g.person(x.id).gender)}</span>`, x.type === 'full' && !G.parents.length ? unlinkBtn('sibling', x.id, 'Quitar hermandad') : '')), 'Sin hermanos registrados.', 'sibling')}
      ${G.grandparents.length ? section('Abuelos', G.grandparents.map((x) => rowFor(x.id)), '') : ''}
      ${G.uncles.length ? section('Tíos', G.uncles.map((x) => rowFor(x.id)), '') : ''}
      ${G.cousins.length ? section('Primos', G.cousins.map((x) => rowFor(x.id)), '') : ''}
      ${G.nephews.length ? section('Sobrinos', G.nephews.map((x) => rowFor(x.id)), '') : ''}
      ${G.grandchildren.length ? section('Nietos', G.grandchildren.map((x) => rowFor(x.id)), '') : ''}
    </div>`;
  }

  function renderEdit(p) {
    const box = $('.pm-content', root);
    box.innerHTML = String(html`<form class="edit-form" novalidate>
      ${personFieldsHTML(p)}
      <div class="form-error" role="alert" hidden></div>
      <div class="modal-actions">
        <button type="button" class="btn btn-ghost" data-tab="info">Cancelar</button>
        <button type="submit" class="btn btn-primary">${icon('check', 16)} Guardar cambios</button>
      </div>
    </form>`);
    const form = $('form', box);
    const photo = wirePersonFields(form, { photoUrl: p.photoId ? app.photoUrl(p.photoId) : null });
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const data = readPersonFields(form);
      try {
        if (photo.file) data.photoId = await app.savePhoto(photo.file);
        else if (photo.removed) data.photoId = null;
        app.store.transact('Editar ficha', (d) => R.updatePerson(d, p.id, data));
        current = 'info';
        render();
        toast('Cambios guardados', { type: 'success' });
      } catch (err) {
        const eb = $('.form-error', form);
        eb.textContent = err.message;
        eb.hidden = false;
      }
    });
    setTimeout(() => { if (!form.contains(document.activeElement)) form.querySelector('[name=firstName]')?.focus(); }, 30);
  }

  function viewPhoto() {
    const p = person();
    const url = p?.photoId && app.photoUrl(p.photoId);
    if (url) showPhoto(url, fullName(p));
  }

  async function changePhoto(anchor) {
    const p = person();
    const items = [];
    if (p.photoId) items.push({ label: 'Ver foto en grande', icon: 'eye', onClick: () => viewPhoto() });
    items.push({ label: p.photoId ? 'Cambiar fotografía' : 'Subir fotografía', icon: 'upload', onClick: () => upload() });
    if (p.photoId) items.push({ label: 'Quitar fotografía', icon: 'trash', danger: true, onClick: () => app.store.transact('Quitar foto', (d) => R.updatePerson(d, p.id, { photoId: null })) });
    showMenu(anchor, items, { align: 'left' });
    async function upload() {
      const picked = await pickFile('image/*');
      if (!picked) return;
      try {
        const file = await cropImage(picked);
        if (!file) return;
        const photoId = await app.savePhoto(file);
        app.store.transact('Cambiar foto', (d) => R.updatePerson(d, p.id, { photoId }));
        toast('Fotografía actualizada', { type: 'success' });
      } catch (err) {
        toast(err.message, { type: 'error' });
      }
    }
  }

  root.addEventListener('click', async (e) => {
    const t = e.target;
    const p = person();
    if (current === 'info' && handleBookClick(app, e, p.id)) return;
    const tabBtn = t.closest('[data-tab]');
    if (tabBtn && !(ro && tabBtn.dataset.tab === 'edit')) {
      e.preventDefault();
      current = tabBtn.dataset.tab;
      render();
      return;
    }
    const add = !ro && t.closest('[data-add]');
    if (add) {
      openAddRelative(app, { relation: add.dataset.add, targetId: p.id, gender: add.dataset.gender || '' });
      return;
    }
    const go = t.closest('[data-goto]');
    if (go) {
      m.close();
      app.select(go.dataset.goto, { center: true });
      openPersonModal(app, go.dataset.goto, { tab: current === 'edit' ? 'info' : current });
      return;
    }
    const un = !ro && t.closest('[data-unlink]');
    if (un) {
      const other = app.store.graph.person(un.dataset.id);
      const act = un.dataset.unlink;
      const texts = {
        parent: `¿Quitar a ${fullName(other)} como progenitor de ${fullName(p)}?`,
        child: `¿Quitar a ${fullName(other)} como hijo/a de ${fullName(p)}?`,
        partner: `¿Eliminar la relación de pareja entre ${fullName(p)} y ${fullName(other)}?`,
        sibling: `¿Quitar la relación de hermanos entre ${fullName(p)} y ${fullName(other)}?`,
      };
      if (!(await confirmDialog({ title: 'Quitar relación', message: texts[act] + ' Las personas no se eliminan.', confirmText: 'Quitar relación', danger: true }))) return;
      try {
        app.store.transact('Quitar relación', (d) => {
          if (act === 'parent') R.removeParent(d, p.id, other.id);
          else if (act === 'child') R.removeParent(d, other.id, p.id);
          else if (act === 'partner') R.removePartnership(d, p.id, other.id);
          else if (act === 'sibling') R.removeSiblingLink(d, p.id, other.id);
        });
        toast('Relación eliminada', { action: { label: 'Deshacer', fn: () => app.undo() } });
      } catch (err) {
        toast(err.message, { type: 'error', duration: 6000 });
      }
      return;
    }
    const act = t.closest('[data-act]')?.dataset.act;
    if (ro && ['photo', 'archive', 'delete'].includes(act)) return;
    if (act === 'photo') changePhoto(t.closest('[data-act]'));
    if (act === 'view-photo') viewPhoto();
    else if (act === 'home') app.setHome(p.id);
    else if (act === 'locate') {
      m.close();
      app.select(p.id, { center: true });
    } else if (act === 'archive') {
      app.store.transact(p.archived ? 'Restaurar' : 'Archivar', (d) => R.setArchived(d, p.id, !p.archived));
      toast(p.archived ? `${fullName(p)} restaurado/a en el árbol` : `${fullName(p)} archivado/a. Puedes restaurarlo desde el menú.`, { action: { label: 'Deshacer', fn: () => app.undo() } });
      if (!p.archived) m.close();
    } else if (act === 'delete') {
      const ok = await confirmDialog({
        title: 'Eliminar persona',
        message: `Se eliminará a ${fullName(p)} y todas sus relaciones. Sus familiares se conservan. Si solo quieres ocultarla, usa "Archivar".`,
        confirmText: 'Eliminar definitivamente',
        danger: true,
      });
      if (!ok) return;
      app.deletePerson(p.id);
      m.close();
    }
  });

  root.addEventListener('change', (e) => {
    if (ro) return;
    const k = e.target.closest('[data-kind]');
    if (k) app.store.transact('Tipo de filiación', (d) => R.setLinkKind(d, k.dataset.kind, k.value));
    const s = e.target.closest('[data-status]');
    if (s) {
      app.store.transact('Estado de la relación', (d) => R.updateUnion(d, s.dataset.status, { status: s.value }));
      toast('Relación actualizada', { type: 'success' });
    }
  });

  render();
  return m;
}
