/**
 * Prueba E2E de: apellidos en dos casillas, lugar + país de nacimiento,
 * filtro por etiquetas, numeración de generaciones (desde Gen 1), mapa de
 * nacimiento y de residencia, calendario y libros con PDF.
 * El buscador de lugares (Nominatim) se simula para no depender de la red.
 *
 *   node tests/e2e/features.mjs
 */
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const root = fileURLToPath(new URL('../..', import.meta.url));
const PORT = 9200 + Math.floor(Math.random() * 300);
const server = spawn(process.execPath, ['scripts/serve.mjs'], { cwd: root, env: { ...process.env, PORT: String(PORT) }, stdio: 'ignore' });
await new Promise((r) => setTimeout(r, 600));

const COORDS = { madrid: [40.4, -3.7], toledo: [39.86, -4.02], sevilla: [37.39, -5.98], 'lima': [-12.05, -77.04], 'bogotá': [4.71, -74.07], miami: [25.76, -80.19], 'buenos aires': [-34.6, -58.38], londres: [51.5, -0.12] };
let geoCalls = 0;

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => m.type() === 'error' && !/Failed to load resource/.test(m.text()) && errors.push(m.text()));
await page.route('https://nominatim.openstreetmap.org/**', (route) => {
  geoCalls++;
  const q = new URL(route.request().url()).searchParams.get('q');
  const key = Object.keys(COORDS).find((k) => q.startsWith(k));
  const body = key ? [{ lat: String(COORDS[key][0]), lon: String(COORDS[key][1]) }] : [];
  route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(body) });
});
// Teselas del mapa: imagen vacía (sin red).
await page.route('https://tile.openstreetmap.org/**', (route) => route.fulfill({ status: 200, contentType: 'image/png', body: Buffer.alloc(0) }));

let passed = 0;
const step = async (name, fn) => {
  try {
    await fn();
  } catch (err) {
    await page.screenshot({ path: '/tmp/features-fail.png' });
    throw err;
  }
  passed++;
  console.log(`  ✓ ${name}`);
};

console.log('Pruebas E2E · etiquetas, mapa y generaciones');
await page.goto(`http://localhost:${PORT}/?demo`);
await page.waitForFunction(() => window.__app?.store?.graph.persons.length > 40);

await step('demostración: dos apellidos y país por separado', async () => {
  const p = await page.evaluate(() => __app.store.graph.persons.find((x) => x.firstName === 'Lucía'));
  assert.equal(p.lastName, 'Fernández');
  assert.equal(p.lastName2, 'Ruiz');
  assert.equal(p.birthPlace, 'Madrid');
  assert.equal(p.birthCountry, 'España');
  const b = await page.evaluate(() => __app.store.graph.persons.find((x) => x.firstName === 'Beatriz'));
  assert.equal(b.birthPlace, 'Lima');
  assert.equal(b.birthCountry, 'Perú');
});

await step('generaciones numeradas desde Gen 1 (aunque la principal sea la más antigua)', async () => {
  const rail = await page.locator('.rail').textContent();
  assert.match(rail, /Gen 1/);
  const antonio = await page.evaluate(() => __app.store.graph.persons.find((x) => x.firstName === 'Antonio').id);
  await page.evaluate((id) => __app.setHome(id), antonio);
  const rail2 = await page.locator('.rail').textContent();
  assert.match(rail2, /Gen 1/);
  assert.doesNotMatch(rail2, /Gen 7/);
  const lucia = await page.evaluate(() => __app.store.graph.persons.find((x) => x.firstName === 'Lucía').id);
  await page.evaluate((id) => __app.setHome(id), lucia);
});

await step('formulario: primer y segundo apellido, lugar y país en casillas separadas', async () => {
  const id = await page.evaluate(() => __app.store.graph.persons.find((x) => x.firstName === 'Lucía').id);
  await page.evaluate((id) => __app.openPerson(id), id);
  await page.click('.person-modal [data-tab=edit]');
  for (const n of ['lastName', 'lastName2', 'birthPlace', 'birthCountry']) assert.equal(await page.locator(`.person-modal [name=${n}]`).count(), 1);
  assert.equal(await page.inputValue('.person-modal [name=lastName2]'), 'Ruiz');
  await page.fill('.person-modal [name=birthPlace]', 'Toledo');
  await page.click('.person-modal .edit-form [type=submit]');
  await page.waitForSelector('.person-modal .pm-content dl');
  assert.match(await page.textContent('.person-modal .pm-content'), /Segundo apellido\s*Ruiz/);
  assert.match(await page.textContent('.person-modal .pm-content'), /Toledo, España/);
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.querySelector('.modal-overlay:not(.closing)'));
});

await step('filtro por etiquetas: apellido (cualquiera de los dos) + país', async () => {
  await page.click('[data-act=filters]');
  await page.waitForSelector('.filter-pop');
  const sections = await page.locator('.fp-sec h4').allTextContents();
  assert.equal(sections.length, 5);
  assert.match(sections[1], /Equipo de fútbol/);
  assert.match(sections[4], /Vive en/);
  await page.click('.filter-pop .tag-chip[data-kind=surname][data-key="ruiz"]');
  const nRuiz = await page.evaluate(() => __app.ui.tagMatches.size);
  const expected = await page.evaluate(() => __app.store.graph.persons.filter((p) => [p.lastName, p.lastName2].includes('Ruiz')).length);
  assert.equal(nRuiz, expected);
  assert.ok(nRuiz > 3);
  // + país Perú → solo quien sea Ruiz y nacido en Perú (ninguno o pocos)
  await page.fill('.filter-pop .fp-search input', 'per');
  await page.click('.filter-pop .tag-chip[data-kind=country]');
  const both = await page.evaluate(() => __app.store.graph.persons.filter((p) => __app.ui.tagMatches.has(p.id)).every((p) => [p.lastName, p.lastName2].includes('Ruiz') && p.birthCountry === 'Perú'));
  assert.ok(both);
  await page.click('.filter-pop [data-clear]');
  assert.equal(await page.evaluate(() => __app.ui.tagMatches.size), 0);
  // Dos apellidos a la vez = uno u otro
  await page.fill('.filter-pop .fp-search input', '');
  await page.click('.filter-pop .tag-chip[data-kind=surname][data-key="ruiz"]');
  await page.click('.filter-pop .tag-chip[data-kind=surname][data-key="navarro"]');
  const nEither = await page.evaluate(() => __app.ui.tagMatches.size);
  assert.ok(nEither > nRuiz);
  await page.click('.filter-pop [data-done]');
  assert.equal(await page.locator('.filter-pop').count(), 0);
});

await step('árbol atenúa a quien no cumple el filtro y barra de filtros activa', async () => {
  assert.ok(await page.locator('svg.has-tag').count());
  const tagged = await page.locator('.node.tag').count();
  assert.equal(tagged, await page.evaluate(() => [...__app.ui.tagMatches].filter((id) => __app.layout.nodes.has(id)).length));
  await page.waitForSelector('.tag-bar:not([hidden])');
  assert.match(await page.textContent('.tag-bar'), /Apellido: Ruiz/);
  assert.equal(await page.textContent('.filter-btn .filter-n'), '2');
  // Quitar una etiqueta desde la barra
  await page.click('.tag-bar [data-untag=surname][data-key=navarro]');
  assert.equal(await page.textContent('.filter-btn .filter-n'), '1');
});

await step('mapa: ubica los lugares (1 consulta por lugar) y respeta el filtro', async () => {
  await page.click('[data-view=map]');
  await page.waitForSelector('.map-wrap:not([hidden]) .leaflet-container', { timeout: 20000 });
  await page.waitForFunction(() => !__app.mapView.geocoding && document.querySelectorAll('.map-pin').length > 0, null, { timeout: 30000 });
  const distinct = await page.evaluate(() => new Set(__app.store.graph.persons.map((p) => `${p.birthPlace}, ${p.birthCountry}`.toLowerCase()).filter((q) => q !== ', ')).size);
  assert.ok(geoCalls <= distinct, `consultas ${geoCalls} > lugares ${distinct}`);
  // El editor guarda las coordenadas en las fichas.
  const withGeo = await page.evaluate(() => __app.store.graph.persons.filter((p) => p.birthGeo).length);
  assert.ok(withGeo > 5);
  // Con filtro "Ruiz": la suma de los marcadores = personas Ruiz con lugar ubicado.
  const sum = await page.evaluate(() => [...document.querySelectorAll('.map-pin span')].reduce((a, s) => a + Number(s.textContent), 0));
  const expect = await page.evaluate(() => __app.store.graph.persons.filter((p) => __app.ui.tagMatches.has(p.id) && p.birthGeo).length);
  assert.equal(sum, expect);
});

await step('mapa: al pulsar un marcador se ve la lista y se abre la ficha', async () => {
  await page.click('.tag-bar [data-act=clear-tags]');
  await page.evaluate(() => __app.mapView.update({ fit: true }));
  await page.waitForTimeout(700);
  await page.locator('.map-pin').first().click({ force: true }); // los marcadores pueden solaparse: vale el que quede encima
  await page.waitForSelector('.leaflet-popup .mp-person');
  await page.locator('.leaflet-popup .mp-person').first().click();
  await page.waitForSelector('.person-modal');
  await page.screenshot({ path: '/tmp/claude-0/s/849975352064/scratchpad/map.png' });
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.querySelector('.modal-overlay:not(.closing)'));
});

await step('recargar no vuelve a consultar lugares ya ubicados', async () => {
  geoCalls = 0;
  await page.reload();
  await page.waitForFunction(() => window.__app?.store?.graph.persons.length > 40);
  await page.click('[data-view=map]');
  await page.waitForFunction(() => document.querySelectorAll('.map-pin').length > 0, null, { timeout: 20000 });
  await page.waitForTimeout(500);
  assert.equal(geoCalls, 0);
  await page.click('[data-view=tree]');
  await page.waitForSelector('.map-wrap[hidden]', { state: 'attached' });
});

await step('búsqueda encuentra por segundo apellido y por país', async () => {
  await page.fill('.search-input', 'peru');
  await page.waitForSelector('.search-results:not([hidden]) .sr-item, .search-results:not([hidden]) [data-id]');
  assert.ok((await page.evaluate(() => __app.ui.matches.size)) >= 1);
  await page.keyboard.press('Escape');
});

await step('ficha: fecha de nacimiento con día, mes y año', async () => {
  const now = new Date();
  const id = await page.evaluate(() => __app.store.graph.persons.find((x) => x.firstName === 'Lucía').id);
  await page.evaluate((id) => __app.openPerson(id), id);
  await page.click('.person-modal [data-tab=edit]');
  await page.selectOption('.person-modal [name=birthDay]', String(now.getDate()));
  await page.selectOption('.person-modal [name=birthMonth]', String(now.getMonth() + 1));
  await page.fill('.person-modal [name=birthYear]', '1992');
  await page.click('.person-modal .edit-form [type=submit]');
  await page.waitForSelector('.person-modal .pm-content dl');
  const months = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
  assert.match(await page.textContent('.person-modal .pm-content'), new RegExp(`${now.getDate()} de ${months[now.getMonth()]} de 1992`));
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.querySelector('.modal-overlay:not(.closing)'));
});

await step('calendario: cumpleaños de hoy en la celda de hoy y en "próximos"', async () => {
  await page.click('[data-view=calendar]');
  await page.waitForSelector('.cal-wrap:not([hidden]) .cal-grid');
  const today = await page.textContent('.cal-cell.today');
  assert.match(today, /Lucía/);
  const age = new Date().getFullYear() - 1992;
  const side = await page.textContent('.cal-side');
  assert.match(side, new RegExp(`Lucía Fernández Ruiz`));
  assert.match(side, new RegExp(`Cumple ${age} años · ¡hoy!`));
});

await step('calendario: natalicios y aniversarios de fallecimiento', async () => {
  // Antonio (fallecido en 1931): buscar su mes de fallecimiento.
  const a = await page.evaluate(() => { const p = __app.store.graph.persons.find((x) => x.firstName === 'Antonio'); return { m: p.deathMonth, y: p.deathYear, bm: p.birthMonth }; });
  assert.ok(a.m && a.bm);
  const now = new Date();
  let diff = (a.m - (now.getMonth() + 1) + 12) % 12;
  for (let i = 0; i < diff; i++) await page.click('[data-cal=next]');
  const agenda = await page.textContent('.cal-agenda');
  assert.match(agenda, new RegExp(`Antonio Fernández Gil.*✝ ${(now.getFullYear() + ((now.getMonth() + 1 + diff) > 12 ? 1 : 0)) - a.y} años de su fallecimiento`, 's'));
  await page.click('[data-cal=today]');
  assert.ok(await page.locator('.cal-cell.today').count());
});

await step('calendario: respeta el filtro de etiquetas', async () => {
  const before = await page.locator('.cal-agenda .cal-item').count();
  await page.click('[data-act=filters]');
  await page.click('.filter-pop .tag-chip[data-kind=surname][data-key="ruiz"]');
  await page.click('.filter-pop [data-done]');
  const names = await page.locator('.cal-agenda .ci-text b').allTextContents();
  assert.ok(names.every((n) => /Ruiz/.test(n)));
  assert.ok(names.length <= before);
  await page.click('.tag-bar [data-act=clear-tags]');
});

await step('calendario: descargar .ics con fechas anuales', async () => {
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('[data-cal=ics]')]);
  const text = await (await import('node:fs/promises')).readFile(await dl.path(), 'utf8');
  assert.match(dl.suggestedFilename(), /\.ics$/);
  assert.match(text, /BEGIN:VCALENDAR/);
  assert.match(text, /RRULE:FREQ=YEARLY/);
  assert.match(text, /Cumpleaños de Lucía Fernández Ruiz/);
  const nEvents = (text.match(/BEGIN:VEVENT/g) || []).length;
  assert.ok(nEvents > 40);
  await page.screenshot({ path: '/tmp/claude-0/s/849975352064/scratchpad/cal.png' });
});

await step('mapa "Dónde viven": marcadores verdes de quienes viven, por residencia', async () => {
  await page.click('[data-view=map]');
  await page.waitForSelector('.map-wrap:not([hidden]) .map-kind');
  assert.equal(await page.getAttribute('[data-map-kind=birth]', 'aria-selected'), 'true');
  await page.click('[data-map-kind=live]');
  await page.waitForFunction(() => !__app.mapView.geocoding && document.querySelectorAll('.map-pin.live').length > 0, null, { timeout: 30000 });
  assert.equal(await page.locator('.map-pin.birth').count(), 0);
  // Coordenadas de residencia guardadas en las fichas (por el editor).
  const r = await page.evaluate(() => {
    const ps = __app.store.graph.persons;
    return { geo: ps.filter((p) => p.liveGeo).length, deadWithGeo: ps.filter((p) => p.deceased && p.liveGeo).length, londres: ps.filter((p) => p.liveCountry === 'Reino Unido').length };
  });
  assert.ok(r.geo > 5);
  assert.equal(r.deadWithGeo, 0);
  const sum = await page.evaluate(() => [...document.querySelectorAll('.map-pin span')].reduce((a, s) => a + Number(s.textContent), 0));
  const expect = await page.evaluate(() => __app.store.graph.persons.filter((p) => !p.deceased && p.liveGeo).length);
  assert.equal(sum, expect);
  // Marcador de Londres: lista "viven aquí".
  await page.locator('.map-pin[title^="Londres"]').click();
  await page.waitForSelector('.leaflet-popup .mp-sub');
  assert.match(await page.textContent('.leaflet-popup .mp-sub'), new RegExp(`${r.londres} personas viven aquí`));
  await page.screenshot({ path: '/tmp/claude-0/s/849975352064/scratchpad/map-live.png' });
  await page.click('[data-map-kind=birth]');
  await page.waitForFunction(() => document.querySelectorAll('.map-pin.birth').length > 0);
  await page.click('[data-view=tree]');
});

await step('filtro "Vive en" (solo personas vivas)', async () => {
  await page.click('[data-act=filters]');
  await page.fill('.filter-pop .fp-search input', 'miami');
  await page.click('.filter-pop .tag-chip[data-kind=live]');
  const names = await page.evaluate(() => __app.store.graph.persons.filter((p) => __app.ui.tagMatches.has(p.id)).map((p) => p.firstName));
  assert.deepEqual(names, ['Javier']);
  await page.click('.filter-pop [data-clear]');
  await page.click('.filter-pop [data-done]');
});

await step('formulario: "Vive en" se oculta si la persona falleció', async () => {
  const id = await page.evaluate(() => __app.store.graph.persons.find((x) => x.firstName === 'Diego').id);
  await page.evaluate((id) => __app.openPerson(id), id);
  assert.match(await page.textContent('.person-modal .pm-content'), /Vive en\s*Londres, Reino Unido/);
  await page.click('.person-modal [data-tab=edit]');
  assert.equal(await page.inputValue('.person-modal [name=livePlace]'), 'Londres');
  assert.equal(await page.inputValue('.person-modal [name=liveCountry]'), 'Reino Unido');
  assert.ok(await page.isVisible('.person-modal [name=livePlace]'));
  await page.check('.person-modal [name=deceased]');
  assert.ok(!(await page.isVisible('.person-modal [name=livePlace]')));
  await page.keyboard.press('Escape');
  await page.waitForTimeout(150);
  // Descartar cambios si pregunta.
  if (await page.locator('.confirm-dialog, .modal:has-text("Descartar")').count()) await page.click('.modal-actions .btn-danger, .modal-actions button:has-text("Descartar")');
  await page.waitForFunction(() => !document.querySelector('.modal-overlay:not(.closing)'));
  assert.equal(await page.evaluate(() => __app.store.graph.persons.find((x) => x.firstName === 'Diego').deceased), false);
});

const PDF = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n');

await step('libros: la demostración muestra los libros en la ficha y en la tarjeta', async () => {
  assert.ok((await page.locator('.ft .book-badge').count()) >= 2);
  const id = await page.evaluate(() => __app.store.graph.persons.find((x) => x.firstName === 'Laura').id);
  await page.evaluate((id) => __app.openPerson(id), id);
  await page.waitForSelector('.person-modal .books');
  assert.match(await page.textContent('.person-modal .books'), /Cuentos de la Bahía.*2009/s);
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.querySelector('.modal-overlay:not(.closing)'));
});

await step('libros: agregar un libro subiendo su PDF y abrirlo', async () => {
  const id = await page.evaluate(() => __app.store.graph.persons.find((x) => x.firstName === 'Lucía').id);
  await page.evaluate((id) => __app.openPerson(id), id);
  await page.click('.person-modal [data-book-add]');
  await page.waitForSelector('.book-form');
  await page.fill('.book-form [name=title]', 'Raíces de la familia');
  await page.fill('.book-form [name=year]', '2024');
  await page.fill('.book-form [name=description]', 'Historia de los Fernández.');
  // Un archivo que no es PDF se rechaza.
  await page.setInputFiles('.book-form [name=file]', { name: 'nota.txt', mimeType: 'text/plain', buffer: Buffer.from('hola') });
  await page.click('.book-form [type=submit]');
  await page.waitForSelector('.book-form .form-error:not([hidden])');
  await page.setInputFiles('.book-form [name=file]', { name: 'raices.pdf', mimeType: 'application/pdf', buffer: PDF });
  await page.click('.book-form [type=submit]');
  await page.waitForSelector('.book-form', { state: 'detached' });
  await page.waitForSelector('.person-modal .book-item:has-text("Raíces de la familia")');
  const book = await page.evaluate((id) => __app.store.graph.person(id).books[0], id);
  assert.match(book.fileId, /^bk_/);
  assert.equal(book.year, 2024);
  const blob = await page.evaluate(async (b) => { const x = await __app.adapter.getPhoto(__app.meta.id, b); return { size: x.size, type: x.type }; }, book.fileId);
  assert.equal(blob.size, PDF.length);
  assert.equal(blob.type, 'application/pdf');
  // Se abre en una pestaña nueva (Chromium sin interfaz lo descarga en vez de mostrarlo).
  const opened = new Promise((resolve) => page.context().once('page', (pg) => {
    pg.once('download', (d) => resolve({ pg, d }));
    pg.once('framenavigated', (f) => f.url().startsWith('blob:') && resolve({ pg }));
  }));
  await page.click('.person-modal [data-book-open]');
  const { pg: popup, d: dl } = await opened;
  if (dl) assert.equal((await (await import('node:fs/promises')).readFile(await dl.path())).length, PDF.length);
  else await popup.waitForURL(/^blob:/, { timeout: 5000, waitUntil: 'commit' });
  await popup.close();
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.querySelector('.modal-overlay:not(.closing)'));
});

await step('libros: biblioteca familiar con todos los libros', async () => {
  await page.click('[data-act=more]');
  await page.click('.menu-item:has-text("Biblioteca familiar (3)")');
  await page.waitForSelector('.lib-row');
  assert.equal(await page.locator('.lib-row').count(), 3);
  assert.match(await page.locator('.modal:has(.lib-row)').textContent(), /Raíces de la familia.*Lucía Fernández Ruiz/s);
  await page.screenshot({ path: '/tmp/claude-0/s/849975352064/scratchpad/library.png' });
  await page.locator('.lib-row:has-text("Cuentos de la Bahía") .lib-author').click();
  await page.waitForSelector('.person-modal .books');
  assert.match(await page.textContent('.person-modal'), /Laura/);
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.querySelector('.modal-overlay:not(.closing)'));
});

await step('libros: quitar un libro borra también su PDF', async () => {
  const id = await page.evaluate(() => __app.store.graph.persons.find((x) => x.firstName === 'Lucía').id);
  const fileId = await page.evaluate((id) => __app.store.graph.person(id).books[0].fileId, id);
  await page.evaluate((id) => __app.openPerson(id), id);
  await page.click('.person-modal [data-book-del]');
  await page.click('.modal-actions .btn-danger');
  await page.waitForFunction((id) => __app.store.graph.person(id).books.length === 0, id);
  await page.waitForFunction(async (f) => !(await __app.adapter.getPhoto(__app.meta.id, f)), fileId);
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.querySelector('.modal-overlay:not(.closing)'));
});

await step('equipo de fútbol (lista para elegir) y número de contacto con WhatsApp', async () => {
  const id = await page.evaluate(() => __app.store.graph.persons.find((x) => x.firstName === 'Lucía').id);
  await page.evaluate((id) => __app.openPerson(id), id);
  await page.click('.person-modal [data-tab=edit]');
  assert.equal(await page.inputValue('.person-modal [name=team]'), 'Real Madrid');
  const options = await page.$$eval('#dl-teams option', (o) => o.map((x) => x.value));
  assert.ok(options.includes('Atlético Nacional') && options.includes('Millonarios'));
  assert.equal(options.filter((o) => o === 'Real Madrid').length, 1); // sin repetir los ya usados
  await page.fill('.person-modal [name=team]', 'Atlético Nacional');
  await page.fill('.person-modal [name=phone]', '+57 300 123 4567<script>');
  await page.click('.person-modal .edit-form [type=submit]');
  await page.waitForSelector('.person-modal .pm-content dl');
  const txt = await page.textContent('.person-modal .pm-content');
  assert.match(txt, /Equipo de fútbol\s*⚽ Atlético Nacional/);
  assert.equal(await page.getAttribute('.person-modal .contact-tel', 'href'), 'tel:+573001234567');
  assert.equal(await page.getAttribute('.person-modal .wa-btn', 'href'), 'https://wa.me/573001234567');
  assert.equal(await page.textContent('.person-modal .contact-tel'), '+57 300 123 4567');
  await page.screenshot({ path: '/tmp/claude-0/s/849975352064/scratchpad/team.png' });
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.querySelector('.modal-overlay:not(.closing)'));
  // Filtro por equipo
  await page.click('[data-act=filters]');
  await page.click('.filter-pop .tag-chip[data-kind=team][data-key="atletico de madrid"]');
  const fans = await page.evaluate(() => __app.store.graph.persons.filter((p) => __app.ui.tagMatches.has(p.id)).map((p) => p.team));
  assert.ok(fans.length === 3 && fans.every((t) => t === 'Atlético de Madrid'));
  await page.click('.filter-pop [data-clear]');
  await page.click('.filter-pop [data-done]');
});

await step('foto: recortar al subir (mover, acercar, cancelar)', async () => {
  // Imagen apaisada 300×100: rojo | verde | azul.
  const png = await page.evaluate(async () => {
    const c = document.createElement('canvas');
    c.width = 300; c.height = 100;
    const x = c.getContext('2d');
    ['#ff0000', '#00ff00', '#0000ff'].forEach((col, i) => { x.fillStyle = col; x.fillRect(i * 100, 0, 100, 100); });
    return c.toDataURL('image/png').split(',')[1];
  });
  const file = { name: 'tres.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') };
  const id = await page.evaluate(() => __app.store.graph.persons.find((x) => x.firstName === 'Mateo').id);
  await page.evaluate((id) => __app.openPerson(id), id);
  await page.click('.person-modal [data-tab=edit]');
  // Cancelar no cambia nada.
  await page.setInputFiles('.person-modal [name=photo]', file);
  await page.waitForSelector('.crop-modal .crop-stage');
  await page.click('.crop-modal [data-cancel]');
  await page.waitForSelector('.crop-modal', { state: 'detached' });
  assert.equal(await page.locator('.person-modal .photo-preview img').count(), 0);
  // Arrastrar a la izquierda hasta el tope → queda la parte azul.
  await page.setInputFiles('.person-modal [name=photo]', file);
  await page.waitForSelector('.crop-modal .crop-stage');
  const box = await page.locator('.crop-stage').boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x - 400, box.y + box.height / 2, { steps: 8 });
  await page.mouse.up();
  await page.locator('.crop-zoom').fill('2'); // acercar
  await page.screenshot({ path: '/tmp/claude-0/s/849975352064/scratchpad/crop.png' });
  await page.click('.crop-modal [data-crop-ok]');
  await page.waitForSelector('.crop-modal', { state: 'detached' });
  await page.waitForSelector('.person-modal .photo-preview img');
  await page.click('.person-modal .edit-form [type=submit]');
  await page.waitForSelector('.person-modal .pm-avatar img');
  const px = await page.evaluate(async (id) => {
    const p = __app.store.graph.person(id);
    const blob = await __app.adapter.getPhoto(__app.meta.id, p.photoId);
    const bmp = await createImageBitmap(blob);
    const c = document.createElement('canvas');
    c.width = bmp.width; c.height = bmp.height;
    const x = c.getContext('2d');
    x.drawImage(bmp, 0, 0);
    const d = (u, v) => [...x.getImageData(Math.floor(bmp.width * u), Math.floor(bmp.height * v), 1, 1).data].slice(0, 3);
    return { w: bmp.width, h: bmp.height, left: d(0.05, 0.5), right: d(0.95, 0.5) };
  }, id);
  assert.equal(px.w, px.h, 'foto cuadrada');
  for (const c of [px.left, px.right]) assert.ok(c[2] > 200 && c[0] < 60 && c[1] < 60, `azul esperado: ${c}`);
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.querySelector('.modal-overlay:not(.closing)'));
});

await step('foto: se ve grande en la tarjeta y al tocarla se abre en grande', async () => {
  const id = await page.evaluate(() => __app.store.graph.persons.find((x) => x.firstName === 'Mateo').id);
  const w = await page.evaluate((id) => Number(document.querySelector(`.tree-svg .node[data-id="${id}"] image`).getAttribute('width')), id);
  assert.ok(w >= 70, `foto de la tarjeta: ${w}px`);
  await page.evaluate((id) => __app.openPerson(id), id);
  assert.ok((await page.locator('.modal-overlay:not(.closing) .person-modal .pm-avatar .avatar').boundingBox()).width >= 110);
  await page.click('.modal-overlay:not(.closing) .person-modal [data-act=photo]');
  await page.click('.menu-item:has-text("Ver foto en grande")');
  await page.waitForSelector('.photo-view .pv img');
  assert.ok((await page.locator('.photo-view .pv img').boundingBox()).width > 300);
  await page.click('.photo-view .pv img');
  await page.waitForSelector('.photo-view', { state: 'detached' });
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.querySelector('.modal-overlay:not(.closing)'));
});

await step('aviso de cumpleaños de hoy al abrir', async () => {
  await page.evaluate(() => sessionStorage.clear());
  await page.goto(`http://localhost:${PORT}/?continue`); // reabre el mismo árbol
  await page.waitForFunction(() => window.__app?.store?.graph.persons.length > 40);
  await page.waitForSelector('.toast:has-text("Hoy:")');
  assert.match(await page.textContent('.toast:has-text("Hoy:")'), /Lucía/);
});

await step('sin errores en consola', async () => {
  assert.deepEqual(errors, []);
});

console.log(`\n${passed} pasos OK`);
await browser.close();
server.kill();
