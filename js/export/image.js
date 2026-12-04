/**
 * image.js (export) — Convierte el SVG independiente del árbol en PNG, JPEG o PDF.
 * Las fotos se incrustan como data URL para que aparezcan en la imagen.
 */
import { renderStandaloneSVG } from '../ui/treeRenderer.js';
import { loadImage } from '../utils/image.js';
import { buildPdf } from './pdf.js';

/** Límite seguro de píxeles de un canvas en navegadores. */
const MAX_SIDE = 16000;
const MAX_AREA = 100e6;

export async function renderTreeToCanvas(opts, scale = 2) {
  const { svg, width, height } = renderStandaloneSVG(opts);
  const s = Math.min(scale, MAX_SIDE / width, MAX_SIDE / height, Math.sqrt(MAX_AREA / (width * height)));
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }));
  try {
    const img = await loadImage(url);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.floor(width * s));
    canvas.height = Math.max(1, Math.floor(height * s));
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fbfbfa';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas;
  } finally {
    URL.revokeObjectURL(url);
  }
}

const toBlob = (canvas, type, q) => new Promise((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error('No se pudo generar la imagen.'))), type, q));

export async function exportPNG(opts) {
  return toBlob(await renderTreeToCanvas(opts, 2), 'image/png');
}

export async function exportSVG(opts) {
  return new Blob([renderStandaloneSVG(opts).svg], { type: 'image/svg+xml' });
}

export async function exportPDF(opts, { page = 'A3' } = {}) {
  const canvas = await renderTreeToCanvas(opts, page === 'fit' ? 1.5 : 2);
  const jpegBlob = await toBlob(canvas, 'image/jpeg', 0.92);
  const jpeg = new Uint8Array(await jpegBlob.arrayBuffer());
  const pdf = buildPdf(jpeg, canvas.width, canvas.height, {
    title: opts.title || 'Árbol genealógico',
    subtitle: `${opts.layout.nodes.size} integrantes · Generado el ${new Date().toLocaleDateString('es')} · Hecho por Javier Velasquez`,
    page,
  });
  return new Blob([pdf], { type: 'application/pdf' });
}

/** Imprime el árbol: se genera una imagen y se abre el diálogo de impresión. */
export async function printTree(opts) {
  const canvas = await renderTreeToCanvas({ ...opts }, 2);
  const url = canvas.toDataURL('image/png');
  const root = document.createElement('div');
  root.id = 'print-root';
  root.innerHTML = `<h1>${opts.title ? opts.title.replace(/</g, '&lt;') : 'Árbol genealógico'}</h1><img alt="Árbol genealógico" src="${url}">`;
  document.body.appendChild(root);
  const img = root.querySelector('img');
  await new Promise((r) => (img.complete ? r() : (img.onload = r)));
  const cleanup = () => {
    root.remove();
    window.removeEventListener('afterprint', cleanup);
  };
  window.addEventListener('afterprint', cleanup);
  window.print();
  setTimeout(() => document.body.contains(root) && cleanup(), 60000);
}
