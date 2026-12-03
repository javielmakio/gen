/**
 * graph.js — Vista de consulta (solo lectura) sobre el estado del árbol.
 *
 * Construye índices una sola vez por versión del estado para que las
 * consultas (padres, hijos, hermanos, antepasados…) sean O(grado) y el
 * rendimiento se mantenga con cientos o miles de integrantes.
 *
 * Por defecto ignora a las personas archivadas: siguen en los datos (para
 * poder restaurarlas con sus vínculos), pero no aparecen en el árbol.
 */

const push = (map, key, val) => {
  const arr = map.get(key);
  if (arr) arr.push(val);
  else map.set(key, [val]);
};

const byBirth = (a, b) =>
  (a.birthYear ?? 9999) - (b.birthYear ?? 9999) || String(a.createdAt).localeCompare(String(b.createdAt));

export class FamilyGraph {
  constructor(state, { includeArchived = false } = {}) {
    this.state = state;
    this.includeArchived = includeArchived;
    this._unionsByPartner = new Map();
    this._linksByUnion = new Map();
    this._linksByChild = new Map();
    this._persons = null;

    for (const u of state.unions.values()) {
      for (const pid of u.partners) if (this.has(pid)) push(this._unionsByPartner, pid, u);
    }
    for (const l of state.links.values()) {
      if (!state.unions.has(l.unionId) || !this.has(l.childId)) continue;
      push(this._linksByUnion, l.unionId, l);
      push(this._linksByChild, l.childId, l);
    }
    // Orden estable: uniones por año de inicio / creación; hijos por nacimiento.
    for (const arr of this._unionsByPartner.values()) {
      arr.sort((a, b) => (a.startYear ?? 9999) - (b.startYear ?? 9999) || String(a.createdAt).localeCompare(String(b.createdAt)));
    }
    for (const arr of this._linksByUnion.values()) {
      arr.sort((a, b) => byBirth(state.persons.get(a.childId), state.persons.get(b.childId)));
    }
  }

  has(id) {
    const p = id && this.state.persons.get(id);
    return !!p && (this.includeArchived || !p.archived);
  }

  person(id) {
    return this.has(id) ? this.state.persons.get(id) : null;
  }

  /** Personas visibles. */
  get persons() {
    if (!this._persons) this._persons = [...this.state.persons.values()].filter((p) => this.has(p.id));
    return this._persons;
  }

  union(id) {
    return this.state.unions.get(id) || null;
  }

  /** Partners visibles de una unión. */
  unionPartners(u) {
    return u.partners.filter((id) => this.has(id));
  }

  /** Hijos de una unión: [{ id, kind, link }] ordenados por nacimiento. */
  unionChildren(unionId) {
    return (this._linksByUnion.get(unionId) || []).map((l) => ({ id: l.childId, kind: l.kind, link: l }));
  }

  /** Uniones en las que la persona es pareja/progenitor. */
  unionsOf(pid) {
    return this._unionsByPartner.get(pid) || [];
  }

  /** Uniones (familias) de las que la persona es hija: [{ union, link }]. */
  parentUnions(pid) {
    return (this._linksByChild.get(pid) || []).map((link) => ({ union: this.state.unions.get(link.unionId), link }));
  }

  /** Familia "principal" (la que se usa para ubicar a la persona en el árbol). */
  primaryParentUnion(pid) {
    const list = this.parentUnions(pid);
    if (!list.length) return null;
    const score = ({ union, link }) => (link.kind === 'biological' ? 10 : 0) + this.unionPartners(union).length;
    return list.reduce((best, cur) => (score(cur) > score(best) ? cur : best)).union;
  }

  parents(pid) {
    const out = [];
    const seen = new Set();
    for (const { union, link } of this.parentUnions(pid)) {
      for (const id of this.unionPartners(union)) {
        if (seen.has(id)) continue;
        seen.add(id);
        out.push({ id, kind: link.kind, unionId: union.id });
      }
    }
    return out;
  }

  partners(pid) {
    const out = [];
    for (const u of this.unionsOf(pid)) {
      for (const id of this.unionPartners(u)) if (id !== pid) out.push({ id, union: u });
    }
    return out;
  }

  unionBetween(a, b) {
    return this.unionsOf(a).find((u) => u.partners.includes(b)) || null;
  }

  children(pid) {
    const out = [];
    const seen = new Set();
    for (const u of this.unionsOf(pid)) {
      for (const c of this.unionChildren(u.id)) {
        if (seen.has(c.id)) continue;
        seen.add(c.id);
        out.push({ id: c.id, kind: c.kind, union: u, otherParents: this.unionPartners(u).filter((x) => x !== pid) });
      }
    }
    return out;
  }

  /**
   * Hermanos con su tipo:
   *  - 'full'  : misma familia (o familias con exactamente los mismos padres)
   *  - 'half'  : comparten solo uno de los progenitores (medio hermanos)
   *  - 'step'  : hijo de la pareja de uno de mis padres sin progenitor común (hermanastro)
   */
  siblings(pid) {
    const res = new Map();
    const myUnions = this.parentUnions(pid).map((x) => x.union);
    const myUnionIds = new Set(myUnions.map((u) => u.id));
    const myParents = new Set(this.parents(pid).map((x) => x.id));
    const key = (u) => this.unionPartners(u).slice().sort().join('|');
    const myKeys = new Set(myUnions.filter((u) => this.unionPartners(u).length).map(key));

    for (const u of myUnions) {
      for (const c of this.unionChildren(u.id)) if (c.id !== pid) res.set(c.id, 'full');
    }
    for (const parent of myParents) {
      for (const u of this.unionsOf(parent)) {
        if (myUnionIds.has(u.id)) continue;
        const type = myKeys.has(key(u)) ? 'full' : 'half';
        for (const c of this.unionChildren(u.id)) {
          if (c.id === pid || res.get(c.id) === 'full') continue;
          res.set(c.id, type);
        }
      }
    }
    for (const parent of myParents) {
      for (const { id: sp } of this.partners(parent)) {
        if (myParents.has(sp)) continue;
        for (const c of this.children(sp)) {
          if (c.id === pid || res.has(c.id)) continue;
          res.set(c.id, 'step');
        }
      }
    }
    return [...res].map(([id, type]) => ({ id, type }));
  }

  /** Antepasados: Map(id → distancia en generaciones). */
  ancestors(pid, maxDepth = Infinity) {
    const out = new Map();
    let frontier = [pid];
    for (let depth = 1; frontier.length && depth <= maxDepth; depth++) {
      const next = [];
      for (const id of frontier) {
        for (const { id: par } of this.parents(id)) {
          if (out.has(par) || par === pid) continue;
          out.set(par, depth);
          next.push(par);
        }
      }
      frontier = next;
    }
    return out;
  }

  /** Descendientes: Map(id → distancia en generaciones). */
  descendants(pid, maxDepth = Infinity) {
    const out = new Map();
    let frontier = [pid];
    for (let depth = 1; frontier.length && depth <= maxDepth; depth++) {
      const next = [];
      for (const id of frontier) {
        for (const { id: ch } of this.children(id)) {
          if (out.has(ch) || ch === pid) continue;
          out.set(ch, depth);
          next.push(ch);
        }
      }
      frontier = next;
    }
    return out;
  }

  isAncestor(a, b) {
    return this.ancestors(b).has(a);
  }

  /** Línea familiar directa: la persona, sus antepasados y descendientes. */
  lineage(pid) {
    return new Set([pid, ...this.ancestors(pid).keys(), ...this.descendants(pid).keys()]);
  }

  /** Agrupa los familiares más relevantes de una persona. */
  relativeGroups(pid) {
    const parents = this.parents(pid);
    const parentIds = new Set(parents.map((p) => p.id));
    const siblings = this.siblings(pid);
    const grandparents = [...this.ancestors(pid, 2)].filter(([, d]) => d === 2).map(([id]) => ({ id }));
    const children = this.children(pid);
    const grandchildren = [...this.descendants(pid, 2)].filter(([, d]) => d === 2).map(([id]) => ({ id }));

    // Tíos: hermanos (completos o medios) de mis padres.
    const uncles = new Map();
    for (const p of parentIds) {
      for (const s of this.siblings(p)) if (s.type !== 'step' && !parentIds.has(s.id)) uncles.set(s.id, { id: s.id });
    }
    // Primos: hijos de mis tíos.
    const cousins = new Map();
    for (const u of uncles.keys()) {
      for (const c of this.children(u)) if (c.id !== pid) cousins.set(c.id, { id: c.id });
    }
    // Sobrinos: hijos de mis hermanos.
    const nephews = new Map();
    for (const s of siblings) {
      if (s.type === 'step') continue;
      for (const c of this.children(s.id)) nephews.set(c.id, { id: c.id });
    }
    return {
      parents,
      partners: this.partners(pid),
      children,
      siblings,
      grandparents,
      grandchildren,
      uncles: [...uncles.values()],
      nephews: [...nephews.values()],
      cousins: [...cousins.values()],
    };
  }
}
