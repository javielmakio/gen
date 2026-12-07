/**
 * treeView.js — Lienzo interactivo del árbol (SVG).
 *
 *  · Zoom con rueda / pellizco, desplazamiento arrastrando el fondo.
 *  · Arrastrar tarjetas (Mayús + arrastrar mueve también a los descendientes).
 *  · Las conexiones se recalculan en vivo mientras se arrastra.
 *  · Resaltado, coincidencias de búsqueda y filtros se aplican cambiando
 *    clases (sin volver a generar el SVG), para ser fluido con cientos de nodos.
 *
 * Eventos emitidos: 'select', 'open', 'toggle', 'move', 'background', 'viewchange'.
 */
import { LAYOUT, levelY } from '../core/layout.js';
import { computeEdges, renderEdges, renderCard, renderBands, svgDefs, genNumber, edgeHighlighted, boundsFromNodes, isInLaw } from './treeRenderer.js';

const { CARD_W: W, CARD_H: H } = LAYOUT;
const MIN_K = 0.12;
const MAX_K = 2.5;
const DRAG_THRESHOLD = 5;

export class TreeView extends EventTarget {
  constructor(container, { photoUrl }) {
    super();
    this.container = container;
    this.photoUrl = photoUrl;
    this.view = { x: 0, y: 0, k: 1 };
    this.selected = null;
    this.hl = null;
    this.matches = new Set();
    this.hiddenSet = null;
    this.nodes = new Map();
    this.pointers = new Map();
    this.readOnly = false;

    container.innerHTML = `<svg class="ft tree-svg" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Árbol genealógico">${svgDefs()}<g class="viewport"><g class="bands"></g><g class="edges"></g><g class="nodes"></g></g></svg>`;
    this.svg = container.querySelector('svg');
    this.vp = this.svg.querySelector('.viewport');
    this.gBands = this.svg.querySelector('.bands');
    this.gEdges = this.svg.querySelector('.edges');
    this.gNodes = this.svg.querySelector('.nodes');
    this._bindEvents();
  }

  /* ─────────────────────────── Datos ─────────────────────────── */

  setData({ graph, layout, homeId, collapsed }) {
    this.graph = graph;
    this.layout = layout;
    this.homeId = homeId;
    this.collapsed = collapsed;
    this.nodes = new Map([...layout.nodes].map(([id, n]) => [id, { ...n }]));
    this.unions = [...graph.state.unions.values()];
    this.render();
  }

  render() {
    const { graph, layout } = this;
    const counts = new Map();
    for (const n of this.nodes.values()) counts.set(n.level, (counts.get(n.level) || 0) + 1);
    const b = this.nodes.size ? boundsFromNodes(this.nodes) : layout.bounds;
    this.gBands.innerHTML = this.nodes.size ? renderBands(layout, b, { counts }) : '';
    this._renderEdges();
    let s = '';
    for (const n of this.nodes.values()) {
      const p = graph.person(n.id);
      const hasKids = graph.children(n.id).length > 0;
      const collapsed = this.collapsed.has(n.id);
      s += renderCard(p, n, {
        photoUrl: this.photoUrl,
        homeId: this.homeId,
        gen: genNumber(layout, n.level),
        selected: this.selected === n.id,
        hl: this.hl?.has(n.id),
        match: this.matches.has(n.id),
        filtered: this.hiddenSet?.has(n.id),
        toggle: hasKids ? { collapsed, count: layout.hiddenBy.get(n.id) || 0 } : null,
        inLaw: isInLaw(graph, n.id),
        interactive: true,
      });
    }
    this.gNodes.innerHTML = s;
    this.svg.classList.toggle('has-hl', !!this.hl);
    if (this.tagged) this.setTagged(this.tagged);
    this._applyTransform();
  }

  _renderEdges() {
    this.edges = computeEdges(this.graph, this.nodes, this.unions);
    this.gEdges.innerHTML = renderEdges(this.edges, { hl: this.hl, hidden: this.hiddenSet });
  }

  /* ─────────────────── Estado visual (sin re-render) ─────────────────── */

  setSelection(id) {
    this.selected = id;
    for (const g of this.gNodes.children) g.classList.toggle('selected', g.dataset.id === id);
  }

  setHighlight(set) {
    this.hl = set && set.size ? set : null;
    this.svg.classList.toggle('has-hl', !!this.hl);
    for (const g of this.gNodes.children) g.classList.toggle('hl', !!this.hl?.has(g.dataset.id));
    this.gEdges.querySelectorAll('[data-ids]').forEach((elx, i) => {
      const e = this.edges[i];
      const on = !!this.hl && e && edgeHighlighted(e, this.hl);
      elx.classList.toggle('hl', on);
      elx.querySelectorAll?.('*').forEach((c) => c.classList.toggle('hl', on));
    });
  }

  /** Filtro de etiquetas: atenúa a quien no lo cumple (null = sin filtro). */
  setTagged(set) {
    this.tagged = set || null;
    this.svg.classList.toggle('has-tag', !!this.tagged);
    for (const g of this.gNodes.children) g.classList.toggle('tag', !!this.tagged?.has(g.dataset.id));
  }

  setMatches(set) {
    this.matches = set || new Set();
    for (const g of this.gNodes.children) g.classList.toggle('match', this.matches.has(g.dataset.id));
  }

  /** Oculta (filtro de generaciones) sin recalcular el layout. */
  setHidden(set) {
    this.hiddenSet = set && set.size ? set : null;
    for (const g of this.gNodes.children) g.classList.toggle('filtered', !!this.hiddenSet?.has(g.dataset.id));
    this.gEdges.querySelectorAll('[data-ids]').forEach((elx) => {
      const ids = elx.dataset.ids.split(' ');
      elx.classList.toggle('filtered', !!this.hiddenSet && ids.some((id) => this.hiddenSet.has(id)));
    });
  }

  /* ─────────────────────────── Vista ─────────────────────────── */

  _applyTransform() {
    const { x, y, k } = this.view;
    this.vp.setAttribute('transform', `translate(${x},${y}) scale(${k})`);
    const size = 22 * k;
    this.container.style.backgroundSize = `${size}px ${size}px`;
    this.container.style.backgroundPosition = `${x}px ${y}px`;
    this.dispatchEvent(new CustomEvent('viewchange', { detail: { ...this.view } }));
  }

  setView(v, animate = false) {
    const target = { x: v.x, y: v.y, k: Math.min(MAX_K, Math.max(MIN_K, v.k)) };
    cancelAnimationFrame(this._anim);
    if (!animate) {
      this.view = target;
      this._applyTransform();
      return;
    }
    const from = { ...this.view };
    const t0 = performance.now();
    const dur = 380;
    const step = (t) => {
      const p = Math.min(1, (t - t0) / dur);
      const e = 1 - Math.pow(1 - p, 3);
      this.view = { x: from.x + (target.x - from.x) * e, y: from.y + (target.y - from.y) * e, k: from.k + (target.k - from.k) * e };
      this._applyTransform();
      if (p < 1) this._anim = requestAnimationFrame(step);
    };
    this._anim = requestAnimationFrame(step);
  }

  get size() {
    const r = this.container.getBoundingClientRect();
    return { w: r.width || 800, h: r.height || 600 };
  }

  /** Ajusta la vista para que se vean todas (o las indicadas) las personas. */
  fit(ids = null, animate = true, { padding = 70, maxK = 1.1 } = {}) {
    const list = [...this.nodes.values()].filter((n) => (ids ? ids.has(n.id) : !this.hiddenSet?.has(n.id)));
    if (!list.length) return;
    const b = boundsFromNodes(new Map(list.map((n) => [n.id, n])));
    const { w, h } = this.size;
    // Zonas cubiertas por paneles flotantes (navegador de generaciones, panel lateral).
    const ins = this.getInsets ? this.getInsets() : { left: 0, right: 0 };
    const aw = Math.max(200, w - ins.left - ins.right);
    const k = Math.min(maxK, (aw - padding * 2) / (b.maxX - b.minX), (h - padding * 2) / (b.maxY - b.minY));
    const kk = Math.min(MAX_K, Math.max(MIN_K, k));
    this.setView({ k: kk, x: ins.left + aw / 2 - ((b.minX + b.maxX) / 2) * kk, y: h / 2 - ((b.minY + b.maxY) / 2) * kk }, animate);
  }

  /**
   * Vista inicial: todo el árbol, pero sin alejarse por debajo de `minK`.
   * Si hay que acercar, se centra en `focusId` (o en el centro del árbol).
   */
  fitAtLeast(minK, focusId = null) {
    this.fit(null, false);
    if (this.view.k >= minK) return;
    const { w, h } = this.size;
    const ins = this.getInsets ? this.getInsets() : { left: 0, right: 0 };
    if (focusId && this.nodes.has(focusId) && !this.hiddenSet?.has(focusId)) this.centerOn(focusId, false, minK);
    else {
      const cx = ins.left + (w - ins.left - ins.right) / 2;
      const cy = h / 2;
      const f = minK / this.view.k;
      this.setView({ k: minK, x: cx - (cx - this.view.x) * f, y: cy - (cy - this.view.y) * f });
    }
    // Sin dejar huecos vacíos: el árbol pega arriba/abajo y a los lados si sobra espacio.
    const list = [...this.nodes.values()].filter((n) => !this.hiddenSet?.has(n.id));
    const b = boundsFromNodes(new Map(list.map((n) => [n.id, n])));
    const { k } = this.view;
    let { x, y } = this.view;
    const clamp = (pos, min, max, lo, hi) => {
      const a = min * k + pos;
      const z = max * k + pos;
      if (z - a <= hi - lo) return (lo + hi) / 2 - ((min + max) / 2) * k; // cabe entero: centrado
      if (a > lo) return pos - (a - lo);
      if (z < hi) return pos + (hi - z);
      return pos;
    };
    y = clamp(y, b.minY, b.maxY, 70, h - 90);
    x = clamp(x, b.minX, b.maxX, ins.left + 16, w - ins.right - 16);
    this.setView({ k, x, y });
  }

  centerOn(id, animate = true, k = null) {
    const n = this.nodes.get(id);
    if (!n) return;
    const { w, h } = this.size;
    const ins = this.getInsets ? this.getInsets() : { left: 0, right: 0 };
    const kk = k ?? Math.max(this.view.k, 0.75);
    this.setView({ k: kk, x: ins.left + (w - ins.left - ins.right) / 2 - (n.x + W / 2) * kk, y: h / 2 - (n.y + H / 2) * kk }, animate);
  }

  /** Centra la fila de una generación. */
  centerOnLevel(level) {
    const ids = new Set([...this.nodes.values()].filter((n) => n.level === level && !this.hiddenSet?.has(n.id)).map((n) => n.id));
    if (!ids.size) return;
    const { h } = this.size;
    const k = Math.max(this.view.k, 0.6);
    const y = levelY(this.layout, level) + H / 2;
    const xs = [...ids].map((id) => this.nodes.get(id).x + W / 2);
    const cx = (Math.min(...xs) + Math.max(...xs)) / 2;
    this.setView({ k, x: this.size.w / 2 - cx * k, y: h / 2 - y * k }, true);
  }

  zoomBy(factor, cx = null, cy = null) {
    const { w, h } = this.size;
    const px = cx ?? w / 2;
    const py = cy ?? h / 2;
    const k = Math.min(MAX_K, Math.max(MIN_K, this.view.k * factor));
    const f = k / this.view.k;
    this.setView({ k, x: px - (px - this.view.x) * f, y: py - (py - this.view.y) * f });
  }

  toWorld(clientX, clientY) {
    const r = this.container.getBoundingClientRect();
    return { x: (clientX - r.left - this.view.x) / this.view.k, y: (clientY - r.top - this.view.y) / this.view.k };
  }

  /* ─────────────────────────── Interacción ─────────────────────────── */

  _emit(type, detail = {}) {
    this.dispatchEvent(new CustomEvent(type, { detail }));
  }

  _bindEvents() {
    const c = this.container;
    c.addEventListener('wheel', (e) => {
      e.preventDefault();
      const r = c.getBoundingClientRect();
      if (e.shiftKey && !e.ctrlKey) {
        this.setView({ ...this.view, x: this.view.x - (e.deltaY || e.deltaX) });
        return;
      }
      const delta = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
      this.zoomBy(Math.exp(-delta * (e.ctrlKey ? 0.01 : 0.0015)), e.clientX - r.left, e.clientY - r.top);
    }, { passive: false });

    c.addEventListener('pointerdown', (e) => this._onDown(e));
    c.addEventListener('pointermove', (e) => this._onMove(e));
    c.addEventListener('pointerup', (e) => this._onUp(e));
    c.addEventListener('pointercancel', (e) => this._onUp(e, true));
  }

  _onDown(e) {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    this.container.setPointerCapture?.(e.pointerId);
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (this.pointers.size === 2) {
      // Comienza pellizco: cancela cualquier arrastre.
      const [a, b] = [...this.pointers.values()];
      this.pinch = { dist: Math.hypot(a.x - b.x, a.y - b.y), view: { ...this.view }, cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2 };
      this.gesture = null;
      return;
    }
    const toggle = e.target.closest('[data-toggle]');
    const node = e.target.closest('.node');
    this.gesture = {
      type: toggle ? 'toggle' : node ? 'node' : 'pan',
      id: toggle ? toggle.dataset.toggle : node?.dataset.id,
      sx: e.clientX,
      sy: e.clientY,
      view: { ...this.view },
      moved: false,
      shift: e.shiftKey,
    };
  }

  _onMove(e) {
    if (!this.pointers.has(e.pointerId)) return;
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (this.pinch && this.pointers.size === 2) {
      const [a, b] = [...this.pointers.values()];
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      const r = this.container.getBoundingClientRect();
      const { view, cx, cy } = this.pinch;
      const k = Math.min(MAX_K, Math.max(MIN_K, view.k * (dist / this.pinch.dist)));
      const f = k / view.k;
      const px = cx - r.left;
      const py = cy - r.top;
      const mx = (a.x + b.x) / 2 - cx;
      const my = (a.y + b.y) / 2 - cy;
      this.setView({ k, x: px - (px - view.x) * f + mx, y: py - (py - view.y) * f + my });
      return;
    }
    const g = this.gesture;
    if (!g) return;
    const dx = e.clientX - g.sx;
    const dy = e.clientY - g.sy;
    if (!g.moved && Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
    if (!g.moved) {
      g.moved = true;
      if (g.type === 'node' && !this.readOnly) this._startDrag(g);
      else if (g.type !== 'pan') g.type = 'pan';
      this.container.classList.add(g.type === 'pan' ? 'panning' : 'dragging');
    }
    if (g.type === 'pan') {
      this.setView({ ...g.view, x: g.view.x + dx, y: g.view.y + dy });
    } else if (g.type === 'drag') {
      const k = this.view.k;
      for (const [id, start] of g.start) {
        const n = this.nodes.get(id);
        n.x = Math.round(start.x + dx / k);
        n.y = Math.round(start.y + dy / k);
        // Imán: se pega a la fila de su generación si está cerca.
        const rowY = levelY(this.layout, n.level);
        if (Math.abs(n.y - rowY) < 28) n.y = rowY;
        g.els.get(id)?.setAttribute('transform', `translate(${n.x},${n.y})`);
      }
      cancelAnimationFrame(this._edgeRaf);
      this._edgeRaf = requestAnimationFrame(() => {
        this._renderEdges();
        if (this.hl) this.setHighlight(this.hl);
      });
    }
  }

  _startDrag(g) {
    g.type = 'drag';
    const ids = new Set([g.id]);
    if (g.shift) {
      for (const id of this.graph.descendants(g.id).keys()) if (this.nodes.has(id)) ids.add(id);
      for (const id of [...ids]) {
        if (id === g.id) continue;
        for (const { id: q } of this.graph.partners(id)) if (this.nodes.has(q)) ids.add(q);
      }
    }
    g.start = new Map([...ids].map((id) => [id, { x: this.nodes.get(id).x, y: this.nodes.get(id).y }]));
    g.els = new Map();
    for (const elx of this.gNodes.children) if (ids.has(elx.dataset.id)) g.els.set(elx.dataset.id, elx);
    for (const elx of g.els.values()) this.gNodes.appendChild(elx); // al frente
  }

  _onUp(e, cancelled = false) {
    this.pointers.delete(e.pointerId);
    if (this.pinch) {
      if (this.pointers.size < 2) this.pinch = null;
      this.gesture = null;
      return;
    }
    const g = this.gesture;
    this.gesture = null;
    this.container.classList.remove('panning', 'dragging');
    if (!g || cancelled) return;
    if (g.type === 'drag') {
      const positions = new Map();
      for (const id of g.start.keys()) {
        const n = this.nodes.get(id);
        positions.set(id, { x: n.x, y: n.y });
      }
      this._emit('move', { positions });
      return;
    }
    if (g.moved) return;
    if (g.type === 'toggle') this._emit('toggle', { id: g.id });
    else if (g.type === 'node') {
      // Doble clic detectado a mano (la captura de puntero redirige 'dblclick').
      const now = performance.now();
      const dbl = this._lastTap && this._lastTap.id === g.id && now - this._lastTap.t < 380;
      this._lastTap = dbl ? null : { id: g.id, t: now };
      this._emit(dbl ? 'open' : 'select', { id: g.id, shift: e.shiftKey, double: dbl });
    }
    else this._emit('background');
  }
}
