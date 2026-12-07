import test from 'node:test';
import assert from 'node:assert/strict';
import { emptyState, fullName } from '../../js/core/model.js';
import { FamilyStore, Draft } from '../../js/core/store.js';
import * as R from '../../js/core/relations.js';
import { relationship, bloodName } from '../../js/core/kinship.js';
import { computeLayout, placeOrdered, LAYOUT } from '../../js/core/layout.js';
import { buildDemo } from '../../js/data/demo.js';

const byName = (g, first, last) => g.persons.find((p) => p.firstName === first && (!last || p.lastName.startsWith(last)))?.id;

test('agregar padre y madre completa la misma familia (sin duplicar uniones)', () => {
  const s = new FamilyStore();
  const ids = s.transact('x', (d) => {
    const hijo = R.addPerson(d, { firstName: 'Hijo' });
    const padre = R.addPerson(d, { firstName: 'Padre', gender: 'M' });
    const madre = R.addPerson(d, { firstName: 'Madre', gender: 'F' });
    R.connectParent(d, hijo, padre);
    R.connectParent(d, hijo, madre);
    return { hijo, padre, madre };
  });
  assert.equal(s.state.unions.size, 1);
  const u = [...s.state.unions.values()][0];
  assert.deepEqual(new Set(u.partners), new Set([ids.padre, ids.madre]));
  assert.equal(s.graph.parents(ids.hijo).length, 2);
});

test('si los padres ya son pareja, agregar el segundo progenitor usa esa unión', () => {
  const s = new FamilyStore();
  const ids = s.transact('x', (d) => {
    const a = R.addPerson(d, { firstName: 'A' });
    const b = R.addPerson(d, { firstName: 'B' });
    const c = R.addPerson(d, { firstName: 'C' });
    R.connectPartner(d, a, b);
    R.connectParent(d, c, a);
    R.connectParent(d, c, b);
    return { a, b, c };
  });
  assert.equal(s.state.unions.size, 1);
  assert.equal(s.graph.parents(ids.c).length, 2);
});

test('no se permiten ciclos ni duplicados', () => {
  const s = new FamilyStore();
  const { a, b } = s.transact('x', (d) => {
    const a = R.addPerson(d, { firstName: 'A' });
    const b = R.addPerson(d, { firstName: 'B' });
    R.connectChild(d, a, b);
    return { a, b };
  });
  assert.throws(() => s.transact('y', (d) => R.connectChild(d, b, a)), /ciclo/);
  assert.throws(() => s.transact('y', (d) => R.connectChild(d, a, b)), /Ya es hijo/);
  assert.throws(() => s.transact('y', (d) => R.connectPartner(d, a, a)), R.RelationError);
  assert.throws(() => s.transact('y', (d) => R.connectPartner(d, a, b)), /antepasado/);
  // Transacción fallida no altera el estado ni la pila de deshacer.
  assert.equal(s.undoStack.length, 1);
});

test('hermanos: completos, medios y hermanastros', () => {
  const { state, homeId } = buildDemo();
  const s = new FamilyStore(state);
  const g = s.graph;
  const sibs = new Map(g.siblings(homeId).map((x) => [fullName(g.person(x.id)), x.type]));
  assert.equal(sibs.get('Diego Fernández Ruiz'), 'full');
  assert.equal(sibs.get('Sofía Vidal Ruiz'), 'half');
  assert.equal(sibs.get('Mateo Fernández Soto'), 'half');
  assert.equal(sibs.get('Hugo Vidal'), 'step');
});

test('nombres de parentesco desde la persona principal', () => {
  const { state, homeId } = buildDemo();
  const g = new FamilyStore(state).graph;
  const rel = (f, l) => relationship(g, homeId, byName(g, f, l)).label;
  assert.equal(rel('Carlos'), 'padre');
  assert.equal(rel('José', 'Fernández'), 'abuelo');
  assert.equal(rel('Manuel'), 'bisabuelo');
  assert.equal(rel('Antonio'), 'tatarabuelo');
  assert.equal(rel('Ana', 'Fernández'), 'tía');
  assert.equal(rel('Pablo'), 'primo hermano');
  assert.equal(rel('Javier', 'Herrera'), 'tío segundo');
  assert.equal(rel('Sofía'), 'media hermana');
  assert.equal(rel('Hugo'), 'hermanastro');
  assert.equal(rel('Andrés'), 'padrastro');
  assert.equal(rel('Álvaro'), 'esposo');
  assert.equal(rel('Clara'), 'cuñada');
  assert.equal(rel('Miguel'), 'tío político');
  assert.equal(rel('Martina'), 'sobrina');
  assert.equal(rel('Valeria'), 'hija');
  assert.equal(rel('Josefa'), 'tía bisabuela');
  assert.equal(rel('Ricardo'), 'abuelo político');
  assert.equal(relationship(g, byName(g, 'Jorge'), byName(g, 'Daniel')).label, 'hijo adoptivo');
  assert.equal(relationship(g, byName(g, 'Álvaro'), byName(g, 'Carlos')).label, 'suegro');
  assert.equal(bloodName(3, 3, 'F'), 'prima segunda');
});

test('eliminar persona limpia uniones y vínculos', () => {
  const { state, homeId } = buildDemo();
  const s = new FamilyStore(state);
  const g = s.graph;
  const hugo = byName(g, 'Hugo');
  s.transact('del', (d) => R.deletePerson(d, hugo));
  assert.equal(s.state.persons.has(hugo), false);
  for (const l of s.state.links.values()) assert.notEqual(l.childId, hugo);
  // La unión monoparental de Andrés con Hugo desaparece.
  const andres = byName(s.graph, 'Andrés');
  assert.equal(s.graph.unionsOf(andres).length, 1);
  // Deshacer restaura.
  s.undo();
  assert.equal(s.state.persons.has(hugo), true);
  assert.equal(s.graph.siblings(homeId).some((x) => x.id === hugo), true);
});

test('hermano sin padres conocidos crea familia "padres desconocidos" y luego se completa', () => {
  const s = new FamilyStore();
  const { a, b, p } = s.transact('x', (d) => {
    const a = R.addPerson(d, { firstName: 'A' });
    const b = R.addPerson(d, { firstName: 'B' });
    R.connectSibling(d, a, b);
    const p = R.addPerson(d, { firstName: 'P' });
    R.connectParent(d, a, p);
    return { a, b, p };
  });
  assert.equal(s.state.unions.size, 1);
  assert.deepEqual(s.graph.parents(b).map((x) => x.id), [p]);
  assert.equal(s.graph.siblings(a)[0].type, 'full');
});

test('medio hermano por parte de un progenitor', () => {
  const s = new FamilyStore();
  const ids = s.transact('x', (d) => {
    const pa = R.addPerson(d, { firstName: 'Pa' });
    const ma = R.addPerson(d, { firstName: 'Ma' });
    const yo = R.addPerson(d, { firstName: 'Yo' });
    R.connectChild(d, pa, yo, { otherParentId: ma });
    const medio = R.addPerson(d, { firstName: 'Medio' });
    R.connectSibling(d, yo, medio, { mode: 'half', viaParentId: pa });
    return { yo, medio, pa };
  });
  assert.equal(s.graph.siblings(ids.yo)[0].type, 'half');
  assert.deepEqual(s.graph.parents(ids.medio).map((x) => x.id), [ids.pa]);
});

test('pareja que asume los hijos de una familia monoparental', () => {
  const s = new FamilyStore();
  const ids = s.transact('x', (d) => {
    const m = R.addPerson(d, { firstName: 'M' });
    const h = R.addPerson(d, { firstName: 'H' });
    R.connectChild(d, m, h);
    const p = R.addPerson(d, { firstName: 'P' });
    const single = [...d.values('unions')][0].id;
    R.connectPartner(d, m, p, { shareUnionIds: [single] });
    return { m, h, p };
  });
  assert.equal(s.state.unions.size, 1);
  assert.equal(s.graph.parents(ids.h).length, 2);
});

test('quitar un progenitor conserva al otro', () => {
  const s = new FamilyStore();
  const ids = s.transact('x', (d) => {
    const a = R.addPerson(d, { firstName: 'A' });
    const b = R.addPerson(d, { firstName: 'B' });
    const c = R.addPerson(d, { firstName: 'C' });
    R.connectChild(d, a, c, { otherParentId: b });
    return { a, b, c };
  });
  s.transact('rm', (d) => R.removeParent(d, ids.c, ids.a));
  assert.deepEqual(s.graph.parents(ids.c).map((x) => x.id), [ids.b]);
  assert.equal(s.graph.unionBetween(ids.a, ids.b) !== null, true);
});

test('archivar oculta del grafo pero conserva vínculos', () => {
  const { state, homeId } = buildDemo();
  const s = new FamilyStore(state);
  const diego = byName(s.graph, 'Diego');
  s.transact('arch', (d) => R.setArchived(d, diego, true));
  assert.equal(s.graph.has(diego), false);
  assert.equal(s.fullGraph.siblings(homeId).some((x) => x.id === diego), true);
  s.transact('arch', (d) => R.setArchived(d, diego, false));
  assert.equal(s.graph.siblings(homeId).some((x) => x.id === diego), true);
});

test('PAV respeta separaciones y objetivos', () => {
  const x = placeOrdered([0, 0, 0], [1, 1, 1], [10, 10]);
  assert.deepEqual(x, [-10, 0, 10]);
  const y = placeOrdered([0, 100], [1, 1], [10]);
  assert.deepEqual(y, [0, 100]);
});

test('layout: sin solapamientos, generaciones correctas, parejas contiguas', () => {
  const { state, homeId } = buildDemo();
  const g = new FamilyStore(state).graph;
  const t0 = performance.now();
  const L = computeLayout(g, { homeId });
  const ms = performance.now() - t0;
  assert.equal(L.nodes.size, g.persons.length);
  const rows = new Map();
  for (const n of L.nodes.values()) {
    if (!rows.has(n.y)) rows.set(n.y, []);
    rows.get(n.y).push(n);
  }
  for (const row of rows.values()) {
    row.sort((a, b) => a.x - b.x);
    for (let i = 1; i < row.length; i++) assert.ok(row[i].x - row[i - 1].x >= LAYOUT.CARD_W, 'solapamiento');
  }
  assert.equal(L.nodes.get(homeId).level, 0);
  assert.equal(L.nodes.get(byName(g, 'Antonio')).level, -4);
  assert.equal(L.nodes.get(byName(g, 'Valeria')).level, 1);
  // Lucía y Álvaro contiguos.
  const lu = L.nodes.get(homeId);
  const al = L.nodes.get(byName(g, 'Álvaro'));
  assert.equal(Math.abs(lu.x - al.x), LAYOUT.CARD_W + LAYOUT.PARTNER_GAP);
  assert.ok(ms < 500, `layout lento: ${ms}ms`);
});

test('layout escala a cientos de personas', () => {
  const s = new FamilyStore();
  s.transact('big', (d) => {
    // Árbol de descendientes con parejas: ~600 personas.
    let gen = [R.addPerson(d, { firstName: 'Raíz' })];
    for (let level = 0; level < 5; level++) {
      const next = [];
      for (const p of gen) {
        const sp = R.addPerson(d, { firstName: 'Pareja' });
        R.connectPartner(d, p, sp);
        for (let k = 0; k < (level < 4 ? 3 : 2); k++) {
          const c = R.addPerson(d, { firstName: 'Hijo' });
          R.connectChild(d, p, c, { otherParentId: sp });
          next.push(c);
        }
      }
      gen = next;
    }
  });
  const g = s.graph;
  const t0 = performance.now();
  const L = computeLayout(g);
  const ms = performance.now() - t0;
  assert.ok(g.persons.length > 400);
  assert.equal(L.nodes.size, g.persons.length);
  assert.ok(ms < 3000, `layout lento: ${ms}ms para ${g.persons.length}`);
  console.log(`  layout de ${g.persons.length} personas: ${ms.toFixed(0)} ms`);
});

test('ramas contraídas ocultan descendientes y sus parejas', () => {
  const { state } = buildDemo();
  const g = new FamilyStore(state).graph;
  const jose = byName(g, 'José', 'Fernández');
  const L = computeLayout(g, { collapsed: new Set([jose]) });
  assert.equal(L.nodes.has(byName(g, 'Carlos')), false);
  assert.equal(L.nodes.has(byName(g, 'Beatriz')), false);
  assert.equal(L.nodes.has(jose), true);
  assert.ok(L.hiddenBy.get(jose) > 10);
});

import { buildPdf } from '../../js/export/pdf.js';
import { parseBackup, serializeTree } from '../../js/storage/backup.js';

test('PDF bien formado (xref apunta a los objetos)', () => {
  const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
  const pdf = buildPdf(jpeg, 100, 50, { title: 'Árbol de la Familia Núñez' });
  const text = new TextDecoder('latin1').decode(pdf);
  assert.ok(text.startsWith('%PDF-1.4'));
  assert.ok(text.trimEnd().endsWith('%%EOF'));
  const startxref = Number(text.match(/startxref\n(\d+)/)[1]);
  assert.ok(text.slice(startxref).startsWith('xref'));
  const offs = [...text.slice(startxref).matchAll(/(\d{10}) 00000 n/g)].map((m) => Number(m[1]));
  offs.forEach((o, i) => assert.ok(text.slice(o).startsWith(`${i + 1} 0 obj`), `objeto ${i + 1}`));
  assert.ok(text.includes('(\\301rbol de la Familia N\\372\\361ez)'));
});

test('copia de seguridad: ida y vuelta y saneado de datos rotos', () => {
  const { state, homeId, name } = buildDemo();
  const json = JSON.stringify(serializeTree({ meta: { id: 't1', name, homePersonId: homeId }, state }));
  const back = parseBackup(json);
  assert.equal(back.persons.length, state.persons.size);
  assert.equal(back.unions.length, state.unions.size);
  assert.equal(back.links.length, state.links.size);
  assert.equal(back.tree.homePersonId, homeId);

  const broken = JSON.parse(json);
  broken.links.push({ id: 'bad', unionId: 'nope', childId: homeId });
  broken.persons.push(broken.persons[0]); // duplicado
  const fixed = parseBackup(broken);
  assert.equal(fixed.links.length, state.links.size);
  assert.equal(fixed.persons.length, state.persons.size);
  assert.ok(fixed.warnings.length > 0);
  assert.throws(() => parseBackup('{no json'), /JSON/);
  assert.throws(() => parseBackup({ format: 'otro', persons: [] }), /copia/);
});

import { normalizePerson, livePlaceLabel, liveGeoQuery } from '../../js/core/model.js';
import { personTags, buildTagIndex, matchesTags, emptyTagSelection } from '../../js/core/tags.js';

test('libros: se sanean (título obligatorio, solo PDF propio o enlace https)', () => {
  const p = normalizePerson({
    firstName: 'Ana',
    books: [
      { title: '  Memorias ', year: '1999', fileId: 'bk_abc', url: 'https://x.org/a' },
      { title: 'Sin archivo', fileId: '../evil', url: 'javascript:alert(1)' },
      { title: '' },
      'basura',
    ],
  });
  assert.equal(p.books.length, 2);
  assert.equal(p.books[0].title, 'Memorias');
  assert.equal(p.books[0].year, 1999);
  assert.equal(p.books[0].fileId, 'bk_abc');
  assert.equal(p.books[1].fileId, null);
  assert.equal(p.books[1].url, null);
  assert.ok(p.books.every((b) => b.id));
});

test('residencia actual: etiqueta "Vive en" solo para vivos y demo con gente en el extranjero', () => {
  const vivo = normalizePerson({ firstName: 'A', livePlace: 'Miami', liveCountry: 'Estados Unidos' });
  const muerto = normalizePerson({ firstName: 'B', livePlace: 'Miami', liveCountry: 'Estados Unidos', deceased: true });
  assert.equal(livePlaceLabel(vivo), 'Miami, Estados Unidos');
  assert.equal(liveGeoQuery(vivo), 'miami, estados unidos');
  assert.equal(personTags(vivo).live.length, 1);
  assert.equal(personTags(muerto).live.length, 0);
  const idx = buildTagIndex([vivo, muerto]);
  assert.equal(idx.live[0].count, 1);
  const sel = emptyTagSelection();
  sel.live.add(idx.live[0].key);
  assert.ok(matchesTags(vivo, sel));
  assert.ok(!matchesTags(muerto, sel));
  const { state } = buildDemo();
  const persons = state.persons instanceof Map ? [...state.persons.values()] : Object.values(state.persons);
  assert.ok(persons.some((p) => p.liveCountry === 'Reino Unido'));
  assert.ok(persons.filter((p) => p.deceased).every((p) => !p.livePlace));
  assert.ok(persons.some((p) => p.books.length));
});

import { toPhone, whatsappHref } from '../../js/core/model.js';

test('equipo de fútbol y teléfono: saneado, etiqueta y enlace de WhatsApp', () => {
  assert.equal(toPhone(' +57 (300) 123-4567 abc '), '+57 (300) 123-4567');
  assert.equal(toPhone('123'), '');
  assert.equal(toPhone('javascript:alert(1)'), '');
  assert.equal(whatsappHref('+57 300 123 4567'), 'https://wa.me/573001234567');
  const a = normalizePerson({ firstName: 'A', team: ' Atlético Nacional ' });
  const b = normalizePerson({ firstName: 'B', team: 'atletico nacional' });
  const idx = buildTagIndex([a, b]);
  assert.equal(idx.team.length, 1);
  assert.equal(idx.team[0].count, 2);
});

import { isInLaw } from '../../js/ui/treeRenderer.js';
import { FamilyGraph } from '../../js/core/graph.js';

test('parejas que llegaron a la familia (no linaje directo) se distinguen', () => {
  const { state } = buildDemo();
  const g = new FamilyGraph(state);
  const id = (first, last) => g.persons.find((p) => p.firstName === first && p.lastName === last).id;
  assert.equal(isInLaw(g, id('Clara', 'Méndez')), true); // esposa de Diego
  assert.equal(isInLaw(g, id('Álvaro', 'Gómez')), true); // esposo de Lucía
  assert.equal(isInLaw(g, id('Lucía', 'Fernández')), false);
  assert.equal(isInLaw(g, id('Antonio', 'Fernández')), false); // pareja fundadora
  assert.equal(isInLaw(g, id('Carmen', 'López')), false);
});
