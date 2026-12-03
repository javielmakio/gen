/**
 * pdf.js — Generador mínimo de PDF sin dependencias.
 *
 * Crea un documento de una página con una imagen JPEG (el árbol renderizado)
 * ajustada a la página y un encabezado de texto en Helvetica (WinAnsi, admite
 * tildes y eñes). Es suficiente para imprimir o compartir el árbol.
 */

const enc = new TextEncoder();

/** Texto a bytes WinAnsi (Latin-1 para los caracteres habituales del español). */
function winAnsi(str) {
  const map = { '–': 0x96, '—': 0x97, '“': 0x93, '”': 0x94, '‘': 0x91, '’': 0x92, '…': 0x85, '€': 0x80, '·': 0xb7 };
  const out = [];
  for (const ch of str) {
    const code = ch.codePointAt(0);
    if (map[ch]) out.push(map[ch]);
    else if (code < 256) out.push(code);
    else out.push(0x3f); // '?'
  }
  return out;
}

function pdfString(str) {
  const bytes = winAnsi(str);
  let s = '(';
  for (const b of bytes) {
    if (b === 0x28 || b === 0x29 || b === 0x5c) s += '\\' + String.fromCharCode(b);
    else if (b < 32 || b > 126) s += '\\' + b.toString(8).padStart(3, '0');
    else s += String.fromCharCode(b);
  }
  return s + ')';
}

/** Tamaños de página en puntos (apaisado). */
export const PAGE_SIZES = { A4: [841.89, 595.28], A3: [1190.55, 841.89], A2: [1683.78, 1190.55] };

/**
 * @param {Uint8Array} jpeg  bytes JPEG
 * @param {number} imgW, imgH  dimensiones en píxeles
 * @param {{ title?, subtitle?, page?: 'A4'|'A3'|'A2'|'fit' }} opts
 * @returns {Uint8Array}
 */
export function buildPdf(jpeg, imgW, imgH, { title = '', subtitle = '', page = 'A3' } = {}) {
  const margin = 28;
  const header = title ? 42 : 0;
  let [pw, ph] = PAGE_SIZES[page] || [0, 0];
  if (page === 'fit' || !pw) {
    pw = Math.min(14400, Math.max(400, imgW * 0.75 + margin * 2));
    ph = Math.min(14400, Math.max(300, imgH * 0.75 + margin * 2 + header));
  } else if (imgH > imgW * 1.1) {
    [pw, ph] = [ph, pw]; // vertical si el árbol es más alto que ancho
  }
  const availW = pw - margin * 2;
  const availH = ph - margin * 2 - header;
  const scale = Math.min(availW / imgW, availH / imgH);
  const dw = imgW * scale;
  const dh = imgH * scale;
  const dx = margin + (availW - dw) / 2;
  const dy = margin + (availH - dh) / 2;

  let content = `q ${dw.toFixed(2)} 0 0 ${dh.toFixed(2)} ${dx.toFixed(2)} ${dy.toFixed(2)} cm /Im0 Do Q\n`;
  if (title) {
    content += `BT /F1 16 Tf 0.18 0.18 0.17 rg ${margin} ${(ph - margin - 14).toFixed(2)} Td ${pdfString(title)} Tj ET\n`;
  }
  if (subtitle) {
    content += `BT /F1 9 Tf 0.55 0.55 0.53 rg ${margin} ${(ph - margin - 30).toFixed(2)} Td ${pdfString(subtitle)} Tj ET\n`;
  }
  const contentBytes = Uint8Array.from(winAnsi(content));

  const parts = [];
  const offsets = [];
  let length = 0;
  const add = (data) => {
    const bytes = typeof data === 'string' ? enc.encode(data) : data;
    parts.push(bytes);
    length += bytes.length;
  };
  const obj = (n, body, stream = null) => {
    offsets[n] = length;
    add(`${n} 0 obj\n${body}\n`);
    if (stream) {
      add('stream\n');
      add(stream);
      add('\nendstream\n');
    }
    add('endobj\n');
  };

  add('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');
  obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
  obj(2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
  obj(3, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pw.toFixed(2)} ${ph.toFixed(2)}] /Resources << /XObject << /Im0 4 0 R >> /Font << /F1 6 0 R >> >> /Contents 5 0 R >>`);
  obj(4, `<< /Type /XObject /Subtype /Image /Width ${imgW} /Height ${imgH} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>`, jpeg);
  obj(5, `<< /Length ${contentBytes.length} >>`, contentBytes);
  obj(6, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  obj(7, `<< /Producer ${pdfString('Árbol genealógico')} /Title ${pdfString(title || 'Árbol genealógico')} >>`);

  const xref = length;
  let x = `xref\n0 8\n0000000000 65535 f \n`;
  for (let i = 1; i <= 7; i++) x += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  add(x);
  add(`trailer\n<< /Size 8 /Root 1 0 R /Info 7 0 R >>\nstartxref\n${xref}\n%%EOF\n`);

  const out = new Uint8Array(length);
  let pos = 0;
  for (const p of parts) {
    out.set(p, pos);
    pos += p.length;
  }
  return out;
}
