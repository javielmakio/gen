/**
 * store.js — Estado central del árbol con transacciones, deshacer/rehacer
 * y cálculo de diferencias para persistir solo lo que cambió.
 *
 * El estado es inmutable a nivel de registro: cada modificación sustituye el
 * objeto de la entidad. Así comparar dos estados (por identidad de objeto)
 * da exactamente las entidades a guardar/borrar, tanto en IndexedDB como,
 * en el futuro, contra una API en la nube.
 */
import { emptyState } from './model.js';
import { FamilyGraph } from './graph.js';

const KINDS = ['persons', 'unions', 'links'];
const MAX_UNDO = 100;

/** Borrador copy-on-write usado dentro de una transacción. */
export class Draft {
  constructor(base) {
    this.base = base;
    this.maps = {};
  }
  _map(kind, write = false) {
    if (write && !this.maps[kind]) this.maps[kind] = new Map(this.base[kind]);
    return this.maps[kind] || this.base[kind];
  }
  get(kind, id) {
    return this._map(kind).get(id);
  }
  put(kind, obj) {
    this._map(kind, true).set(obj.id, obj);
    this._graph = null;
  }
  del(kind, id) {
    this._map(kind, true).delete(id);
    this._graph = null;
  }
  values(kind) {
    return [...this._map(kind).values()];
  }
  state() {
    return { persons: this._map('persons'), unions: this._map('unions'), links: this._map('links') };
  }
  /** Grafo del borrador (incluye archivados para validar ciclos, etc.). */
  graph() {
    if (!this._graph) this._graph = new FamilyGraph(this.state(), { includeArchived: true });
    return this._graph;
  }
}

/** Diferencia entre dos estados: { persons: {put:[], del:[]}, ... } */
export function diffStates(a, b) {
  const out = {};
  for (const k of KINDS) {
    const put = [];
    const del = [];
    for (const [id, v] of b[k]) if (a[k].get(id) !== v) put.push(v);
    for (const id of a[k].keys()) if (!b[k].has(id)) del.push(id);
    out[k] = { put, del };
  }
  return out;
}

export function isEmptyDiff(diff) {
  return KINDS.every((k) => !diff[k].put.length && !diff[k].del.length);
}

export class FamilyStore extends EventTarget {
  constructor(state = emptyState()) {
    super();
    this.state = state;
    this.undoStack = [];
    this.redoStack = [];
    this._graph = null;
    this._fullGraph = null;
  }

  /** Grafo de personas visibles (sin archivados). Cacheado por versión. */
  get graph() {
    if (!this._graph || this._graph.state !== this.state) this._graph = new FamilyGraph(this.state);
    return this._graph;
  }

  /** Grafo con archivados incluidos. */
  get fullGraph() {
    if (!this._fullGraph || this._fullGraph.state !== this.state) {
      this._fullGraph = new FamilyGraph(this.state, { includeArchived: true });
    }
    return this._fullGraph;
  }

  /** Reemplaza el estado completo (al abrir/importar un árbol). */
  load(state) {
    this.state = state;
    this.undoStack = [];
    this.redoStack = [];
    this._emit(null, 'load');
  }

  /**
   * Ejecuta `fn(draft)` de forma atómica. Si lanza una excepción no se aplica
   * nada. Devuelve lo que devuelva `fn`.
   */
  transact(label, fn) {
    const prev = this.state;
    const draft = new Draft(prev);
    const result = fn(draft);
    const next = draft.state();
    const diff = diffStates(prev, next);
    if (isEmptyDiff(diff)) return result;
    this.state = next;
    this.undoStack.push({ state: prev, label });
    if (this.undoStack.length > MAX_UNDO) this.undoStack.shift();
    this.redoStack = [];
    this._emit(diff, label);
    return result;
  }

  get canUndo() {
    return this.undoStack.length > 0;
  }
  get canRedo() {
    return this.redoStack.length > 0;
  }

  undo() {
    const entry = this.undoStack.pop();
    if (!entry) return null;
    this.redoStack.push({ state: this.state, label: entry.label });
    const diff = diffStates(this.state, entry.state);
    this.state = entry.state;
    this._emit(diff, 'undo');
    return entry.label;
  }

  redo() {
    const entry = this.redoStack.pop();
    if (!entry) return null;
    this.undoStack.push({ state: this.state, label: entry.label });
    const diff = diffStates(this.state, entry.state);
    this.state = entry.state;
    this._emit(diff, 'redo');
    return entry.label;
  }

  _emit(diff, label) {
    this.dispatchEvent(new CustomEvent('change', { detail: { diff, label } }));
  }
}

/** Construye un estado a partir de arrays de entidades. */
export function stateFromArrays({ persons = [], unions = [], links = [] }) {
  return {
    persons: new Map(persons.map((p) => [p.id, p])),
    unions: new Map(unions.map((u) => [u.id, u])),
    links: new Map(links.map((l) => [l.id, l])),
  };
}
