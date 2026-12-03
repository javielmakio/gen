/**
 * adapter.js — Contrato de almacenamiento.
 *
 * La aplicación solo habla con esta interfaz. Hoy se implementa con
 * IndexedDB (local); para colaborar en la nube basta con crear otro adaptador
 * (REST, Firestore, Supabase…) que cumpla el mismo contrato. Como el store
 * entrega *diferencias* (entidades cambiadas/borradas con `rev` y
 * `updatedAt`), el adaptador remoto puede enviarlas tal cual y resolver
 * conflictos por revisión.
 *
 * interface StorageAdapter {
 *   listTrees(): Promise<TreeMeta[]>                // con personCount
 *   createTree(meta): Promise<void>
 *   saveTree(meta): Promise<void>                    // metadatos (nombre, persona principal, vista…)
 *   deleteTree(treeId): Promise<void>
 *   loadTree(treeId): Promise<{ meta, persons, unions, links }>
 *   applyChanges(treeId, diff): Promise<void>        // diff de store.diffStates()
 *   replaceTree(treeId, { persons, unions, links }): Promise<void>
 *   putPhoto(treeId, photoId, blob): Promise<void>
 *   getPhoto(treeId, photoId): Promise<Blob|null>
 *   getAllPhotos(treeId): Promise<Map<photoId, Blob>>
 *   deletePhoto(treeId, photoId): Promise<void>
 * }
 */

/** Adaptador en memoria: pruebas y navegadores sin IndexedDB (modo privado). */
export class MemoryAdapter {
  constructor() {
    this.trees = new Map();
    this.data = new Map();
    this.photos = new Map();
    this.persistent = false;
  }
  _d(treeId) {
    if (!this.data.has(treeId)) this.data.set(treeId, { persons: new Map(), unions: new Map(), links: new Map() });
    return this.data.get(treeId);
  }
  async listTrees() {
    return [...this.trees.values()].map((m) => ({ ...m, personCount: this._d(m.id).persons.size }));
  }
  async createTree(meta) {
    this.trees.set(meta.id, { ...meta });
  }
  async saveTree(meta) {
    this.trees.set(meta.id, { ...meta });
  }
  async deleteTree(treeId) {
    this.trees.delete(treeId);
    this.data.delete(treeId);
    for (const k of [...this.photos.keys()]) if (k.startsWith(treeId + ':')) this.photos.delete(k);
  }
  async loadTree(treeId) {
    const d = this._d(treeId);
    return { meta: this.trees.get(treeId), persons: [...d.persons.values()], unions: [...d.unions.values()], links: [...d.links.values()] };
  }
  async applyChanges(treeId, diff) {
    const d = this._d(treeId);
    for (const k of ['persons', 'unions', 'links']) {
      for (const v of diff[k].put) d[k].set(v.id, v);
      for (const id of diff[k].del) d[k].delete(id);
    }
  }
  async replaceTree(treeId, { persons, unions, links }) {
    this.data.set(treeId, {
      persons: new Map(persons.map((x) => [x.id, x])),
      unions: new Map(unions.map((x) => [x.id, x])),
      links: new Map(links.map((x) => [x.id, x])),
    });
  }
  async putPhoto(treeId, id, blob) {
    this.photos.set(`${treeId}:${id}`, blob);
  }
  async getPhoto(treeId, id) {
    return this.photos.get(`${treeId}:${id}`) || null;
  }
  async getAllPhotos(treeId) {
    const out = new Map();
    for (const [k, v] of this.photos) if (k.startsWith(treeId + ':')) out.set(k.slice(treeId.length + 1), v);
    return out;
  }
  async deletePhoto(treeId, id) {
    this.photos.delete(`${treeId}:${id}`);
  }
}
