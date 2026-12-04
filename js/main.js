/**
 * main.js — Punto de entrada. Elige el adaptador de almacenamiento y arranca la app.
 *
 * Tres modos:
 *  · Local (abriendo la carpeta con un servidor): cada navegador guarda sus
 *    propios árboles en IndexedDB.
 *  · Publicado (artefacto de claude.ai, existe `window.claude.use`): un único
 *    árbol compartido en la nube. Solo la persona dueña del artefacto puede
 *    editar (lo verifica el servidor); el resto lo ve en modo solo lectura y
 *    recibe los cambios en vivo.
 *  · GitHub Pages (<usuario>.github.io/<repo>/): página pública. Todos ven el
 *    árbol (data/arbol.json); solo quien entra con un token de GitHub con
 *    permiso de escritura en el repositorio puede editar (cada guardado es un
 *    commit). Ver js/storage/github.js y js/config.js.
 */
import { App } from './ui/app.js';
import { IndexedDBAdapter } from './storage/indexeddb.js';
import { MemoryAdapter } from './storage/adapter.js';
import { ClaudeDbAdapter } from './storage/claudeDb.js';
import { GitHubAdapter } from './storage/github.js';
import { isGitHubPages, githubRepo } from './config.js';
import { openLoginDialog, getSavedToken, clearToken } from './ui/login.js';
import { toast } from './ui/components.js';
import { downloadBlob, html } from './utils/dom.js';

const root = document.getElementById('app');

async function pickLocalAdapter() {
  if (IndexedDBAdapter.isAvailable()) {
    const idb = new IndexedDBAdapter();
    try {
      await idb.db();
      navigator.storage?.persist?.().catch(() => {}); // pide almacenamiento persistente
      return idb;
    } catch (err) {
      console.warn('IndexedDB no disponible, se usa memoria:', err);
    }
  }
  return new MemoryAdapter();
}

function gate(title, message) {
  root.innerHTML = String(html`<div class="gate"><div class="empty-card"><h3>${title}</h3><p class="muted">${message}</p></div></div>`);
}

async function startShared() {
  root.innerHTML = '<div class="gate"><p class="muted">Cargando el árbol…</p></div>';
  const [db, user, downloads] = await Promise.all([window.claude.use('db'), window.claude.use('user'), window.claude.use('downloads')]);
  if (!db) {
    gate('Inicia sesión para ver el árbol', 'Este árbol genealógico se comparte de forma privada. Inicia sesión en claude.ai y vuelve a abrir el enlace.');
    return null;
  }
  const canEdit = (await user?.isOwner?.()) ?? false;
  const saveFile = async (blob, filename) => {
    if (downloads) return downloads.save({ filename, data: blob });
    return downloadBlob(blob, filename);
  };
  const app = new App(root, new ClaudeDbAdapter(db), { shared: true, canEdit, saveFile });
  try {
    await app.start();
  } catch (err) {
    console.error(err);
    gate('No se pudo cargar el árbol', 'Revisa tu conexión y vuelve a abrir la página.');
  }
  return app;
}

async function startGitHub() {
  const cfg = githubRepo();
  let token = getSavedToken();
  let login = '';
  if (token) {
    try {
      login = await GitHubAdapter.verifyToken(cfg, token);
    } catch (err) {
      console.warn(err);
      if (err.status === 401 || err.status === 403 || err.status === 404) clearToken();
      token = null;
      toast(`No se pudo entrar como editor: ${err.message}`, { type: 'error', duration: 7000 });
    }
  }
  const adapter = new GitHubAdapter(cfg, token);
  adapter.savedLabel = 'Guardado en GitHub';
  const app = new App(root, adapter, {
    shared: true,
    canEdit: !!token,
    canPrint: true,
    editorName: login,
    onLogin: () => openLoginDialog(cfg, () => location.reload()),
    onLogout: async () => {
      try {
        await adapter.flushNow();
      } catch { /* se informa en la barra */ }
      clearToken();
      location.reload();
    },
  });
  try {
    await app.start();
    if (token) toast(`Modo editor: ${login}. Los cambios se publican en GitHub (tardan ~1 minuto en verse en la página).`, { type: 'success', duration: 6000 });
  } catch (err) {
    console.error(err);
    gate('No se pudo cargar el árbol', err.message);
  }
  return app;
}

/** Dentro de un iframe, el puente de claude.ai puede tardar un instante en aparecer. */
async function hasClaudeBridge() {
  const ok = () => typeof window.claude?.use === 'function';
  if (ok() || window === window.top) return ok();
  for (let i = 0; i < 15 && !ok(); i++) await new Promise((r) => setTimeout(r, 100));
  return ok();
}

let app;
if (await hasClaudeBridge()) {
  app = await startShared();
} else if (isGitHubPages()) {
  app = await startGitHub();
} else {
  app = new App(root, await pickLocalAdapter());
  app.start();
}
window.__app = app; // útil para depurar y para las pruebas automáticas
