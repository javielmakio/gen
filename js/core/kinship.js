/**
 * kinship.js — Cálculo del nombre del parentesco (en español) entre dos personas.
 *
 * Consanguinidad: se busca el antepasado común más cercano (LCA). Con
 *   da = generaciones desde A hasta el antepasado común
 *   db = generaciones desde el antepasado común hasta B
 * se obtiene el nombre (padre, abuelo, tío, primo segundo, sobrino nieto…).
 *
 * Afinidad: parejas, padrastros, suegros, cuñados, yernos, hermanastros y
 * parientes "políticos" se derivan combinando parejas con consanguinidad.
 */

const G = (gender, m, f, x) => (gender === 'M' ? m : gender === 'F' ? f : x ?? `${m}/${f}`);
/** Sustantivo regular -o/-a: oa('abuel', g) → abuelo | abuela | abuelo/a */
const oa = (stem, g) => G(g, `${stem}o`, `${stem}a`, `${stem}o/a`);
const ORD_M = ['', 'primero', 'segundo', 'tercero', 'cuarto', 'quinto', 'sexto', 'séptimo'];
const ORD_F = ['', 'primera', 'segunda', 'tercera', 'cuarta', 'quinta', 'sexta', 'séptima'];
const ord = (n, g) => G(g, ORD_M[n] || `${n}º`, ORD_F[n] || `${n}ª`, ORD_M[n] ? `${ORD_M[n]}/a` : `${n}º`);

function ancestorName(depth, g) {
  if (depth === 1) return G(g, 'padre', 'madre', 'padre/madre');
  const stems = { 2: 'abuel', 3: 'bisabuel', 4: 'tatarabuel', 5: 'trastatarabuel' };
  if (stems[depth]) return oa(stems[depth], g);
  return `${G(g, 'antepasado', 'antepasada', 'antepasado/a')} (${depth} generaciones)`;
}

function descendantName(depth, g) {
  const stems = { 1: 'hij', 2: 'niet', 3: 'bisniet', 4: 'tataraniet', 5: 'trastataraniet' };
  if (stems[depth]) return oa(stems[depth], g);
  return `${G(g, 'descendiente', 'descendiente')} (${depth} generaciones)`;
}

/** Nombre de B respecto de A según (da, db). `half` = medio hermano. */
export function bloodName(da, db, g, half = false) {
  if (da === 0 && db === 0) return 'misma persona';
  if (da === 0) return descendantName(db, g);
  if (db === 0) return ancestorName(da, g);
  if (da === 1 && db === 1) return half ? `${G(g, 'medio', 'media', 'medio/a')} ${oa('herman', g)}` : oa('herman', g);
  if (da === 1) {
    const suffix = { 2: '', 3: ` ${oa('niet', g)}`, 4: ` ${oa('bisniet', g)}` };
    return db in suffix ? `${oa('sobrin', g)}${suffix[db]}` : `${oa('sobrin', g)} (${db - 1} gen.)`;
  }
  if (db === 1) {
    const suffix = { 2: '', 3: ` ${oa('abuel', g)}`, 4: ` ${oa('bisabuel', g)}` };
    return da in suffix ? `${G(g, 'tío', 'tía', 'tío/a')}${suffix[da]}` : `${G(g, 'tío', 'tía', 'tío/a')} (${da - 1} gen.)`;
  }
  if (da === db) return da === 2 ? `${oa('prim', g)} ${G(g, 'hermano', 'hermana', 'hermano/a')}` : `${oa('prim', g)} ${ord(da - 1, g)}`;
  if (db === da + 1) return `${oa('sobrin', g)} ${ord(da, g)}`;
  if (da === db + 1) return `${G(g, 'tío', 'tía', 'tío/a')} ${ord(db, g)}`;
  const n = Math.min(da, db) - 1;
  return `pariente lejano (${oa('prim', g)} ${ord(n, g)}, ${Math.abs(da - db)} gen. de diferencia)`;
}

/** Busca el antepasado común más cercano: { da, db, lca } o null. */
export function bloodRelation(graph, a, b) {
  if (a === b) return { da: 0, db: 0, lca: a };
  const ancA = graph.ancestors(a);
  ancA.set(a, 0);
  const ancB = graph.ancestors(b);
  ancB.set(b, 0);
  let best = null;
  for (const [id, da] of ancA) {
    const db = ancB.get(id);
    if (db === undefined) continue;
    if (!best || da + db < best.da + best.db || (da + db === best.da + best.db && Math.max(da, db) < Math.max(best.da, best.db))) {
      best = { da, db, lca: id };
    }
  }
  return best;
}

function partnerLabel(union, g) {
  const s = union.status;
  if (s === 'married' || s === 'widowed') return oa('espos', g);
  if (s === 'divorced') return `ex ${oa('espos', g)}`;
  if (s === 'separated') return 'ex pareja';
  if (s === 'engaged') return G(g, 'prometido', 'prometida', 'prometido/a');
  return 'pareja';
}

/** Afinidad: B es pareja de un consanguíneo R de A. (da, db) = relación de R con A. */
function affinityViaPartnerOfRelative(da, db, g) {
  const key = `${da},${db}`;
  const map = {
    '1,0': G(g, 'padrastro', 'madrastra', 'padrastro/madrastra'),
    '0,1': G(g, 'yerno', 'nuera', 'yerno/nuera'),
    '1,1': oa('cuñad', g),
    '2,0': `${oa('abuel', g)} ${oa('polític', g)}`,
    '0,2': `${oa('niet', g)} ${oa('polític', g)}`,
    '2,1': `${G(g, 'tío', 'tía', 'tío/a')} ${oa('polític', g)}`,
    '1,2': `${oa('sobrin', g)} ${oa('polític', g)}`,
    '2,2': `${oa('prim', g)} ${oa('polític', g)}`,
  };
  return map[key] || null;
}

/** Afinidad: B es consanguíneo de la pareja S de A. (da, db) = relación de B con S. */
function affinityViaRelativeOfPartner(da, db, g) {
  const key = `${da},${db}`;
  const map = {
    '1,0': oa('suegr', g),
    '0,1': oa('hijastr', g),
    '1,1': oa('cuñad', g),
    '2,0': `${oa('abuel', g)} ${oa('polític', g)}`,
    '0,2': `${oa('niet', g)} ${oa('polític', g)}`,
    '2,1': `${G(g, 'tío', 'tía', 'tío/a')} ${oa('polític', g)}`,
    '1,2': `${oa('sobrin', g)} ${oa('polític', g)}`,
    '2,2': `${oa('prim', g)} ${oa('polític', g)}`,
  };
  return map[key] || null;
}

/**
 * Describe qué es `toId` para `fromId`. Ej.: relationship(g, yo, juan) → "tío abuelo".
 * Devuelve { label, type: 'self'|'blood'|'partner'|'step'|'affinity'|'none', da, db }.
 */
export function relationship(graph, fromId, toId) {
  const to = graph.person(toId);
  if (!to || !graph.person(fromId)) return { label: '', type: 'none' };
  const g = to.gender;
  if (fromId === toId) return { label: 'persona principal', type: 'self' };

  const blood = bloodRelation(graph, fromId, toId);
  if (blood) {
    let half = false;
    if (blood.da === 1 && blood.db === 1) half = graph.siblings(fromId).find((s) => s.id === toId)?.type === 'half';
    // Hijo/padre adoptivo: se indica en la etiqueta.
    let label = bloodName(blood.da, blood.db, g, half);
    if (blood.da + blood.db === 1) {
      const childId = blood.da === 0 ? toId : fromId;
      const parentId = blood.da === 0 ? fromId : toId;
      const p = graph.parents(childId).find((x) => x.id === parentId);
      if (p && p.kind === 'adopted') label += ` ${oa('adoptiv', g)}`;
      if (p && p.kind === 'foster') label += ' de acogida';
    }
    return { label, type: 'blood', ...blood };
  }

  const direct = graph.unionBetween(fromId, toId);
  if (direct) return { label: partnerLabel(direct, g), type: 'partner' };

  // Hermanastro: hijo de la pareja de uno de mis padres.
  const sib = graph.siblings(fromId).find((s) => s.id === toId);
  if (sib?.type === 'step') return { label: oa('hermanastr', g), type: 'step' };

  // B es pareja de un consanguíneo de A.
  for (const { id: r } of graph.partners(toId)) {
    const br = bloodRelation(graph, fromId, r);
    if (br) {
      const label = affinityViaPartnerOfRelative(br.da, br.db, g);
      if (label) return { label, type: 'affinity' };
    }
  }
  // B es consanguíneo de una pareja de A.
  for (const { id: s } of graph.partners(fromId)) {
    const br = bloodRelation(graph, s, toId);
    if (br) {
      const label = affinityViaRelativeOfPartner(br.da, br.db, g);
      if (label) return { label, type: 'affinity' };
    }
  }
  // Familia política más lejana: cualquier conexión a través de parejas.
  for (const { id: r } of graph.partners(toId)) if (bloodRelation(graph, fromId, r)) return { label: 'familiar político', type: 'affinity' };
  for (const { id: s } of graph.partners(fromId)) if (bloodRelation(graph, s, toId)) return { label: 'familiar político', type: 'affinity' };
  return { label: 'sin parentesco directo registrado', type: 'none' };
}

/** Etiqueta de una generación relativa a la persona principal (offset 0). */
export function generationLabel(offset) {
  const labels = {
    '-5': 'Trastatarabuelos',
    '-4': 'Tatarabuelos',
    '-3': 'Bisabuelos',
    '-2': 'Abuelos',
    '-1': 'Padres y tíos',
    0: 'Hermanos y primos',
    1: 'Hijos y sobrinos',
    2: 'Nietos',
    3: 'Bisnietos',
    4: 'Tataranietos',
  };
  if (labels[offset]) return labels[offset];
  return offset < 0 ? `Antepasados (${-offset} gen.)` : `Descendientes (${offset} gen.)`;
}
