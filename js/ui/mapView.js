/**
 * mapView.js — Vista de mapa: muestra dónde nació cada familiar.
 *
 * Usa Leaflet (cargado bajo demanda) con el mapa base de OpenStreetMap.
 * Las personas nacidas en el mismo lugar se agrupan en un único marcador con
 * el número de personas; al pulsarlo se ve la lista y se puede abrir su ficha.
 * Respeta el filtro de etiquetas activo.
 */
import { html, escapeHtml as esc } from '../utils/dom.js';
import { icon } from './icons.js';
import { toast, avatarHTML } from './components.js';
import { fullName, lifespan, birthPlaceLabel, birthGeoQuery } from '../core/model.js';
import { geocode, cachedGeo } from '../utils/geocode.js';
import * as R from '../core/relations.js';

const LEAFLET_JS = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js';
const LEAFLET_CSS = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css';
let leafletPromise = null;

function loadLeaflet() {
  if (window.L?.map) return Promise.resolve(window.L);
  leafletPromise ||= new Promise((resolve, reject) => {
    const css = document.createElement('link');
    css.rel = 'stylesheet';
    css.href = LEAFLET_CSS;
    document.head.appendChild(css);
    const s = document.createElement('script');
    s.src = LEAFLET_JS;
    s.onload = () => (window.L?.map ? resolve(window.L) : reject(new Error('Leaflet no se cargó')));
    s.onerror = () => {
      leafletPromise = null;
      reject(new Error('No se pudo cargar el mapa (revisa tu conexión).'));
    };
    document.head.appendChild(s);
  });
  return leafletPromise;
}

export class MapView {
  constructor(container, app) {
    this.container = container;
    this.app = app;
    this.map = null;
    this.layer = null;
    this.geocoding = false;
    container.innerHTML = String(html`<div class="map-canvas"></div>
      <div class="map-status" hidden></div>
      <div class="map-empty" hidden></div>`);
    this.elMap = container.querySelector('.map-canvas');
    this.elStatus = container.querySelector('.map-status');
    this.elEmpty = container.querySelector('.map-empty');
    container.addEventListener('click', (e) => {
      const go = e.target.closest('[data-map-open]');
      if (go) {
        this.app.select(go.dataset.mapOpen);
        this.app.openPerson(go.dataset.mapOpen);
      }
      if (e.target.closest('[data-map-locate]')) this.locatePending();
    });
  }

  /** Coordenadas vigentes de una persona (guardadas en la ficha o recordadas en este navegador). */
  geoOf(p) {
    const q = birthGeoQuery(p);
    if (!q) return null;
    if (p.birthGeo && p.birthGeo.q === q) return p.birthGeo;
    const c = cachedGeo(q);
    return c ? { ...c, q } : null;
  }

  persons() {
    const all = this.app.store.graph.persons;
    return this.app.ui.tagMatches && this.app.tagsActive() ? all.filter((p) => this.app.ui.tagMatches.has(p.id)) : all;
  }

  async show() {
    let L;
    try {
      L = await loadLeaflet();
    } catch (err) {
      this.elEmpty.hidden = false;
      this.elEmpty.innerHTML = String(html`<div class="empty-card">${icon('map', 30)}<h3>No se pudo cargar el mapa</h3><p class="muted">${err.message}</p></div>`);
      return;
    }
    if (!this.map) {
      this.map = L.map(this.elMap, { zoomControl: true, worldCopyJump: true, attributionControl: true }).setView([20, -20], 2);
      L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19,
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
      }).addTo(this.map);
      this.layer = L.layerGroup().addTo(this.map);
    }
    setTimeout(() => this.map.invalidateSize(), 0);
    this.update({ fit: true });
    this.locatePending();
  }

  /** Vuelve a dibujar los marcadores. */
  update({ fit = false } = {}) {
    if (!this.map) return;
    const L = window.L;
    this.layer.clearLayers();
    const groups = new Map();
    let noPlace = 0;
    let pending = 0;
    for (const p of this.persons()) {
      if (!birthGeoQuery(p)) {
        noPlace++;
        continue;
      }
      const g = this.geoOf(p);
      if (!g) {
        if (cachedGeo(birthGeoQuery(p)) !== null) pending++;
        continue;
      }
      const key = `${g.lat.toFixed(3)},${g.lng.toFixed(3)}`;
      if (!groups.has(key)) groups.set(key, { lat: g.lat, lng: g.lng, label: birthPlaceLabel(p), people: [] });
      groups.get(key).people.push(p);
    }
    const bounds = [];
    for (const grp of groups.values()) {
      const n = grp.people.length;
      const size = Math.round(Math.min(46, 26 + Math.sqrt(n) * 5));
      const marker = L.marker([grp.lat, grp.lng], {
        icon: L.divIcon({ className: 'map-pin', html: `<span style="width:${size}px;height:${size}px">${n}</span>`, iconSize: [size, size], iconAnchor: [size / 2, size / 2] }),
        title: `${grp.label}: ${n} ${n === 1 ? 'persona' : 'personas'}`,
      });
      grp.people.sort((a, b) => (a.birthYear || 9999) - (b.birthYear || 9999));
      const list = grp.people
        .map((p) => `<button type="button" class="mp-person" data-map-open="${esc(p.id)}">${String(avatarHTML(p, this.app.photoUrl, 28))}<span><b>${esc(fullName(p))}</b><small>${esc(lifespan(p))}</small></span></button>`)
        .join('');
      marker.bindPopup(`<div class="mp"><div class="mp-title">${esc(grp.label)}</div><div class="mp-sub">${n} ${n === 1 ? 'persona nacida aquí' : 'personas nacidas aquí'}</div><div class="mp-list">${list}</div></div>`, { maxWidth: 300, minWidth: 220 });
      marker.addTo(this.layer);
      bounds.push([grp.lat, grp.lng]);
    }
    if (fit && bounds.length) this.map.fitBounds(bounds, { padding: [60, 60], maxZoom: 9 });
    this._status({ noPlace, pending, shown: [...groups.values()].reduce((a, g) => a + g.people.length, 0) });
    this.elEmpty.hidden = groups.size > 0 || pending > 0 || this.geocoding;
    if (!this.elEmpty.hidden) {
      this.elEmpty.innerHTML = String(html`<div class="empty-card">${icon('map', 30)}<h3>Nadie en el mapa todavía</h3><p class="muted">${this.app.tagsActive() ? 'Ninguna persona del filtro tiene lugar de nacimiento.' : 'Agrega el pueblo o ciudad y el país de nacimiento en las fichas para verlas aquí.'}</p></div>`);
    }
  }

  _status({ noPlace, pending, shown }, progress = '') {
    const parts = [];
    if (progress) parts.push(html`<span class="spin"></span>${progress}`);
    else {
      parts.push(html`${icon('map', 14)}<b>${shown}</b> en el mapa`);
      if (noPlace) parts.push(html`<span class="muted">· ${noPlace} sin lugar de nacimiento</span>`);
      if (pending && !this.geocoding) parts.push(html`<button type="button" class="link-btn" data-map-locate>Ubicar ${pending} pendiente${pending === 1 ? '' : 's'}</button>`);
    }
    this.elStatus.hidden = false;
    this.elStatus.innerHTML = String(html`${parts}`);
  }

  /** Busca las coordenadas de los lugares aún no ubicados (uno por segundo). */
  async locatePending() {
    if (this.geocoding) return;
    const todo = new Map(); // consulta → personas
    for (const p of this.app.store.graph.persons) {
      const q = birthGeoQuery(p);
      if (!q || this.geoOf(p) || cachedGeo(q) === null) continue;
      if (!todo.has(q)) todo.set(q, []);
      todo.get(q).push(p.id);
    }
    if (!todo.size) return;
    this.geocoding = true;
    const found = new Map(); // personId → geo
    let i = 0;
    let failed = 0;
    try {
      for (const [q, ids] of todo) {
        i++;
        this._status({}, `Ubicando lugares en el mapa: ${i} de ${todo.size}…`);
        try {
          const g = await geocode(q);
          if (g) for (const id of ids) found.set(id, { ...g, q });
          else failed++;
        } catch (err) {
          console.warn(err);
          toast('No se pudo consultar el buscador de lugares. Inténtalo más tarde.', { type: 'error' });
          break;
        }
        if (i % 3 === 0) this.update();
      }
    } finally {
      this.geocoding = false;
    }
    // El editor guarda las coordenadas en las fichas: así nadie más tiene que buscarlas.
    if (found.size && this.app.canEdit) {
      this.app.store.transact('Ubicar en el mapa', (d) => {
        for (const [id, geo] of found) if (d.get('persons', id)) R.updatePerson(d, id, { birthGeo: geo });
      });
    }
    this.update({ fit: true });
    if (failed) toast(`${failed} lugar${failed === 1 ? '' : 'es'} no se encontr${failed === 1 ? 'ó' : 'aron'} en el mapa. Revisa cómo están escritos.`, { duration: 6000 });
  }

  destroy() {
    this.map?.remove();
    this.map = null;
  }
}
