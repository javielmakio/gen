/**
 * Prueba E2E del modo publicado (árbol compartido): simula el puente
 * `window.claude.use` con una base de datos en memoria compartida entre dos
 * pestañas (editor y visitante) y comprueba que:
 *  · el editor puede crear y editar, y los datos llegan a la "nube";
 *  · el visitante no ve controles de edición, no puede escribir y recibe
 *    los cambios en vivo.
 *
 *   node tests/e2e/shared.mjs
 */
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const root = fileURLToPath(new URL('../..', import.meta.url));
const PORT = 8600 + Math.floor(Math.random() * 300);
const BASE = `http://localhost:${PORT}/`;
const server = spawn(process.execPath, ['scripts/serve.mjs'], { cwd: root, env: { ...process.env, PORT: String(PORT) }, stdio: 'ignore' });
await new Promise((r) => setTimeout(r, 600));

/** "Servidor" de base de datos simulado: vive en Node y se expone a cada pestaña. */
const docs = new Map();
const listeners = new Set();
const notify = () => listeners.forEach((fn) => fn());

// Código inyectado en la página: implementa la API db sobre funciones expuestas.
const bridge = (owner) => {
  const snapDoc = (path, data) => ({ id: path.split('/').pop(), exists: data != null, data: () => data });
  const subs = [];
  window.__dbChanged = () => subs.forEach((f) => f());
  const db = {
    doc(path) {
      return {
        get: async () => snapDoc(path, await window.__dbGet(path)),
        set: async (data) => {
          if (!owner) throw Object.assign(new Error('permission denied'), { code: 'permission_denied' });
          await window.__dbSet(path, JSON.stringify(data));
        },
        delete: async () => {
          if (!owner) throw Object.assign(new Error('permission denied'), { code: 'permission_denied' });
          await window.__dbSet(path, null);
        },
        onSnapshot(cb) {
          const f = async () => cb(snapDoc(path, await window.__dbGet(path)));
          subs.push(f);
          f();
          return () => subs.splice(subs.indexOf(f), 1);
        },
      };
    },
    collection(name) {
      const get = async () => ({ docs: (await window.__dbList(name)).map(([p, d]) => snapDoc(p, d)) });
      return {
        get,
        onSnapshot(cb) {
          const f = async () => cb(await get());
          subs.push(f);
          f();
          return () => subs.splice(subs.indexOf(f), 1);
        },
      };
    },
  };
  const saved = [];
  window.__saved = saved;
  const ns = {
    db,
    user: { isOwner: async () => owner, canEdit: async () => owner },
    downloads: { save: async ({ filename, data }) => saved.push({ filename, size: data.size }) },
  };
  window.claude = { use: async (name) => ns[name] ?? null };
};

const browser = await chromium.launch();
const errors = [];
async function openAs(owner) {
  const ctx = await browser.newContext({ viewport: { width: 1360, height: 860 } });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.exposeFunction('__dbGet', (p) => docs.get(p) ?? null);
  await page.exposeFunction('__dbList', (name) => [...docs].filter(([p]) => p.startsWith(name + '/') && p.split('/').length === 2));
  await page.exposeFunction('__dbSet', (p, json) => {
    if (json == null) docs.delete(p);
    else docs.set(p, JSON.parse(json));
    setTimeout(notify, 10);
  });
  await page.addInitScript(bridge, owner);
  await page.goto(BASE);
  listeners.add(() => page.evaluate(() => window.__dbChanged?.()).catch(() => {}));
  return page;
}

let passed = 0;
const step = async (name, fn) => {
  await fn();
  passed++;
  console.log(`  ✓ ${name}`);
};

console.log('Pruebas E2E · modo publicado');
const editor = await openAs(true);
const viewer = await openAs(false);

await step('editor: árbol vacío con opciones (agregar, ejemplo, importar)', async () => {
  await editor.waitForSelector('.empty-state:not([hidden]) [data-act=load-demo]');
  assert.equal(await editor.textContent('.save-state'), 'Guardado en la nube');
  assert.ok(docs.has('meta/tree'));
});

await step('visitante: "en construcción", sin botones de edición', async () => {
  await viewer.waitForSelector('.empty-state:not([hidden])');
  assert.match(await viewer.textContent('.empty-state'), /en construcción/);
  assert.equal(await viewer.locator('[data-act=add], [data-act=undo], [data-act=load-demo]').count(), 0);
  assert.equal(await viewer.textContent('.save-state'), 'Solo lectura');
});

await step('editor: cargar ejemplo lo guarda en la nube', async () => {
  await editor.click('[data-act=load-demo]');
  await editor.waitForFunction(() => __app.store?.graph.persons.length > 40);
  await editor.waitForFunction(() => document.querySelector('.save-state').textContent === 'Guardado en la nube');
  assert.ok([...docs.keys()].filter((k) => k.startsWith('persons/')).length > 40);
});

await step('visitante: recibe los cambios en vivo', async () => {
  await viewer.waitForFunction(() => __app.store.graph.persons.length > 40, null, { timeout: 8000 });
  await viewer.waitForSelector('.empty-state[hidden]', { state: 'attached' });
});

await step('editor: editar un nombre llega al visitante', async () => {
  const id = await editor.evaluate(() => __app.meta.homePersonId);
  await editor.evaluate((id) => __app.store.transact('t', (d) => d.put('persons', { ...d.get('persons', id), nickname: 'Luli' })), id);
  await viewer.waitForFunction((id) => __app.store.graph.person(id).nickname === 'Luli', id, { timeout: 8000 });
});

await step('visitante: ficha sin edición, sin arrastre ni atajos', async () => {
  const id = await viewer.evaluate(() => __app.meta.homePersonId);
  await viewer.evaluate((id) => __app.select(id), id);
  await viewer.click(`[data-id="${id}"] .card-bg, g[data-id="${id}"]`, { force: true }).catch(() => {});
  await viewer.evaluate((id) => (document.querySelector('.person-modal') ? null : import('./js/ui/personModal.js').then((m) => m.openPersonModal(__app, id))), id);
  await viewer.waitForSelector('.person-modal');
  assert.equal(await viewer.locator('.person-modal [data-tab=edit], .person-modal [data-act=delete], .person-modal [data-add], .person-modal [data-unlink], .person-modal select').count(), 0);
  await viewer.click('.person-modal [data-tab=relations]');
  assert.equal(await viewer.locator('.person-modal select, .person-modal [data-unlink]').count(), 0);
  await viewer.keyboard.press('Escape');
  await viewer.waitForSelector('.modal-overlay', { state: 'detached' }).catch(() => {});
  assert.equal(await viewer.evaluate(() => __app.view.readOnly), true);
  await viewer.keyboard.press('n');
  assert.equal(await viewer.locator('.add-modal').count(), 0);
});

await step('visitante: cualquier intento de escribir se bloquea', async () => {
  const before = JSON.stringify([...docs]);
  const r = await viewer.evaluate(() => __app.store.transact('x', (d) => d.del('persons', __app.meta.homePersonId)));
  assert.equal(r, null);
  await viewer.evaluate(() => __app.adapter.applyChanges('main', { persons: { put: [], del: [__app.meta.homePersonId] }, unions: { put: [], del: [] }, links: { put: [], del: [] } }).catch((e) => e.code));
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(JSON.stringify([...docs]), before);
});

await step('visitante: puede buscar, resaltar y descargar imagen', async () => {
  await viewer.fill('.search-input', 'lucia');
  await viewer.waitForSelector('.search-results:not([hidden])');
  await viewer.keyboard.press('Escape');
  await viewer.click('[data-act=export]');
  const items = await viewer.locator('.menu .menu-item').allTextContents();
  assert.ok(items.some((t) => /PNG/.test(t)));
  assert.ok(!items.some((t) => /JSON|Imprimir/.test(t)));
  await viewer.click('.menu .menu-item:has-text("PNG")');
  await viewer.waitForFunction(() => window.__saved.length === 1, null, { timeout: 10000 });
  assert.match(await viewer.evaluate(() => window.__saved[0].filename), /\.png$/);
});

await step('editor: exportar JSON usa la descarga del artefacto', async () => {
  await editor.click('[data-act=export]');
  await editor.click('.menu .menu-item:has-text("Solo datos")');
  await editor.waitForFunction(() => window.__saved.length === 1);
});

await step('recargar como visitante conserva los datos', async () => {
  await viewer.reload();
  await viewer.waitForFunction(() => window.__app?.store?.graph.persons.length > 40);
  await new Promise((r) => setTimeout(r, 700)); // deja vencer cualquier guardado pendiente
  assert.match(await viewer.inputValue('.tree-name'), /Fernández/);
  assert.equal(await viewer.evaluate(() => __app.meta.homePersonId), await editor.evaluate(() => __app.meta.homePersonId));
  await viewer.screenshot({ path: '/tmp/claude-0/s/849975352064/scratchpad/viewer.png' });
});

await step('sin errores en consola', async () => {
  assert.deepEqual(errors, []);
});

console.log(`\n${passed} pasos OK`);
await browser.close();
server.kill();
