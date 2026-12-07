/**
 * github.js — Adaptador para publicar el árbol en GitHub Pages.
 *
 * El árbol vive como archivos del repositorio:
 *   data/arbol.json        (formato de copia de seguridad, sin fotos)
 *   data/fotos/<id>.jpg    (una imagen por foto)
 *
 * · VISITANTES (sin token): leen esos archivos desde la propia página
 *   publicada. No pueden escribir: no hay nada que escribir sin credenciales.
 * · EDITOR (con token de GitHub con permiso de escritura): lee la versión
 *   más reciente desde la API de GitHub y guarda cada tanda de cambios como
 *   UN commit (API Git Data: blobs → tree → commit → ref). GitHub rechaza
 *   cualquier escritura de quien no tenga permiso en el repositorio.
 *
 * Los cambios se agrupan (unos segundos sin editar) para no crear un commit
 * por cada tecla. GitHub Pages tarda ~1 minuto en mostrar lo guardado.
 */
import { serializeTree, parseBackup } from './backup.js';
import { blobToDataURL } from '../utils/image.js';
import { BRAND } from '../config.js';

const API = 'https://api.github.com';
const KINDS = ['persons', 'unions', 'links'];
const FLUSH_DELAY = 2500;

export class GitHubError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

/** Promesa con resolve/reject expuestos. */
function deferred() {
  let resolve, reject;
  const promise = new Promise((a, b) => ((resolve = a), (reject = b)));
  promise.catch(() => {}); // se informa a quien la espere
  return { promise, resolve, reject };
}

export class GitHubAdapter {
  /**
   * @param {object} cfg  { owner, repo, branch, dataPath, photoDir }
   * @param {string|null} token  Token de GitHub (solo el editor).
   */
  constructor(cfg, token = null) {
    this.cfg = cfg;
    this.token = token;
    this.persistent = true;
    this.shared = true;
    this.batched = true; // App: los cambios se agrupan; no hace falta encadenarlos
    this.treeId = 'main';
    this.meta = null;
    this.maps = { persons: new Map(), unions: new Map(), links: new Map() };
    this.photoQueue = new Map(); // id → Blob | null (null = borrar)
    this._timer = null;
    this._pending = null;
    this._writing = Promise.resolve();
    this._dirty = false;
  }

  /* ───────────── API de GitHub ───────────── */

  async _api(path, { method = 'GET', body, accept = 'application/vnd.github+json' } = {}) {
    const headers = { Accept: accept, 'X-GitHub-Api-Version': '2022-11-28' };
    if (this.token) headers.Authorization = `Bearer ${this.token}`;
    if (body) headers['Content-Type'] = 'application/json';
    const res = await fetch(`${API}${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined, cache: 'no-store' });
    if (!res.ok) {
      let msg = res.statusText;
      try {
        msg = (await res.json()).message || msg;
      } catch { /* sin cuerpo */ }
      throw new GitHubError(msg, res.status);
    }
    if (accept.includes('raw')) return res;
    return res.status === 204 ? null : res.json();
  }

  _repoPath(rest = '') {
    return `/repos/${encodeURIComponent(this.cfg.owner)}/${encodeURIComponent(this.cfg.repo)}${rest}`;
  }

  _encPath(p) {
    return p.split('/').map(encodeURIComponent).join('/');
  }

  /**
   * Comprueba un token: debe pertenecer a alguien con permiso de escritura.
   * Devuelve el nombre de usuario o lanza GitHubError.
   */
  static async verifyToken(cfg, token) {
    const a = new GitHubAdapter(cfg, token);
    let user;
    try {
      user = await a._api('/user');
    } catch (err) {
      throw new GitHubError(err.status === 401 ? 'GitHub no reconoce esta clave: puede que esté incompleta (cópiala entera), que haya caducado o que la hayas borrado. Crea una nueva y pégala completa.' : `No se pudo conectar con GitHub: ${err.message}`, err.status);
    }
    const repo = await a._api(a._repoPath()).catch((err) => {
      throw new GitHubError(err.status === 404 ? `El token no tiene acceso al repositorio ${cfg.owner}/${cfg.repo}.` : err.message, err.status);
    });
    if (repo.permissions && !repo.permissions.push) throw new GitHubError(`La cuenta ${user.login} no tiene permiso para modificar ${cfg.owner}/${cfg.repo}.`, 403);
    return user.login;
  }

  /* ───────────── Lectura ───────────── */

  /** Texto de un archivo del repositorio (editor: API fresca; visitante: la página publicada). */
  async _readText(path) {
    if (this.token) {
      try {
        const res = await this._api(`${this._repoPath('/contents/')}${this._encPath(path)}?ref=${encodeURIComponent(this.cfg.branch)}`, { accept: 'application/vnd.github.raw+json' });
        return await res.text();
      } catch (err) {
        if (err.status === 404) return null;
        throw err;
      }
    }
    const res = await fetch(`${path}?v=${Date.now()}`, { cache: 'no-store' });
    if (res.status === 404) return null;
    if (!res.ok) throw new GitHubError(`No se pudo leer ${path} (${res.status})`, res.status);
    return res.text();
  }

  /** Ruta en el repositorio: fotos en data/fotos/<id>.jpg, libros (bk_…) en data/libros/<id>.pdf. */
  _pathFor(id) {
    return id.startsWith('bk_') ? `${this.cfg.bookDir || 'data/libros'}/${id}.pdf` : `${this.cfg.photoDir}/${id}.jpg`;
  }

  /**
   * Dirección para abrir un archivo (p. ej. el PDF de un libro).
   * Visitantes: el archivo publicado. Editor: el más reciente (puede no estar publicado aún).
   */
  async fileUrl(id) {
    const queued = this.photoQueue.get(id);
    if (queued) return URL.createObjectURL(queued);
    if (!this.token) return this._pathFor(id);
    const blob = await this._readPhoto(id);
    if (!blob) throw new GitHubError('No se encontró el archivo.', 404);
    return URL.createObjectURL(blob);
  }

  async _readPhoto(id) {
    const path = this._pathFor(id);
    const type = path.endsWith('.pdf') ? 'application/pdf' : 'image/jpeg';
    try {
      if (this.token) {
        const res = await this._api(`${this._repoPath('/contents/')}${this._encPath(path)}?ref=${encodeURIComponent(this.cfg.branch)}`, { accept: 'application/vnd.github.raw' });
        return new Blob([await res.arrayBuffer()], { type });
      }
      const res = await fetch(path);
      return res.ok ? await res.blob() : null;
    } catch {
      return null;
    }
  }

  async listTrees() {
    return this.meta ? [{ id: this.treeId, ...this.meta, personCount: this.maps.persons.size }] : [];
  }

  async loadTree() {
    const text = await this._readText(this.cfg.dataPath);
    if (text == null) {
      this.meta = null;
      KINDS.forEach((k) => this.maps[k].clear());
      return { meta: null, persons: [], unions: [], links: [] };
    }
    const data = parseBackup(text);
    this.meta = { id: this.treeId, name: data.tree.name, homePersonId: data.tree.homePersonId, createdAt: data.tree.createdAt, collapsed: [] };
    for (const k of KINDS) this.maps[k] = new Map(data[k].map((x) => [x.id, x]));
    return { meta: { ...this.meta }, persons: data.persons, unions: data.unions, links: data.links };
  }

  async getPhoto(treeId, id) {
    return this.photoQueue.get(id) || this._readPhoto(id);
  }

  async getAllPhotos() {
    const ids = [...new Set([...this.maps.persons.values()].map((p) => p.photoId).filter(Boolean))];
    const out = new Map();
    // Descarga en paralelo, de a 6.
    let i = 0;
    const worker = async () => {
      while (i < ids.length) {
        const id = ids[i++];
        const b = await this.getPhoto(null, id);
        if (b) out.set(id, b);
      }
    };
    await Promise.all(Array.from({ length: Math.min(6, ids.length) }, worker));
    return out;
  }

  /* ───────────── Escritura (solo editor) ───────────── */

  _assertCanWrite() {
    if (!this.token) throw new GitHubError('Solo lectura: entra como editor para guardar cambios.', 401);
  }

  async createTree(meta) {
    return this.saveTree(meta);
  }

  async saveTree(meta) {
    if (!this.token) return;
    const next = { id: this.treeId, name: meta.name, homePersonId: meta.homePersonId || null, createdAt: meta.createdAt || this.meta?.createdAt, collapsed: [] };
    const changed = !this.meta || this.meta.name !== next.name || this.meta.homePersonId !== next.homePersonId;
    this.meta = next;
    if (changed) this._schedule(); // no se espera: el guardado se agrupa con los demás
  }

  async deleteTree() {
    this._assertCanWrite();
    KINDS.forEach((k) => this.maps[k].clear());
  }

  async applyChanges(treeId, diff) {
    this._assertCanWrite();
    for (const k of KINDS) {
      for (const v of diff[k].put) this.maps[k].set(v.id, v);
      for (const id of diff[k].del) this.maps[k].delete(id);
    }
    return this._schedule();
  }

  async replaceTree(treeId, data) {
    this._assertCanWrite();
    for (const k of KINDS) this.maps[k] = new Map(data[k].map((x) => [x.id, x]));
    return this._schedule(0);
  }

  async putPhoto(treeId, id, blob) {
    this._assertCanWrite();
    this.photoQueue.set(id, blob);
    this._schedule(); // se sube junto con el siguiente guardado
  }

  async deletePhoto(treeId, id) {
    this._assertCanWrite();
    this.photoQueue.set(id, null);
    this._schedule();
  }

  /** ¿Quedan cambios sin subir? */
  get hasPending() {
    return this._dirty;
  }

  /** Programa un guardado (agrupa los cambios cercanos en un solo commit). */
  _schedule(delay = FLUSH_DELAY) {
    this._dirty = true;
    if (!this._pending) this._pending = deferred();
    clearTimeout(this._timer);
    this._timer = setTimeout(() => this._flush(), delay);
    return this._pending.promise;
  }

  /** Guarda ya lo pendiente (p. ej. antes de salir). */
  flushNow() {
    if (!this._pending) return this._writing;
    clearTimeout(this._timer);
    return this._flush();
  }

  _flush() {
    const d = this._pending;
    this._pending = null;
    if (!d) return this._writing;
    this._writing = this._writing
      .catch(() => {})
      .then(() => this._commit())
      .then(
        () => {
          if (!this._pending) this._dirty = false;
          d.resolve();
        },
        (err) => {
          d.reject(err);
          throw err;
        },
      );
    this._writing.catch(() => {});
    return d.promise;
  }

  _snapshotJSON() {
    const state = { persons: this.maps.persons, unions: this.maps.unions, links: this.maps.links };
    const meta = this.meta || { id: this.treeId, name: BRAND.name, homePersonId: null };
    return JSON.stringify(serializeTree({ meta, state }), null, 1) + '\n';
  }

  /** Un commit con el JSON y las fotos nuevas/borradas. Reintenta si la rama avanzó. */
  async _commit() {
    this._assertCanWrite();
    const json = this._snapshotJSON();
    const photos = new Map(this.photoQueue);
    // Sube las fotos y PDF como blobs (una sola vez aunque haya reintentos).
    // Algunos tokens "fine-grained" no pueden crear blobs (GitHub responde
    // 403 "Resource not accessible by personal access token") aunque sí
    // pueden escribir contenido: entonces cada archivo se sube con la API de
    // contenidos (un commit propio) y ya no hace falta incluirlo en el árbol.
    const blobShas = new Map();
    const uploaded = new Set();
    for (const [id, blob] of photos) {
      if (!blob) continue;
      const b64 = (await blobToDataURL(blob)).split(',')[1];
      if (!this._noBlobs) {
        try {
          const r = await this._api(this._repoPath('/git/blobs'), { method: 'POST', body: { content: b64, encoding: 'base64' } });
          blobShas.set(id, r.sha);
          continue;
        } catch (err) {
          if (err.status !== 403 && err.status !== 404) throw err;
          this._noBlobs = true;
        }
      }
      await this._putContent(this._pathFor(id), b64, id.startsWith('bk_') ? 'Agregar libro (PDF)' : 'Agregar fotografía');
      uploaded.add(id);
    }
    const ref = `heads/${this._encPath(this.cfg.branch)}`;
    for (let attempt = 0; ; attempt++) {
      const head = await this._api(this._repoPath(`/git/ref/${ref}`));
      const parent = head.object.sha;
      const commit = await this._api(this._repoPath(`/git/commits/${parent}`));
      const entries = [{ path: this.cfg.dataPath, mode: '100644', type: 'blob', content: json }];
      for (const [id, blob] of photos) {
        const path = this._pathFor(id);
        if (blob) {
          if (!uploaded.has(id)) entries.push({ path, mode: '100644', type: 'blob', sha: blobShas.get(id) });
        }
        else if (await this._exists(path, parent)) entries.push({ path, mode: '100644', type: 'blob', sha: null });
      }
      const tree = await this._api(this._repoPath('/git/trees'), { method: 'POST', body: { base_tree: commit.tree.sha, tree: entries } });
      if (tree.sha === commit.tree.sha) break; // nada cambió
      const c = await this._api(this._repoPath('/git/commits'), { method: 'POST', body: { message: 'Actualizar árbol genealógico', tree: tree.sha, parents: [parent] } });
      try {
        await this._api(this._repoPath(`/git/refs/${ref}`), { method: 'PATCH', body: { sha: c.sha, force: false } });
        break;
      } catch (err) {
        // 422: la rama avanzó mientras tanto (otro commit). Se reintenta sobre la nueva punta.
        if (err.status !== 422 || attempt >= 3) throw err;
      }
    }
    for (const [id, blob] of photos) if (this.photoQueue.get(id) === blob) this.photoQueue.delete(id);
  }

  /** Crea o reemplaza un archivo con la API de contenidos (hace su propio commit). */
  async _putContent(path, b64, message) {
    const url = `${this._repoPath('/contents/')}${this._encPath(path)}`;
    let sha;
    try {
      sha = (await this._api(`${url}?ref=${encodeURIComponent(this.cfg.branch)}`)).sha;
    } catch (err) {
      if (err.status !== 404) throw err;
    }
    await this._api(url, { method: 'PUT', body: { message, content: b64, branch: this.cfg.branch, ...(sha ? { sha } : {}) } });
  }

  async _exists(path, ref) {
    try {
      await this._api(`${this._repoPath('/contents/')}${this._encPath(path)}?ref=${ref}`);
      return true;
    } catch {
      return false;
    }
  }
}
