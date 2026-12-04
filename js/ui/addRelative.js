/**
 * addRelative.js — Formulario "Agregar familiar".
 *
 * Permite crear una persona nueva (o elegir una existente, para no duplicar)
 * y definir su relación con alguien del árbol: padre/madre, pareja, hijo/a o
 * hermano/a. También permite crear personas sin conexión inicial.
 * Antes de guardar explica dónde se ubicará la persona en el árbol.
 */
import { html, raw, el, $ } from '../utils/dom.js';
import { icon } from './icons.js';
import { openModal, createPersonPicker, avatarHTML, toast } from './components.js';
import { personFieldsHTML, wirePersonFields, readPersonFields } from './personForm.js';
import { fullName, lifespan, UNION_STATUS, CHILD_KINDS } from '../core/model.js';
import * as R from '../core/relations.js';
import { findSimilar } from '../utils/search.js';

const RELATIONS = [
  { value: 'parent', label: 'Padre o madre de…' },
  { value: 'partner', label: 'Pareja de…' },
  { value: 'child', label: 'Hijo o hija de…' },
  { value: 'sibling', label: 'Hermano o hermana de…' },
  { value: 'none', label: 'Sin conexión por ahora' },
];

const options = (obj, selected) => Object.entries(obj).map(([v, l]) => html`<option value="${v}" ${v === selected ? raw('selected') : ''}>${typeof l === 'string' ? l : l.label}</option>`);

/**
 * @param app  instancia de App
 * @param {{ relation?: string, targetId?: string, gender?: string }} preset
 */
export function openAddRelative(app, preset = {}) {
  const graph = app.store.graph;
  const hasPeople = graph.persons.length > 0;
  let relation = preset.relation || (hasPeople ? (app.ui.selected ? 'child' : 'none') : 'none');
  let targetId = preset.targetId || app.ui.selected || null;
  if (!hasPeople) relation = 'none';
  let source = 'new';

  const titles = { parent: preset.gender === 'M' ? 'Agregar padre' : preset.gender === 'F' ? 'Agregar madre' : 'Agregar padre o madre', partner: 'Agregar pareja', child: 'Agregar hijo o hija', sibling: 'Agregar hermano o hermana', none: 'Agregar familiar' };

  const form = el(html`<form class="add-form" novalidate>
    <section class="add-relation" ${hasPeople ? '' : raw('hidden')}>
      <div class="form-row">
        <label class="field">
          <span class="field-label">Relación</span>
          <select class="input" name="relation">${RELATIONS.map((r) => html`<option value="${r.value}" ${r.value === relation ? raw('selected') : ''}>${r.label}</option>`)}</select>
        </label>
        <div class="field target-field">
          <span class="field-label">Persona del árbol</span>
          <div class="target-slot"></div>
        </div>
      </div>
      <div class="relation-options"></div>
      <div class="placement-hint" hidden></div>
    </section>

    <div class="seg source-seg" ${hasPeople ? '' : raw('hidden')}>
      <label class="seg-opt"><input type="radio" name="source" value="new" checked><span>${icon('plus', 14)} Persona nueva</span></label>
      <label class="seg-opt"><input type="radio" name="source" value="existing"><span>${icon('link', 14)} Ya está en el árbol</span></label>
    </div>

    <section class="source-new">
      ${personFieldsHTML({ gender: preset.gender || '' })}
      <div class="dup-warning" hidden></div>
    </section>
    <section class="source-existing" hidden>
      <p class="muted small">Conecta a alguien que ya existe en el árbol, sin duplicarlo (por ejemplo, cuando dos ramas de la familia se unen).</p>
      <div class="existing-slot"></div>
    </section>

    <div class="form-error" role="alert" hidden></div>
    <div class="modal-actions">
      <button type="button" class="btn btn-ghost" data-act="cancel">Cancelar</button>
      <button type="submit" class="btn btn-primary">${icon('check', 16)}<span>Agregar al árbol</span></button>
    </div>
  </form>`);

  const m = openModal({ title: titles[relation] || 'Agregar familiar', content: form, size: 'lg', className: 'add-modal' });
  const photoState = wirePersonFields(form);
  const relSelect = $('[name=relation]', form);
  const optsBox = $('.relation-options', form);
  const hint = $('.placement-hint', form);
  const errorBox = $('.form-error', form);
  const dupBox = $('.dup-warning', form);

  const targetPicker = createPersonPicker({
    getPersons: () => app.store.graph.persons,
    photoUrl: app.photoUrl,
    initial: targetId,
    onChange: (id) => {
      targetId = id;
      renderOptions();
    },
  });
  $('.target-slot', form).appendChild(targetPicker.el);

  const existingPicker = createPersonPicker({
    getPersons: () => app.store.graph.persons,
    photoUrl: app.photoUrl,
    exclude: (p) => p.id === targetId,
    placeholder: 'Buscar por nombre…',
    onChange: () => renderHint(),
  });
  $('.existing-slot', form).appendChild(existingPicker.el);

  /** Opciones específicas de cada tipo de relación. */
  function renderOptions() {
    const g = app.store.graph;
    const t = targetId && g.person(targetId);
    $('.target-field', form).hidden = relation === 'none';
    if (relation === 'none') {
      source = 'new';
      form.querySelector('[name=source][value=new]').checked = true;
      syncSource();
    }
    $('.source-seg', form).hidden = !hasPeople || relation === 'none';
    let s = '';
    if (t && relation === 'parent') {
      s = html`<div class="form-row"><label class="field"><span class="field-label">Tipo de filiación</span><select class="input" name="kind">${options(CHILD_KINDS, 'biological')}</select></label></div>`;
    } else if (t && relation === 'partner') {
      const singles = g.unionsOf(targetId).filter((u) => g.unionPartners(u).length === 1 && g.unionChildren(u.id).length);
      s = html`<div class="form-row">
        <label class="field"><span class="field-label">Tipo de relación</span><select class="input" name="status">${options(UNION_STATUS, 'married')}</select></label>
        <label class="field"><span class="field-label">Desde (año)</span><input class="input" type="number" name="startYear" placeholder="Opcional"></label>
      </div>
      ${singles.map((u) => {
        const kids = g.unionChildren(u.id).map((c) => fullName(g.person(c.id)));
        return html`<label class="field-check boxed"><input type="checkbox" name="share" value="${u.id}"><span>Los hijos de ${t.firstName || fullName(t)} (<b>${kids.join(', ')}</b>) también son hijos de esta persona</span></label>`;
      })}`;
    } else if (t && relation === 'child') {
      const partners = g.partners(targetId);
      const last = partners[partners.length - 1];
      s = html`<div class="form-row">
        <label class="field"><span class="field-label">Otro progenitor</span><select class="input" name="otherParent">
          ${partners.map(({ id, union }) => html`<option value="${id}" ${last && id === last.id ? raw('selected') : ''}>Con ${fullName(g.person(id))}${UNION_STATUS[union.status]?.ended ? ` (${UNION_STATUS[union.status].label.toLowerCase()})` : ''}</option>`)}
          <option value="">Desconocido / sin pareja registrada</option>
        </select></label>
        <label class="field"><span class="field-label">Tipo de filiación</span><select class="input" name="kind">${options(CHILD_KINDS, 'biological')}</select></label>
      </div>`;
    } else if (t && relation === 'sibling') {
      const parents = g.parents(targetId);
      s = html`<div class="form-row"><label class="field"><span class="field-label">Tipo de hermandad</span><select class="input" name="sibMode">
        <option value="full">Mismos padres${parents.length ? ` (${parents.map((p) => g.person(p.id).firstName || fullName(g.person(p.id))).join(' y ')})` : ''}</option>
        ${parents.map((p) => html`<option value="half:${p.id}">Medio hermano/a por parte de ${fullName(g.person(p.id))}</option>`)}
      </select></label>
      <label class="field"><span class="field-label">Tipo de filiación</span><select class="input" name="kind">${options(CHILD_KINDS, 'biological')}</select></label></div>
      <p class="muted small">Los hermanastros (hijos de la nueva pareja de un progenitor) se detectan solos al registrar esa pareja y sus hijos.</p>`;
    }
    optsBox.innerHTML = String(s);
    optsBox.querySelectorAll('select,input').forEach((x) => x.addEventListener('change', renderHint));
    renderHint();
  }

  /** Explica en lenguaje natural dónde quedará la persona. */
  function renderHint() {
    const g = app.store.graph;
    const t = targetId && g.person(targetId);
    if (!t || relation === 'none') {
      hint.hidden = relation !== 'none' || !hasPeople;
      hint.innerHTML = relation === 'none' ? String(html`${icon('info', 15)}<span>La persona quedará suelta a la derecha del árbol. Podrás conectarla más tarde desde su ficha.</span>`) : '';
      return;
    }
    const tn = fullName(t);
    let msg = '';
    if (relation === 'parent') {
      const pus = g.parentUnions(targetId);
      const open = pus.find(({ union }) => g.unionPartners(union).length < 2);
      if (open) {
        const other = g.unionPartners(open.union)[0];
        const sibs = g.unionChildren(open.union.id).filter((c) => c.id !== targetId).map((c) => g.person(c.id).firstName);
        msg = other ? `Completará la familia de ${tn} junto a ${fullName(g.person(other))}.` : `Se convertirá en progenitor de ${tn}.`;
        if (sibs.length) msg += ` También figurará como progenitor de ${sibs.join(', ')} (sus hermanos registrados).`;
      } else if (pus.length) {
        msg = `${tn} ya tiene dos progenitores: se creará una segunda familia (útil para padres adoptivos o de acogida).`;
      } else msg = `Se ubicará una generación por encima de ${tn}.`;
    } else if (relation === 'partner') {
      msg = `Se ubicará junto a ${tn}, en su misma generación.`;
      if (g.partners(targetId).length) msg += ` ${tn} ya tiene ${g.partners(targetId).length} pareja(s) registrada(s): se mostrará como otra relación.`;
    } else if (relation === 'child') {
      const op = optsBox.querySelector('[name=otherParent]')?.value;
      msg = op ? `Se ubicará bajo la pareja ${t.firstName} y ${fullName(g.person(op))}.` : `Se ubicará bajo ${tn}, con el otro progenitor sin especificar.`;
    } else if (relation === 'sibling') {
      const mode = optsBox.querySelector('[name=sibMode]')?.value || 'full';
      if (mode === 'full') msg = g.parents(targetId).length ? `Compartirá padres con ${tn}.` : `Se agrupará con ${tn} como hermanos con padres aún desconocidos (podrás agregarlos después).`;
      else msg = `Compartirá solo a ${fullName(g.person(mode.split(':')[1]))} como progenitor.`;
    }
    hint.hidden = false;
    hint.innerHTML = String(html`${icon('info', 15)}<span>${msg}</span>`);
  }

  function syncSource() {
    source = form.querySelector('[name=source]:checked').value;
    $('.source-new', form).hidden = source !== 'new';
    $('.source-existing', form).hidden = source !== 'existing';
    if (source === 'existing') setTimeout(() => existingPicker.focus(), 30);
  }

  /** Aviso de posibles duplicados mientras se escribe el nombre. */
  function checkDuplicates() {
    const data = readPersonFields(form);
    const similar = findSimilar(app.store.graph.persons, { ...data, birthYear: parseInt(data.birthYear, 10) || null });
    if (!similar.length || !hasPeople) {
      dupBox.hidden = true;
      return;
    }
    dupBox.hidden = false;
    dupBox.innerHTML = String(html`<div class="dup-title">${icon('info', 15)} ¿Es la misma persona? Ya existe en el árbol:</div>
      ${similar.slice(0, 3).map((p) => html`<div class="dup-item">${avatarHTML(p, app.photoUrl, 26)}<span><b>${fullName(p)}</b> <span class="muted">${lifespan(p)}</span></span>
        ${relation !== 'none' && p.id !== targetId ? html`<button type="button" class="btn btn-sm btn-ghost" data-use="${p.id}">Usar esta persona</button>` : ''}</div>`)}`);
  }
  dupBox.addEventListener('click', (e) => {
    const id = e.target.closest('[data-use]')?.dataset.use;
    if (!id) return;
    form.querySelector('[name=source][value=existing]').checked = true;
    syncSource();
    existingPicker.setValue(id);
  });
  ['firstName', 'lastName', 'birthYear'].forEach((n) => form.querySelector(`[name=${n}]`).addEventListener('input', checkDuplicates));

  relSelect.addEventListener('change', () => {
    relation = relSelect.value;
    m.modal.querySelector('.modal-header h2').textContent = titles[relation];
    renderOptions();
  });
  form.querySelectorAll('[name=source]').forEach((r) => r.addEventListener('change', syncSource));
  form.addEventListener('click', (e) => {
    if (e.target.closest('[data-act=cancel]')) m.close();
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    errorBox.hidden = true;
    const showError = (msg) => {
      errorBox.textContent = msg;
      errorBox.hidden = false;
      errorBox.scrollIntoView({ block: 'nearest' });
    };
    if (relation !== 'none' && !targetId) return showError('Elige a la persona del árbol con la que se relaciona.');
    if (source === 'existing' && !existingPicker.value) return showError('Elige a la persona existente que quieres conectar.');
    const data = readPersonFields(form);
    if (source === 'new' && !data.firstName && !data.lastName && !data.nickname) {
      // Se permiten personas "desconocidas", pero pedimos confirmación implícita con el género o algún dato.
      if (!data.birthYear && !data.description && !data.birthPlace && !data.birthCountry && !data.gender) return showError('Escribe al menos el nombre o algún dato para identificar a la persona.');
    }
    const submitBtn = form.querySelector('[type=submit]');
    submitBtn.disabled = true;
    try {
      if (source === 'new' && photoState.file) data.photoId = await app.savePhoto(photoState.file);
      const opt = (n) => optsBox.querySelector(`[name=${n}]`);
      const newId = app.store.transact(titles[relation], (d) => {
        const id = source === 'existing' ? existingPicker.value : R.addPerson(d, data);
        if (relation === 'parent') R.connectParent(d, targetId, id, { kind: opt('kind')?.value });
        else if (relation === 'partner') {
          R.connectPartner(d, targetId, id, {
            status: opt('status')?.value,
            startYear: opt('startYear')?.value,
            shareUnionIds: [...optsBox.querySelectorAll('[name=share]:checked')].map((x) => x.value),
          });
        } else if (relation === 'child') R.connectChild(d, targetId, id, { otherParentId: opt('otherParent')?.value || null, kind: opt('kind')?.value });
        else if (relation === 'sibling') {
          const mode = opt('sibMode')?.value || 'full';
          R.connectSibling(d, targetId, id, mode === 'full' ? { mode: 'full', kind: opt('kind')?.value } : { mode: 'half', viaParentId: mode.split(':')[1], kind: opt('kind')?.value });
        }
        return id;
      });
      m.close();
      const p = app.store.graph.person(newId);
      toast(source === 'existing' ? `Conectado: ${fullName(p)}` : `Agregado: ${fullName(p)}`, { type: 'success', action: { label: 'Deshacer', fn: () => app.undo() } });
      app.select(newId, { center: true });
    } catch (err) {
      if (err instanceof R.RelationError) showError(err.message);
      else {
        console.error(err);
        showError('No se pudo guardar: ' + err.message);
      }
    } finally {
      submitBtn.disabled = false;
    }
  });

  renderOptions();
  syncSource();
  setTimeout(() => { if (!form.contains(document.activeElement)) form.querySelector('[name=firstName]').focus(); }, 60);
  return m;
}
