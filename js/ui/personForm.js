/**
 * personForm.js — Campos de la ficha de una persona (crear/editar) y lectura
 * de sus valores. Compartido por el formulario "Agregar familiar" y la edición.
 */
import { html, raw, $ } from '../utils/dom.js';
import { icon } from './icons.js';
import { MONTHS } from '../core/model.js';
import { cropImage } from './cropper.js';
import { toast } from './components.js';

/** Día + mes + año en una sola fila (día y mes opcionales). */
function dateFieldHTML(prefix, label, p, cls = '') {
  const day = p[`${prefix}Day`];
  const month = p[`${prefix}Month`];
  const year = p[`${prefix}Year`];
  return html`<div class="field ${cls}" ${cls && !p.deceased ? raw('hidden') : ''}>
    <span class="field-label">${label}</span>
    <div class="date-row">
      <select class="input" name="${prefix}Day" aria-label="Día"><option value="">Día</option>${Array.from({ length: 31 }, (_, i) => html`<option value="${i + 1}" ${day === i + 1 ? raw('selected') : ''}>${i + 1}</option>`)}</select>
      <select class="input" name="${prefix}Month" aria-label="Mes"><option value="">Mes</option>${MONTHS.map((m, i) => html`<option value="${i + 1}" ${month === i + 1 ? raw('selected') : ''}>${m}</option>`)}</select>
      <input class="input" name="${prefix}Year" type="number" inputmode="numeric" min="1" max="2999" value="${year ?? ''}" placeholder="${prefix === 'death' ? 'Año' : 'Año, ej. 1950'}" aria-label="Año">
    </div>
  </div>`;
}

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
      ${dateFieldHTML('birth', 'Fecha de nacimiento', p)}
      <label class="field">
        <span class="field-label">Nació en <em>pueblo, ciudad o municipio</em></span>
        <input class="input" name="birthPlace" value="${p.birthPlace || ''}" placeholder="Ej. Medellín" autocomplete="off" list="dl-places">
      </label>
      <label class="field">
        <span class="field-label">País de nacimiento</span>
        <input class="input" name="birthCountry" value="${p.birthCountry || ''}" placeholder="Ej. Colombia" autocomplete="off" list="dl-countries">
      </label>
      <label class="field live-field" ${p.deceased ? raw('hidden') : ''}>
        <span class="field-label">Vive en <em>pueblo, ciudad o municipio</em></span>
        <input class="input" name="livePlace" value="${p.livePlace || ''}" placeholder="Dónde vive actualmente" autocomplete="off" list="dl-places">
      </label>
      <label class="field live-field" ${p.deceased ? raw('hidden') : ''}>
        <span class="field-label">País donde vive</span>
        <input class="input" name="liveCountry" value="${p.liveCountry || ''}" placeholder="Ej. Estados Unidos" autocomplete="off" list="dl-countries">
      </label>
      <label class="field">
        <span class="field-label">⚽ Equipo de fútbol <em>opcional</em></span>
        <input class="input" name="team" value="${p.team || ''}" placeholder="Escribe o elige de la lista" autocomplete="off" list="dl-teams" maxlength="60">
      </label>
      <label class="field live-field" ${p.deceased ? raw('hidden') : ''}>
        <span class="field-label">Número de contacto <em>opcional</em></span>
        <input class="input" name="phone" type="tel" inputmode="tel" value="${p.phone || ''}" placeholder="Ej. +57 300 123 4567" autocomplete="off" maxlength="25">
        <span class="field-hint">Con el indicativo del país (+57…) para que funcione WhatsApp. Lo verá cualquiera que abra la página.</span>
      </label>
      <label class="field field-check span-2">
        <input type="checkbox" name="deceased" ${p.deceased ? raw('checked') : ''}>
        <span>Persona fallecida</span>
      </label>
      ${dateFieldHTML('death', 'Fecha de fallecimiento', p, 'death-field')}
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
  const toggle = () => {
    root.querySelectorAll('.death-field').forEach((f) => (f.hidden = !deceased.checked));
    root.querySelectorAll('.live-field').forEach((f) => (f.hidden = deceased.checked));
  };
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
  file.addEventListener('change', async () => {
    const f = file.files[0];
    file.value = ''; // permite volver a elegir la misma imagen
    if (!f) return;
    let cropped;
    try {
      cropped = await cropImage(f);
    } catch (err) {
      toast(err.message, { type: 'error' });
      return;
    }
    if (!cropped) return; // cancelado: se mantiene la foto anterior
    state.file = cropped;
    state.removed = false;
    showPreview(URL.createObjectURL(cropped));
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
    birthMonth: v('birthMonth'),
    birthDay: v('birthDay'),
    birthPlace: v('birthPlace'),
    birthCountry: v('birthCountry'),
    livePlace: deceased ? '' : v('livePlace'),
    team: v('team'),
    phone: deceased ? '' : v('phone'),
    liveCountry: deceased ? '' : v('liveCountry'),
    deceased,
    deathYear: deceased ? v('deathYear') : '',
    deathMonth: deceased ? v('deathMonth') : '',
    deathDay: deceased ? v('deathDay') : '',
    deathPlace: deceased ? v('deathPlace') : '',
    occupation: v('occupation'),
    description: v('description'),
  };
}
