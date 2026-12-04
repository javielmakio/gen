/**
 * tags.js — Etiquetas para agrupar y filtrar familiares.
 *
 * Cada persona aporta etiquetas de tres tipos:
 *   surname  → cada uno de sus apellidos (primero y segundo por separado)
 *   place    → pueblo, ciudad o municipio de nacimiento (agrupado con su país)
 *   country  → país de nacimiento
 *
 * Las etiquetas se comparan sin mayúsculas ni tildes ("Pérez" = "perez").
 * Filtro: dentro de un mismo tipo basta con cumplir UNA etiqueta (o);
 * entre tipos distintos hay que cumplir todos (y).
 * Ej.: apellidos {García, López} + país {Colombia} = (García o López) y Colombia.
 */
import { surnames } from './model.js';

export const TAG_KINDS = {
  surname: { label: 'Apellidos', one: 'Apellido' },
  place: { label: 'Lugar de nacimiento', one: 'Lugar' },
  country: { label: 'País de nacimiento', one: 'País' },
};

/** Clave de comparación: minúsculas, sin tildes ni espacios sobrantes. */
export const tagKey = (s) =>
  String(s || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();

/** Etiquetas de una persona: { surname: [{key,label}], place: [...], country: [...] } */
export function personTags(p) {
  const out = { surname: [], place: [], country: [] };
  for (const s of surnames(p)) out.surname.push({ key: tagKey(s), label: s });
  const place = (p.birthPlace || '').trim();
  const country = (p.birthCountry || '').trim();
  if (place) out.place.push({ key: `${tagKey(place)}|${tagKey(country)}`, label: place, sub: country });
  if (country) out.country.push({ key: tagKey(country), label: country });
  return out;
}

/**
 * Índice de todas las etiquetas del árbol, con cuántas personas tiene cada una.
 * @returns {{surname: Array<{key,label,sub,count}>, place: [...], country: [...]}}
 */
export function buildTagIndex(persons) {
  const maps = { surname: new Map(), place: new Map(), country: new Map() };
  for (const p of persons) {
    const t = personTags(p);
    for (const kind of Object.keys(maps)) {
      const seen = new Set();
      for (const { key, label, sub } of t[kind]) {
        if (seen.has(key)) continue; // "García García" cuenta una vez
        seen.add(key);
        const e = maps[kind].get(key) || { key, count: 0, labels: new Map(), sub };
        e.count++;
        e.labels.set(label, (e.labels.get(label) || 0) + 1);
        maps[kind].set(key, e);
      }
    }
  }
  const out = {};
  for (const [kind, m] of Object.entries(maps)) {
    out[kind] = [...m.values()]
      .map((e) => ({ key: e.key, count: e.count, sub: e.sub || '', label: [...e.labels].sort((a, b) => b[1] - a[1])[0][0] }))
      .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, 'es'));
  }
  return out;
}

export const emptyTagSelection = () => ({ surname: new Set(), place: new Set(), country: new Set() });

export const tagSelectionSize = (sel) => sel.surname.size + sel.place.size + sel.country.size;

/** ¿La persona cumple el filtro de etiquetas? */
export function matchesTags(p, sel) {
  const t = personTags(p);
  for (const kind of Object.keys(TAG_KINDS)) {
    if (!sel[kind].size) continue;
    if (!t[kind].some(({ key }) => sel[kind].has(key))) return false;
  }
  return true;
}
