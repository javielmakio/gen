/**
 * claudeDb.js — Adaptador de almacenamiento compartido para la versión
 * publicada (artefacto de claude.ai).
 *
 * Un único árbol ("main") guardado en la base de datos del artefacto:
 *   meta/tree           { name, homePersonId, updatedAt }
 *   persons/<id>        una persona
 *   unions/<id>         una familia / pareja
 *   links/<id>          un vínculo hijo ↔ familia
 *   photos/<id>         { data: "data:image/jpeg;base64,..." }
 *
 * PERMISOS: las reglas declaradas en el artefacto (read: "view",
 * write: "owner") hacen que SOLO la persona dueña pueda escribir; el resto
 * solo lee. Lo impone el servidor, no esta página: aunque alguien manipule
 * el código en su navegador, sus escrituras son rechazadas.
 */
import { blobToDataURL, dataURLToBlob } from '../utils/image.js';

const KINDS = ['persons', 'unions', 'links'];
export const SHARED_TREE_ID = 'main';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Copia JSON plana (sin undefined) apta para la base de datos. */
const plain = (o) => JSON.parse(JSON.stringify(o));

export class ClaudeDbAdapter {
  constructor(db) {
    this.db = db;
    this.persistent = true;
    this.shared = true;
    this._lastMeta = null;
  }

  /** Reintenta ante límites de ritmo o fallos transitorios. */
  async _retry(fn) {
    for (let i = 0; ; i++) {
      try {
        return await fn();
      } catch (err) {
        const code = err?.code;
        if (i < 4 && (code === 'resource_exhausted' || code === 'unavailable')) {
          await sleep(600 * (i + 1) + Math.random() * 300);
          continue;
        }
        throw err;
      }
    }
  }

  /** Ejecuta tareas con concurrencia limitada. */
  async _pool(tasks, n = 3) {
    let i = 0;
    const worker = async () => {
      while (i < tasks.length) {
        const t = tasks[i++];
        await this._retry(t);
      }
    };
    await Promise.all(Array.from({ length: Math.min(n, tasks.length) }, worker));
  }

  async _readCollection(name) {
    const snap = await this._retry(() => this.db.collection(name).get());
    return snap.docs.filter((d) => d.exists).map((d) => ({ ...d.data(), id: d.id }));
  }

  async listTrees() {
    const m = await this._retry(() => this.db.doc('meta/tree').get());
    if (!m.exists) return [];
    return [{ id: SHARED_TREE_ID, ...m.data() }];
  }

  async createTree(meta) {
    return this.saveTree(meta);
  }

  /** Solo se comparten el nombre y la persona principal (la vista es de cada uno). */
  async saveTree(meta) {
    const data = { name: meta.name, homePersonId: meta.homePersonId || null };
    const key = JSON.stringify(data);
    if (key === this._lastMeta) return;
    await this._retry(() => this.db.doc('meta/tree').set({ ...data, updatedAt: new Date().toISOString() }));
    this._lastMeta = key;
  }

  async deleteTree() {
    const tasks = [];
    for (const name of [...KINDS, 'photos']) {
      for (const d of await this._readCollection(name)) tasks.push(() => this.db.doc(`${name}/${d.id}`).delete());
    }
    await this._pool(tasks);
    await this._retry(() => this.db.doc('meta/tree').delete());
    this._lastMeta = null;
  }

  async loadTree() {
    const m = await this._retry(() => this.db.doc('meta/tree').get());
    if (!m.exists) return { meta: null, persons: [], unions: [], links: [] };
    const [persons, unions, links] = await Promise.all(KINDS.map((k) => this._readCollection(k)));
    const meta = { id: SHARED_TREE_ID, collapsed: [], ...m.data() };
    this._lastMeta = JSON.stringify({ name: meta.name, homePersonId: meta.homePersonId || null });
    return { meta, persons, unions, links };
  }

  async applyChanges(treeId, diff) {
    const tasks = [];
    for (const k of KINDS) {
      for (const v of diff[k].put) tasks.push(() => this.db.doc(`${k}/${v.id}`).set(plain(v)));
      for (const id of diff[k].del) tasks.push(() => this.db.doc(`${k}/${id}`).delete());
    }
    await this._pool(tasks);
  }

  async replaceTree(treeId, data) {
    const tasks = [];
    const keep = { persons: new Set(data.persons.map((x) => x.id)), unions: new Set(data.unions.map((x) => x.id)), links: new Set(data.links.map((x) => x.id)) };
    for (const k of KINDS) {
      for (const d of await this._readCollection(k)) if (!keep[k].has(d.id)) tasks.push(() => this.db.doc(`${k}/${d.id}`).delete());
      for (const v of data[k]) tasks.push(() => this.db.doc(`${k}/${v.id}`).set(plain(v)));
    }
    await this._pool(tasks);
  }

  async putPhoto(treeId, id, blob) {
    const data = await blobToDataURL(blob);
    // Cada documento admite como mucho 256 KiB: los PDF grandes no caben aquí.
    if (data.length > 250000) throw new Error('El archivo es demasiado grande para guardarlo en esta versión (máx. ~180 KB). Usa un enlace al PDF.');
    await this._retry(() => this.db.doc(`photos/${id}`).set({ data }));
  }

  async getPhoto(treeId, id) {
    const s = await this._retry(() => this.db.doc(`photos/${id}`).get());
    return s.exists ? dataURLToBlob(s.data().data) : null;
  }

  async getAllPhotos() {
    const out = new Map();
    for (const d of await this._readCollection('photos')) {
      if (typeof d.data === 'string' && d.data.startsWith('data:image/')) out.set(d.id, await dataURLToBlob(d.data));
    }
    return out;
  }

  async deletePhoto(treeId, id) {
    await this._retry(() => this.db.doc(`photos/${id}`).delete());
  }

  /**
   * Escucha cambios hechos por la persona editora (para quienes solo ven):
   * llama a `onChange()` (agrupado) cuando cambia cualquier colección.
   */
  subscribe(onChange) {
    let t = null;
    const seen = new Set();
    const fire = (name) => {
      // La primera entrega de cada colección es el estado inicial: no es un cambio.
      if (!seen.has(name)) {
        seen.add(name);
        return;
      }
      clearTimeout(t);
      t = setTimeout(onChange, 400);
    };
    const unsubs = [...KINDS, 'photos'].map((name) => this.db.collection(name).onSnapshot(() => fire(name), () => {}));
    unsubs.push(this.db.doc('meta/tree').onSnapshot(() => fire('meta'), () => {}));
    return () => unsubs.forEach((u) => u());
  }
}
