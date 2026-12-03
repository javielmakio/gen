/**
 * main.js — Punto de entrada. Elige el adaptador de almacenamiento y arranca la app.
 */
import { App } from './ui/app.js';
import { IndexedDBAdapter } from './storage/indexeddb.js';
import { MemoryAdapter } from './storage/adapter.js';

async function pickAdapter() {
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

const app = new App(document.getElementById('app'), await pickAdapter());
window.__app = app; // útil para depurar y para las pruebas automáticas
app.start();
