/**
 * personForm.js — Campos de la ficha de una persona (crear/editar) y lectura
 * de sus valores. Compartido por el formulario "Agregar familiar" y la edición.
 */
import { html, raw, $ } from '../utils/dom.js';
import { icon } from './icons.js';

export function personFieldsHTML(p = {}, { compact = false } = {}) {
  const g = p.gender || '';
  const genderBtn = (value, label) => html`<label class="seg-opt"><input type="radio" name="gender" value="${value}" ${g === value ? raw('checked') : ''}><span>${label}</span></label>`;
  return html`
    <div class="form-grid">
      <label class="field">
        <span class="field-label">Nombre</span>
        <input class="input" name="firstName" value="${p.firstName || ''}" placeholder="Ej. María" autocomplete="off">
      </label>
      <label class="field">
        <span class="field-label">Primer apellido</span>
        <input class="input" name="lastName" value="${p.lastName || ''}" placeholder="Ej. García" autocomplete="off" list="dl-surnames">
      </label>
      <label class="field">
        <span class="field-label">Segundo apellido</span>
        <input class="input" name="lastName2" value="${p.lastName2 || ''}" placeholder="Ej. López" autocomplete="off" list="dl-surnames">
      </label>
      <label class="field">
        <span class="field-label">Apodo <em>opcional</em></span>
        <input class="input" name="nickname" value="${p.nickname || ''}" placeholder="Ej. Maruja" autocomplete="off">
      </label>
      <div class="field">
        <span class="field-label">Género</span>
        <div class="seg seg-sm">${genderBtn('F', 'Mujer')}${genderBtn('M', 'Hombre')}${genderBtn('X', 'Otro')}${genderBtn('', '—')}</div>
      </div>
      <label class="field">
        <span class="field-label">Año de nacimiento</span>
        <input class="input" name="birthYear" type="number" inputmode="numeric" min="1" max="2999" value="${p.birthYear ?? ''}" placeholder="Ej. 1950">
      </label>
      <label class="field">
        <span class="field-label">Nació en <em>pueblo, ciudad o municipio</em></span>
        <input class="input" name="birthPlace" value="${p.birthPlace || ''}" placeholder="Ej. Medellín" autocomplete="off" list="dl-places">
      </label>
      <label class="field">
        <span class="field-label">País de nacimiento</span>
        <input class="input" name="birthCountry" value="${p.birthCountry || ''}" placeholder="Ej. Colombia" autocomplete="off" list="dl-countries">
      </label>
      <label class="field field-check span-2">
        <input type="checkbox" name="deceased" ${p.deceased ? raw('checked') : ''}>
        <span>Persona fallecida</span>
      </label>
      <label class="field death-field" ${p.deceased ? '' : raw('hidden')}>
        <span class="field-label">Año de fallecimiento</span>
        <input class="input" name="deathYear" type="number" inputmode="numeric" min="1" max="2999" value="${p.deathYear ?? ''}" placeholder="Si se conoce">
      </label>
      <label class="field death-field" ${p.deceased ? '' : raw('hidden')}>
        <span class="field-label">Lugar de fallecimiento</span>
        <input class="input" name="deathPlace" value="${p.deathPlace || ''}" autocomplete="off">
      </label>
      ${compact ? '' : html`<label class="field span-2">
        <span class="field-label">Ocupación <em>opcional</em></span>
        <input class="input" name="occupation" value="${p.occupation || ''}" autocomplete="off">
      </label>`}
      <label class="field span-2">
        <span class="field-label">Descripción breve</span>
        <textarea class="input" name="description" rows="${compact ? 2 : 3}" maxlength="600" placeholder="Algo que la caracterice: oficio, anécdotas, dónde vivió…">${p.description || ''}</textarea>
      </label>
      <div class="field span-2 photo-field">
        <span class="field-label">Fotografía <em>opcional</em></span>
        <div class="photo-row">
          <div class="photo-preview">${icon('camera', 20)}</div>
          <label class="btn btn-ghost btn-sm">${icon('upload', 15)}<span>Elegir imagen</span><input type="file" name="photo" accept="image/*" hidden></label>
          <button type="button" class="btn btn-ghost btn-sm photo-remove" hidden>Quitar</button>
        </div>
      </div>
    </div>`;
}

/** Conecta comportamientos dinámicos (fallecido, vista previa de foto). */
export function wirePersonFields(root, { photoUrl = null } = {}) {
  const deceased = $('[name=deceased]', root);
  const toggle = () => root.querySelectorAll('.death-field').forEach((f) => (f.hidden = !deceased.checked));
  deceased.addEventListener('change', toggle);
  const file = $('[name=photo]', root);
  const preview = $('.photo-preview', root);
  const removeBtn = $('.photo-remove', root);
  const state = { file: null, removed: false };
  const showPreview = (url) => {
    preview.innerHTML = url ? `<img src="${url}" alt="">` : String(icon('camera', 20));
    removeBtn.hidden = !url;
  };
  if (photoUrl) showPreview(photoUrl);
  file.addEventListener('change', () => {
    const f = file.files[0];
    if (!f) return;
    state.file = f;
    state.removed = false;
    showPreview(URL.createObjectURL(f));
  });
  removeBtn.addEventListener('click', () => {
    state.file = null;
    state.removed = true;
    file.value = '';
    showPreview(null);
  });
  return state;
}

export function readPersonFields(root) {
  const v = (n) => root.querySelector(`[name=${n}]`)?.value ?? '';
  const deceased = root.querySelector('[name=deceased]').checked;
  return {
    firstName: v('firstName'),
    lastName: v('lastName'),
    lastName2: v('lastName2'),
    nickname: v('nickname'),
    gender: root.querySelector('[name=gender]:checked')?.value ?? '',
    birthYear: v('birthYear'),
    birthPlace: v('birthPlace'),
    birthCountry: v('birthCountry'),
    deceased,
    deathYear: deceased ? v('deathYear') : '',
    deathPlace: deceased ? v('deathPlace') : '',
    occupation: v('occupation'),
    description: v('description'),
  };
}
