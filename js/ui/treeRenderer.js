/**
 * treeRenderer.js — Genera el SVG del árbol (tarjetas, conexiones, bandas de
 * generación) como texto. Lo usan tanto la vista interactiva como la
 * exportación a imagen/PDF/impresión, por eso los estilos van embebidos
 * dentro del propio SVG (TREE_CSS) y no dependen de la hoja de estilos.
 */
import { LAYOUT, levelY } from '../core/layout.js';
import { fullName, lifespan, isIncomplete, initials, birthPlaceLabel } from '../core/model.js';
import { generationLabel } from '../core/kinship.js';
import { escapeHtml as esc } from '../utils/dom.js';

const { CARD_W: W, CARD_H: H, ROW_GAP, ROW_H } = LAYOUT;
const BAND = 46; // alto de la banda de color de la generación en la tarjeta

/**
 * Paleta viva y contrastada para distinguir generaciones (sin morado, que
 * se reserva para la cruz de los fallecidos). Colores vecinos muy distintos.
 */
export const GEN_COLORS = ['#e53935', '#1e88e5', '#43a047', '#fb8c00', '#d81b60', '#00acc1', '#fdd835', '#6d4c41'];
export const genColor = (gen) => GEN_COLORS[(((gen - 1) % GEN_COLORS.length) + GEN_COLORS.length) % GEN_COLORS.length];

/**
 * ¿Llegó a la familia por pareja (no es del linaje directo)? Es así cuando
 * no tiene padres en el árbol pero su pareja sí. La pareja fundadora (sin
 * padres ninguno de los dos) se considera linaje directo.
 */
export function isInLaw(graph, id) {
  if (graph.parents(id).length) return false;
  return graph.partners(id).some((q) => graph.parents(q.id).length > 0);
}

/** Número de generación: Gen 1 = la generación más antigua registrada. */
export function genNumber(layout, level) {
  return level - layout.minLevel + 1; // la fila más antigua del árbol es siempre la Gen 1
}

export const TREE_CSS = `
.ft{font-family:Inter,ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif}
.ft .band{opacity:.07}
.ft .band.alt{opacity:.11}
.ft .band-label{font-size:22px;font-weight:800;letter-spacing:.04em;text-transform:uppercase}
.ft .band-sub{font-size:12px;fill:#6f6e69;font-weight:500}
.ft .edge{fill:none;stroke:#b9b7b0;stroke-width:1.4;stroke-linecap:round;stroke-linejoin:round}
.ft .edge.partner{stroke:#a8a59c;stroke-width:1.6}
.ft .edge.ended{stroke-dasharray:5 4}
.ft .edge.adopted,.ft .edge.foster{stroke-dasharray:2 4}
.ft .anchor{fill:#a8a59c}
.ft .anchor.ended{fill:#fff;stroke:#a8a59c;stroke-width:1.4}
.ft .unknown-parents{fill:#fff;stroke:#c9c7c0;stroke-width:1.4;stroke-dasharray:3 3}
.ft .unknown-q{font-size:11px;fill:#9b9a97;text-anchor:middle;font-weight:600}
.ft .card{fill:#fff;stroke:#e3e2de;stroke-width:1}
.ft .node.deceased .card{fill:#f8f8f6}
.ft .node.unknown .card{stroke-dasharray:4 3;stroke:#cfcdc6}
.ft .gen-edge{fill:none;stroke-width:1.5;stroke-opacity:.55}
.ft .avatar-ring{fill:#fff}
.ft .node.inlaw .gen-band{opacity:.32}
.ft .node.inlaw .gen-edge{stroke-opacity:.25;stroke-dasharray:6 4}
.ft .node.inlaw .card{fill:#fcfcfb}
.ft .inlaw-tag{font-size:10px;font-weight:700;letter-spacing:.06em;text-anchor:start;dominant-baseline:central;fill:#5f5d58}
.ft .avatar-bg{fill:#f1f0ec}
.ft .node.deceased .avatar-img{filter:grayscale(1)}
.ft .dec-ring{fill:none;stroke:#7c3aed;stroke-width:3}
.ft .dec-badge circle{fill:#7c3aed;stroke:#fff;stroke-width:2.5}
.ft .dec-badge rect{fill:#fff}
.ft .avatar-txt{font-size:24px;font-weight:600;fill:#8a8780;text-anchor:middle;dominant-baseline:central}
.ft .name{font-size:13.5px;font-weight:700;fill:#22211f;text-anchor:middle}
.ft .line2{font-size:12px;fill:#55534e;text-anchor:middle}
.ft .line3{font-size:11.5px;fill:#7a7872;text-anchor:middle}
.ft .line4{font-size:11px;fill:#a3a19b;font-style:italic;text-anchor:middle}
.ft .node.unknown .name{fill:#8f8d87;font-style:italic}
.ft .badge-dot{fill:#fff;stroke:#e0a33a;stroke-width:3}
.ft .home-badge{fill:#fff;stroke:#2f6feb;stroke-width:2}
.ft .home-star{fill:#2f6feb;font-size:13px;text-anchor:middle;dominant-baseline:central}
.ft .toggle rect{fill:#fff;stroke:#d6d4ce}
.ft .toggle text{font-size:10.5px;font-weight:600;fill:#6f6e69;text-anchor:middle;dominant-baseline:central}
.ft .node.selected .gen-edge{stroke:#2f6feb;stroke-width:4;stroke-opacity:1}
.ft .node.match .gen-edge{stroke:#e0a33a;stroke-width:4;stroke-opacity:1}
.ft.has-hl .node:not(.hl){opacity:.22}
.ft.has-hl .edge:not(.hl),.ft.has-hl .anchor:not(.hl),.ft.has-hl .unknown-parents:not(.hl){opacity:.18}
.ft.has-hl .edge.hl{stroke:#2f6feb;stroke-width:2}
.ft.has-hl .anchor.hl{fill:#2f6feb}
.ft .node.filtered,.ft .edge.filtered,.ft .anchor.filtered{display:none}
.ft .book-badge rect{fill:#fdf0de;stroke:#f0d3a6}
.ft .book-badge text{font-size:14px;font-weight:600;dominant-baseline:middle;text-anchor:middle;fill:#8a5208}
.ft.has-tag .node:not(.tag){opacity:.16}
.ft.has-tag .edge,.ft.has-tag .anchor,.ft.has-tag .unknown-parents{opacity:.35}
.ft.has-tag .node.tag .gen-edge{stroke:#2f6feb;stroke-width:4;stroke-opacity:1}
`;

/* ───────────────────── Medición y recorte de texto ───────────────────── */

let ctx = null;
function measure(text, font) {
  if (typeof document === 'undefined') return text.length * 7;
  if (!ctx) ctx = document.createElement('canvas').getContext('2d');
  ctx.font = font;
  return ctx.measureText(text).width;
}
const FONT = 'Inter,ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif';
const cache = new Map();
/** Parte un texto en dos líneas que quepan en `max` (la segunda se recorta con "…"). */
export function wrap2(text, max, font) {
  if (!text) return ['', ''];
  if (measure(text, font) <= max) return [text, ''];
  const words = text.split(/\s+/);
  let first = words[0];
  let i = 1;
  while (i < words.length && measure(`${first} ${words[i]}`, font) <= max) first += ` ${words[i++]}`;
  if (measure(first, font) > max) return [fit(text, max, font), ''];
  return [first, fit(words.slice(i).join(' '), max, font)];
}
/** Recorta con "…" para que quepa en `max` píxeles. */
export function fit(text, max, font) {
  if (!text) return '';
  const key = `${font}|${max}|${text}`;
  if (cache.has(key)) return cache.get(key);
  let out = text;
  if (measure(text, font) > max) {
    let lo = 0;
    let hi = text.length;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (measure(text.slice(0, mid) + '…', font) <= max) lo = mid;
      else hi = mid - 1;
    }
    out = text.slice(0, lo).trimEnd() + '…';
  }
  if (cache.size > 5000) cache.clear();
  cache.set(key, out);
  return out;
}

/* ─────────────────────────── Conexiones ─────────────────────────── */

/** Trazo ortogonal con esquinas redondeadas. */
function roundedPath(points, r = 10) {
  let d = `M${points[0][0]},${points[0][1]}`;
  for (let i = 1; i < points.length - 1; i++) {
    const [x0, y0] = points[i - 1];
    const [x1, y1] = points[i];
    const [x2, y2] = points[i + 1];
    const l1 = Math.hypot(x1 - x0, y1 - y0);
    const l2 = Math.hypot(x2 - x1, y2 - y1);
    const rr = Math.min(r, l1 / 2, l2 / 2);
    if (rr < 0.5) {
      d += ` L${x1},${y1}`;
      continue;
    }
    const ax = x1 - ((x1 - x0) / l1) * rr;
    const ay = y1 - ((y1 - y0) / l1) * rr;
    const bx = x1 + ((x2 - x1) / l2) * rr;
    const by = y1 + ((y2 - y1) / l2) * rr;
    d += ` L${ax.toFixed(1)},${ay.toFixed(1)} Q${x1},${y1} ${bx.toFixed(1)},${by.toFixed(1)}`;
  }
  const last = points[points.length - 1];
  return d + ` L${last[0]},${last[1]}`;
}

/**
 * Calcula todas las conexiones a partir de las posiciones actuales.
 * Devuelve [{ d, cls, ids:[...personas implicadas], kind:'partner'|'child'|'anchor'|'unknown', unionId }]
 */
export function computeEdges(graph, nodes, unions) {
  const out = [];
  const childRows = new Map(); // y de hijos → [{union, span}] para escalonar buses
  const items = [];
  for (const u of unions) {
    const ps = graph.unionPartners(u).filter((id) => nodes.has(id)).sort((a, b) => nodes.get(a).x - nodes.get(b).x);
    const kids = graph.unionChildren(u.id).filter((c) => nodes.has(c.id));
    if (!ps.length && kids.length < 1) continue;
    if (ps.length < 2 && !kids.length) continue;
    const ended = graph.state && ['divorced', 'separated'].includes(u.status);
    let anchor;
    if (ps.length === 2) {
      const A = nodes.get(ps[0]);
      const B = nodes.get(ps[1]);
      let d;
      if (Math.abs(A.y - B.y) < 6 && B.x >= A.x + W - 1) {
        const y = A.y + H / 2;
        d = `M${A.x + W},${y} L${B.x},${B.y + H / 2}`;
        anchor = [(A.x + W + B.x) / 2, y];
      } else {
        const x1 = A.x + W / 2;
        const y1 = A.y + H;
        const x2 = B.x + W / 2;
        const y2 = B.y + H;
        const dip = Math.max(y1, y2) + 26;
        d = `M${x1},${y1} C${x1},${dip} ${x2},${dip} ${x2},${y2}`;
        anchor = [(x1 + x2) / 2, Math.max(y1, y2) + 19];
      }
      out.push({ d, cls: `partner${ended ? ' ended' : ''}`, ids: ps, kind: 'partner', unionId: u.id });
      out.push({ anchor, cls: ended ? 'ended' : '', ids: ps, kind: 'anchor', unionId: u.id });
    } else if (ps.length === 1) {
      const A = nodes.get(ps[0]);
      anchor = [A.x + W / 2, A.y + H];
    } else {
      const xs = kids.map((c) => nodes.get(c.id).x + W / 2);
      const top = Math.min(...kids.map((c) => nodes.get(c.id).y));
      anchor = [(Math.min(...xs) + Math.max(...xs)) / 2, top - ROW_GAP * 0.62];
      out.push({ anchor, cls: '', ids: kids.map((c) => c.id), kind: 'unknown', unionId: u.id });
    }
    if (!kids.length) continue;
    const xs = kids.map((c) => nodes.get(c.id).x + W / 2).concat(anchor[0]);
    const rowY = Math.min(...kids.map((c) => nodes.get(c.id).y));
    const item = { u, ps, kids, anchor, ended, span: [Math.min(...xs), Math.max(...xs)], track: 0 };
    items.push(item);
    if (!childRows.has(rowY)) childRows.set(rowY, []);
    childRows.get(rowY).push(item);
  }
  // Asignación de "carriles" para que los buses horizontales de familias distintas no se superpongan.
  const OFFS = [0, -12, 12, -24, 24, -36, 36];
  for (const row of childRows.values()) {
    row.sort((a, b) => a.span[0] - b.span[0]);
    const tracksEnd = [];
    for (const it of row) {
      let t = tracksEnd.findIndex((end) => end < it.span[0] - 8);
      if (t === -1) {
        t = tracksEnd.length;
        tracksEnd.push(it.span[1]);
      } else tracksEnd[t] = it.span[1];
      it.track = OFFS[t % OFFS.length];
    }
  }
  for (const it of items) {
    const [ax, ay] = it.anchor;
    for (const c of it.kids) {
      const K = nodes.get(c.id);
      const cx = K.x + W / 2;
      const top = K.y;
      let d;
      if (top - ay < 24) {
        d = `M${ax},${ay} C${ax},${ay + 40} ${cx},${top - 40} ${cx},${top}`;
      } else {
        const busY = Math.max(ay + 12, Math.min(top - 14, top - ROW_GAP / 2 + it.track));
        d = Math.abs(ax - cx) < 1 ? `M${ax},${ay} L${cx},${top}` : roundedPath([[ax, ay], [ax, busY], [cx, busY], [cx, top]]);
      }
      out.push({ d, cls: `child ${c.kind}`, ids: [...it.ps, c.id], child: c.id, kind: 'child', unionId: it.u.id });
    }
  }
  return out;
}

/* ─────────────────────────── Render de piezas ─────────────────────────── */

export function renderEdges(edges, { hl = null, hidden = null } = {}) {
  let s = '';
  for (const e of edges) {
    const isHl = hl && edgeHighlighted(e, hl);
    const filtered = hidden && e.ids.some((id) => hidden.has(id)) ? ' filtered' : '';
    const cls = `${isHl ? ' hl' : ''}${filtered}`;
    const data = `data-u="${e.unionId}" data-ids="${e.ids.join(' ')}"`;
    if (e.kind === 'anchor') {
      s += `<circle class="anchor ${e.cls}${cls}" ${data} cx="${e.anchor[0]}" cy="${e.anchor[1]}" r="3.2"/>`;
    } else if (e.kind === 'unknown') {
      s += `<g class="unknown-parents-g${cls}" ${data}><circle class="unknown-parents${cls}" cx="${e.anchor[0]}" cy="${e.anchor[1]}" r="9"/><text class="unknown-q" x="${e.anchor[0]}" y="${e.anchor[1] + 4}">?</text></g>`;
    } else {
      s += `<path class="edge ${e.cls}${cls}" ${data} d="${e.d}"/>`;
    }
  }
  return s;
}

export function edgeHighlighted(e, hl) {
  if (e.kind === 'child') return hl.has(e.child) && e.ids.some((id) => id !== e.child && hl.has(id));
  if (e.kind === 'unknown') return e.ids.filter((id) => hl.has(id)).length >= 1;
  return e.ids.every((id) => hl.has(id));
}

/**
 * Tarjeta de una persona.
 * opts: { photoUrl(photoId), homeId, gen, selected, hl, match, toggle: {collapsed, count}|null, interactive }
 */
export function renderCard(p, n, opts) {
  const unknown = !p.firstName && !p.lastName;
  const cls = ['node'];
  if (p.deceased) cls.push('deceased');
  if (unknown) cls.push('unknown');
  if (opts.selected) cls.push('selected');
  if (opts.hl) cls.push('hl');
  if (opts.match) cls.push('match');
  if (opts.filtered) cls.push('filtered');
  if (opts.inLaw) cls.push('inlaw');
  const color = genColor(opts.gen);
  const TW = W - 20; // ancho útil del texto
  const [name1, name2] = wrap2(fullName(p), TW, `700 13.5px ${FONT}`);
  const years = lifespan(p);
  const nick = p.nickname ? `“${p.nickname}”` : '';
  const line2 = fit([nick, years].filter(Boolean).join(' · ') || (unknown ? 'Datos por completar' : 'Año desconocido'), TW, `12px ${FONT}`);
  const line3 = fit(birthPlaceLabel(p) || p.occupation || '', TW, `11.5px ${FONT}`);
  const line4 = fit(p.description || '', TW, `italic 11px ${FONT}`);
  const url = p.photoId && opts.photoUrl ? opts.photoUrl(p.photoId) : null;

  // Tarjeta vertical: banda de color de la generación arriba, foto encima de la banda y datos debajo.
  let s = `<g class="${cls.join(' ')}" data-id="${p.id}" transform="translate(${n.x},${n.y})" style="--gen:${color}">`;
  s += `<rect class="card" width="${W}" height="${H}" rx="14"/>`;
  s += `<path class="gen-band" d="M0,14 a14,14 0 0 1 14,-14 h${W - 28} a14,14 0 0 1 14,14 v${BAND - 14} h-${W} z" fill="${color}"/>`;
  s += `<rect class="gen-edge" x="0.5" y="0.5" width="${W - 1}" height="${H - 1}" rx="13.5" stroke="${color}"/>`;
  if (opts.inLaw) s += `<text class="inlaw-tag" x="12" y="15">PAREJA</text>`;
  const R = 42;
  const cx = W / 2;
  const cy = BAND + 8;
  s += `<circle class="avatar-ring" cx="${cx}" cy="${cy}" r="${R + 4}"/>`;
  s += `<circle class="avatar-bg" cx="${cx}" cy="${cy}" r="${R}"/>`;
  if (url) {
    s += `<image class="avatar-img" href="${esc(url)}" x="${cx - R}" y="${cy - R}" width="${R * 2}" height="${R * 2}" clip-path="url(#ft-avatar-clip)" preserveAspectRatio="xMidYMid slice"/>`;
  } else {
    s += `<text class="avatar-txt" x="${cx}" y="${cy}">${unknown ? '?' : esc(initials(p))}</text>`;
  }
  if (p.deceased) {
    // Fallecido/a: anillo y cruz morada (color del luto) sobre la foto.
    s += `<circle class="dec-ring" cx="${cx}" cy="${cy}" r="${R + 1}"/>`;
    const bx = cx + R * 0.72;
    const by = cy + R * 0.72;
    s += `<g class="dec-badge"><title>Fallecido/a</title><circle cx="${bx}" cy="${by}" r="12"/>`
      + `<rect x="${bx - 1.9}" y="${by - 8}" width="3.8" height="16" rx="1"/><rect x="${bx - 6}" y="${by - 4.4}" width="12" height="3.8" rx="1"/></g>`;
  }
  let y = cy + R + 22;
  s += `<text class="name" x="${cx}" y="${y}">${esc(name1)}</text>`;
  if (name2) s += `<text class="name" x="${cx}" y="${(y += 17)}">${esc(name2)}</text>`;
  s += `<text class="line2" x="${cx}" y="${(y += 19)}">${esc(line2)}${p.deceased && !years.includes('†') ? ' †' : ''}</text>`;
  if (line3) s += `<text class="line3" x="${cx}" y="${(y += 17)}">${esc(line3)}</text>`;
  if (line4 && y < H - 30) s += `<text class="line4" x="${cx}" y="${(y += 16)}">${esc(line4)}</text>`;
  if (opts.homeId === p.id) {
    s += `<circle class="home-badge" cx="${W - 18}" cy="18" r="11"><title>Persona principal</title></circle><text class="home-star" x="${W - 18}" y="18.5">★</text>`;
  } else if (!unknown && isIncomplete(p)) {
    s += `<circle class="badge-dot" cx="${W - 16}" cy="16" r="5"><title>Datos incompletos</title></circle>`;
  }
  if (p.books?.length) {
    const n = p.books.length;
    s += `<g class="book-badge" transform="translate(${W - 62},${H - 12})"><title>${n} ${n === 1 ? 'libro' : 'libros'}</title><rect width="50" height="24" rx="12"/><text x="25" y="12.5">📖 ${n}</text></g>`;
  }
  if (opts.toggle && opts.interactive) {
    const label = opts.toggle.collapsed ? `+${opts.toggle.count}` : '−';
    const tw = opts.toggle.collapsed ? Math.max(30, 14 + label.length * 7) : 22;
    s += `<g class="toggle" data-toggle="${p.id}" transform="translate(${W / 2 - tw / 2},${H - 8})"><title>${opts.toggle.collapsed ? 'Expandir rama' : 'Contraer rama'}</title><rect width="${tw}" height="16" rx="8"/><text x="${tw / 2}" y="8.5">${label}</text></g>`;
  }
  return s + '</g>';
}

/** Bandas horizontales que distinguen cada generación. */
export function renderBands(layout, bounds, { homeName = '', counts = new Map(), hiddenLevels = null } = {}) {
  let s = '';
  const x0 = bounds.minX - 320;
  const width = bounds.maxX - bounds.minX + 640;
  for (let L = layout.minLevel; L <= layout.maxLevel; L++) {
    if (hiddenLevels?.has(L)) continue;
    const y = levelY(layout, L) - ROW_GAP / 2;
    const gen = genNumber(layout, L);
    const offset = L;
    const col = genColor(gen);
    s += `<rect class="band${(L - layout.minLevel) % 2 ? ' alt' : ''}" x="${x0}" y="${y}" width="${width}" height="${ROW_H}" fill="${col}"/>`;
    s += `<rect x="${x0 + 22}" y="${y + ROW_GAP / 2 + 6}" width="8" height="${H - 12}" rx="4" fill="${col}"/>`;
    s += `<text class="band-label" x="${x0 + 42}" y="${y + ROW_GAP / 2 + 34}" fill="${col}">Gen ${gen}</text>`;
    s += `<text class="band-sub" x="${x0 + 40}" y="${y + ROW_GAP / 2 + 52}">${esc(generationLabel(offset))}</text>`;
    const c = counts.get(L);
    if (c) s += `<text class="band-sub" x="${x0 + 40}" y="${y + ROW_GAP / 2 + 68}">${c} ${c === 1 ? 'persona' : 'personas'}</text>`;
  }
  return s;
}

export function svgDefs() {
  return `<defs><style>${TREE_CSS}</style><clipPath id="ft-avatar-clip" clipPathUnits="objectBoundingBox"><circle cx=".5" cy=".5" r=".5"/></clipPath></defs>`;
}

/**
 * SVG completo e independiente (para exportar): incluye estilos y fotos embebidas.
 */
export function renderStandaloneSVG({ graph, layout, photoUrl, homeId, title = '', hl = null, hiddenSet = null }) {
  const nodes = new Map([...layout.nodes].filter(([id]) => !hiddenSet?.has(id)));
  const b = nodes.size ? boundsFromNodes(nodes) : layout.bounds;
  const pad = 60;
  const bandPad = 320;
  const titleH = title ? 70 : 0;
  const minX = b.minX - bandPad;
  const minY = b.minY - ROW_GAP / 2 - titleH;
  const width = b.maxX - b.minX + bandPad * 2;
  const height = b.maxY - b.minY + ROW_GAP + titleH + pad;
  const edges = computeEdges(graph, nodes, [...graph.state.unions.values()]);
  const counts = new Map();
  for (const n of nodes.values()) counts.set(n.level, (counts.get(n.level) || 0) + 1);
  const hiddenLevels = new Set();
  for (let L = layout.minLevel; L <= layout.maxLevel; L++) if (!counts.get(L)) hiddenLevels.add(L);
  let s = `<svg xmlns="http://www.w3.org/2000/svg" class="ft${hl ? ' has-hl' : ''}" viewBox="${minX} ${minY} ${width} ${height}" width="${width}" height="${height}">`;
  s += svgDefs();
  s += `<rect x="${minX}" y="${minY}" width="${width}" height="${height}" fill="#fbfbfa"/>`;
  if (title) {
    s += `<text x="${minX + 40}" y="${minY + 46}" style="font-size:26px;font-weight:650;fill:#2f2e2b">${esc(title)}</text>`;
    s += `<text x="${minX + width - 40}" y="${minY + 46}" text-anchor="end" style="font-size:13px;fill:#9b9a97">${nodes.size} integrantes · ${new Date().toLocaleDateString('es')}</text>`;
  }
  s += renderBands(layout, b, { counts, hiddenLevels });
  s += `<g>${renderEdges(edges, { hl })}</g><g>`;
  for (const n of nodes.values()) {
    const p = graph.person(n.id);
    s += renderCard(p, n, { photoUrl, homeId, gen: genNumber(layout, n.level), hl: hl?.has(n.id), inLaw: isInLaw(graph, n.id), interactive: false });
  }
  return { svg: s + '</g></svg>', width, height };
}

export function boundsFromNodes(nodes) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const n of nodes.values()) {
    minX = Math.min(minX, n.x);
    minY = Math.min(minY, n.y);
    maxX = Math.max(maxX, n.x + W);
    maxY = Math.max(maxY, n.y + H);
  }
  return { minX, minY, maxX, maxY };
}
