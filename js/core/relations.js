/**
 * relations.js — Operaciones de edición del árbol (lógica de parentescos).
 *
 * Todas reciben un `Draft` (ver store.js) y se ejecutan dentro de
 * `store.transact()`. Garantizan las reglas de integridad:
 *
 *  · Nunca se duplica una persona: conectar a alguien existente reutiliza su id.
 *  · Una persona no puede ser su propio antepasado (sin ciclos).
 *  · Una unión tiene como máximo 2 partners y no se repite la misma pareja.
 *  · Un hijo no se vincula dos veces a la misma familia.
 *  · Las uniones vacías o sin sentido se eliminan automáticamente.
 *
 * El sistema "decide dónde ubicar" a cada persona reutilizando la familia
 * adecuada: p. ej. al agregar la madre de alguien que ya tiene padre, se
 * completa la familia existente en vez de crear otra.
 */
import {
  createPerson, patchPerson, createUnion, patchUnion, createLink, patchLink, validatePerson, fullName,
} from './model.js';

export class RelationError extends Error {
  constructor(message) {
    super(message);
    this.name = 'RelationError';
  }
}

const fail = (msg) => {
  throw new RelationError(msg);
};

function requirePerson(d, id) {
  const p = d.get('persons', id);
  if (!p) fail('La persona no existe.');
  return p;
}

const linksOfUnion = (d, unionId) => d.values('links').filter((l) => l.unionId === unionId);
const linksOfChild = (d, childId) => d.values('links').filter((l) => l.childId === childId);
const unionsOfPerson = (d, pid) => d.values('unions').filter((u) => u.partners.includes(pid));
const unionBetween = (d, a, b) => unionsOfPerson(d, a).find((u) => u.partners.includes(b)) || null;

/* ─────────────────────────── Personas ─────────────────────────── */

export function addPerson(d, data) {
  const p = createPerson(data);
  const errors = validatePerson(p);
  if (errors.length) fail(errors[0]);
  d.put('persons', p);
  return p.id;
}

export function updatePerson(d, id, patch) {
  const p = patchPerson(requirePerson(d, id), patch);
  const errors = validatePerson(p);
  if (errors.length) fail(errors[0]);
  d.put('persons', p);
  return p;
}

export function setArchived(d, id, archived) {
  updatePerson(d, id, { archived });
}

/** Guarda posiciones manuales: Map(id → {x,y}|null). */
export function setPositions(d, positions) {
  for (const [id, pos] of positions) {
    const p = d.get('persons', id);
    if (p) d.put('persons', patchPerson(p, { pos }));
  }
}

export function clearAllPositions(d) {
  for (const p of d.values('persons')) if (p.pos) d.put('persons', patchPerson(p, { pos: null }));
}

/** Elimina definitivamente a una persona y limpia sus vínculos. */
export function deletePerson(d, id) {
  requirePerson(d, id);
  for (const u of unionsOfPerson(d, id)) {
    d.put('unions', patchUnion(u, { partners: u.partners.filter((x) => x !== id) }));
    cleanupUnion(d, u.id);
  }
  for (const l of linksOfChild(d, id)) {
    d.del('links', l.id);
    cleanupUnion(d, l.unionId);
  }
  d.del('persons', id);
}

/* ─────────────────────────── Uniones ─────────────────────────── */

/**
 * Elimina una unión que ya no representa nada:
 *  · sin partners y con menos de 2 hijos (no aporta hermandad)
 *  · con 1 partner y sin hijos
 */
export function cleanupUnion(d, unionId) {
  const u = d.get('unions', unionId);
  if (!u) return;
  const partners = u.partners.filter((id) => d.get('persons', id));
  const links = linksOfUnion(d, unionId).filter((l) => d.get('persons', l.childId));
  const remove = (partners.length === 0 && links.length <= 1) || (partners.length === 1 && links.length === 0);
  if (remove) {
    for (const l of linksOfUnion(d, unionId)) d.del('links', l.id);
    d.del('unions', unionId);
  } else if (partners.length !== u.partners.length) {
    d.put('unions', patchUnion(u, { partners }));
  }
}

export function updateUnion(d, id, patch) {
  const u = d.get('unions', id);
  if (!u) fail('La relación no existe.');
  d.put('unions', patchUnion(u, patch));
}

/** Busca (o crea) la unión de un progenitor "solo" (otro progenitor desconocido). */
function singleUnionOf(d, pid, excludeUnionIds = new Set()) {
  const found = unionsOfPerson(d, pid).find((u) => u.partners.length === 1 && !excludeUnionIds.has(u.id));
  if (found) return found;
  const u = createUnion({ partners: [pid], status: 'unknown' });
  d.put('unions', u);
  return u;
}

function assertNotCycle(d, parentId, childId) {
  if (parentId === childId) fail('Una persona no puede ser su propio padre o hijo.');
  const g = d.graph();
  if (g.descendants(childId).has(parentId)) {
    fail(`${fullName(d.get('persons', parentId))} ya es descendiente de ${fullName(d.get('persons', childId))}: se crearía un ciclo.`);
  }
}

/**
 * Vincula un hijo a una unión. Si el hijo ya pertenece a una familia cuyos
 * progenitores son un subconjunto de los de la nueva unión (p. ej. tenía solo
 * a la madre y ahora se indica la pareja madre+padre), se MUEVE el vínculo en
 * lugar de crear una segunda familia.
 */
export function attachChild(d, unionId, childId, kind) {
  const u = d.get('unions', unionId);
  if (!u) fail('La familia no existe.');
  requirePerson(d, childId);
  for (const pid of u.partners) assertNotCycle(d, pid, childId);
  const existing = linksOfChild(d, childId);
  if (existing.some((l) => l.unionId === unionId)) fail('Ya es hijo/a de esta familia.');

  for (const l of existing) {
    const eu = d.get('unions', l.unionId);
    if (!eu) continue;
    const subset = eu.partners.every((p) => u.partners.includes(p));
    if (subset && eu.partners.length < u.partners.length) {
      d.put('links', patchLink(l, { unionId, kind: kind || l.kind }));
      cleanupUnion(d, eu.id);
      return l.id;
    }
  }
  // Mismos padres que una familia existente → ya es hijo de esa pareja.
  for (const l of existing) {
    const eu = d.get('unions', l.unionId);
    if (eu && eu.partners.length && eu.partners.length === u.partners.length && eu.partners.every((p) => u.partners.includes(p))) {
      fail('Ya es hijo/a de esa pareja.');
    }
  }
  const link = createLink({ unionId, childId, kind: kind || 'biological' });
  d.put('links', link);
  return link.id;
}

/* ───────────────────── Operaciones de alto nivel ───────────────────── */

/**
 * Agrega `parentId` como progenitor de `childId`.
 * Reglas de ubicación automática:
 *  1. Si el hijo tiene una familia con un hueco libre, se completa esa familia
 *     (o, si ese otro progenitor ya es pareja de `parentId`, se usa esa pareja).
 *  2. Si no tiene familia, se reutiliza la familia "monoparental" del progenitor
 *     o se crea una nueva.
 *  3. Si ya tiene dos progenitores, se crea una familia adicional (p. ej. adoptiva).
 */
export function connectParent(d, childId, parentId, { kind = 'biological' } = {}) {
  requirePerson(d, childId);
  requirePerson(d, parentId);
  assertNotCycle(d, parentId, childId);
  const links = linksOfChild(d, childId);
  for (const l of links) {
    const u = d.get('unions', l.unionId);
    if (u?.partners.includes(parentId)) fail('Esa persona ya figura como progenitor.');
  }

  for (const l of links) {
    const u = d.get('unions', l.unionId);
    if (!u || u.partners.length >= 2) continue;
    if (u.partners.length === 1) {
      const other = u.partners[0];
      const shared = unionBetween(d, other, parentId);
      if (shared) {
        if (linksOfUnion(d, shared.id).some((x) => x.childId === childId)) fail('Ya es hijo/a de esa pareja.');
        d.put('links', patchLink(l, { unionId: shared.id, kind: kind || l.kind }));
        cleanupUnion(d, u.id);
        return shared.id;
      }
    }
    // Completa la familia (incluida una familia "padres desconocidos" de hermanos).
    d.put('unions', patchUnion(u, {
      partners: [...u.partners, parentId],
      status: u.partners.length === 1 && u.status === 'unknown' ? 'married' : u.status,
    }));
    if (kind && kind !== l.kind && links.length === 1) d.put('links', patchLink(l, { kind }));
    return u.id;
  }

  const u = links.length ? createUnion({ partners: [parentId], status: 'unknown' }) : singleUnionOf(d, parentId);
  if (!d.get('unions', u.id)) d.put('unions', u);
  const link = createLink({ unionId: u.id, childId, kind });
  d.put('links', link);
  return u.id;
}

/**
 * Crea la relación de pareja entre `aId` y `bId`.
 * `shareUnionIds`: familias monoparentales de A (o B) cuyos hijos pasan a ser
 * también hijos del otro (se completa esa familia en vez de crear una nueva).
 */
export function connectPartner(d, aId, bId, { status = 'married', startYear = null, endYear = null, shareUnionIds = [] } = {}) {
  requirePerson(d, aId);
  requirePerson(d, bId);
  if (aId === bId) fail('Una persona no puede ser su propia pareja.');
  if (unionBetween(d, aId, bId)) fail('Ya están registrados como pareja.');
  const g = d.graph();
  if (g.isAncestor(aId, bId) || g.isAncestor(bId, aId)) fail('No se puede emparejar a una persona con su antepasado o descendiente.');

  let target = null;
  for (const uid of shareUnionIds) {
    const u = d.get('unions', uid);
    if (!u || u.partners.length !== 1 || !(u.partners[0] === aId || u.partners[0] === bId)) continue;
    const other = u.partners[0] === aId ? bId : aId;
    for (const l of linksOfUnion(d, uid)) assertNotCycle(d, other, l.childId);
    if (!target) {
      target = patchUnion(u, { partners: [u.partners[0], other], status, startYear, endYear });
      d.put('unions', target);
    } else {
      for (const l of linksOfUnion(d, uid)) d.put('links', patchLink(l, { unionId: target.id }));
      cleanupUnion(d, uid);
    }
  }
  if (target) return target.id;
  const u = createUnion({ partners: [aId, bId], status, startYear, endYear });
  d.put('unions', u);
  return u.id;
}

/**
 * Agrega `childId` como hijo de `parentId`.
 * `otherParentId`: pareja con la que lo tuvo (null = otro progenitor desconocido).
 */
export function connectChild(d, parentId, childId, { otherParentId = null, kind = 'biological' } = {}) {
  requirePerson(d, parentId);
  requirePerson(d, childId);
  assertNotCycle(d, parentId, childId);
  let union;
  if (otherParentId) {
    assertNotCycle(d, otherParentId, childId);
    union = unionBetween(d, parentId, otherParentId);
    if (!union) {
      union = createUnion({ partners: [parentId, otherParentId], status: 'married' });
      d.put('unions', union);
    }
  } else {
    union = singleUnionOf(d, parentId);
  }
  attachChild(d, union.id, childId, kind);
  return union.id;
}

/**
 * Agrega `siblingId` como hermano de `personId`.
 *  · mode 'full': misma familia (si no hay padres conocidos se crea una familia
 *    "padres desconocidos" que agrupa a ambos).
 *  · mode 'half': medio hermano por parte de `viaParentId`.
 */
export function connectSibling(d, personId, siblingId, { mode = 'full', viaParentId = null, kind = 'biological' } = {}) {
  requirePerson(d, personId);
  requirePerson(d, siblingId);
  if (personId === siblingId) fail('Una persona no puede ser su propio hermano.');
  const g = d.graph();
  if (mode === 'half') {
    if (!viaParentId) fail('Indica el progenitor en común.');
    const myUnion = g.parentUnions(personId).find(({ union }) => union.partners.includes(viaParentId));
    if (!myUnion) fail('Ese progenitor no es padre/madre de la persona.');
    const u = singleUnionOf(d, viaParentId, new Set([myUnion.union.id]));
    attachChild(d, u.id, siblingId, kind);
    return u.id;
  }
  let union = g.primaryParentUnion(personId);
  if (!union) {
    union = createUnion({ partners: [], status: 'unknown' });
    d.put('unions', union);
    d.put('links', createLink({ unionId: union.id, childId: personId, kind: 'biological' }));
  }
  attachChild(d, union.id, siblingId, kind);
  return union.id;
}

/** Quita a `parentId` como progenitor de `childId` (conserva al otro progenitor). */
export function removeParent(d, childId, parentId) {
  const link = linksOfChild(d, childId).find((l) => d.get('unions', l.unionId)?.partners.includes(parentId));
  if (!link) fail('No existe esa relación.');
  const u = d.get('unions', link.unionId);
  const others = u.partners.filter((p) => p !== parentId);
  d.del('links', link.id);
  if (others.length) {
    const su = singleUnionOf(d, others[0], new Set([u.id]));
    d.put('links', createLink({ unionId: su.id, childId, kind: link.kind }));
  }
  cleanupUnion(d, u.id);
}

/** Separa a dos personas como pareja. Si tenían hijos, cada hijo conserva a ambos progenitores por separado. */
export function removePartnership(d, aId, bId) {
  const u = unionBetween(d, aId, bId);
  if (!u) fail('No existe esa relación de pareja.');
  const links = linksOfUnion(d, u.id);
  if (links.length) fail('La pareja tiene hijos en común. Cambia el estado a "Separados" o "Divorciados" en lugar de eliminarla.');
  d.del('unions', u.id);
}

/** Quita a una persona de una familia de hermanos sin padres conocidos. */
export function removeSiblingLink(d, personId, siblingId) {
  const g = d.graph();
  const sib = g.siblings(personId).find((s) => s.id === siblingId);
  if (!sib) fail('No existe esa relación.');
  if (sib.type !== 'full') fail('Esta relación se deriva de los padres: edita la relación con el progenitor común.');
  const pu = g.parentUnions(siblingId).find(({ union }) => g.parentUnions(personId).some((x) => x.union.id === union.id));
  if (!pu || pu.union.partners.length) fail('Esta relación se deriva de los padres: edita la relación con los progenitores.');
  d.del('links', pu.link.id);
  cleanupUnion(d, pu.union.id);
}

/** Cambia el tipo de filiación (biológico, adoptivo…) de un hijo con una familia. */
export function setLinkKind(d, linkId, kind) {
  const l = d.get('links', linkId);
  if (!l) fail('No existe esa relación.');
  d.put('links', patchLink(l, { kind }));
}
