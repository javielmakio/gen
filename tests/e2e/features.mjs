/**
 * Prueba E2E de: apellidos en dos casillas, lugar + país de nacimiento,
 * filtro por etiquetas, numeración de generaciones (desde Gen 1) y mapa.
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

const COORDS = { madrid: [40.4, -3.7], toledo: [39.86, -4.02], sevilla: [37.39, -5.98], 'lima': [-12.05, -77.04], 'bogotá': [4.71, -74.07] };
let geoCalls = 0;

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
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
  assert.equal(sections.length, 3);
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
  await page.waitForTimeout(200);
  await page.locator('.map-pin').first().click();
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

await step('sin errores en consola', async () => {
  assert.deepEqual(errors, []);
});

console.log(`\n${passed} pasos OK`);
await browser.close();
server.kill();
