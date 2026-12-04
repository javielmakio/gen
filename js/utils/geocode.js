/**
 * geocode.js — Convierte "Pueblo, País" en coordenadas con el buscador
 * gratuito de OpenStreetMap (Nominatim).
 *
 * Reglas de uso de Nominatim: como mucho 1 consulta por segundo y guardar los
 * resultados. Por eso las consultas van en fila (una cada ~1,1 s) y cada
 * lugar se busca una sola vez: se recuerda en este navegador y, si quien
 * edita es el editor, se guarda en la ficha (birthGeo) para todos.
 */
const CACHE_KEY = 'raices.geocache.v1';
const ENDPOINT = 'https://nominatim.openstreetmap.org/search';
const GAP_MS = 1100;

let cache = {};
try {
  cache = JSON.parse(localStorage.getItem(CACHE_KEY) || '{}');
} catch {
  cache = {};
}
const persist = () => {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(cache));
  } catch { /* sin almacenamiento */ }
};

let queue = Promise.resolve();
let last = 0;

/** Resultado ya conocido (sin consultar): {lat,lng} | null (no encontrado) | undefined (no buscado). */
export function cachedGeo(q) {
  return q in cache ? cache[q] : undefined;
}

/**
 * Busca un lugar. Devuelve {lat, lng} o null si no se encontró.
 * Lanza un error si no hay conexión con el servicio.
 */
export function geocode(q) {
  q = String(q || '').trim().toLowerCase();
  if (!q) return Promise.resolve(null);
  if (q in cache) return Promise.resolve(cache[q]);
  const run = async () => {
    if (q in cache) return cache[q];
    const wait = last + GAP_MS - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    last = Date.now();
    const url = `${ENDPOINT}?format=jsonv2&limit=1&accept-language=es&q=${encodeURIComponent(q)}`;
    const res = await fetch(url, { headers: { Accept: 'application/json' } });
    if (!res.ok) throw new Error(`El buscador de lugares respondió ${res.status}`);
    const list = await res.json();
    const hit = Array.isArray(list) && list[0] ? { lat: Number(list[0].lat), lng: Number(list[0].lon) } : null;
    cache[q] = hit;
    persist();
    return hit;
  };
  const p = queue.then(run, run);
  queue = p.catch(() => {});
  return p;
}
