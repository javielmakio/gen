/**
 * layout.js — Motor de distribución automática del árbol.
 *
 * Algoritmo por capas (inspirado en Sugiyama), adaptado a genealogía:
 *
 *  1. Generación (nivel) de cada persona por BFS desde la persona principal:
 *     pareja = mismo nivel, padres = nivel −1, hijos = nivel +1.
 *  2. "Bloques": personas unidas como pareja en el mismo nivel se colocan
 *     siempre contiguas (A–B–C si B tuvo dos parejas).
 *  3. Orden inicial por recorrido en profundidad de familias (los hijos quedan
 *     juntos) y barridos de baricentro descendentes/ascendentes para reducir
 *     cruces entre conexiones.
 *  4. Coordenada X por regresión isotónica (Pool Adjacent Violators): cada
 *     persona tiene una X deseada (bajo sus padres o sobre sus hijos) y se
 *     resuelve el óptimo que respeta el orden y las separaciones mínimas.
 *     Nunca se solapan tarjetas.
 *  5. Componentes desconectados (familiares sin conexión) se colocan a la derecha.
 *  6. Las posiciones manuales (tarjetas arrastradas) prevalecen.
 *
 * Complejidad ~O(n · iteraciones): cientos de personas en pocos milisegundos.
 */

export const LAYOUT = {
  CARD_W: 184,
  CARD_H: 204,
  PARTNER_GAP: 44,
  SIBLING_GAP: 26,
  GROUP_GAP: 70,
  ROW_GAP: 120,
  COMPONENT_GAP: 220,
};
LAYOUT.ROW_H = LAYOUT.CARD_H + LAYOUT.ROW_GAP;

const push = (map, k, v) => {
  const a = map.get(k);
  if (a) a.push(v);
  else map.set(k, [v]);
};

/* ─────────────────────── Ramas contraídas ─────────────────────── */

/**
 * Personas ocultas por ramas contraídas. Se ocultan los descendientes de la
 * persona contraída y las parejas de esos descendientes que no tengan otra
 * conexión visible.
 */
export function computeHidden(graph, collapsed) {
  const hidden = new Set();
  const hiddenBy = new Map();
  for (const cid of collapsed) {
    if (!graph.has(cid) || hidden.has(cid)) continue;
    const before = hidden.size;
    const desc = graph.descendants(cid);
    for (const id of desc.keys()) hidden.add(id);
    // Parejas de descendientes ocultos sin padres visibles → también ocultas.
    let changed = true;
    while (changed) {
      changed = false;
      for (const id of [...hidden]) {
        for (const { id: q } of graph.partners(id)) {
          if (hidden.has(q) || q === cid) continue;
          const visibleParents = graph.parents(q).some((p) => !hidden.has(p.id));
          const visiblePartner = graph.partners(q).some((x) => !hidden.has(x.id));
          if (!visibleParents && !visiblePartner) {
            hidden.add(q);
            changed = true;
          }
        }
      }
    }
    hidden.delete(cid);
    hiddenBy.set(cid, hidden.size - before);
  }
  return { hidden, hiddenBy };
}

/* ─────────────────────── Niveles (generaciones) ─────────────────────── */

/** BFS de niveles dentro del conjunto visible; devuelve Map(id → nivel). */
function bfsLevels(graph, seed, visible, level) {
  level.set(seed, 0);
  const queue = [seed];
  const comp = [seed];
  const add = (id, L) => {
    if (!visible.has(id) || level.has(id)) return;
    level.set(id, L);
    queue.push(id);
    comp.push(id);
  };
  for (let i = 0; i < queue.length; i++) {
    const p = queue[i];
    const L = level.get(p);
    for (const u of graph.unionsOf(p)) {
      for (const q of graph.unionPartners(u)) add(q, L);
      for (const c of graph.unionChildren(u.id)) add(c.id, L + 1);
    }
    for (const { union } of graph.parentUnions(p)) {
      for (const q of graph.unionPartners(union)) add(q, L - 1);
      for (const c of graph.unionChildren(union.id)) add(c.id, L);
    }
  }
  return comp;
}

/* ─────────────── Regresión isotónica con separaciones mínimas ─────────────── */

/**
 * Minimiza Σ wᵢ(xᵢ − tᵢ)² con xᵢ₊₁ − xᵢ ≥ sepᵢ. Con yᵢ = xᵢ − offᵢ el problema
 * pasa a ser una regresión isotónica (y no decreciente), resuelta con PAV.
 */
export function placeOrdered(targets, weights, seps) {
  const n = targets.length;
  const off = new Array(n);
  off[0] = 0;
  for (let i = 1; i < n; i++) off[i] = off[i - 1] + seps[i - 1];
  const blocks = [];
  for (let i = 0; i < n; i++) {
    let b = { w: weights[i], wy: weights[i] * (targets[i] - off[i]), s: i, e: i };
    while (blocks.length) {
      const last = blocks[blocks.length - 1];
      if (last.wy / last.w < b.wy / b.w) break;
      blocks.pop();
      b = { w: last.w + b.w, wy: last.wy + b.wy, s: last.s, e: b.e };
    }
    blocks.push(b);
  }
  const x = new Array(n);
  for (const b of blocks) {
    const y = b.wy / b.w;
    for (let i = b.s; i <= b.e; i++) x[i] = y + off[i];
  }
  return x;
}

/* ─────────────────────── Distribución de un componente ─────────────────────── */

function layoutComponent(graph, comp, level) {
  const { CARD_W: W, PARTNER_GAP, SIBLING_GAP, GROUP_GAP } = LAYOUT;
  const inComp = new Set(comp);
  const lv = (id) => level.get(id);
  const birth = (id) => graph.person(id)?.birthYear ?? 9999;

  const layers = new Map();
  for (const id of comp) push(layers, lv(id), id);
  for (const arr of layers.values()) arr.sort((a, b) => birth(a) - birth(b));
  const levels = [...layers.keys()].sort((a, b) => a - b);

  // Relaciones restringidas al componente y a niveles consistentes.
  const samePartners = new Map();
  const parentUnionOf = new Map(); // id → unión principal con progenitores en nivel −1 (o sin progenitores)
  const childUnions = new Map(); // id → [ [hijos en nivel +1] por unión ]
  for (const id of comp) {
    samePartners.set(id, graph.partners(id).filter((x) => inComp.has(x.id) && lv(x.id) === lv(id)).map((x) => x.id));
    const pu = graph.primaryParentUnion(id);
    if (pu) {
      const ps = graph.unionPartners(pu).filter((p) => inComp.has(p));
      if (ps.length === 0 || ps.every((p) => lv(p) === lv(id) - 1)) parentUnionOf.set(id, pu);
    }
  }
  for (const id of comp) {
    const groups = [];
    for (const u of graph.unionsOf(id)) {
      const kids = graph.unionChildren(u.id).map((c) => c.id).filter((c) => inComp.has(c) && lv(c) === lv(id) + 1 && parentUnionOf.get(c) === u);
      if (kids.length) groups.push({ union: u, kids });
    }
    childUnions.set(id, groups);
  }

  // Bloques de parejas, linealizados.
  const blockOf = new Map();
  for (const L of levels) {
    for (const id of layers.get(L)) {
      if (blockOf.has(id)) continue;
      const members = [id];
      const seen = new Set([id]);
      for (let i = 0; i < members.length; i++) {
        for (const q of samePartners.get(members[i])) if (!seen.has(q)) { seen.add(q); members.push(q); }
      }
      const block = { members: linearize(members, samePartners), level: L };
      for (const m of members) blockOf.set(m, block);
    }
  }

  // Orden inicial: recorrido en profundidad por familias.
  const order = new Map(levels.map((L) => [L, []]));
  const visited = new Set();
  const visit = (block) => {
    if (visited.has(block)) return;
    visited.add(block);
    order.get(block.level).push(block);
    for (const m of block.members) {
      for (const g of childUnions.get(m)) for (const k of g.kids) visit(blockOf.get(k));
    }
  };
  for (const L of levels) for (const id of layers.get(L)) visit(blockOf.get(id));

  // Separación mínima entre dos personas consecutivas de una capa.
  const sep = (a, b) => {
    if (samePartners.get(a).includes(b)) return W + PARTNER_GAP;
    const ua = parentUnionOf.get(a);
    if (ua && ua === parentUnionOf.get(b)) return W + SIBLING_GAP;
    return W + GROUP_GAP;
  };

  const x = new Map();
  const flat = (L) => order.get(L).flatMap((b) => b.members);
  for (const L of levels) {
    const ids = flat(L);
    let cur = 0;
    ids.forEach((id, i) => {
      if (i) cur += sep(ids[i - 1], id);
      x.set(id, cur);
    });
    ids.forEach((id) => x.set(id, x.get(id) - cur / 2));
  }

  const mean = (arr) => arr.reduce((s, v) => s + v, 0) / arr.length;

  /** X deseada de cada persona de la capa L según la dirección del barrido. */
  const targetsFor = (L, dir) => {
    const ids = flat(L);
    const t = new Map();
    const w = new Map();
    for (const id of ids) {
      if (dir === 'down') {
        const pu = parentUnionOf.get(id);
        if (!pu) continue;
        const ps = graph.unionPartners(pu).filter((p) => inComp.has(p));
        if (ps.length) {
          t.set(id, mean(ps.map((p) => x.get(p))));
          w.set(id, 1);
        } else {
          const sibs = graph.unionChildren(pu.id).map((c) => c.id).filter((c) => x.has(c) && lv(c) === L);
          t.set(id, mean(sibs.map((c) => x.get(c))));
          w.set(id, 0.6);
        }
      } else {
        const groups = childUnions.get(id);
        if (!groups.length) continue;
        let sum = 0;
        let cnt = 0;
        for (const { union, kids } of groups) {
          const xs = kids.map((k) => x.get(k));
          const center = (Math.min(...xs) + Math.max(...xs)) / 2;
          const ps = graph.unionPartners(union).filter((p) => x.has(p) && lv(p) === L);
          const anchor = mean(ps.map((p) => x.get(p)));
          sum += (x.get(id) + center - anchor) * kids.length;
          cnt += kids.length;
        }
        t.set(id, sum / cnt);
        w.set(id, 1);
      }
    }
    // Las parejas sin objetivo propio siguen a su pareja dentro del bloque.
    for (let pass = 0; pass < 2; pass++) {
      const seq = pass === 0 ? ids : [...ids].reverse();
      for (let i = 1; i < seq.length; i++) {
        const a = seq[i - 1];
        const b = seq[i];
        if (t.has(b) || !t.has(a) || blockOf.get(a) !== blockOf.get(b)) continue;
        const d = sep(a, b) * (pass === 0 ? 1 : -1);
        t.set(b, t.get(a) + d);
        w.set(b, w.get(a) * 0.8);
      }
    }
    for (const id of ids) {
      if (!t.has(id)) {
        t.set(id, x.get(id));
        w.set(id, 0.05);
      }
    }
    return { t, w };
  };

  const reorder = (L, t) => {
    const blocks = order.get(L);
    const info = blocks.map((b, idx) => {
      // Orientación del bloque (p. ej. cada cónyuge del lado de su familia).
      if (b.members.length > 1) {
        const first = t.get(b.members[0]);
        const last = t.get(b.members[b.members.length - 1]);
        if (first > last + 1) b.members.reverse();
      }
      const key = mean(b.members.map((m) => t.get(m)));
      return { b, key, idx, birth: Math.min(...b.members.map(birth)) };
    });
    info.sort((a, b) => (Math.abs(a.key - b.key) > 0.5 ? a.key - b.key : a.birth - b.birth || a.idx - b.idx));
    order.set(L, info.map((i) => i.b));
  };

  /**
   * Coloca una capa resolviendo PAV sobre BLOQUES rígidos: las parejas se
   * mantienen siempre contiguas (la línea de pareja nunca se estira).
   */
  const place = (L, t, w) => {
    const blocks = order.get(L);
    const offs = blocks.map((b) => {
      const o = [0];
      for (let i = 1; i < b.members.length; i++) o.push(o[i - 1] + sep(b.members[i - 1], b.members[i]));
      return o;
    });
    const targets = [];
    const weights = [];
    const seps = [];
    blocks.forEach((b, bi) => {
      let sw = 0;
      let swt = 0;
      b.members.forEach((m, i) => {
        sw += w.get(m);
        swt += w.get(m) * (t.get(m) - offs[bi][i]);
      });
      targets.push(swt / sw);
      weights.push(sw);
      if (bi > 0) {
        const prev = blocks[bi - 1];
        seps.push(offs[bi - 1][prev.members.length - 1] + sep(prev.members[prev.members.length - 1], b.members[0]));
      }
    });
    const xs = placeOrdered(targets, weights, seps);
    blocks.forEach((b, bi) => b.members.forEach((m, i) => x.set(m, xs[bi] + offs[bi][i])));
  };

  const sweep = (dir, withReorder) => {
    const seq = dir === 'down' ? levels.slice(1) : levels.slice(0, -1).reverse();
    for (const L of seq) {
      let { t, w } = targetsFor(L, dir);
      if (withReorder) {
        reorder(L, t);
        ({ t, w } = targetsFor(L, dir));
      }
      place(L, t, w);
    }
  };

  /* ── Cruces entre capas (para conservar el mejor orden encontrado) ── */
  const crossBetween = (L) => {
    if (!order.has(L) || !order.has(L + 1)) return 0;
    const idx = new Map();
    flat(L).forEach((id, i) => idx.set(id, i));
    const edges = [];
    flat(L + 1).forEach((c, ci) => {
      const pu = parentUnionOf.get(c);
      if (!pu) return;
      const ps = graph.unionPartners(pu).filter((p) => idx.has(p));
      if (ps.length) edges.push([mean(ps.map((p) => idx.get(p))), ci]);
    });
    let n = 0;
    for (let i = 0; i < edges.length; i++) {
      for (let j = i + 1; j < edges.length; j++) {
        const [a1, c1] = edges[i];
        const [a2, c2] = edges[j];
        if ((a1 - a2) * (c1 - c2) < 0) n++;
      }
    }
    return n;
  };
  const totalCrossings = () => levels.reduce((s, L) => s + crossBetween(L), 0);
  const snapshot = () => new Map(levels.map((L) => [L, order.get(L).map((b) => [b, b.members.slice()])]));
  const restore = (snap) => {
    for (const [L, arr] of snap) {
      order.set(L, arr.map(([b, members]) => {
        b.members = members.slice();
        return b;
      }));
    }
  };

  // Fase 1: barridos con reordenación; se conserva el orden con menos cruces.
  let best = snapshot();
  let bestCross = totalCrossings();
  for (let r = 0; r < 10 && bestCross > 0; r++) {
    sweep('down', true);
    sweep('up', true);
    const c = totalCrossings();
    if (c < bestCross) {
      bestCross = c;
      best = snapshot();
    }
  }
  restore(best);

  // Fase 2: transposición de bloques vecinos si reduce cruces.
  for (let pass = 0; pass < 4 && bestCross > 0; pass++) {
    let improved = false;
    for (const L of levels) {
      const blocks = order.get(L);
      for (let i = 0; i + 1 < blocks.length; i++) {
        const before = crossBetween(L - 1) + crossBetween(L);
        [blocks[i], blocks[i + 1]] = [blocks[i + 1], blocks[i]];
        const after = crossBetween(L - 1) + crossBetween(L);
        if (after < before) improved = true;
        else [blocks[i], blocks[i + 1]] = [blocks[i + 1], blocks[i]];
      }
      // Probar invertir bloques de pareja (cada cónyuge hacia su familia).
      for (const b of blocks) {
        if (b.members.length < 2) continue;
        const before = crossBetween(L - 1) + crossBetween(L);
        b.members.reverse();
        const after = crossBetween(L - 1) + crossBetween(L);
        if (after < before) improved = true;
        else b.members.reverse();
      }
    }
    bestCross = totalCrossings();
    if (!improved) break;
  }

  // Fase 3: coordenadas finales con el orden fijo.
  for (const L of levels) {
    const ids = flat(L);
    let cur = 0;
    ids.forEach((id, i) => {
      if (i) cur += sep(ids[i - 1], id);
      x.set(id, cur);
    });
    ids.forEach((id) => x.set(id, x.get(id) - cur / 2));
  }
  for (let r = 0; r < 8; r++) {
    sweep('down', false);
    sweep('up', false);
  }
  sweep('down', false);

  return x;
}

/** Ordena los miembros de un bloque de parejas en una línea. */
function linearize(members, partnersOf) {
  if (members.length <= 2) return members;
  const deg = (id) => partnersOf.get(id).length;
  const center = members.reduce((a, b) => (deg(b) > deg(a) ? b : a));
  const line = [center];
  const placed = new Set([center]);
  for (let i = 0; i < line.length; i++) {
    const cur = line[i];
    for (const q of partnersOf.get(cur)) {
      if (placed.has(q)) continue;
      placed.add(q);
      const idx = line.indexOf(cur);
      if (idx === 0 && line.length > 1) line.unshift(q);
      else if (idx === line.length - 1) line.push(q);
      else if (idx < line.length / 2) line.unshift(q);
      else line.push(q);
    }
  }
  return line;
}

/* ─────────────────────────── API principal ─────────────────────────── */

/**
 * Calcula la distribución completa.
 * @returns {{ nodes: Map<string,{id,x,y,level,manual}>, minLevel, maxLevel, homeId, hiddenBy, bounds }}
 */
export function computeLayout(graph, { homeId = null, collapsed = new Set() } = {}) {
  const { CARD_W: W, CARD_H: H, ROW_H, COMPONENT_GAP } = LAYOUT;
  const { hidden, hiddenBy } = computeHidden(graph, collapsed);
  const visible = new Set(graph.persons.map((p) => p.id).filter((id) => !hidden.has(id)));
  const nodes = new Map();
  if (!visible.size) return { nodes, minLevel: 0, maxLevel: 0, homeId: null, hiddenBy, bounds: { minX: 0, minY: 0, maxX: W, maxY: H } };

  const home = homeId && visible.has(homeId) ? homeId : visible.values().next().value;
  const level = new Map();
  const comps = [bfsLevels(graph, home, visible, level)];
  for (const p of graph.persons) {
    if (visible.has(p.id) && !level.has(p.id)) comps.push(bfsLevels(graph, p.id, visible, level));
  }
  const [main, ...rest] = comps;
  rest.sort((a, b) => b.length - a.length);

  let minLevel = Infinity;
  let maxLevel = -Infinity;
  for (const L of level.values()) {
    minLevel = Math.min(minLevel, L);
    maxLevel = Math.max(maxLevel, L);
  }

  let offset = 0;
  for (const comp of [main, ...rest]) {
    const xs = layoutComponent(graph, comp, level);
    let lo = Infinity;
    let hi = -Infinity;
    for (const id of comp) {
      lo = Math.min(lo, xs.get(id));
      hi = Math.max(hi, xs.get(id));
    }
    const shift = comp === main ? -lo : offset - lo;
    for (const id of comp) {
      nodes.set(id, {
        id,
        x: Math.round(xs.get(id) + shift - W / 2),
        y: (level.get(id) - minLevel) * ROW_H,
        level: level.get(id),
        component: comp === main ? 0 : 1,
        manual: false,
      });
    }
    offset = hi + shift + W + COMPONENT_GAP;
  }

  // Posiciones manuales.
  for (const n of nodes.values()) {
    const pos = graph.person(n.id).pos;
    if (pos) {
      // La x se respeta; la y queda siempre en la fila de su generación, así
      // las tarjetas arrastradas siguen alineadas aunque cambie su tamaño.
      n.x = pos.x;
      n.manual = true;
    }
  }

  return { nodes, minLevel, maxLevel, homeId: home, hiddenBy, hidden, bounds: boundsOf(nodes.values()) };
}

export function boundsOf(nodeList) {
  const { CARD_W: W, CARD_H: H } = LAYOUT;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const n of nodeList) {
    minX = Math.min(minX, n.x);
    minY = Math.min(minY, n.y);
    maxX = Math.max(maxX, n.x + W);
    maxY = Math.max(maxY, n.y + H);
  }
  if (minX === Infinity) return { minX: 0, minY: 0, maxX: W, maxY: H };
  return { minX, minY, maxX, maxY };
}

/** Fila Y (en el lienzo) de un nivel. */
export function levelY(layout, L) {
  return (L - layout.minLevel) * LAYOUT.ROW_H;
}
