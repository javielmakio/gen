/**
 * backup.js — Exportación e importación de árboles en JSON.
 *
 * Formato:
 * {
 *   "format": "arbol-genealogico", "version": 1, "exportedAt": ISO,
 *   "tree":   { id, name, homePersonId, collapsed: [] },
 *   "persons": [...], "unions": [...], "links": [...],
 *   "photos": { "<photoId>": "data:image/jpeg;base64,..." }   // opcional
 * }
 *
 * La importación valida y normaliza todo: descarta vínculos rotos, uniones
 * inválidas y referencias a fotos inexistentes, para que un archivo editado
 * a mano no corrompa el árbol.
 */
import { SCHEMA_VERSION, normalizePerson, normalizeUnion, normalizeLink } from '../core/model.js';

export const BACKUP_FORMAT = 'arbol-genealogico';

export function serializeTree({ meta, state, photos = null }) {
  const out = {
    format: BACKUP_FORMAT,
    version: SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    tree: {
      id: meta.id,
      name: meta.name,
      homePersonId: meta.homePersonId || null,
      collapsed: meta.collapsed || [],
      createdAt: meta.createdAt,
    },
    persons: [...state.persons.values()],
    unions: [...state.unions.values()],
    links: [...state.links.values()],
  };
  if (photos) out.photos = photos;
  return out;
}

export class BackupError extends Error {}

/** Valida y normaliza un objeto de copia de seguridad. */
export function parseBackup(json) {
  let data = json;
  if (typeof json === 'string') {
    try {
      data = JSON.parse(json);
    } catch {
      throw new BackupError('El archivo no es un JSON válido.');
    }
  }
  if (!data || typeof data !== 'object') throw new BackupError('El archivo está vacío o no es válido.');
  if (data.format && data.format !== BACKUP_FORMAT) throw new BackupError('El archivo no es una copia de un árbol genealógico.');
  if (!Array.isArray(data.persons)) throw new BackupError('El archivo no contiene la lista de personas.');
  if (data.version > SCHEMA_VERSION) throw new BackupError('La copia fue creada con una versión más nueva de la aplicación.');

  const warnings = [];
  const photos = data.photos && typeof data.photos === 'object' ? data.photos : {};
  const persons = [];
  const seen = new Set();
  for (const raw of data.persons) {
    if (!raw || typeof raw.id !== 'string' || seen.has(raw.id)) continue;
    seen.add(raw.id);
    const p = normalizePerson(raw);
    if (p.photoId && data.photos && !photos[p.photoId]) p.photoId = null;
    persons.push(p);
  }
  const unions = [];
  const unionIds = new Set();
  const pairs = new Set();
  for (const raw of data.unions || []) {
    if (!raw || typeof raw.id !== 'string' || unionIds.has(raw.id)) continue;
    const u = normalizeUnion({ ...raw, partners: (raw.partners || []).filter((id) => seen.has(id)) });
    if (u.partners.length === 2) {
      const key = [...u.partners].sort().join('|');
      if (pairs.has(key)) {
        warnings.push('Se omitió una pareja duplicada.');
        continue;
      }
      pairs.add(key);
    }
    unionIds.add(u.id);
    unions.push(u);
  }
  const links = [];
  const linkKeys = new Set();
  for (const raw of data.links || []) {
    if (!raw || typeof raw.id !== 'string') continue;
    if (!unionIds.has(raw.unionId) || !seen.has(raw.childId)) {
      warnings.push('Se omitió un vínculo con referencias inexistentes.');
      continue;
    }
    const key = raw.unionId + '|' + raw.childId;
    if (linkKeys.has(key)) continue;
    linkKeys.add(key);
    links.push(normalizeLink(raw));
  }
  // Una persona no puede ser hija de una unión de la que es partner.
  const unionById = new Map(unions.map((u) => [u.id, u]));
  const cleanLinks = links.filter((l) => !unionById.get(l.unionId).partners.includes(l.childId));

  const tree = data.tree || {};
  return {
    tree: {
      id: typeof tree.id === 'string' ? tree.id : null,
      name: String(tree.name || 'Árbol importado').slice(0, 120),
      homePersonId: seen.has(tree.homePersonId) ? tree.homePersonId : persons[0]?.id || null,
      collapsed: Array.isArray(tree.collapsed) ? tree.collapsed.filter((id) => seen.has(id)) : [],
      createdAt: tree.createdAt,
    },
    persons,
    unions,
    links: cleanLinks,
    photos,
    warnings: [...new Set(warnings)],
  };
}
