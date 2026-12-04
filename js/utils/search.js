/**
 * search.js — Búsqueda de personas por nombre, apodo, lugar o año.
 * Tolerante a tildes y mayúsculas; ordena por relevancia.
 */
import { normalize } from './dom.js';
import { fullName } from '../core/model.js';

export function searchPersons(persons, query, limit = 20) {
  const q = normalize(query);
  if (!q) return [];
  const terms = q.split(/\s+/);
  const results = [];
  for (const p of persons) {
    const name = normalize(fullName(p));
    const nick = normalize(p.nickname);
    const hay = `${name} ${nick} ${normalize(p.birthPlace)} ${normalize(p.birthCountry)} ${normalize(p.livePlace)} ${normalize(p.liveCountry)} ${normalize(p.lastName2)} ${p.birthYear || ''} ${normalize(p.occupation)} ${normalize(p.team)}`;
    if (!terms.every((t) => hay.includes(t))) continue;
    let score = 0;
    if (name === q) score += 100;
    if (name.startsWith(q)) score += 50;
    if (nick && nick.startsWith(q)) score += 40;
    for (const t of terms) {
      if (name.split(' ').some((w) => w.startsWith(t))) score += 10;
    }
    results.push({ p, score });
  }
  results.sort((a, b) => b.score - a.score || fullName(a.p).localeCompare(fullName(b.p)));
  return results.slice(0, limit).map((r) => r.p);
}

/** Posibles duplicados al crear una persona (mismo nombre y apellidos). */
export function findSimilar(persons, { firstName, lastName, birthYear }) {
  const f = normalize(firstName);
  const l = normalize(lastName);
  if (!f || f.length < 2) return [];
  return persons.filter((p) => {
    const pf = normalize(p.firstName);
    const pl = normalize(p.lastName);
    if (pf !== f) return false;
    if (l && pl && !(pl.startsWith(l) || l.startsWith(pl))) return false;
    if (!l && pl) return false;
    if (birthYear && p.birthYear && Math.abs(p.birthYear - birthYear) > 2) return false;
    return true;
  });
}
