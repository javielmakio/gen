/**
 * Pruebas de extremo a extremo con Playwright (Chromium).
 * Recorre los flujos principales tal como los haría una persona:
 * crear árbol, agregar/conectar/editar/eliminar, buscar, filtrar, guardar,
 * recargar, exportar e importar.
 *
 *   npm run test:e2e
 */
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { writeFileSync, readFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const root = fileURLToPath(new URL('../..', import.meta.url));
const PORT = 8090 + Math.floor(Math.random() * 500);
const BASE = `http://localhost:${PORT}/`;
const tmp = mkdtempSync(join(tmpdir(), 'raices-'));

const server = spawn(process.execPath, ['scripts/serve.mjs'], { cwd: root, env: { ...process.env, PORT: String(PORT) }, stdio: 'ignore' });
await new Promise((r) => setTimeout(r, 600));

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));

let passed = 0;
const step = async (name, fn) => {
  try {
    await fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    console.log(`  ✗ ${name}`);
    await page.screenshot({ path: join(tmp, 'fail.png') });
    console.log(`    captura: ${join(tmp, 'fail.png')}`);
    throw err;
  }
};

const app = (fn, arg) => page.evaluate(fn, arg);
const persons = () => app(() => __app.store.graph.persons.map((p) => ({ id: p.id, name: [p.firstName, p.lastName, p.lastName2].filter(Boolean).join(" ") })));
const idOf = async (name) => (await persons()).find((p) => p.name === name)?.id;
const fillPerson = async (scope, { first, last = '', year = '', place = '' }) => {
  await page.fill(`${scope} [name=firstName]`, first);
  await page.fill(`${scope} [name=lastName]`, last);
  if (year) await page.fill(`${scope} [name=birthYear]`, String(year));
  if (place) await page.fill(`${scope} [name=birthPlace]`, place);
};
const submitAdd = async () => {
  await page.click('.add-modal [type=submit]');
  await page.waitForSelector('.add-modal', { state: 'detached' });
};
/** Abre "Agregar familiar" desde la ficha de una persona. */
const addFromCard = async (personId, add, gender = null) => {
  await app((id) => __app.select(id, { center: true }), personId);
  await app((id) => __app.view._emit('open', { id }), personId);
  await page.waitForFunction(() => document.querySelectorAll('.modal-overlay .person-modal').length === 1);
  await page.waitForSelector('.person-modal');
  await page.click(`.person-modal .pm-quick [data-add=${add}]${gender ? `[data-gender=${gender}]` : ''}`);
  await page.waitForSelector('.add-modal');
};
const closeTop = async () => {
  const n = await page.$$eval('.modal-overlay:not(.closing)', (e) => e.length);
  await page.keyboard.press('Escape');
  if (n) await page.waitForFunction((k) => document.querySelectorAll('.modal-overlay').length < k, n);
};

console.log('Pruebas E2E');
try {
  await page.goto(BASE);

  await step('pantalla de bienvenida', async () => {
    await page.waitForSelector('.welcome-card');
    assert.ok(await page.isVisible('[data-act=new]'));
    assert.ok(await page.isVisible('[data-act=import]'));
  });

  await step('crear árbol nuevo con la primera persona', async () => {
    await page.click('[data-act=new]');
    await page.fill('[name=treeName]', 'Familia Prueba');
    await fillPerson('.new-tree-form', { first: 'Ana', last: 'López Díaz', year: 1990, place: 'Quito' });
    await page.click('.new-tree-form [type=submit]');
    await page.waitForSelector('.workspace');
    assert.equal((await persons()).length, 1);
    assert.equal(await page.textContent('.tree-name').catch(() => null), '');
    assert.equal(await page.inputValue('.tree-name'), 'Familia Prueba');
  });

  const ana = await idOf('Ana López Díaz');

  await step('agregar padre y luego madre (se completa la misma familia)', async () => {
    await page.keyboard.press('Escape');
    await addFromCard(ana, 'parent', 'M');
    assert.equal(await page.isChecked('.add-modal [name=gender][value=M]'), true);
    await fillPerson('.add-modal', { first: 'Luis', last: 'López Paz', year: 1960 });
    await submitAdd();
    await closeTop();
    await addFromCard(ana, 'parent', 'F');
    await page.waitForSelector('.placement-hint:not([hidden])');
    assert.match(await page.textContent('.placement-hint'), /Completará la familia/);
    await fillPerson('.add-modal', { first: 'Rosa', last: 'Díaz Mora', year: 1962 });
    await submitAdd();
    await closeTop();
    const n = await app((id) => ({ parents: __app.store.graph.parents(id).length, unions: __app.store.state.unions.size }), ana);
    assert.deepEqual(n, { parents: 2, unions: 1 });
  });

  await step('agregar hermano (mismos padres) y pareja', async () => {
    await addFromCard(ana, 'sibling');
    await fillPerson('.add-modal', { first: 'Pedro', last: 'López Díaz', year: 1993 });
    await submitAdd();
    await closeTop();
    await addFromCard(ana, 'partner');
    await fillPerson('.add-modal', { first: 'Marco', last: 'Ruiz', year: 1989 });
    await page.selectOption('.add-modal [name=status]', 'married');
    await submitAdd();
    await closeTop();
    const pedro = await idOf('Pedro López Díaz');
    const sib = await app(([a, p]) => __app.store.graph.siblings(a).find((s) => s.id === p)?.type, [ana, pedro]);
    assert.equal(sib, 'full');
    assert.equal(await app((id) => __app.store.graph.partners(id).length, ana), 1);
  });

  await step('agregar hijo con la pareja como otro progenitor', async () => {
    await addFromCard(ana, 'child');
    const other = await page.$eval('.add-modal [name=otherParent]', (s) => s.options[s.selectedIndex].text);
    assert.match(other, /Marco Ruiz/);
    await fillPerson('.add-modal', { first: 'Sol', last: 'Ruiz López', year: 2020 });
    await submitAdd();
    await closeTop();
    const sol = await idOf('Sol Ruiz López');
    assert.equal(await app((id) => __app.store.graph.parents(id).length, sol), 2);
    assert.equal(await app((id) => __app.layout.nodes.get(id).level, sol), 1);
  });

  await step('aviso de duplicado y conectar persona existente (sin duplicar)', async () => {
    const pedro = await idOf('Pedro López Díaz');
    // Rosa (madre) "agregada" como madre de Pedro: ya lo es → debe avisar. Probamos con un primo inexistente:
    await page.click('[data-act=add]');
    await page.waitForSelector('.add-modal');
    await page.selectOption('.add-modal [name=relation]', 'none');
    await fillPerson('.add-modal', { first: 'Pedro', last: 'López Díaz' });
    await page.waitForSelector('.dup-warning:not([hidden])');
    assert.match(await page.textContent('.dup-warning'), /Ya existe/);
    await closeTop();
    // Persona suelta, luego conectada como pareja de Pedro desde "existente".
    await page.click('[data-act=add]');
    await page.waitForSelector('.add-modal');
    await page.selectOption('.add-modal [name=relation]', 'none');
    await fillPerson('.add-modal', { first: 'Clara', last: 'Vega', year: 1994 });
    await submitAdd();
    const clara = await idOf('Clara Vega');
    assert.equal(await app((id) => __app.store.graph.partners(id).length, clara), 0);
    assert.equal(await app((id) => __app.layout.nodes.get(id).component, clara), 1, 'suelta = componente aparte');
    await addFromCard(pedro, 'partner');
    await page.click('.add-modal .seg-opt:has([value=existing])');
    await page.fill('.add-modal .source-existing .picker-input', 'clara');
    await page.click('.add-modal .source-existing .picker-item');
    const before = (await persons()).length;
    await submitAdd();
    await closeTop();
    assert.equal((await persons()).length, before, 'no se creó ninguna persona nueva');
    assert.equal(await app(([a, b]) => !!__app.store.graph.unionBetween(a, b), [pedro, clara]), true);
  });

  await step('validación: no permite ciclos (hijo como padre)', async () => {
    const sol = await idOf('Sol Ruiz López');
    await addFromCard(ana, 'parent');
    await page.click('.add-modal .seg-opt:has([value=existing])');
    await page.fill('.add-modal .source-existing .picker-input', 'Sol');
    await page.click('.add-modal .source-existing .picker-item');
    await page.click('.add-modal [type=submit]');
    await page.waitForSelector('.add-modal .form-error:not([hidden])');
    assert.match(await page.textContent('.add-modal .form-error'), /ciclo/);
    await closeTop();
    await closeTop();
    assert.equal(await app((id) => __app.store.graph.parents(id).length, sol), 2);
  });

  await step('editar ficha (nombre, apodo, fallecimiento)', async () => {
    const luis = await idOf('Luis López Paz');
    await app((id) => __app.view._emit('open', { id }), luis);
    await page.click('.person-modal [data-tab=edit]');
    await page.fill('.person-modal [name=nickname]', 'Lucho');
    await page.check('.person-modal [name=deceased]');
    await page.fill('.person-modal [name=deathYear]', '2015');
    await page.fill('.person-modal [name=description]', 'Carpintero <b>y</b> músico');
    await page.click('.person-modal .edit-form [type=submit]');
    await page.waitForSelector('.person-modal .pm-desc');
    const p = await app((id) => __app.store.graph.person(id), luis);
    assert.equal(p.nickname, 'Lucho');
    assert.equal(p.deathYear, 2015);
    assert.equal(p.deceased, true);
    // Texto escapado (sin inyección de HTML).
    assert.equal(await page.$eval('.person-modal .pm-desc', (e) => e.querySelector('b')), null);
    await closeTop();
  });

  await step('agregar fotografía desde la ficha', async () => {
    // PNG 2x2 generado al vuelo.
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP8z8DAwMDAxMDAwMDAAAANHQEDasKb6QAAAABJRU5ErkJggg==', 'base64');
    const file = join(tmp, 'foto.png');
    writeFileSync(file, png);
    await app((id) => __app.view._emit('open', { id }), ana);
    await page.click('.person-modal [data-tab=edit]');
    await page.setInputFiles('.person-modal [name=photo]', file);
    await page.click('.crop-modal [data-crop-ok]'); // recorte (sin cambios)
    await page.waitForSelector('.crop-modal', { state: 'detached' });
    await page.click('.person-modal .edit-form [type=submit]');
    await page.waitForSelector('.person-modal .pm-avatar img');
    const photoId = await app((id) => __app.store.graph.person(id).photoId, ana);
    assert.ok(photoId);
    assert.ok(await page.$(`.tree-svg .node[data-id="${ana}"] image`));
    await closeTop();
  });

  await step('relaciones: pestaña y parentesco calculado', async () => {
    await app((id) => __app.view._emit('open', { id }), ana);
    await page.click('.person-modal [data-tab=relations]');
    const text = await page.textContent('.person-modal .rel-groups');
    assert.match(text, /Luis López Paz/);
    assert.match(text, /Pedro López Díaz/);
    assert.match(text, /Sol Ruiz López/);
    await closeTop();
    const pedro = await idOf('Pedro López Díaz');
    await app((id) => __app.setHome(id), pedro);
    await app((id) => __app.view._emit('open', { id }), await idOf('Sol Ruiz López'));
    assert.match(await page.textContent('.person-modal .pm-badges'), /sobrina de Pedro|sobrino\/a de Pedro/);
    await closeTop();
    await app((id) => __app.setHome(id), ana);
  });

  await step('búsqueda por nombre (sin tildes) y selección', async () => {
    await page.click('.search-input');
    await page.keyboard.type('rosa diaz');
    await page.waitForSelector('.search-results:not([hidden]) .sr-item');
    assert.equal(await page.$$eval('.sr-item', (els) => els.length), 1);
    assert.equal(await page.$$eval('.tree-svg .node.match', (els) => els.length), 1);
    await page.keyboard.press('Enter');
    const rosa = await idOf('Rosa Díaz Mora');
    assert.equal(await app(() => __app.ui.selected), rosa);
    await page.waitForSelector('.side-panel.open');
    assert.match(await page.textContent('.side-panel'), /Rosa Díaz Mora/);
  });

  await step('resaltado: antepasados y descendientes', async () => {
    const sol = await idOf('Sol Ruiz López');
    await app((id) => __app.select(id), sol);
    await page.click('.side-panel [data-hl=ancestors]');
    const hl = await page.$$eval('.tree-svg .node.hl', (els) => els.length);
    assert.equal(hl, 5, 'Sol + 2 padres + 2 abuelos');
    await page.click('.side-panel [data-hl=descendants]');
    assert.equal(await page.$$eval('.tree-svg .node.hl', (els) => els.length), 1);
    await page.click('.side-panel [data-hl=lineage]');
  });

  await step('contraer y expandir rama', async () => {
    const luis = await idOf('Luis López Paz');
    const total = await page.$$eval('.tree-svg .node', (e) => e.length);
    await page.click(`.tree-svg [data-toggle="${luis}"]`);
    const after = await page.$$eval('.tree-svg .node', (e) => e.length);
    assert.ok(after < total, `${after} < ${total}`);
    assert.match(await page.textContent(`.tree-svg [data-toggle="${luis}"]`), /\+\d/);
    await page.click(`.tree-svg [data-toggle="${luis}"]`);
    assert.equal(await page.$$eval('.tree-svg .node', (e) => e.length), total);
  });

  await step('filtro por generación y vista general', async () => {
    await page.click('.rail [data-filter="-1"]');
    const hidden = await page.$$eval('.tree-svg .node.filtered', (e) => e.length);
    assert.equal(hidden, 2);
    await page.waitForSelector('.overview-btn:not([hidden])');
    await page.click('.overview-btn');
    assert.equal(await page.$$eval('.tree-svg .node.filtered', (e) => e.length), 0);
    assert.equal(await app(() => __app.ui.selected), null);
  });

  await step('arrastrar tarjeta guarda la posición', async () => {
    const id = await idOf('Clara Vega');
    await app(() => __app.view.fit(null, false));
    const box = await page.locator(`.tree-svg .node[data-id="${id}"] .card`).boundingBox();
    await page.mouse.move(box.x + box.width * 0.7, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.7 + 80, box.y + box.height / 2 + 60, { steps: 8 });
    await page.mouse.up();
    const pos = await app((pid) => __app.store.graph.person(pid).pos, id);
    assert.ok(pos && Number.isFinite(pos.x));
  });

  await step('navegación con teclado', async () => {
    await app((id) => __app.select(id), ana);
    await page.click('.canvas', { position: { x: 5, y: 400 } }).catch(() => {});
    await app((id) => __app.select(id), ana);
    await page.keyboard.press('ArrowUp');
    const sel = await app(() => __app.ui.selected);
    const parents = await app((id) => __app.store.graph.parents(id).map((p) => p.id), ana);
    assert.ok(parents.includes(sel));
    await page.keyboard.press('ArrowDown');
    assert.ok(await app(() => __app.ui.selected));
  });

  await step('archivar y restaurar', async () => {
    const pedro = await idOf('Pedro López Díaz');
    await app((id) => __app.view._emit('open', { id }), pedro);
    await page.click('.person-modal [data-act=archive]');
    assert.equal(await app((id) => __app.store.graph.has(id), pedro), false);
    assert.equal(await page.$(`.tree-svg .node[data-id="${pedro}"]`), null);
    assert.match(await page.textContent('.counter'), /1 archivado/);
    await page.click('[data-act=more]');
    await page.click('.menu-item:has-text("archivadas")');
    await page.click('[data-restore]');
    assert.equal(await app((id) => __app.store.graph.has(id), pedro), true);
    await closeTop();
  });

  await step('eliminar persona y deshacer', async () => {
    const marco = await idOf('Marco Ruiz');
    const count = (await persons()).length;
    await app((id) => __app.view._emit('open', { id }), marco);
    await page.click('.person-modal [data-act=delete]');
    await page.click('.modal [data-act=ok]');
    await page.waitForTimeout(200);
    assert.equal((await persons()).length, count - 1);
    const sol = await idOf('Sol Ruiz López');
    assert.equal(await app((id) => __app.store.graph.parents(id).length, sol), 1, 'Sol conserva a Ana');
    await page.keyboard.press('Control+z');
    assert.equal((await persons()).length, count);
    assert.equal(await app((id) => __app.store.graph.parents(id).length, sol), 2);
  });

  await step('persistencia: recargar conserva todo', async () => {
    const before = await app(() => ({ n: __app.store.state.persons.size, u: __app.store.state.unions.size, l: __app.store.state.links.size }));
    await app(() => __app.saving);
    await page.waitForTimeout(500);
    await page.goto(BASE);
    await page.waitForSelector('.tree-item');
    assert.match(await page.textContent('.tree-list'), /Familia Prueba/);
    await page.click('.tree-item');
    await page.waitForSelector('.workspace');
    const after = await app(() => ({ n: __app.store.state.persons.size, u: __app.store.state.unions.size, l: __app.store.state.links.size }));
    assert.deepEqual(after, before);
    assert.ok(await page.$('.tree-svg image'), 'la foto se conserva');
  });

  let backupPath;
  await step('exportar copia de seguridad JSON (con fotos)', async () => {
    await page.click('[data-act=export]');
    const [dl] = await Promise.all([page.waitForEvent('download'), page.click('.menu-item:has-text("Copia de seguridad completa")')]);
    backupPath = join(tmp, dl.suggestedFilename());
    await dl.saveAs(backupPath);
    const data = JSON.parse(readFileSync(backupPath, 'utf8'));
    assert.equal(data.format, 'arbol-genealogico');
    assert.equal(data.persons.length, await app(() => __app.store.state.persons.size));
    assert.equal(Object.keys(data.photos).length, 1);
  });

  await step('exportar PNG, SVG y PDF', async () => {
    for (const [label, ext, magic] of [['Imagen PNG', 'png', '\x89PNG'], ['vectorial SVG', 'svg', '<svg'], ['Documento PDF', 'pdf', '%PDF']]) {
      await page.click('[data-act=export]');
      const [dl] = await Promise.all([page.waitForEvent('download'), page.click(`.menu-item:has-text("${label}")`)]);
      const out = join(tmp, `arbol.${ext}`);
      await dl.saveAs(out);
      const head = readFileSync(out).subarray(0, 8).toString('latin1');
      assert.ok(head.startsWith(magic), `${ext}: ${JSON.stringify(head)}`);
    }
  });

  await step('imprimir abre el diálogo con la imagen del árbol', async () => {
    await page.evaluate(() => {
      window.__printed = false;
      window.print = () => {
        window.__printed = !!document.querySelector('#print-root img')?.src.startsWith('data:image/png');
      };
    });
    await page.click('[data-act=export]');
    await page.click('.menu-item:has-text("Imprimir")');
    await page.waitForFunction(() => window.__printed === true, null, { timeout: 8000 });
  });

  await step('importar copia como árbol nuevo', async () => {
    await page.click('[data-act=more]');
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.click('.menu-item:has-text("Importar")')]);
    await chooser.setFiles(backupPath);
    await page.waitForSelector('.modal [data-act=cancel]');
    await page.click('.modal [data-act=cancel]'); // "Importar como nuevo"
    await page.waitForFunction(() => document.querySelector('.tree-name')?.value === 'Familia Prueba' && __app.store.state.persons.size > 5);
    const trees = await app(() => __app.adapter.listTrees());
    assert.equal(trees.filter((t) => t.name === 'Familia Prueba').length, 2);
    assert.ok(await page.$('.tree-svg image'), 'fotos importadas');
  });

  await step('importar archivo inválido muestra error', async () => {
    const bad = join(tmp, 'malo.json');
    writeFileSync(bad, '{"hola": 1}');
    await page.click('[data-act=more]');
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.click('.menu-item:has-text("Importar")')]);
    await chooser.setFiles(bad);
    await page.waitForSelector('.toast-error');
    assert.match(await page.textContent('.toast-error'), /personas/);
  });

  await step('demostración: 5+ generaciones e indicador de completitud', async () => {
    await page.goto(BASE + '?demo');
    await page.waitForSelector('.workspace .tree-svg .node');
    const gens = await page.$$eval('.rail .gen-row', (e) => e.length);
    assert.ok(gens >= 5);
    assert.match(await page.textContent('.rail-summary'), /5\s*\/5/);
    assert.ok((await page.$$eval('.tree-svg .node', (e) => e.length)) >= 40);
  });

  await step('vista móvil (responsive)', async () => {
    await page.setViewportSize({ width: 390, height: 800 });
    await page.waitForTimeout(200);
    const lucia = await idOf('Lucía Fernández Ruiz');
    await app((id) => { __app.prefs.clickOpens = false; __app.select(id, { center: true }); }, lucia);
    await page.waitForSelector('.side-panel.open');
    const box = await page.locator('.side-panel').boundingBox();
    assert.ok(box.width >= 380 && box.y > 200, 'panel como hoja inferior');
    await page.screenshot({ path: join(tmp, 'mobile.png') });
    await page.setViewportSize({ width: 1440, height: 900 });
  });

  await step('sin errores en consola', async () => {
    assert.deepEqual(errors, []);
  });

  console.log(`\n${passed} pasos OK · capturas en ${tmp}`);
} finally {
  await browser.close();
  server.kill();
}
