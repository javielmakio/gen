/**
 * model.js — Definición de las entidades del árbol genealógico.
 *
 * ARQUITECTURA DE DATOS (ver docs/ARCHITECTURE.md):
 *
 *   Person  ── una sola vez por individuo. Nunca se duplica.
 *   Union   ── una "familia": 0, 1 o 2 progenitores/pareja (partners).
 *              · 2 partners  → pareja (matrimonio, unión libre, divorcio…)
 *              · 1 partner   → progenitor con otro progenitor desconocido
 *              · 0 partners  → hermanos cuyos padres no se conocen todavía
 *   Link    ── vínculo hijo ↔ Union con un tipo (biológico, adoptivo, acogida).
 *
 * Con estas tres piezas se representan sin duplicar personas:
 *   hermanos (misma Union), medios hermanos (distinta Union con un progenitor
 *   común), hermanastros (hijos de las parejas de mis padres), segundas parejas
 *   (una persona en varias Union), familias ensambladas, adopciones, etc.
 *   Todo parentesco "derivado" (primos, tíos, cuñados…) se calcula, no se guarda.
 *
 * Los identificadores son UUID para que en el futuro varios colaboradores
 * puedan crear registros sin conflictos; `rev` y `updatedAt` permiten resolver
 * conflictos al sincronizar con una base de datos en la nube.
 */

export const SCHEMA_VERSION = 1;

export const GENDERS = [
  { value: 'F', label: 'Femenino' },
  { value: 'M', label: 'Masculino' },
  { value: 'X', label: 'Otro / no especificado' },
];

/** Estados posibles de una pareja. `ended` = la relación terminó. */
export const UNION_STATUS = {
  married: { label: 'Matrimonio', ended: false },
  partner: { label: 'Pareja / unión libre', ended: false },
  engaged: { label: 'Compromiso', ended: false },
  separated: { label: 'Separados', ended: true },
  divorced: { label: 'Divorciados', ended: true },
  widowed: { label: 'Viudez', ended: false },
  unknown: { label: 'No especificado', ended: false },
};

/** Tipos de filiación de un hijo con su familia. */
export const CHILD_KINDS = {
  biological: 'Biológico',
  adopted: 'Adoptivo',
  foster: 'De acogida',
  unknown: 'No especificado',
};

export function uid(prefix = '') {
  if (globalThis.crypto?.randomUUID) return prefix + crypto.randomUUID();
  return prefix + 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}

const nowIso = () => new Date().toISOString();
const str = (v) => (v == null ? '' : String(v)).trim();

export function toYear(v) {
  if (v === '' || v == null) return null;
  const n = parseInt(v, 10);
  return Number.isFinite(n) && n > 0 && n < 3000 ? n : null;
}

export const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const MONTH_DAYS = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]; // febrero admite el 29

export function toMonth(v) {
  const n = parseInt(v, 10);
  return Number.isInteger(n) && n >= 1 && n <= 12 ? n : null;
}

/** Día válido para ese mes (null si no hay mes o no existe, p. ej. 31 de abril). */
export function toDay(v, month) {
  const n = parseInt(v, 10);
  if (!month || !Number.isInteger(n) || n < 1) return null;
  return n <= MONTH_DAYS[month - 1] ? n : null;
}

/** "12 de marzo de 1950", "marzo de 1950", "12 de marzo", "1950" o "". */
export function formatDate(day, month, year) {
  const m = month ? MONTHS[month - 1] : '';
  if (day && m) return year ? `${day} de ${m} de ${year}` : `${day} de ${m}`;
  if (m) return year ? `${m} de ${year}` : m;
  return year ? String(year) : '';
}

function validPos(pos) {
  if (!pos || !Number.isFinite(pos.x) || !Number.isFinite(pos.y)) return null;
  return { x: Math.round(pos.x), y: Math.round(pos.y) };
}

/** Coordenadas {lat, lng, q} (q = lugar buscado, para saber si siguen vigentes). */
function validGeo(g) {
  if (!g || typeof g !== 'object') return null;
  const lat = Number(g.lat);
  const lng = Number(g.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  return { lat: Math.round(lat * 1e5) / 1e5, lng: Math.round(lng * 1e5) / 1e5, q: String(g.q || '') };
}

/** Libros: [{id, title, year, description, fileId (PDF guardado) | null, url (https) | null}] */
function normalizeBooks(list) {
  if (!Array.isArray(list)) return [];
  return list
    .slice(0, 100)
    .map((b) => ({
      id: typeof b?.id === 'string' && b.id ? b.id : uid('b_'),
      title: str(b?.title).slice(0, 200),
      year: toYear(b?.year),
      description: str(b?.description).slice(0, 600),
      fileId: typeof b?.fileId === 'string' && /^bk_[\w-]+$/.test(b.fileId) ? b.fileId : null,
      url: /^https:\/\/\S+$/i.test(str(b?.url)) ? str(b.url) : null,
    }))
    .filter((b) => b.title);
}

/* ─────────────────────── Fútbol y contacto ─────────────────────── */

/** Equipos sugeridos (se puede escribir cualquier otro). */
export const TEAMS = [
  'Atlético Nacional', 'Millonarios', 'América de Cali', 'Independiente Medellín', 'Deportivo Cali', 'Junior',
  'Independiente Santa Fe', 'Once Caldas', 'Deportes Tolima', 'Deportivo Pereira', 'Atlético Bucaramanga',
  'Deportivo Pasto', 'Envigado', 'Águilas Doradas', 'Alianza', 'La Equidad', 'Cúcuta Deportivo', 'Boyacá Chicó',
  'Real Madrid', 'FC Barcelona', 'Atlético de Madrid', 'Sevilla FC', 'Real Betis', 'Valencia CF', 'Athletic Club',
  'Manchester United', 'Manchester City', 'Liverpool', 'Chelsea', 'Arsenal', 'Bayern Múnich', 'Juventus',
  'AC Milan', 'Inter de Milán', 'PSG', 'Boca Juniors', 'River Plate', 'Flamengo', 'Selección Colombia',
];

/** Teléfono: solo dígitos, espacios, +, guiones, puntos y paréntesis; al menos 6 dígitos. */
export function toPhone(v) {
  const s = str(v).replace(/[^\d+\s().-]/g, '').replace(/\s+/g, ' ').trim().slice(0, 25);
  return (s.match(/\d/g) || []).length >= 6 ? s : '';
}
export const telHref = (phone) => `tel:${phone.replace(/[^\d+]/g, '')}`;
export const whatsappHref = (phone) => `https://wa.me/${phone.replace(/\D/g, '')}`;

/* ───────────────────────────── Person ───────────────────────────── */

export function normalizePerson(d) {
  return {
    id: d.id,
    firstName: str(d.firstName),
    lastName: str(d.lastName), // primer apellido
    lastName2: str(d.lastName2), // segundo apellido
    nickname: str(d.nickname),
    gender: ['M', 'F', 'X'].includes(d.gender) ? d.gender : '',
    birthYear: toYear(d.birthYear),
    birthMonth: toMonth(d.birthMonth),
    birthDay: toDay(d.birthDay, toMonth(d.birthMonth)),
    birthPlace: str(d.birthPlace), // pueblo, ciudad o municipio
    birthCountry: str(d.birthCountry),
    birthGeo: validGeo(d.birthGeo), // coordenadas del lugar de nacimiento (mapa) o null
    livePlace: str(d.livePlace), // dónde vive actualmente: pueblo, ciudad o municipio
    liveCountry: str(d.liveCountry),
    liveGeo: validGeo(d.liveGeo),
    books: normalizeBooks(d.books), // libros escritos por la persona
    team: str(d.team).slice(0, 60), // equipo de fútbol
    phone: toPhone(d.phone), // número de contacto (visible para quien vea el árbol)
    deceased: Boolean(d.deceased || toYear(d.deathYear)),
    deathYear: toYear(d.deathYear),
    deathMonth: toMonth(d.deathMonth),
    deathDay: toDay(d.deathDay, toMonth(d.deathMonth)),
    deathPlace: str(d.deathPlace),
    occupation: str(d.occupation),
    description: str(d.description),
    photoId: d.photoId || null,
    archived: Boolean(d.archived),
    pos: validPos(d.pos), // posición manual (arrastrada por el usuario) o null
    createdAt: d.createdAt || nowIso(),
    updatedAt: d.updatedAt || nowIso(),
    rev: Number.isInteger(d.rev) ? d.rev : 1,
  };
}

export function createPerson(data = {}) {
  const t = nowIso();
  return normalizePerson({ ...data, id: data.id || uid('p_'), createdAt: t, updatedAt: t, rev: 1 });
}

/** Devuelve una nueva versión de la persona con el parche aplicado. */
export function patchPerson(p, patch) {
  return normalizePerson({ ...p, ...patch, id: p.id, createdAt: p.createdAt, updatedAt: nowIso(), rev: p.rev + 1 });
}

/** Errores de validación de una persona (lista vacía = válida). */
export function validatePerson(p) {
  const errors = [];
  if (p.birthYear && p.deathYear && p.deathYear < p.birthYear) {
    errors.push('El año de fallecimiento no puede ser anterior al de nacimiento.');
  }
  const thisYear = new Date().getFullYear();
  if (p.birthYear && p.birthYear > thisYear) errors.push('El año de nacimiento está en el futuro.');
  if (p.deathYear && p.deathYear > thisYear) errors.push('El año de fallecimiento está en el futuro.');
  return errors;
}

/* ───────────────────────────── Union ───────────────────────────── */

export function normalizeUnion(d) {
  const partners = [...new Set((d.partners || []).filter(Boolean))].slice(0, 2);
  return {
    id: d.id,
    partners,
    status: UNION_STATUS[d.status] ? d.status : partners.length === 2 ? 'married' : 'unknown',
    startYear: toYear(d.startYear),
    endYear: toYear(d.endYear),
    createdAt: d.createdAt || nowIso(),
    updatedAt: d.updatedAt || nowIso(),
    rev: Number.isInteger(d.rev) ? d.rev : 1,
  };
}

export function createUnion(data = {}) {
  const t = nowIso();
  return normalizeUnion({ ...data, id: data.id || uid('u_'), createdAt: t, updatedAt: t, rev: 1 });
}

export function patchUnion(u, patch) {
  return normalizeUnion({ ...u, ...patch, id: u.id, createdAt: u.createdAt, updatedAt: nowIso(), rev: u.rev + 1 });
}

/* ───────────────────────────── Link ───────────────────────────── */

export function normalizeLink(d) {
  return {
    id: d.id,
    unionId: d.unionId,
    childId: d.childId,
    kind: CHILD_KINDS[d.kind] ? d.kind : 'biological',
    createdAt: d.createdAt || nowIso(),
    updatedAt: d.updatedAt || nowIso(),
    rev: Number.isInteger(d.rev) ? d.rev : 1,
  };
}

export function createLink(data = {}) {
  const t = nowIso();
  return normalizeLink({ ...data, id: data.id || uid('l_'), createdAt: t, updatedAt: t, rev: 1 });
}

export function patchLink(l, patch) {
  return normalizeLink({ ...l, ...patch, id: l.id, createdAt: l.createdAt, updatedAt: nowIso(), rev: l.rev + 1 });
}

/* ───────────────────────── Presentación ───────────────────────── */

export function unknownName(p) {
  return p?.gender === 'F' ? 'Desconocida' : p?.gender === 'M' ? 'Desconocido' : 'Desconocido/a';
}

export function fullName(p) {
  if (!p) return '';
  const n = [p.firstName, p.lastName, p.lastName2].filter(Boolean).join(' ').trim();
  return n || unknownName(p);
}

/** Apellidos de la persona (cada uno es una etiqueta para filtrar). */
export function surnames(p) {
  return [p?.lastName, p?.lastName2].map((x) => (x || '').trim()).filter(Boolean);
}

/** Lugar de nacimiento legible: "Pueblo, País". */
export function birthPlaceLabel(p) {
  return [p?.birthPlace, p?.birthCountry].map((x) => (x || '').trim()).filter(Boolean).join(', ');
}

/** Dónde vive: "Ciudad, País". */
export function livePlaceLabel(p) {
  return [p?.livePlace, p?.liveCountry].map((x) => (x || '').trim()).filter(Boolean).join(', ');
}

export function liveGeoQuery(p) {
  return livePlaceLabel(p).toLowerCase();
}

/** Texto que se busca en el mapa para ubicar el nacimiento ('' si no hay datos). */
export function birthGeoQuery(p) {
  return birthPlaceLabel(p).toLowerCase();
}

export function lifespan(p) {
  if (!p) return '';
  const b = p.birthYear ?? '';
  const d = p.deathYear ?? '';
  if (!b && !d) return p.deceased ? '† ?' : '';
  if (p.deceased || d) return `${b || '?'} – ${d || '?'}`;
  return `n. ${b}`;
}

/** Edad actual o al fallecer, si se puede calcular. */
export function age(p) {
  if (!p?.birthYear) return null;
  if (p.deceased) return p.deathYear ? p.deathYear - p.birthYear : null;
  return new Date().getFullYear() - p.birthYear;
}

/** Persona con datos clave sin completar (se marca visualmente). */
export function isIncomplete(p) {
  return !p.firstName || !p.lastName || !p.birthYear || !(p.birthPlace || p.birthCountry);
}

export function initials(p) {
  const a = (p.firstName || '').trim()[0] || '';
  const b = (p.lastName || '').trim()[0] || '';
  return (a + b).toUpperCase() || '?';
}

export function emptyState() {
  return { persons: new Map(), unions: new Map(), links: new Map() };
}
