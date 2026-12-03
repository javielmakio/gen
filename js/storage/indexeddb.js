/**
 * indexeddb.js — Persistencia local con IndexedDB.
 *
 * Esquema (base de datos "arbol-genealogico"):
 *   trees    keyPath id                 metadatos de cada árbol
 *   persons  keyPath [treeId, id]       índice treeId
 *   unions   keyPath [treeId, id]       índice treeId
 *   links    keyPath [treeId, id]       índice treeId
 *   photos   keyPath [treeId, id]       índice treeId  (Blob de la imagen)
 *
 * Se pueden guardar varios árboles. Cada cambio se escribe en una única
 * transacción (atómica) con solo las entidades modificadas.
 */

const DB_NAME = 'arbol-genealogico';
const DB_VERSION = 1;
const ENTITY_STORES = ['persons', 'unions', 'links'];
const TREE_STORES = [...ENTITY_STORES, 'photos'];

const req2p = (req) =>
  new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });

const tx2p = (tx) =>
  new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('Transacción abortada'));
  });

const strip = ({ treeId, ...rest }) => rest;

export class IndexedDBAdapter {
  constructor() {
    this.persistent = true;
    this.dbp = null;
  }

  static isAvailable() {
    return typeof indexedDB !== 'undefined';
  }

  db() {
    if (!this.dbp) {
      this.dbp = new Promise((resolve, reject) => {
        const req = indexedDB.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains('trees')) db.createObjectStore('trees', { keyPath: 'id' });
          for (const name of TREE_STORES) {
            if (!db.objectStoreNames.contains(name)) {
              const os = db.createObjectStore(name, { keyPath: ['treeId', 'id'] });
              os.createIndex('treeId', 'treeId');
            }
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
        req.onblocked = () => reject(new Error('La base de datos está bloqueada por otra pestaña.'));
      });
    }
    return this.dbp;
  }

  async listTrees() {
    const db = await this.db();
    const tx = db.transaction(['trees', 'persons'], 'readonly');
    const trees = await req2p(tx.objectStore('trees').getAll());
    const idx = tx.objectStore('persons').index('treeId');
    for (const t of trees) t.personCount = await req2p(idx.count(t.id));
    return trees.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
  }

  async createTree(meta) {
    return this.saveTree(meta);
  }

  async saveTree(meta) {
    const db = await this.db();
    const tx = db.transaction('trees', 'readwrite');
    const { personCount, ...clean } = meta;
    tx.objectStore('trees').put(clean);
    await tx2p(tx);
  }

  async deleteTree(treeId) {
    const db = await this.db();
    const tx = db.transaction(['trees', ...TREE_STORES], 'readwrite');
    tx.objectStore('trees').delete(treeId);
    for (const name of TREE_STORES) this._deleteByTree(tx.objectStore(name), treeId);
    await tx2p(tx);
  }

  _deleteByTree(store, treeId) {
    const req = store.index('treeId').openKeyCursor(IDBKeyRange.only(treeId));
    req.onsuccess = () => {
      const cur = req.result;
      if (!cur) return;
      store.delete(cur.primaryKey);
      cur.continue();
    };
  }

  async loadTree(treeId) {
    const db = await this.db();
    const tx = db.transaction(['trees', ...ENTITY_STORES], 'readonly');
    const meta = await req2p(tx.objectStore('trees').get(treeId));
    const out = { meta };
    for (const name of ENTITY_STORES) {
      out[name] = (await req2p(tx.objectStore(name).index('treeId').getAll(treeId))).map(strip);
    }
    return out;
  }

  async applyChanges(treeId, diff) {
    const db = await this.db();
    const tx = db.transaction(ENTITY_STORES, 'readwrite');
    for (const name of ENTITY_STORES) {
      const os = tx.objectStore(name);
      for (const v of diff[name].put) os.put({ ...v, treeId });
      for (const id of diff[name].del) os.delete([treeId, id]);
    }
    await tx2p(tx);
  }

  async replaceTree(treeId, data) {
    const db = await this.db();
    const tx = db.transaction(ENTITY_STORES, 'readwrite');
    for (const name of ENTITY_STORES) {
      const os = tx.objectStore(name);
      this._deleteByTree(os, treeId);
    }
    await tx2p(tx);
    const tx2 = db.transaction(ENTITY_STORES, 'readwrite');
    for (const name of ENTITY_STORES) {
      const os = tx2.objectStore(name);
      for (const v of data[name]) os.put({ ...v, treeId });
    }
    await tx2p(tx2);
  }

  async putPhoto(treeId, id, blob) {
    const db = await this.db();
    const tx = db.transaction('photos', 'readwrite');
    tx.objectStore('photos').put({ treeId, id, blob });
    await tx2p(tx);
  }

  async getPhoto(treeId, id) {
    const db = await this.db();
    const rec = await req2p(db.transaction('photos').objectStore('photos').get([treeId, id]));
    return rec?.blob || null;
  }

  async getAllPhotos(treeId) {
    const db = await this.db();
    const recs = await req2p(db.transaction('photos').objectStore('photos').index('treeId').getAll(treeId));
    return new Map(recs.map((r) => [r.id, r.blob]));
  }

  async deletePhoto(treeId, id) {
    const db = await this.db();
    const tx = db.transaction('photos', 'readwrite');
    tx.objectStore('photos').delete([treeId, id]);
    await tx2p(tx);
  }
}
