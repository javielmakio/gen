/**
 * app.js — Controlador principal de la aplicación.
 *
 * Orquesta: almacenamiento (adaptador), estado (FamilyStore), motor de
 * layout, lienzo interactivo y paneles. Flujo de datos unidireccional:
 *
 *   acción del usuario → store.transact() → evento 'change'
 *        → persistencia (diff) + recálculo de layout + render
 */
import { html, raw, el, $, debounce, downloadBlob, pickFile, slugify } from '../utils/dom.js';
import { icon } from './icons.js';
import { toast, showMenu, confirmDialog, openModal, hasModal, avatarHTML, showPhoto } from './components.js';
import { FamilyStore, stateFromArrays } from '../core/store.js';
import { computeLayout } from '../core/layout.js';
import { fullName, lifespan, uid, SCHEMA_VERSION, TEAMS } from '../core/model.js';
import * as R from '../core/relations.js';
import { TreeView } from './treeView.js';
import { renderSidePanel, renderGenerationRail } from './panels.js';
import { openPersonModal } from './personModal.js';
import { openAddRelative } from './addRelative.js';
import { renderWelcome } from './welcome.js';
import { buildDemo } from '../data/demo.js';
import { serializeTree, parseBackup } from '../storage/backup.js';
import { processImageFile, blobToDataURL, dataURLToBlob } from '../utils/image.js';
import { searchPersons } from '../utils/search.js';
import { emptyTagSelection, tagSelectionSize, matchesTags, buildTagIndex, tagKey } from '../core/tags.js';
import { toggleFilterPanel, closeFilterPanel, renderTagBar } from './filters.js';
import { MapView } from './mapView.js';
import { CalendarView, personEvents } from './calendarView.js';
import { BRAND } from '../config.js';
import { openLibrary } from './books.js';

const PREFS_KEY = 'raices.prefs';
/** localStorage puede no existir o lanzar (iframes aislados, modo privado). */
const ls = {
  get(k) {
    try { return localStorage.getItem(k); } catch { return null; }
  },
  set(k, v) {
    try { localStorage.setItem(k, v); } catch { /* sin almacenamiento */ }
  },
};

export class App {
  /**
   * @param {HTMLElement} root
   * @param {object} adapter  Adaptador de almacenamiento (ver storage/adapter.js)
   * @param {object} [opts]
   * @param {boolean} [opts.shared]   Modo publicado: un único árbol compartido, sin pantalla de inicio.
   * @param {boolean} [opts.canEdit]  false = solo lectura (visitantes).
   * @param {(blob: Blob, filename: string) => Promise|void} [opts.saveFile]  Cómo descargar archivos.
   */
  constructor(root, adapter, opts = {}) {
    this.root = root;
    this.adapter = adapter;
    this.shared = !!opts.shared;
    this.canEdit = opts.canEdit ?? true;
    this.saveFile = opts.saveFile || downloadBlob;
    this.canPrint = opts.canPrint ?? !this.shared; // el marco de claude.ai no permite imprimir
    this.onLogin = opts.onLogin || null; // muestra "Entrar como editor" a quien solo ve
    this.onLogout = opts.onLogout || null; // muestra "Salir del modo editor"
    this.editorName = opts.editorName || '';
    this._saveSeq = 0;
    window.addEventListener('beforeunload', (e) => {
      if (this.adapter.hasPending) {
        this.adapter.flushNow?.();
        e.preventDefault();
        e.returnValue = '';
      }
    });
    this.store = null;
    this.meta = null;
    this.layout = null;
    this.photoUrls = new Map();
    this.photoUrl = (id) => this.photoUrls.get(id) || null;
    this.saving = Promise.resolve();
    this.prefs = { clickOpens: true, ...JSON.parse(ls.get(PREFS_KEY) || '{}') };
    this.ui = this._freshUI();
    this._saveMeta = debounce(() => this._persistMeta(), 400);
    this._onKey = this._onKey.bind(this);
  }

  _freshUI() {
    return { selected: null, hlMode: 'lineage', hiddenLevels: new Set(), query: '', matches: new Set(), tags: emptyTagSelection(), tagMatches: new Set() };
  }

  /* ─────────────────────────── Ciclo de vida ─────────────────────────── */

  async start() {
    document.body.classList.toggle('ro', !this.canEdit);
    if (this.shared) return this.openShared();
    const last = ls.get('raices.lastTree');
    const trees = await this.adapter.listTrees();
    const params = new URLSearchParams(location.search);
    if (params.has('demo')) return this.createDemo();
    if (params.has('tree') && trees.some((t) => t.id === params.get('tree'))) return this.openTree(params.get('tree'));
    if (last && trees.some((t) => t.id === last) && params.has('continue')) return this.openTree(last);
    return this.showWelcome();
  }

  async showWelcome() {
    this._teardownTree();
    const root = document.createElement('div');
    root.className = 'welcome-root';
    this.root.replaceChildren(root);
    document.title = 'Raíces · Árbol genealógico';
    await renderWelcome(this, root);
  }

  _teardownTree() {
    document.removeEventListener('keydown', this._onKey);
    closeFilterPanel();
    this.mapView?.destroy();
    this.mapView = null;
    this.calView = null;
    this.mode = 'tree';
    for (const url of this.photoUrls.values()) URL.revokeObjectURL(url);
    this.photoUrls.clear();
    this.store = null;
    this.meta = null;
    this.view = null;
  }

  /** Modo publicado: abre directamente el árbol compartido. */
  async openShared() {
    await this.openTree(this.adapter.treeId || 'main');
    if (!this.canEdit && this.adapter.subscribe) {
      this._unsub?.();
      this._unsub = this.adapter.subscribe(() => this._reloadShared());
    }
  }

  /** Recarga los datos compartidos (cambios de la persona editora) sin perder la vista. */
  async _reloadShared() {
    if (!this.store) return;
    try {
      const data = await this.adapter.loadTree(this.meta.id);
      const photos = await this.adapter.getAllPhotos(this.meta.id);
      for (const [id, blob] of photos) if (!this.photoUrls.has(id)) this.photoUrls.set(id, URL.createObjectURL(blob));
      if (data.meta) {
        this.meta.name = data.meta.name;
        if (this.dom?.name) this.dom.name.value = data.meta.name;
        document.title = `${this.meta.name} · Árbol genealógico`;
        if (!this._localHome) this.meta.homePersonId = data.meta.homePersonId;
      }
      const wasEmpty = this.store.graph.persons.length === 0;
      this.store.load(stateFromArrays(data));
      if (wasEmpty) this.refresh({ fit: true });
    } catch (err) {
      console.warn('No se pudo actualizar el árbol compartido:', err);
    }
  }

  async openTree(treeId) {
    const data = await this.adapter.loadTree(treeId);
    if (!data.meta && this.shared) {
      // Árbol compartido aún sin crear: se empieza vacío.
      const now = new Date().toISOString();
      data.meta = { id: treeId, name: BRAND.name, homePersonId: null, createdAt: now, updatedAt: now };
      if (this.canEdit) await this.adapter.saveTree(data.meta);
    }
    if (!data.meta) {
      toast('No se encontró el árbol.', { type: 'error' });
      return this.showWelcome();
    }
    this._teardownTree();
    this.meta = { collapsed: [], ...data.meta };
    const photos = await this.adapter.getAllPhotos(treeId);
    for (const [id, blob] of photos) this.photoUrls.set(id, URL.createObjectURL(blob));
    this.store = new FamilyStore(stateFromArrays(data));
    if (!this.canEdit) {
      // Solo lectura: ninguna acción puede modificar los datos.
      this.store.transact = () => {
        toast('Solo lectura: no tienes permiso para editar este árbol.', { type: 'error' });
        return null;
      };
    }
    this.store.addEventListener('change', (e) => this._onStoreChange(e.detail));
    this.ui = this._freshUI();
    ls.set('raices.lastTree', treeId);
    this._buildWorkspace();
    this.refresh({ fit: !this.meta.view });
    if (this.meta.view) this.view.setView(this.meta.view);
    this._gcPhotos(photos);
    this._todayNotice();
  }

  /** Aviso de los cumpleaños y aniversarios de hoy (una vez por día y pestaña). */
  _todayNotice() {
    const now = new Date();
    const key = `raices.today.${now.toDateString()}`;
    try {
      if (sessionStorage.getItem(key)) return;
      sessionStorage.setItem(key, '1');
    } catch { /* sin almacenamiento */ }
    const evs = this.store.graph.persons.flatMap((p) => personEvents(p, now.getFullYear())).filter((e) => e.month === now.getMonth() + 1 && e.day === now.getDate());
    if (!evs.length) return;
    const txt = evs.slice(0, 3).map((e) => `${e.type === 'birth' ? '🎂' : '✝'} ${fullName(e.person)}`).join(' · ');
    toast(`Hoy: ${txt}${evs.length > 3 ? ` y ${evs.length - 3} más` : ''}`, { duration: 8000, action: { label: 'Ver calendario', fn: () => this.setMode('calendar') } });
  }

  async createTree(name, firstPerson = null, photoFile = null) {
    const now = new Date().toISOString();
    const meta = { id: uid('t_'), name, homePersonId: null, collapsed: [], createdAt: now, updatedAt: now, schemaVersion: SCHEMA_VERSION };
    await this.adapter.createTree(meta);
    if (firstPerson) {
      const store = new FamilyStore();
      if (photoFile) {
        const blob = await processImageFile(photoFile);
        firstPerson.photoId = uid('ph_');
        await this.adapter.putPhoto(meta.id, firstPerson.photoId, blob);
      }
      const id = store.transact('Primera persona', (d) => R.addPerson(d, firstPerson));
      await this.adapter.replaceTree(meta.id, { persons: [...store.state.persons.values()], unions: [], links: [] });
      meta.homePersonId = id;
      await this.adapter.saveTree(meta);
    }
    await this.openTree(meta.id);
    if (firstPerson) {
      this.select(this.meta.homePersonId, { center: true });
      toast('¡Árbol creado! Agrega ahora a sus padres, pareja, hijos o hermanos.', { type: 'success', duration: 6000 });
    }
  }

  async createDemo() {
    if (!this.canEdit) return;
    const { state, homeId, name } = buildDemo();
    const sharedId = this.meta?.id || 'main';
    this._replacing = true; // evita que un guardado pendiente del árbol anterior se cuele
    try {
      if (this.shared) await this.adapter.deleteTree(sharedId);
      await this._createDemoTree(this.shared ? sharedId : uid('t_'), state, homeId, name);
    } finally {
      this._replacing = false;
    }
    toast(this.shared ? 'Ejemplo cargado y publicado.' : 'Árbol de demostración creado. Puedes editarlo libremente.', { type: 'success' });
  }

  async _createDemoTree(id, state, homeId, name) {
    const now = new Date().toISOString();
    const meta = { id, name, homePersonId: homeId, collapsed: [], createdAt: now, updatedAt: now, schemaVersion: SCHEMA_VERSION };
    await this.adapter.createTree(meta);
    await this.adapter.replaceTree(meta.id, { persons: [...state.persons.values()], unions: [...state.unions.values()], links: [...state.links.values()] });
    await this.openTree(meta.id);
  }

  /* ─────────────────────────── Persistencia ─────────────────────────── */

  _onStoreChange({ diff, label }) {
    if (diff) {
      const treeId = this.meta.id;
      const seq = ++this._saveSeq;
      this._setSaveState('saving');
      // Adaptadores "batched" (GitHub) agrupan los cambios ellos mismos.
      this.saving = this.adapter.batched ? this.adapter.applyChanges(treeId, diff) : this.saving.then(() => this.adapter.applyChanges(treeId, diff));
      this.saving
        .then(() => seq === this._saveSeq && this._setSaveState('saved'))
        .catch((err) => {
          console.error(err);
          this._setSaveState('error');
          toast('Error al guardar: ' + err.message, { type: 'error', duration: 8000 });
        });
      if (this.adapter.batched) this.saving = this.saving.catch(() => {});
    }
    // La persona principal debe existir y estar visible.
    if (!this.store.graph.has(this.meta.homePersonId)) this.meta.homePersonId = this.store.graph.persons[0]?.id || null;
    this.meta.updatedAt = new Date().toISOString();
    this._saveMeta();
    if (this.ui.selected && !this.store.graph.has(this.ui.selected)) this.ui.selected = null;
    this.refresh();
    if (label === 'undo' || label === 'redo') this._updateUndoButtons();
  }

  async _persistMeta() {
    if (!this.meta || !this.canEdit || this._replacing) return; // quien solo ve no guarda nada en la nube
    try {
      await this.adapter.saveTree({ ...this.meta, collapsed: [...(this.meta.collapsed || [])] });
    } catch (err) {
      console.error(err);
    }
  }

  _setSaveState(s) {
    const elx = this.dom?.saveState;
    if (!elx) return;
    elx.dataset.state = s;
    if (!this.canEdit) {
      elx.dataset.state = 'readonly';
      elx.textContent = 'Solo lectura';
      return;
    }
    elx.textContent = s === 'saving' ? 'Guardando…' : s === 'error' ? 'Error al guardar' : this.shared ? this.adapter.savedLabel || 'Guardado en la nube' : this.adapter.persistent ? 'Guardado' : 'Sin guardar (modo privado)';
  }

  /** Guarda una foto (reducida) y devuelve su id. */
  async savePhoto(file) {
    const blob = await processImageFile(file, 800, 0.86); // nítida también al verla en grande
    const id = uid('ph_');
    await this.adapter.putPhoto(this.meta.id, id, blob);
    this.photoUrls.set(id, URL.createObjectURL(blob));
    return id;
  }

  /** Archivos en uso: fotos de las fichas y PDF de los libros. */
  _usedFileIds() {
    const used = new Set();
    for (const p of this.store.state.persons.values()) {
      if (p.photoId) used.add(p.photoId);
      for (const b of p.books || []) if (b.fileId) used.add(b.fileId);
    }
    return used;
  }

  /** Guarda el PDF de un libro y devuelve su id (bk_…). */
  async saveBookFile(file, maxMb = 40) {
    if (file.type !== 'application/pdf' && !/\.pdf$/i.test(file.name)) throw new Error('El archivo debe ser un PDF.');
    if (file.size > maxMb * 1024 * 1024) throw new Error(`El PDF pesa ${(file.size / 1048576).toFixed(1)} MB; el máximo es ${maxMb} MB.`);
    const id = uid('bk_');
    await this.adapter.putPhoto(this.meta.id, id, new Blob([file], { type: 'application/pdf' }));
    return id;
  }

  /** Abre el PDF de un libro en una pestaña nueva. */
  async openBookFile(id) {
    // La pestaña se abre ya (durante el clic) para que el navegador no la bloquee.
    const w = window.open('', '_blank');
    try {
      let url = this.photoUrls.get(id);
      if (!url && this.adapter.fileUrl) url = await this.adapter.fileUrl(id);
      if (!url) {
        const blob = await this.adapter.getPhoto(this.meta.id, id);
        if (!blob) throw new Error('No se encontró el PDF.');
        url = URL.createObjectURL(blob);
      }
      url = new URL(url, location.href).href;
      if (w) w.location.href = url;
      else location.assign(url);
    } catch (err) {
      w?.close();
      toast(`No se pudo abrir el libro: ${err.message}`, { type: 'error' });
    }
  }

  /** Borra fotos que ya no usa nadie (p. ej. tras reemplazarlas). */
  async _gcPhotos(photos) {
    if (!this.canEdit) return;
    const used = this._usedFileIds();
    for (const id of photos.keys()) if (!used.has(id)) await this.adapter.deletePhoto(this.meta.id, id).catch(() => {});
  }

  /* ─────────────────────────── Espacio de trabajo ─────────────────────────── */

  _buildWorkspace() {
    const ws = el(html`<div class="workspace">
      <header class="topbar">
        <div class="tb-left">
          ${this.shared ? html`<span class="brand-btn"><img class="brand-logo" src="${BRAND.logo}" alt="" width="32" height="32"></span>` : html`<button type="button" class="brand-btn" data-act="home-screen" title="Volver al inicio"><img class="brand-logo" src="${BRAND.logo}" alt="" width="32" height="32"></button>`}
          <div class="tree-title">
            <input class="tree-name" value="${this.meta.name}" aria-label="Nombre del árbol" spellcheck="false" ${this.canEdit ? '' : raw('readonly')}>
            <span class="save-state" data-state="saved"></span>
          </div>
        </div>
        <div class="tb-center">
          <div class="search">
            ${icon('search', 16)}
            <input type="search" class="search-input" placeholder="Buscar familiar…" aria-label="Buscar familiar" autocomplete="off">
            <kbd class="search-kbd">/</kbd>
            <div class="search-results" hidden></div>
          </div>
        </div>
        <div class="tb-right">
          <div class="view-toggle" role="tablist" aria-label="Vista">
            <button type="button" role="tab" class="vt-btn active" data-view="tree" aria-selected="true">${icon('tree', 15)}<span class="hide-sm">Árbol</span></button>
            <button type="button" role="tab" class="vt-btn" data-view="map" aria-selected="false">${icon('map', 15)}<span class="hide-sm">Mapa</span></button>
            <button type="button" role="tab" class="vt-btn" data-view="calendar" aria-selected="false">${icon('calendar', 15)}<span class="hide-sm">Calendario</span></button>
          </div>
          <button type="button" class="btn btn-ghost btn-sm filter-btn" data-act="filters" aria-haspopup="dialog" title="Filtrar por apellido, lugar o país">${icon('filter', 16)}<span class="hide-sm">Filtrar</span><span class="filter-n" hidden></span></button>
          <span class="counter" title="Integrantes registrados"></span>
          ${this.canEdit ? html`<div class="btn-group">
            <button type="button" class="icon-btn" data-act="undo" title="Deshacer (Ctrl+Z)">${icon('undo')}</button>
            <button type="button" class="icon-btn" data-act="redo" title="Rehacer (Ctrl+Y)">${icon('redo')}</button>
          </div>` : ''}
          <button type="button" class="btn btn-ghost btn-sm hide-sm" data-act="export">${icon('download', 16)}<span>Exportar</span></button>
          <button type="button" class="icon-btn" data-act="more" title="Más opciones">${icon('more')}</button>
          ${this.canEdit ? html`<button type="button" class="btn btn-primary" data-act="add">${icon('plus', 17)}<span class="hide-xs">Agregar familiar</span></button>` : html`<span class="ro-badge" title="Puedes explorar el árbol, pero no modificarlo">${icon('eye', 15)}<span class="hide-xs">Solo lectura</span></span>${this.onLogin ? html`<button type="button" class="icon-btn" data-act="login" title="Entrar como editor">${icon('lock', 17)}</button>` : ''}`}
        </div>
      </header>
      <div class="main">
        <aside class="rail"></aside>
        <button type="button" class="rail-open" data-act="rail-toggle" title="Generaciones">${icon('layers', 17)}</button>
        <div class="canvas" tabindex="-1"></div>
        <div class="map-wrap" hidden></div>
        <div class="cal-wrap" hidden></div>
        <div class="tag-bar" hidden></div>
        <aside class="side-panel" aria-label="Persona seleccionada"></aside>
        <div class="canvas-controls">
          <button type="button" class="icon-btn" data-act="zoom-out" title="Alejar (−)">${icon('zoomOut')}</button>
          <span class="zoom-level">100%</span>
          <button type="button" class="icon-btn" data-act="zoom-in" title="Acercar (+)">${icon('zoomIn')}</button>
          <span class="divider"></span>
          <button type="button" class="icon-btn" data-act="fit" title="Ver todo el árbol (0)">${icon('fit')}</button>
          <button type="button" class="icon-btn" data-act="center-home" title="Centrar en la persona principal">${icon('target')}</button>
          <button type="button" class="icon-btn" data-act="legend" title="Leyenda">${icon('info')}</button>
        </div>
        <button type="button" class="overview-btn" data-act="overview" hidden>${icon('fit', 15)} Volver a la vista general</button>
        <div class="empty-state" hidden></div>
        <div class="credit">Hecho por <b>${BRAND.author}</b></div>
      </div>
    </div>`);
    this.root.replaceChildren(ws);
    this.dom = {
      ws,
      canvas: $('.canvas', ws),
      panel: $('.side-panel', ws),
      rail: $('.rail', ws),
      counter: $('.counter', ws),
      search: $('.search-input', ws),
      results: $('.search-results', ws),
      zoom: $('.zoom-level', ws),
      overview: $('.overview-btn', ws),
      empty: $('.empty-state', ws),
      saveState: $('.save-state', ws),
      name: $('.tree-name', ws),
      mapWrap: $('.map-wrap', ws),
      calWrap: $('.cal-wrap', ws),
      tagBar: $('.tag-bar', ws),
      filterBtn: $('.filter-btn', ws),
    };
    this.mode = 'tree';
    document.title = `${this.meta.name} · Árbol genealógico`;
    this._setSaveState('saved');
    if (this.prefs.railHidden || window.innerWidth < 900) ws.classList.add('rail-hidden');

    this.view = new TreeView(this.dom.canvas, { photoUrl: this.photoUrl });
    this.view.readOnly = !this.canEdit;
    this.view.getInsets = () => {
      if (window.innerWidth < 720) return { left: 0, right: 0 };
      const railOpen = !this.dom.ws.classList.contains('rail-hidden') && this.dom.rail.childElementCount;
      return { left: railOpen ? this.dom.rail.offsetWidth + 16 : 0, right: this.ui.selected ? this.dom.panel.offsetWidth + 16 : 0 };
    };
    this.view.addEventListener('select', (e) => this._onNodeClick(e.detail.id));
    this.view.addEventListener('open', (e) => {
      this.select(e.detail.id);
      openPersonModal(this, e.detail.id);
    });
    this.view.addEventListener('toggle', (e) => this.toggleCollapse(e.detail.id));
    this.view.addEventListener('background', () => this.select(null));
    this.view.addEventListener('move', (e) => this.store.transact('Mover tarjeta', (d) => R.setPositions(d, e.detail.positions)));
    this.view.addEventListener('viewchange', (e) => {
      this.dom.zoom.textContent = `${Math.round(e.detail.k * 100)}%`;
      this.meta.view = e.detail;
      this._saveMeta();
    });

    ws.addEventListener('click', (e) => this._onWorkspaceClick(e));
    this.dom.name.addEventListener('change', () => this.renameTree(this.dom.name.value));
    this.dom.name.addEventListener('keydown', (e) => e.key === 'Enter' && this.dom.name.blur());
    this._wireSearch();
    document.addEventListener('keydown', this._onKey);
    this._updateUndoButtons();
  }

  /** Recalcula layout y vuelve a pintar todo. */
  refresh({ fit = false } = {}) {
    if (!this.store || !this.view) return;
    const g = this.store.graph;
    const collapsed = new Set(this.meta.collapsed || []);
    this.layout = computeLayout(g, { homeId: this.meta.homePersonId, collapsed });
    if (!this.meta.homePersonId && this.layout.homeId) this.meta.homePersonId = this.layout.homeId;
    this.view.selected = this.ui.selected;
    this.view.setData({ graph: g, layout: this.layout, homeId: this.meta.homePersonId, collapsed });
    this._applyHighlight();
    this.view.setMatches(this.ui.matches);
    this._applyFilter();
    this.applyTags();
    this._updateDatalists();
    renderSidePanel(this);
    renderGenerationRail(this);
    this._updateCounter();
    this._updateUndoButtons();
    this._updateEmptyState();
    this._updateOverviewBtn();
    if (fit) requestAnimationFrame(() => this._startView());
  }

  /** Vista al abrir: en el teléfono, como mínimo al 50 % (centrada en la persona principal); en pantallas grandes, todo el árbol. */
  _startView() {
    if (window.matchMedia('(max-width: 720px)').matches) this.view.fitAtLeast(0.5, this.ui.selected || this.meta.homePersonId);
    else this.view.fit(null, false);
  }

  _updateCounter() {
    const total = this.store.graph.persons.length;
    const archived = this.store.state.persons.size - total;
    this.dom.counter.innerHTML = String(html`${icon('users', 15)}<b>${total}</b><span class="hide-sm">${total === 1 ? 'integrante' : 'integrantes'}</span>${archived ? html`<span class="muted hide-sm">· ${archived} archivado${archived > 1 ? 's' : ''}</span>` : ''}`);
  }

  _updateUndoButtons() {
    if (!this.dom || !this.canEdit) return;
    $('[data-act=undo]', this.dom.ws).disabled = !this.store?.canUndo;
    $('[data-act=redo]', this.dom.ws).disabled = !this.store?.canRedo;
  }

  _updateEmptyState() {
    const empty = this.store.graph.persons.length === 0;
    this.dom.empty.hidden = !empty;
    if (empty && !this.canEdit) {
      this.dom.empty.innerHTML = String(html`<div class="empty-card"><img src="${BRAND.logo}" alt="" width="56" height="56" class="empty-logo"><h3>${this.meta.name || BRAND.name}</h3><p class="muted"><b>Árbol en construcción.</b></p><p class="muted">Todavía no hay familiares publicados. ¡Vuelve pronto!</p></div>`);
    } else if (empty) {
      this.dom.empty.innerHTML = String(html`<div class="empty-card">${icon('tree', 34)}<h3>Tu árbol está vacío</h3><p class="muted">Agrega a la primera persona para empezar a construir la familia.</p><button type="button" class="btn btn-primary" data-act="add">${icon('plus', 16)} Agregar la primera persona</button>
        ${this.shared ? html`<div class="empty-alt"><button type="button" class="btn btn-ghost btn-sm" data-act="load-demo">${icon('wand', 15)} Cargar ejemplo</button><button type="button" class="btn btn-ghost btn-sm" data-act="import">${icon('upload', 15)} Importar copia (JSON)</button></div>` : ''}</div>`);
    }
  }

  _updateOverviewBtn() {
    const active = this.ui.selected || this.ui.hiddenLevels.size || this.ui.query || this.tagsActive();
    this.dom.overview.hidden = !active;
  }

  /* ─────────────────────────── Selección y resaltado ─────────────────────────── */

  _onNodeClick(id) {
    this.select(id);
    if (this.prefs.clickOpens) openPersonModal(this, id);
  }

  select(id, { center = false } = {}) {
    if (!this.store) return;
    if (center && id && this.mode !== 'tree') this.setMode('tree');
    if (id && !this.store.graph.has(id)) id = null;
    // Si está oculta por una rama contraída, se expande para mostrarla.
    if (id && this.layout && !this.layout.nodes.has(id)) {
      const collapsed = new Set(this.meta.collapsed);
      for (const c of [...collapsed]) if (this.store.graph.descendants(c).has(id)) collapsed.delete(c);
      this.meta.collapsed = [...collapsed];
      this._saveMeta();
      this.ui.selected = id;
      this.refresh();
    }
    // Si su generación está filtrada, se vuelve a mostrar.
    const n = id && this.layout.nodes.get(id);
    if (n && this.ui.hiddenLevels.has(n.level)) {
      this.ui.hiddenLevels.delete(n.level);
      this._applyFilter();
      renderGenerationRail(this);
    }
    this.ui.selected = id;
    this.view.setSelection(id);
    this._applyHighlight();
    renderSidePanel(this);
    this._updateOverviewBtn();
    if (id && center) this.view.centerOn(id);
  }

  _applyHighlight() {
    const id = this.ui.selected;
    const g = this.store.graph;
    let set = null;
    if (id && g.has(id)) {
      if (this.ui.hlMode === 'lineage') set = g.lineage(id);
      else if (this.ui.hlMode === 'ancestors') set = new Set([id, ...g.ancestors(id).keys()]);
      else if (this.ui.hlMode === 'descendants') set = new Set([id, ...g.descendants(id).keys()]);
      if (set && set.size <= 1 && this.ui.hlMode !== 'none') set = new Set([id, ...g.partners(id).map((x) => x.id)]);
    }
    this.view.setHighlight(set);
  }

  setHighlightMode(mode) {
    this.ui.hlMode = mode;
    this._applyHighlight();
    renderSidePanel(this);
    const g = this.store.graph;
    const id = this.ui.selected;
    if (id && mode !== 'none') {
      const ids = mode === 'ancestors' ? new Set([id, ...g.ancestors(id).keys()]) : mode === 'descendants' ? new Set([id, ...g.descendants(id).keys()]) : g.lineage(id);
      this.view.fit(new Set([...ids].filter((x) => this.layout.nodes.has(x))), true, { maxK: 1 });
    }
  }

  /* ─────────────────────────── Etiquetas (filtro) ─────────────────────────── */

  tagsActive() {
    return tagSelectionSize(this.ui.tags) > 0;
  }

  /** Recalcula quién cumple el filtro de etiquetas y lo refleja en árbol, mapa y barra. */
  applyTags({ fit = false } = {}) {
    if (!this.store || !this.view) return;
    const active = this.tagsActive();
    this.ui.tagMatches = active ? new Set(this.store.graph.persons.filter((p) => matchesTags(p, this.ui.tags)).map((p) => p.id)) : new Set();
    this.view.setTagged(active ? this.ui.tagMatches : null);
    renderTagBar(this);
    const n = tagSelectionSize(this.ui.tags);
    const badge = $('.filter-n', this.dom.filterBtn);
    badge.hidden = !n;
    badge.textContent = n;
    this.dom.filterBtn.classList.toggle('active', !!n);
    if (this.mode === 'map') this.mapView?.update({ fit });
    else if (this.mode === 'calendar') this.calView?.update();
    else if (fit && active) {
      const ids = new Set([...this.ui.tagMatches].filter((id) => this.layout.nodes.has(id)));
      if (ids.size) this.view.fit(ids, true, { maxK: 1 });
    }
    this._updateOverviewBtn?.();
  }

  clearTags() {
    this.ui.tags = emptyTagSelection();
    this.applyTags({ fit: false });
  }

  /** Sugerencias al escribir apellidos, lugares y países (los ya usados en el árbol). */
  _updateDatalists() {
    let box = document.getElementById('raices-datalists');
    if (!box) {
      box = document.createElement('div');
      box.id = 'raices-datalists';
      box.hidden = true;
      document.body.appendChild(box);
    }
    const idx = buildTagIndex(this.store.graph.persons);
    const opts = (list) => list.map((t) => html`<option value="${t.label}"></option>`);
    box.innerHTML = String(html`<datalist id="dl-surnames">${opts(idx.surname)}</datalist><datalist id="dl-places">${opts(idx.place)}</datalist><datalist id="dl-countries">${opts(idx.country)}</datalist><datalist id="dl-teams">${opts(idx.team)}${TEAMS.filter((t) => !idx.team.some((x) => tagKey(x.label) === tagKey(t))).map((t) => html`<option value="${t}"></option>`)}</datalist>`);
  }

  /* ─────────────────────────── Árbol / mapa ─────────────────────────── */

  setMode(mode) {
    if (mode === this.mode || !this.dom) return;
    this.mode = mode;
    closeFilterPanel();
    for (const b of this.dom.ws.querySelectorAll('[data-view]')) {
      const on = b.dataset.view === mode;
      b.classList.toggle('active', on);
      b.setAttribute('aria-selected', String(on));
    }
    const map = mode === 'map';
    const cal = mode === 'calendar';
    this.dom.ws.classList.toggle('mode-map', map);
    this.dom.ws.classList.toggle('mode-cal', cal);
    this.dom.mapWrap.hidden = !map;
    this.dom.calWrap.hidden = !cal;
    if (map) {
      this.mapView ||= new MapView(this.dom.mapWrap, this);
      this.mapView.show();
    } else if (cal) {
      this.calView ||= new CalendarView(this.dom.calWrap, this);
      this.calView.show();
    } else {
      requestAnimationFrame(() => this._startView());
    }
  }

  openPerson(id) {
    openPersonModal(this, id);
  }

  _applyFilter() {
    const hidden = new Set();
    if (this.ui.hiddenLevels.size) for (const n of this.layout.nodes.values()) if (this.ui.hiddenLevels.has(n.level)) hidden.add(n.id);
    this.view.setHidden(hidden);
  }

  toggleLevel(level) {
    if (this.ui.hiddenLevels.has(level)) this.ui.hiddenLevels.delete(level);
    else this.ui.hiddenLevels.add(level);
    this._applyFilter();
    renderGenerationRail(this);
    this._updateOverviewBtn();
  }

  toggleCollapse(id) {
    const set = new Set(this.meta.collapsed || []);
    if (set.has(id)) set.delete(id);
    else set.add(id);
    this.meta.collapsed = [...set];
    this._saveMeta();
    this.refresh();
  }

  /** Vuelve a la vista general: sin selección, filtros ni búsqueda, y ajusta el zoom. */
  overview() {
    this.ui.hiddenLevels.clear();
    this.ui.query = '';
    this.ui.matches = new Set();
    this.dom.search.value = '';
    this.dom.results.hidden = true;
    this.view.setMatches(this.ui.matches);
    this._applyFilter();
    this.ui.tags = emptyTagSelection();
    this.applyTags();
    this.select(null);
    renderGenerationRail(this);
    if (this.mode === 'map') this.mapView?.update({ fit: true });
    else if (this.mode === 'calendar') this.calView?.update();
    else this.view.fit();
  }

  setHome(id) {
    this.meta.homePersonId = id;
    if (!this.canEdit) this._localHome = true; // para visitantes es solo una preferencia local
    this._saveMeta();
    this.refresh();
    toast(`${fullName(this.store.graph.person(id))} es ahora la persona principal. Los parentescos y generaciones se calculan desde ella.`, { type: 'success' });
  }

  renameTree(name) {
    if (!this.canEdit) return;
    const n = name.trim() || this.meta.name;
    this.meta.name = n;
    this.dom.name.value = n;
    document.title = `${n} · Árbol genealógico`;
    this._persistMeta();
  }

  undo() {
    const label = this.store.undo();
    if (label) toast(`Deshecho: ${label}`);
    this._updateUndoButtons();
  }

  redo() {
    const label = this.store.redo();
    if (label) toast(`Rehecho: ${label}`);
    this._updateUndoButtons();
  }

  deletePerson(id) {
    const p = this.store.fullGraph.person(id);
    this.store.transact('Eliminar persona', (d) => R.deletePerson(d, id));
    toast(`${fullName(p)} eliminado/a`, { action: { label: 'Deshacer', fn: () => this.undo() }, duration: 7000 });
  }

  /* ─────────────────────────── Búsqueda ─────────────────────────── */

  _wireSearch() {
    const input = this.dom.search;
    const box = this.dom.results;
    let active = 0;
    let results = [];
    const render = () => {
      const q = input.value.trim();
      this.ui.query = q;
      results = q ? searchPersons(this.store.graph.persons, q, 12) : [];
      this.ui.matches = new Set(q ? searchPersons(this.store.graph.persons, q, 1000).map((p) => p.id) : []);
      this.view.setMatches(this.ui.matches);
      this._updateOverviewBtn();
      active = 0;
      if (!q) {
        box.hidden = true;
        return;
      }
      box.innerHTML = results.length
        ? String(html`<div class="sr-head muted small">${this.ui.matches.size} coincidencia${this.ui.matches.size === 1 ? '' : 's'}</div>${results.map((p, i) => html`<button type="button" class="sr-item ${i === 0 ? 'active' : ''}" data-id="${p.id}">${avatarHTML(p, this.photoUrl, 28)}<span class="sr-text"><b>${fullName(p)}</b><span class="muted small">${[p.nickname && `“${p.nickname}”`, lifespan(p), p.birthPlace].filter(Boolean).join(' · ')}</span></span></button>`)}`)
        : String(html`<div class="sr-empty muted">No se encontró a nadie con “${q}”.</div>`);
      box.hidden = false;
    };
    const choose = (id) => {
      box.hidden = true;
      input.blur();
      this.select(id, { center: true });
    };
    input.addEventListener('input', render);
    input.addEventListener('focus', () => input.value && render());
    input.addEventListener('blur', () => setTimeout(() => (box.hidden = true), 150));
    input.addEventListener('keydown', (e) => {
      const items = box.querySelectorAll('.sr-item');
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        if (!items.length) return;
        active = (active + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
        items.forEach((it, i) => it.classList.toggle('active', i === active));
      } else if (e.key === 'Enter') {
        e.preventDefault();
        e.stopPropagation(); // evita que el atajo global "Enter" abra la ficha
        if (results[active]) choose(results[active].id);
      } else if (e.key === 'Escape') {
        e.stopPropagation();
        input.value = '';
        render();
        input.blur();
      }
    });
    box.addEventListener('mousedown', (e) => {
      const it = e.target.closest('.sr-item');
      if (!it) return;
      e.preventDefault();
      choose(it.dataset.id);
    });
  }

  /* ─────────────────────────── Teclado ─────────────────────────── */

  _onKey(e) {
    if (!this.store) return;
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName) || document.activeElement?.isContentEditable;
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key.toLowerCase() === 'z' && !typing && this.canEdit) {
      e.preventDefault();
      if (e.shiftKey) this.redo();
      else this.undo();
      return;
    }
    if (mod && e.key.toLowerCase() === 'y' && !typing && this.canEdit) {
      e.preventDefault();
      this.redo();
      return;
    }
    if (mod && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      this.dom.search.focus();
      return;
    }
    if (typing || hasModal() || mod || e.altKey) return;
    if (this.mode !== 'tree' && e.key !== '/') return; // en mapa y calendario no aplican los atajos del árbol
    const g = this.store.graph;
    const sel = this.ui.selected;
    const nodes = this.layout.nodes;
    const pick = (ids) => ids.filter((id) => nodes.has(id));
    switch (e.key) {
      case '/':
        e.preventDefault();
        this.dom.search.focus();
        break;
      case '+':
      case '=':
        this.view.zoomBy(1.2);
        break;
      case '-':
        this.view.zoomBy(1 / 1.2);
        break;
      case '0':
        this.view.fit();
        break;
      case 'Escape':
        this.select(null);
        break;
      case 'Enter':
        if (sel) openPersonModal(this, sel);
        break;
      case 'n':
      case 'N':
        if (this.canEdit) openAddRelative(this);
        break;
      case 'ArrowUp':
      case 'ArrowDown':
      case 'ArrowLeft':
      case 'ArrowRight': {
        e.preventDefault();
        if (!sel) {
          if (this.meta.homePersonId) this.select(this.meta.homePersonId, { center: true });
          return;
        }
        let target = null;
        if (e.key === 'ArrowUp') target = pick(g.parents(sel).map((x) => x.id))[0];
        else if (e.key === 'ArrowDown') target = pick(g.children(sel).map((x) => x.id))[0];
        else {
          // Izquierda/derecha: vecino más cercano en la misma fila.
          const me = nodes.get(sel);
          const row = [...nodes.values()].filter((n) => n.y === me.y && n.id !== sel && !this.ui.hiddenLevels.has(n.level));
          const side = row.filter((n) => (e.key === 'ArrowLeft' ? n.x < me.x : n.x > me.x));
          side.sort((a, b) => Math.abs(a.x - me.x) - Math.abs(b.x - me.x));
          target = side[0]?.id;
        }
        if (target) this.select(target, { center: true });
        break;
      }
      default:
    }
  }

  /* ─────────────────────────── Acciones de la barra ─────────────────────────── */

  _onWorkspaceClick(e) {
    const t = e.target;
    const go = t.closest('[data-goto]');
    if (go) return this.select(go.dataset.goto, { center: true });
    const lv = t.closest('[data-level]');
    if (lv) return this.view.centerOnLevel(+lv.dataset.level);
    const flt = t.closest('[data-filter]');
    if (flt) return this.toggleLevel(+flt.dataset.filter);
    const hl = t.closest('[data-hl]');
    if (hl) return this.setHighlightMode(hl.dataset.hl);
    const vw = t.closest('[data-view]');
    if (vw) return this.setMode(vw.dataset.view);
    const untag = t.closest('[data-untag]');
    if (untag) {
      this.ui.tags[untag.dataset.untag].delete(untag.dataset.key);
      return this.applyTags({ fit: true });
    }
    const btn = t.closest('[data-act]');
    if (!btn) return;
    const act = btn.dataset.act;
    const sel = this.ui.selected;
    switch (act) {
      case 'add':
        if (!this.canEdit) return;
        if (btn.closest('.side-panel')) return this._addMenu(btn, sel);
        return openAddRelative(this);
      case 'open':
        return sel && openPersonModal(this, sel);
      case 'close':
        return this.select(null);
      case 'view-photo': {
        const p = sel && this.store.graph.person(sel);
        const url = p?.photoId && this.photoUrl(p.photoId);
        return url && showPhoto(url, fullName(p));
      }
      case 'center':
        return sel && this.view.centerOn(sel);
      case 'home':
        return sel && this.setHome(sel);
      case 'undo':
        return this.undo();
      case 'redo':
        return this.redo();
      case 'zoom-in':
        return this.view.zoomBy(1.25);
      case 'zoom-out':
        return this.view.zoomBy(0.8);
      case 'fit':
        return this.view.fit();
      case 'center-home':
        return this.meta.homePersonId && this.select(this.meta.homePersonId, { center: true });
      case 'filters':
        return toggleFilterPanel(this, btn);
      case 'clear-tags':
        return this.clearTags();
      case 'overview':
        return this.overview();
      case 'export':
        return this._exportMenu(btn);
      case 'more':
        return this._moreMenu(btn);
      case 'legend':
        return this._showLegend();
      case 'rail-toggle':
        this.dom.ws.classList.toggle('rail-hidden');
        this.prefs.railHidden = this.dom.ws.classList.contains('rail-hidden');
        return this._savePrefs();
      case 'show-all':
        this.ui.hiddenLevels.clear();
        this._applyFilter();
        renderGenerationRail(this);
        return this._updateOverviewBtn();
      case 'home-screen':
        return this.shared ? null : this.showWelcome();
      case 'login':
        return this.onLogin?.();
      case 'load-demo':
        return this.createDemo();
      case 'import':
        return this.importBackup();
      default:
    }
  }

  _addMenu(anchor, id) {
    const add = (relation, gender = '') => () => openAddRelative(this, { relation, targetId: id, gender });
    showMenu(anchor, [
      { label: 'Agregar padre', icon: 'plus', onClick: add('parent', 'M') },
      { label: 'Agregar madre', icon: 'plus', onClick: add('parent', 'F') },
      { label: 'Agregar pareja', icon: 'heart', onClick: add('partner') },
      { label: 'Agregar hijo/a', icon: 'plus', onClick: add('child') },
      { label: 'Agregar hermano/a', icon: 'plus', onClick: add('sibling') },
    ], { align: 'left' });
  }

  _exportMenu(anchor) {
    showMenu(anchor, [
      { header: 'Imagen y documento' },
      { label: 'Imagen PNG', icon: 'image', onClick: () => this.exportAs('png') },
      { label: 'Documento PDF', icon: 'file', onClick: () => this.exportAs('pdf') },
      { label: 'Imagen vectorial SVG', icon: 'image', onClick: () => this.exportAs('svg') },
      ...(!this.canPrint ? [] : [{ label: 'Imprimir', icon: 'printer', onClick: () => this.exportAs('print') }]),
      ...(this.canEdit
        ? ['sep', { header: 'Datos' },
          { label: 'Copia de seguridad completa (JSON + fotos)', icon: 'fileJson', onClick: () => this.exportBackup(true) },
          { label: 'Solo datos (JSON, sin fotos)', icon: 'fileJson', onClick: () => this.exportBackup(false) }]
        : []),
    ]);
  }

  _moreMenu(anchor) {
    const archived = this.store.state.persons.size - this.store.graph.persons.length;
    const manual = [...this.store.state.persons.values()].some((p) => p.pos);
    const ed = this.canEdit;
    showMenu(anchor, [
      { label: 'Exportar…', icon: 'download', onClick: () => this._exportMenu(anchor) },
      ...(ed ? [{ label: 'Importar / restaurar copia', icon: 'upload', onClick: () => this.importBackup() }] : []),
      ...(ed && this.shared ? [{ label: 'Reemplazar con el ejemplo', icon: 'wand', onClick: async () => { if (await confirmDialog({ title: 'Cargar ejemplo', message: 'Se reemplazará el árbol publicado por la familia de ejemplo. ¿Continuar?', confirmText: 'Reemplazar', danger: true })) this.createDemo(); } }] : []),
      'sep',
      { label: `Biblioteca familiar (${this.store.graph.persons.reduce((n, p) => n + (p.books?.length || 0), 0)})`, icon: 'book', onClick: () => openLibrary(this) },
      { label: 'Expandir todas las ramas', icon: 'chevronDown', disabled: !this.meta.collapsed?.length, onClick: () => { this.meta.collapsed = []; this._saveMeta(); this.refresh(); } },
      ...(ed ? [{ label: 'Reorganizar automáticamente', icon: 'wand', disabled: !manual, onClick: () => this.store.transact('Reorganizar', (d) => R.clearAllPositions(d)) },
        { label: `Personas archivadas (${archived})`, icon: 'archive', disabled: !archived, onClick: () => this._showArchived() }] : []),
      'sep',
      { label: this.prefs.clickOpens ? '✓ Clic abre la ficha' : 'Clic abre la ficha', icon: 'settings', onClick: () => { this.prefs.clickOpens = !this.prefs.clickOpens; this._savePrefs(); toast(this.prefs.clickOpens ? 'Un clic abrirá la ficha completa.' : 'Un clic solo selecciona; doble clic abre la ficha.'); } },
      { label: 'Leyenda y atajos', icon: 'info', onClick: () => this._showLegend() },
      ...(this.shared ? [] : ['sep', { label: 'Volver al inicio', icon: 'home', onClick: () => this.showWelcome() }]),
      ...(this.onLogin && !ed ? ['sep', { label: 'Entrar como editor', icon: 'lock', onClick: () => this.onLogin() }] : []),
      ...(this.onLogout && ed ? ['sep', { header: this.editorName ? `Editor: ${this.editorName}` : 'Modo editor' }, { label: 'Salir del modo editor', icon: 'logout', onClick: () => this.onLogout() }] : []),
    ]);
  }

  _savePrefs() {
    ls.set(PREFS_KEY, JSON.stringify(this.prefs));
  }

  _showArchived() {
    const list = [...this.store.state.persons.values()].filter((p) => p.archived);
    const m = openModal({
      title: 'Personas archivadas',
      content: html`<p class="muted small">Las personas archivadas no aparecen en el árbol, pero conservan sus datos y relaciones.</p>
        <ul class="archived-list">${list.map((p) => html`<li>${avatarHTML(p, this.photoUrl, 30)}<span class="grow"><b>${fullName(p)}</b> <span class="muted small">${lifespan(p)}</span></span>
          <button type="button" class="btn btn-sm btn-ghost" data-restore="${p.id}">${icon('restore', 14)} Restaurar</button>
          <button type="button" class="icon-btn sm danger" data-delete="${p.id}" title="Eliminar definitivamente">${icon('trash', 15)}</button></li>`)}</ul>`,
    });
    m.body.addEventListener('click', async (e) => {
      const r = e.target.closest('[data-restore]');
      if (r) {
        this.store.transact('Restaurar', (d) => R.setArchived(d, r.dataset.restore, false));
        r.closest('li').remove();
        toast('Persona restaurada en el árbol', { type: 'success' });
      }
      const d = e.target.closest('[data-delete]');
      if (d) {
        const p = this.store.fullGraph.person(d.dataset.delete);
        if (await confirmDialog({ title: 'Eliminar definitivamente', message: `¿Eliminar a ${fullName(p)} y sus relaciones?`, confirmText: 'Eliminar', danger: true })) {
          this.deletePerson(p.id);
          d.closest('li').remove();
        }
      }
      if (!m.body.querySelector('li')) m.close();
    });
  }

  _showLegend() {
    const line = (style) => `<svg width="46" height="14"><path d="M2 7 H44" stroke="#a8a59c" stroke-width="1.8" fill="none" ${style}/></svg>`;
    openModal({
      title: 'Leyenda y atajos',
      size: 'md',
      content: html`<div class="legend-grid">
        <div>${raw(line(''))}<span>Pareja / matrimonio · hijo biológico</span></div>
        <div>${raw(line('stroke-dasharray="5 4"'))}<span>Pareja separada o divorciada</span></div>
        <div>${raw(line('stroke-dasharray="2 4"'))}<span>Hijo adoptivo o de acogida</span></div>
        <div><span class="lg-q">?</span><span>Hermanos con padres aún desconocidos</span></div>
        <div><span class="lg-card dashed"></span><span>Persona sin nombre conocido</span></div>
        <div><span class="lg-dot"></span><span>Datos incompletos</span></div>
        <div><span class="lg-star">★</span><span>Persona principal (referencia de parentescos)</span></div>
        <div><span class="lg-dec">✝</span><span>Persona fallecida (cruz morada en la foto)</span></div>
        <div><span class="lg-inlaw">PAREJA</span><span>Llegó a la familia como pareja (no es del linaje directo): color más tenue</span></div>
        <div><span class="lg-book">📖 1</span><span>Tiene libros (ver en su ficha)</span></div>
      </div>
      <h4 class="form-section">Atajos</h4>
      <div class="shortcuts">
        <div><kbd>/</kbd> Buscar</div><div><kbd>N</kbd> Agregar familiar</div>
        <div><kbd>↑</kbd><kbd>↓</kbd> Padres / hijos</div><div><kbd>←</kbd><kbd>→</kbd> Misma generación</div>
        <div><kbd>Enter</kbd> Abrir ficha</div><div><kbd>Esc</kbd> Quitar selección</div>
        <div><kbd>+</kbd><kbd>−</kbd> Zoom</div><div><kbd>0</kbd> Ver todo</div>
        <div><kbd>Ctrl</kbd>+<kbd>Z</kbd> Deshacer</div><div><kbd>Mayús</kbd>+arrastrar: mover con descendientes</div>
      </div>
      <p class="muted small">Rueda del ratón o pellizco: zoom · Arrastrar el fondo: desplazarse · Arrastrar una tarjeta: reubicarla.</p>
      <p class="legend-credit"><img src="${BRAND.logo}" alt="" width="22" height="22"> ${BRAND.name} · Hecho por <b>${BRAND.author}</b></p>`,
    });
  }

  /* ─────────────────────────── Exportar / importar ─────────────────────────── */

  async _photoDataUrls() {
    const map = new Map();
    const photos = await this.adapter.getAllPhotos(this.meta.id);
    for (const p of this.store.graph.persons) {
      if (p.photoId && photos.has(p.photoId)) map.set(p.photoId, await blobToDataURL(photos.get(p.photoId)));
    }
    return map;
  }

  async exportAs(kind) {
    const { exportPNG, exportPDF, exportSVG, printTree } = await import('../export/image.js');
    const dataUrls = await this._photoDataUrls();
    const hidden = this.view.hiddenSet;
    const opts = {
      graph: this.store.graph,
      layout: { ...this.layout, nodes: new Map(this.view.nodes) },
      photoUrl: (id) => dataUrls.get(id) || null,
      homeId: this.meta.homePersonId,
      title: this.meta.name,
      hiddenSet: hidden,
    };
    const base = slugify(this.meta.name);
    try {
      toast('Generando…', { duration: 1500 });
      if (kind === 'png') await this.saveFile(await exportPNG(opts), `${base}.png`);
      else if (kind === 'svg') await this.saveFile(await exportSVG(opts), `${base}.svg`);
      else if (kind === 'pdf') await this.saveFile(await exportPDF(opts, { page: 'A3' }), `${base}.pdf`);
      else if (kind === 'print') return printTree(opts);
      toast('Exportación lista', { type: 'success' });
    } catch (err) {
      console.error(err);
      toast('No se pudo exportar: ' + err.message, { type: 'error' });
    }
  }

  async exportBackup(withPhotos = true) {
    let photos = null;
    if (withPhotos) {
      photos = {};
      const all = await this.adapter.getAllPhotos(this.meta.id);
      const used = this._usedFileIds();
      for (const [id, blob] of all) if (used.has(id)) photos[id] = await blobToDataURL(blob);
    }
    const data = serializeTree({ meta: this.meta, state: this.store.state, photos });
    const date = new Date().toISOString().slice(0, 10);
    await this.saveFile(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }), `${slugify(this.meta.name)}-${date}.json`);
    toast(withPhotos ? 'Copia de seguridad descargada' : 'Datos exportados', { type: 'success' });
  }

  /** Importa una copia: crea un árbol nuevo o reemplaza el mismo árbol si ya existe. */
  async importBackup(file = null) {
    file = file || (await pickFile('application/json,.json'));
    if (!file) return;
    let data;
    try {
      data = parseBackup(await file.text());
    } catch (err) {
      toast(err.message, { type: 'error', duration: 7000 });
      return;
    }
    if (!this.canEdit) return;
    const trees = await this.adapter.listTrees();
    const existing = data.tree.id && trees.find((t) => t.id === data.tree.id);
    let treeId = uid('t_');
    if (this.shared) {
      // Modo publicado: siempre hay un único árbol, que se reemplaza.
      if (this.store?.graph.persons.length && !(await confirmDialog({ title: 'Importar copia', message: `Se reemplazará el árbol publicado por la copia (${data.persons.length} integrantes). ¿Continuar?`, confirmText: 'Reemplazar', danger: true }))) return;
      treeId = this.meta?.id || 'main';
      toast('Importando…', { duration: 2000 });
      this._replacing = true; // se desactiva al abrir el árbol importado
      await this.adapter.deleteTree(treeId);
    } else if (existing) {
      const replace = await confirmDialog({
        title: 'Restaurar copia de seguridad',
        message: `Ya existe el árbol "${existing.name}" (${existing.personCount} integrantes). ¿Quieres reemplazarlo con la copia (${data.persons.length} integrantes) o importarla como un árbol nuevo?`,
        confirmText: 'Reemplazar árbol existente',
        cancelText: 'Importar como nuevo',
      });
      if (replace) {
        treeId = existing.id;
        await this.adapter.deleteTree(existing.id);
      }
    }
    const now = new Date().toISOString();
    const meta = { id: treeId, name: data.tree.name, homePersonId: data.tree.homePersonId, collapsed: data.tree.collapsed, createdAt: data.tree.createdAt || now, updatedAt: now, schemaVersion: SCHEMA_VERSION };
    await this.adapter.createTree(meta);
    await this.adapter.replaceTree(treeId, data);
    let photoCount = 0;
    for (const [id, url] of Object.entries(data.photos || {})) {
      try {
        await this.adapter.putPhoto(treeId, id, await dataURLToBlob(url));
        photoCount++;
      } catch {
        /* foto corrupta: se ignora */
      }
    }
    await this.openTree(treeId);
    this._replacing = false;
    toast(`Importado: ${data.persons.length} integrantes${photoCount ? `, ${photoCount} fotos` : ''}${data.warnings.length ? ` (${data.warnings.length} avisos corregidos)` : ''}`, { type: 'success', duration: 6000 });
  }
}
