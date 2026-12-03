/**
 * welcome.js — Pantalla de bienvenida: crear un árbol, importar uno,
 * continuar con un árbol guardado o explorar la demostración.
 */
import { html, el, $ } from '../utils/dom.js';
import { icon } from './icons.js';
import { openModal, confirmDialog } from './components.js';
import { personFieldsHTML, wirePersonFields, readPersonFields } from './personForm.js';

function timeAgo(iso) {
  if (!iso) return '';
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 60) return 'hace un momento';
  if (s < 3600) return `hace ${Math.round(s / 60)} min`;
  if (s < 86400) return `hace ${Math.round(s / 3600)} h`;
  if (s < 86400 * 30) return `hace ${Math.round(s / 86400)} días`;
  return new Date(iso).toLocaleDateString('es');
}

export async function renderWelcome(app, root) {
  const trees = await app.adapter.listTrees();
  root.innerHTML = String(html`
    <div class="welcome">
      <div class="welcome-card">
        <div class="brand">${icon('tree', 28)}<span>Raíces</span></div>
        <h1>Construye la historia de tu familia</h1>
        <p class="lead">Registra a tus familiares, conecta sus relaciones y navega por hasta cinco generaciones (y más) en un lienzo visual.</p>
        <div class="welcome-actions">
          <button type="button" class="action-card primary" data-act="new">
            <span class="ac-icon">${icon('plus', 22)}</span>
            <span class="ac-text"><b>Crear un árbol nuevo</b><span>Empieza por ti o por cualquier familiar</span></span>
          </button>
          <button type="button" class="action-card" data-act="import">
            <span class="ac-icon">${icon('upload', 22)}</span>
            <span class="ac-text"><b>Importar un árbol</b><span>Desde una copia de seguridad (.json)</span></span>
          </button>
          <button type="button" class="action-card" data-act="demo">
            <span class="ac-icon">${icon('sparkles', 22)}</span>
            <span class="ac-text"><b>Ver la demostración</b><span>Una familia de ejemplo con 6 generaciones</span></span>
          </button>
        </div>
        ${trees.length ? html`<div class="saved">
          <h3>Continuar editando</h3>
          <ul class="tree-list">${trees.map((t) => html`<li>
            <button type="button" class="tree-item" data-open="${t.id}">
              <span class="ti-icon">${icon('tree', 18)}</span>
              <span class="ti-text"><b>${t.name}</b><span class="muted small">${t.personCount} integrantes · editado ${timeAgo(t.updatedAt)}</span></span>
              ${icon('chevronRight', 16)}
            </button>
            <button type="button" class="icon-btn sm" data-del="${t.id}" title="Eliminar árbol">${icon('trash', 15)}</button>
          </li>`)}</ul>
        </div>` : ''}
        ${app.adapter.persistent ? html`<p class="foot muted small">${icon('info', 13)} Tus datos se guardan en este navegador. Exporta copias de seguridad para no perderlos.</p>`
          : html`<p class="foot warn small">${icon('info', 13)} Este navegador no permite guardar datos (modo privado). Exporta tu árbol antes de cerrar.</p>`}
      </div>
    </div>`);

  root.addEventListener('click', async (e) => {
    const t = e.target;
    const open = t.closest('[data-open]');
    if (open) return app.openTree(open.dataset.open);
    const del = t.closest('[data-del]');
    if (del) {
      const tree = trees.find((x) => x.id === del.dataset.del);
      if (await confirmDialog({ title: 'Eliminar árbol', message: `Se eliminará "${tree.name}" con sus ${tree.personCount} integrantes y fotografías. Esta acción no se puede deshacer.`, confirmText: 'Eliminar árbol', danger: true })) {
        await app.adapter.deleteTree(tree.id);
        app.showWelcome();
      }
      return;
    }
    const act = t.closest('[data-act]')?.dataset.act;
    if (act === 'new') openNewTreeDialog(app);
    else if (act === 'import') app.importBackup();
    else if (act === 'demo') app.createDemo();
  }, { once: false });
}

/** Asistente de árbol nuevo: nombre del árbol + primera persona. */
export function openNewTreeDialog(app) {
  const form = el(html`<form class="new-tree-form" novalidate>
    <label class="field">
      <span class="field-label">Nombre del árbol</span>
      <input class="input input-lg" name="treeName" placeholder="Ej. Familia García López" required autofocus>
    </label>
    <h3 class="form-section">Primera persona</h3>
    <p class="muted small">Normalmente eres tú. A partir de ella podrás agregar padres, hijos, parejas y hermanos.</p>
    ${personFieldsHTML({}, { compact: true })}
    <div class="form-error" role="alert" hidden></div>
    <div class="modal-actions">
      <button type="button" class="btn btn-ghost" data-act="cancel">Cancelar</button>
      <button type="submit" class="btn btn-primary">${icon('check', 16)} Crear árbol</button>
    </div>
  </form>`);
  const m = openModal({ title: 'Nuevo árbol familiar', content: form, size: 'lg' });
  const photo = wirePersonFields(form);
  form.addEventListener('click', (e) => e.target.closest('[data-act=cancel]') && m.close());
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = $('.form-error', form);
    const name = form.treeName.value.trim();
    const person = readPersonFields(form);
    if (!person.firstName && !person.lastName) {
      err.textContent = 'Escribe al menos el nombre de la primera persona.';
      err.hidden = false;
      return;
    }
    try {
      await app.createTree(name || `Familia ${person.lastName || person.firstName}`, person, photo.file);
      m.close();
    } catch (ex) {
      err.textContent = ex.message;
      err.hidden = false;
    }
  });
}
