/**
 * books.js — Libros escritos por los familiares.
 *
 * Cada libro tiene título, año, una breve descripción y su PDF (subido) o un
 * enlace (https). En la ficha se listan con un botón para abrir el PDF; el
 * editor puede agregarlos, cambiarlos o quitarlos. La "Biblioteca familiar"
 * reúne todos los libros del árbol.
 */
import { html, $ } from '../utils/dom.js';
import { icon } from './icons.js';
import { openModal, confirmDialog, toast, avatarHTML } from './components.js';
import { fullName } from '../core/model.js';
import * as R from '../core/relations.js';

const MAX_PDF_MB = 40;

/** Lista de libros (para la ficha de una persona). */
export function booksListHTML(app, p) {
  const books = p.books || [];
  const ed = app.canEdit;
  if (!books.length && !ed) return '';
  return html`<section class="books">
    <header class="books-head"><h4>${icon('book', 15)} Libros <span class="count">${books.length}</span></h4>
      ${ed ? html`<button type="button" class="link-btn" data-book-add>${icon('plus', 13)} Agregar libro</button>` : ''}</header>
    ${books.length
      ? html`<ul class="book-list">${books.map((b) => bookItemHTML(app, b, { editable: ed }))}</ul>`
      : html`<p class="muted small">Sin libros registrados.</p>`}
  </section>`;
}

function bookItemHTML(app, b, { editable = false, owner = null } = {}) {
  const inner = html`
    <div class="book-cover">${icon('book', 20)}</div>
    <div class="book-info">
      <b>${b.title}</b>
      <span class="muted small">${[b.year, owner ? fullName(owner) : ''].filter(Boolean).join(' · ')}</span>
      ${b.description ? html`<p class="small">${b.description}</p>` : ''}
    </div>
    <div class="book-actions">
      ${b.fileId ? html`<button type="button" class="btn btn-primary btn-sm" data-book-open="${b.fileId}">${icon('file', 14)} Abrir PDF</button>` : ''}
      ${!b.fileId && b.url ? html`<a class="btn btn-ghost btn-sm" href="${b.url}" target="_blank" rel="noopener noreferrer">${icon('link', 14)} Abrir enlace</a>` : ''}
      ${!b.fileId && !b.url ? html`<span class="muted small">Sin PDF</span>` : ''}
      ${editable ? html`<button type="button" class="icon-btn sm" data-book-edit="${b.id}" title="Editar libro">${icon('edit', 14)}</button>
        <button type="button" class="icon-btn sm danger" data-book-del="${b.id}" title="Quitar libro">${icon('trash', 14)}</button>` : ''}
    </div>`;
  return owner ? html`<div class="book-item">${inner}</div>` : html`<li class="book-item">${inner}</li>`;
}

/** Atiende los clics de los botones de libros dentro de `root` (ficha o biblioteca). */
export function handleBookClick(app, e, personId) {
  const open = e.target.closest('[data-book-open]');
  if (open) {
    app.openBookFile(open.dataset.bookOpen);
    return true;
  }
  if (e.target.closest('[data-book-add]')) {
    openBookDialog(app, personId);
    return true;
  }
  const edit = e.target.closest('[data-book-edit]');
  if (edit) {
    openBookDialog(app, personId, edit.dataset.bookEdit);
    return true;
  }
  const del = e.target.closest('[data-book-del]');
  if (del) {
    removeBook(app, personId, del.dataset.bookDel);
    return true;
  }
  return false;
}

async function removeBook(app, personId, bookId) {
  const p = app.store.fullGraph.person(personId);
  const b = p?.books.find((x) => x.id === bookId);
  if (!b) return;
  if (!(await confirmDialog({ title: 'Quitar libro', message: `¿Quitar "${b.title}" de la ficha de ${fullName(p)}?${b.fileId ? ' También se borrará su PDF.' : ''}`, confirmText: 'Quitar', danger: true }))) return;
  app.store.transact('Quitar libro', (d) => R.updatePerson(d, personId, { books: p.books.filter((x) => x.id !== bookId) }));
  if (b.fileId) app.adapter.deletePhoto(app.meta.id, b.fileId).catch(() => {});
  toast('Libro quitado');
}

/** Formulario para agregar o editar un libro. */
export function openBookDialog(app, personId, bookId = null) {
  const p = app.store.fullGraph.person(personId);
  const b = bookId ? p.books.find((x) => x.id === bookId) : null;
  const mode = b?.url && !b?.fileId ? 'url' : 'file';
  const m = openModal({
    title: b ? 'Editar libro' : `Agregar libro de ${p.firstName || fullName(p)}`,
    size: 'md',
    content: html`<form class="book-form" novalidate>
      <label class="field"><span class="field-label">Título</span><input class="input" name="title" value="${b?.title || ''}" required maxlength="200" placeholder="Ej. Memorias de mi pueblo"></label>
      <div class="form-row">
        <label class="field"><span class="field-label">Año <em>opcional</em></span><input class="input" name="year" type="number" inputmode="numeric" min="1" max="2999" value="${b?.year ?? ''}"></label>
      </div>
      <label class="field"><span class="field-label">Descripción <em>opcional</em></span><textarea class="input" name="description" rows="2" maxlength="600">${b?.description || ''}</textarea></label>
      <div class="field">
        <span class="field-label">Libro</span>
        <div class="seg seg-sm">
          <label class="seg-opt"><input type="radio" name="kind" value="file" ${mode === 'file' ? 'checked' : ''}><span>Subir PDF</span></label>
          <label class="seg-opt"><input type="radio" name="kind" value="url" ${mode === 'url' ? 'checked' : ''}><span>Enlace</span></label>
        </div>
      </div>
      <div class="field book-file" ${mode === 'file' ? '' : 'hidden'}>
        <input type="file" name="file" accept="application/pdf,.pdf">
        <span class="muted small">${b?.fileId ? 'Ya tiene un PDF. Elige otro solo si quieres reemplazarlo.' : `Archivo PDF de hasta ${MAX_PDF_MB} MB.`}</span>
      </div>
      <label class="field book-url" ${mode === 'url' ? '' : 'hidden'}><input class="input" name="url" type="url" value="${b?.url || ''}" placeholder="https://…"><span class="muted small">Por ejemplo, un enlace de Google Drive o de una tienda.</span></label>
      <div class="form-error" role="alert" hidden></div>
      <div class="modal-actions">
        <button type="button" class="btn btn-ghost" data-cancel>Cancelar</button>
        <button type="submit" class="btn btn-primary">${b ? 'Guardar' : 'Agregar libro'}</button>
      </div>
    </form>`.toString().replace(/checked=""/g, 'checked'),
  });
  const form = $('form', m.body);
  const err = $('.form-error', form);
  const showErr = (t) => {
    err.textContent = t;
    err.hidden = false;
  };
  $('[data-cancel]', form).addEventListener('click', () => m.close());
  form.addEventListener('change', (e) => {
    if (e.target.name === 'kind') {
      $('.book-file', form).hidden = form.kind.value !== 'file';
      $('.book-url', form).hidden = form.kind.value !== 'url';
    }
  });
  setTimeout(() => form.title.focus(), 40);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    err.hidden = true;
    const title = form.title.value.trim();
    if (!title) return showErr('Escribe el título del libro.');
    const kind = form.kind.value;
    const file = form.file.files[0];
    const url = form.url.value.trim();
    let fileId = b?.fileId || null;
    let link = null;
    if (kind === 'url') {
      if (url && !/^https:\/\/\S+$/i.test(url)) return showErr('El enlace debe empezar por https://');
      link = url || null;
      fileId = null;
    } else if (file) {
      const btn = $('[type=submit]', form);
      btn.disabled = true;
      btn.textContent = 'Subiendo PDF…';
      try {
        fileId = await app.saveBookFile(file, MAX_PDF_MB);
      } catch (ex) {
        btn.disabled = false;
        btn.textContent = b ? 'Guardar' : 'Agregar libro';
        return showErr(ex.message);
      }
    }
    const oldFile = b?.fileId && b.fileId !== fileId ? b.fileId : null;
    const book = { id: b?.id, title, year: form.year.value, description: form.description.value.trim(), fileId, url: link };
    const current = app.store.fullGraph.person(personId).books;
    const books = b ? current.map((x) => (x.id === b.id ? { ...x, ...book } : x)) : [...current, book];
    app.store.transact(b ? 'Editar libro' : 'Agregar libro', (d) => R.updatePerson(d, personId, { books }));
    if (oldFile) app.adapter.deletePhoto(app.meta.id, oldFile).catch(() => {});
    m.close();
    toast(b ? 'Libro actualizado' : 'Libro agregado', { type: 'success' });
  });
}

/** Biblioteca familiar: todos los libros del árbol. */
export function openLibrary(app) {
  const render = () => {
    const items = [];
    for (const p of app.store.graph.persons) for (const b of p.books || []) items.push({ p, b });
    items.sort((x, y) => (x.b.year || 9999) - (y.b.year || 9999) || x.b.title.localeCompare(y.b.title, 'es'));
    return items.length
      ? html`<p class="muted small">${items.length} ${items.length === 1 ? 'libro escrito' : 'libros escritos'} por la familia.</p>
        <ul class="book-list library">${items.map(({ p, b }) => html`<li class="lib-row"><button type="button" class="lib-author" data-goto-person="${p.id}" title="Ver ficha">${avatarHTML(p, app.photoUrl, 30)}</button>${bookItemHTML(app, b, { owner: p })}</li>`)}</ul>`
      : html`<div class="lib-empty">${icon('book', 30)}<p class="muted">Aún no hay libros registrados.${app.canEdit ? ' Agrégalos desde la ficha de cada persona (pestaña Información).' : ''}</p></div>`;
  };
  const m = openModal({ title: 'Biblioteca familiar', size: 'lg', content: render() });
  m.body.addEventListener('click', (e) => {
    const open = e.target.closest('[data-book-open]');
    if (open) return app.openBookFile(open.dataset.bookOpen);
    const go = e.target.closest('[data-goto-person]');
    if (go) {
      m.close();
      app.select(go.dataset.gotoPerson);
      app.openPerson(go.dataset.gotoPerson);
    }
  });
}
