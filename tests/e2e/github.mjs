/**
 * Prueba E2E del modo GitHub Pages con un GitHub simulado (page.route):
 *  · el visitante ve el árbol en solo lectura, sin controles de edición;
 *  · un token inválido o sin permiso es rechazado;
 *  · el editor entra con su token, edita, y cada tanda de cambios se guarda
 *    como un commit con data/arbol.json y las fotos;
 *  · el visitante ve lo publicado al recargar.
 *
 *   node tests/e2e/github.mjs
 */
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const root = fileURLToPath(new URL('../..', import.meta.url));
const PORT = 8900 + Math.floor(Math.random() * 300);
const BASE = `http://localhost:${PORT}/?github`;
const server = spawn(process.execPath, ['scripts/serve.mjs'], { cwd: root, env: { ...process.env, PORT: String(PORT) }, stdio: 'ignore' });
await new Promise((r) => setTimeout(r, 600));

/* ───── GitHub simulado ───── */
const GOOD = 'github_pat_GOOD_aaaaaaaaaaaaaaaaaaaaaaaaaa';
const READONLY = 'github_pat_READONLY_aaaaaaaaaaaaaaaaaaaaaa';
const files = new Map(); // path → Buffer (estado de la punta de la rama)
const blobs = new Map(); // sha → Buffer
const trees = new Map(); // sha → Map(path → Buffer)
const commits = new Map(); // sha → { tree, parents, message }
const sha = (x) => createHash('sha1').update(x).digest('hex');
const treeSha = (m) => sha(JSON.stringify([...m].sort().map(([p, b]) => [p, sha(b)])));
const t0 = new Map();
trees.set(treeSha(t0), t0);
let head = sha('c0');
commits.set(head, { tree: treeSha(t0), parents: [], message: 'init' });
let commitCount = 0;
let blobsDenied = false; // simula un token fine-grained que no puede crear blobs

async function handleApi(route) {
  const req = route.request();
  const url = new URL(req.url());
  const auth = req.headers().authorization || '';
  const token = auth.replace('Bearer ', '');
  const json = (status, body) => route.fulfill({ status, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(body) });
  const p = decodeURIComponent(url.pathname);
  const method = req.method();
  if (method === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
  if (![GOOD, READONLY].includes(token)) return json(401, { message: 'Bad credentials' });
  if (p === '/user') return json(200, { login: token === GOOD ? 'javielmakio' : 'primo' });
  const base = '/repos/javielmakio/gen';
  if (p === base) return json(200, { permissions: { push: token === GOOD, pull: true } });
  const write = method !== 'GET';
  if (write && token !== GOOD) return json(403, { message: 'Resource not accessible by personal access token' });
  if (p.startsWith(`${base}/contents/`) && method === 'PUT') {
    const path = p.slice(`${base}/contents/`.length);
    const body = req.postDataJSON();
    if (files.has(path) && body.sha !== sha(files.get(path))) return json(409, { message: 'sha mismatch' });
    const m = new Map(trees.get(commits.get(head).tree));
    m.set(path, Buffer.from(body.content, 'base64'));
    const t = treeSha(m);
    trees.set(t, m);
    const c = sha(path + Math.random());
    commits.set(c, { tree: t, parents: [head], message: body.message });
    head = c;
    files.clear();
    for (const [k, v] of m) files.set(k, v);
    commitCount++;
    return json(201, { content: { path }, commit: { sha: c } });
  }
  if (p.startsWith(`${base}/contents/`)) {
    const path = p.slice(`${base}/contents/`.length);
    const ref = url.searchParams.get('ref');
    const tree = ref && commits.has(ref) ? trees.get(commits.get(ref).tree) : files;
    if (!tree.has(path)) return json(404, { message: 'Not Found' });
    if ((req.headers().accept || '').includes('raw')) return route.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*' }, body: tree.get(path) });
    return json(200, { path, sha: sha(tree.get(path)) });
  }
  if (p === `${base}/git/ref/heads/claude/brave-johnson-ch0ck8`) return json(200, { object: { sha: head } });
  if (p.startsWith(`${base}/git/commits/`) && method === 'GET') return json(200, { tree: { sha: commits.get(p.split('/').pop()).tree } });
  const body = req.postDataJSON();
  if (p === `${base}/git/blobs` && blobsDenied) return json(403, { message: 'Resource not accessible by personal access token' });
  if (p === `${base}/git/blobs`) {
    const buf = Buffer.from(body.content, 'base64');
    const s = sha(buf);
    blobs.set(s, buf);
    return json(201, { sha: s });
  }
  if (p === `${base}/git/trees`) {
    const m = new Map(trees.get(body.base_tree));
    for (const e of body.tree) {
      if (e.sha === null) m.delete(e.path);
      else m.set(e.path, e.content != null ? Buffer.from(e.content) : blobs.get(e.sha));
    }
    const s = treeSha(m);
    trees.set(s, m);
    return json(201, { sha: s });
  }
  if (p === `${base}/git/commits`) {
    const s = sha(JSON.stringify(body) + Math.random());
    commits.set(s, body);
    return json(201, { sha: s });
  }
  if (p === `${base}/git/refs/heads/claude/brave-johnson-ch0ck8`) {
    if (commits.get(body.sha).parents[0] !== head) return json(422, { message: 'Update is not a fast forward' });
    head = body.sha;
    files.clear();
    for (const [k, v] of trees.get(commits.get(head).tree)) files.set(k, v);
    commitCount++;
    return json(200, { object: { sha: head } });
  }
  return json(404, { message: `no simulado: ${method} ${p}` });
}

/** La página publicada sirve data/… desde la punta de la rama. */
async function handleData(route) {
  const path = new URL(route.request().url()).pathname.slice(1);
  if (!files.has(path)) return route.fulfill({ status: 404, body: 'Not found' });
  return route.fulfill({ status: 200, contentType: path.endsWith('.json') ? 'application/json' : path.endsWith('.pdf') ? 'application/pdf' : 'image/jpeg', body: files.get(path) });
}

const browser = await chromium.launch();
const errors = [];
async function newPage() {
  const ctx = await browser.newContext({ viewport: { width: 1360, height: 860 } });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && !/401|403|Failed to load resource/.test(m.text()) && errors.push(m.text()));
  await page.route('https://api.github.com/**', handleApi);
  await page.route(`http://localhost:${PORT}/data/**`, handleData);
  return page;
}

let passed = 0;
const step = async (name, fn) => {
  await fn();
  passed++;
  console.log(`  ✓ ${name}`);
};

console.log('Pruebas E2E · GitHub Pages');
const visitor = await newPage();
const editor = await newPage();

await step('visitante: árbol en construcción, sin edición, con candado de editor', async () => {
  await visitor.goto(BASE);
  await visitor.waitForSelector('.empty-state:not([hidden])');
  assert.match(await visitor.textContent('.empty-state'), /en construcción/);
  assert.equal(await visitor.locator('[data-act=add]').count(), 0);
  assert.equal(await visitor.locator('[data-act=login]').count(), 1);
});

await step('token inválido y token sin permiso son rechazados', async () => {
  await editor.goto(BASE);
  await editor.click('[data-act=login]');
  await editor.fill('.login-form [name=token]', 'github_pat_MALO');
  await editor.click('.login-form [type=submit]');
  await editor.waitForSelector('.login-form .form-error:not([hidden])');
  assert.match(await editor.textContent('.login-form .form-error'), /no parece un token/);
  await editor.fill('.login-form [name=token]', 'github_pat_00000000000000000000000000');
  await editor.click('.login-form [type=submit]');
  await editor.waitForFunction(() => /no reconoce/.test(document.querySelector('.login-form .form-error').textContent));
  await editor.fill('.login-form [name=token]', READONLY);
  await editor.click('.login-form [type=submit]');
  await editor.waitForFunction(() => /no tiene permiso/.test(document.querySelector('.login-form .form-error').textContent));
});

await step('editor: entra con su token y crea el árbol (commit en GitHub)', async () => {
  await editor.fill('.login-form [name=token]', GOOD);
  await editor.click('.login-form [type=submit]');
  await editor.waitForSelector('[data-act=load-demo]');
  assert.equal(await editor.locator('.ro-badge').count(), 0);
  await editor.click('[data-act=load-demo]');
  await editor.waitForFunction(() => __app.store?.graph.persons.length > 40);
  await editor.waitForFunction(() => document.querySelector('.save-state').textContent === 'Guardado en GitHub', null, { timeout: 15000 });
  const data = JSON.parse(files.get('data/arbol.json'));
  assert.ok(data.persons.length > 40);
  assert.match(data.tree.name, /Fernández/);
});

await step('editor: varios cambios seguidos se agrupan en un commit', async () => {
  const before = commitCount;
  await editor.evaluate(() => {
    const id = __app.meta.homePersonId;
    __app.store.transact('a', (d) => d.put('persons', { ...d.get('persons', id), nickname: 'Luli' }));
    __app.store.transact('b', (d) => d.put('persons', { ...d.get('persons', id), occupation: 'Ingeniera' }));
  });
  await editor.waitForFunction(() => document.querySelector('.save-state').textContent === 'Guardado en GitHub', null, { timeout: 15000 });
  assert.equal(commitCount, before + 1);
  const p = JSON.parse(files.get('data/arbol.json')).persons.find((x) => x.nickname === 'Luli');
  assert.equal(p.occupation, 'Ingeniera');
});

await step('editor: subir una foto la guarda en data/fotos/', async () => {
  const id = await editor.evaluate(() => __app.meta.homePersonId);
  const png = readFileSync(new URL('../../css/styles.css', import.meta.url)); // contenido cualquiera
  await editor.evaluate(async (id) => {
    const c = document.createElement('canvas');
    c.width = c.height = 40;
    c.getContext('2d').fillRect(0, 0, 40, 40);
    const blob = await new Promise((r) => c.toBlob(r, 'image/png'));
    const photoId = await __app.savePhoto(new File([blob], 'f.png', { type: 'image/png' }));
    __app.store.transact('foto', (d) => d.put('persons', { ...d.get('persons', id), photoId }));
  }, id);
  assert.ok(png.length);
  await editor.waitForFunction(() => document.querySelector('.save-state').textContent === 'Guardado en GitHub', null, { timeout: 15000 });
  assert.ok([...files.keys()].some((k) => k.startsWith('data/fotos/') && k.endsWith('.jpg')));
});

await step('editor: un libro en PDF se guarda en data/libros/', async () => {
  const id = await editor.evaluate(() => __app.meta.homePersonId);
  await editor.evaluate(async (id) => {
    const fileId = await __app.saveBookFile(new File(['%PDF-1.4 libro'], 'libro.pdf', { type: 'application/pdf' }));
    __app.store.transact('libro', (d) => d.put('persons', { ...d.get('persons', id), books: [{ id: 'b_1', title: 'Mi libro', year: 2020, description: '', fileId, url: null }] }));
  }, id);
  await editor.waitForFunction(() => document.querySelector('.save-state').textContent === 'Guardado en GitHub', null, { timeout: 15000 });
  const pdf = [...files.keys()].find((k) => /^data\/libros\/bk_[\w-]+\.pdf$/.test(k));
  assert.ok(pdf, [...files.keys()].join(', '));
  assert.equal(files.get(pdf).toString(), '%PDF-1.4 libro');
  const book = JSON.parse(files.get('data/arbol.json')).persons.find((x) => x.id === id).books[0];
  assert.equal(`data/libros/${book.fileId}.pdf`, pdf);
});

await step('editor: token sin permiso para blobs → la foto se sube igual (API de contenidos)', async () => {
  blobsDenied = true;
  const before = [...files.keys()].filter((k) => k.startsWith('data/fotos/')).length;
  const id = await editor.evaluate(() => __app.store.graph.persons.find((p) => p.id !== __app.meta.homePersonId && !p.photoId).id);
  await editor.evaluate(async (id) => {
    const c = document.createElement('canvas');
    c.width = c.height = 30;
    c.getContext('2d').fillRect(0, 0, 30, 30);
    const blob = await new Promise((r) => c.toBlob(r, 'image/png'));
    const photoId = await __app.savePhoto(new File([blob], 'g.png', { type: 'image/png' }));
    __app.store.transact('foto', (d) => d.put('persons', { ...d.get('persons', id), photoId }));
  }, id);
  await editor.waitForFunction(() => document.querySelector('.save-state').textContent === 'Guardado en GitHub', null, { timeout: 15000 });
  assert.equal([...files.keys()].filter((k) => k.startsWith('data/fotos/')).length, before + 1);
  const photoId = JSON.parse(files.get('data/arbol.json')).persons.find((x) => x.id === id).photoId;
  assert.ok(files.has(`data/fotos/${photoId}.jpg`));
  assert.equal(await editor.locator('.toast:has-text("Error al guardar")').count(), 0);
  blobsDenied = false;
});

await step('editor: recargar mantiene la sesión y los datos', async () => {
  await editor.reload();
  await editor.waitForFunction(() => window.__app?.store?.graph.persons.length > 40);
  assert.equal(await editor.evaluate(() => __app.canEdit), true);
});

await step('visitante: al recargar ve lo publicado (con foto), solo lectura', async () => {
  await visitor.reload();
  await visitor.waitForFunction(() => window.__app?.store?.graph.persons.length > 40);
  assert.equal(await visitor.evaluate(() => __app.canEdit), false);
  assert.equal(await visitor.evaluate(() => __app.photoUrls.size), 2);
  const nick = await visitor.evaluate(() => __app.store.graph.person(__app.meta.homePersonId).nickname);
  assert.equal(nick, 'Luli');
  // El visitante abre el PDF publicado (data/libros/…), sin poder editar libros.
  const home = await visitor.evaluate(() => __app.meta.homePersonId);
  await visitor.evaluate((id) => __app.openPerson(id), home);
  await visitor.waitForSelector('.person-modal .book-item:has-text("Mi libro")');
  assert.equal(await visitor.locator('.person-modal [data-book-add], .person-modal [data-book-edit], .person-modal [data-book-del]').count(), 0);
  const [popup] = await Promise.all([visitor.waitForEvent('popup'), visitor.click('.person-modal [data-book-open]')]);
  await popup.waitForURL(/\/data\/libros\/bk_[\w-]+\.pdf$/, { waitUntil: 'commit' }).catch(() => {});
  assert.match(popup.url(), /\/data\/libros\/bk_[\w-]+\.pdf$/);
  await popup.close();
  await visitor.keyboard.press('Escape');
  assert.equal(await visitor.locator('[data-act=add], [data-act=undo]').count(), 0);
  const before = commitCount;
  assert.equal(await visitor.evaluate(() => __app.store.transact('x', () => {})), null);
  await visitor.evaluate(() => __app.adapter.applyChanges('main', { persons: { put: [], del: [] }, unions: { put: [], del: [] }, links: { put: [], del: [] } }).catch((e) => e.status));
  assert.equal(commitCount, before);
});

await step('editor: salir del modo editor vuelve a solo lectura', async () => {
  await editor.click('[data-act=more]');
  await editor.click('.menu .menu-item:has-text("Salir del modo editor")');
  await editor.waitForLoadState('load');
  await editor.waitForFunction(() => window.__app?.store && __app.canEdit === false);
});

await step('sin errores en consola', async () => {
  assert.deepEqual(errors, []);
});

console.log(`\n${passed} pasos OK`);
await browser.close();
server.kill();
