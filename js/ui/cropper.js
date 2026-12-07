/**
 * cropper.js — Recortar la fotografía antes de guardarla.
 *
 * Muestra la imagen dentro de un cuadro con un círculo guía (así se verá en
 * la tarjeta). Se mueve arrastrando, se acerca con la barra, la rueda del
 * ratón o pellizcando con dos dedos, y se puede girar 90°.
 * Devuelve un File JPEG cuadrado, o null si se cancela.
 */
import { html, $ } from '../utils/dom.js';
import { icon } from './icons.js';
import { openModal } from './components.js';
import { loadImage } from '../utils/image.js';

const OUT = 800; // lado en píxeles de la imagen recortada (luego se reduce al guardar)
const MAX_ZOOM = 5;

export async function cropImage(file) {
  if (!file?.type?.startsWith('image/')) throw new Error('El archivo no es una imagen.');
  const url = URL.createObjectURL(file);
  let img;
  try {
    img = await loadImage(url);
  } catch (err) {
    URL.revokeObjectURL(url);
    throw err;
  }
  const S = Math.max(220, Math.min(340, window.innerWidth - 64)); // lado del cuadro
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => {
      if (done) return;
      done = true;
      URL.revokeObjectURL(url);
      resolve(v);
    };
    const m = openModal({
      title: 'Recortar fotografía',
      size: 'sm',
      className: 'crop-modal',
      onClose: () => finish(null),
      content: html`<div class="crop">
        <div class="crop-stage" style="width:${S}px;height:${S}px" tabindex="0" aria-label="Arrastra para mover la foto">
          <img class="crop-img" src="${url}" alt="" draggable="false">
          <div class="crop-mask"></div>
        </div>
        <p class="muted small crop-hint">Arrastra para mover · pellizca o usa la barra para acercar</p>
        <div class="crop-tools">
          ${icon('zoomOut', 16)}
          <input type="range" class="crop-zoom" min="1" max="${MAX_ZOOM}" step="0.01" value="1" aria-label="Acercar">
          ${icon('zoomIn', 16)}
          <button type="button" class="icon-btn sm crop-rotate" title="Girar 90°" aria-label="Girar 90°">${icon('restore', 16)}</button>
        </div>
        <div class="modal-actions">
          <button type="button" class="btn btn-ghost" data-cancel>Cancelar</button>
          <button type="button" class="btn btn-primary" data-crop-ok>${icon('check', 15)} Usar foto</button>
        </div>
      </div>`,
    });
    const stage = $('.crop-stage', m.body);
    const el = $('.crop-img', m.body);
    const slider = $('.crop-zoom', m.body);
    const w = img.naturalWidth;
    const h = img.naturalHeight;
    const st = { zoom: 1, rot: 0, ox: 0, oy: 0 };
    const dims = () => (st.rot % 180 ? [h, w] : [w, h]);
    const scale = () => (S / Math.min(...dims())) * st.zoom;

    /** La imagen siempre cubre todo el cuadro. */
    const clamp = () => {
      const [ew, eh] = dims();
      const k = scale();
      const mx = Math.max(0, (ew * k - S) / 2);
      const my = Math.max(0, (eh * k - S) / 2);
      st.ox = Math.min(mx, Math.max(-mx, st.ox));
      st.oy = Math.min(my, Math.max(-my, st.oy));
    };
    const draw = () => {
      clamp();
      el.style.width = `${w}px`;
      el.style.height = `${h}px`;
      el.style.transform = `translate(-50%, -50%) translate(${st.ox}px, ${st.oy}px) rotate(${st.rot}deg) scale(${scale()})`;
      slider.value = String(st.zoom);
    };
    /** Acercar manteniendo fijo el punto (px, py) del cuadro (relativo al centro). */
    const zoomTo = (z, px = 0, py = 0) => {
      z = Math.min(MAX_ZOOM, Math.max(1, z));
      const f = z / st.zoom;
      st.ox = px - (px - st.ox) * f;
      st.oy = py - (py - st.oy) * f;
      st.zoom = z;
      draw();
    };
    draw();

    // Arrastrar y pellizcar
    const pts = new Map();
    let last = null;
    const center = (e) => {
      const r = stage.getBoundingClientRect();
      return [e.clientX - r.left - S / 2, e.clientY - r.top - S / 2];
    };
    const pinch = () => {
      const [a, b] = [...pts.values()];
      return { d: Math.hypot(a.x - b.x, a.y - b.y), x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    };
    stage.addEventListener('pointerdown', (e) => {
      stage.setPointerCapture(e.pointerId);
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      last = pts.size === 2 ? { ...pinch(), zoom: st.zoom } : { x: e.clientX, y: e.clientY };
      stage.classList.add('dragging');
    });
    stage.addEventListener('pointermove', (e) => {
      if (!pts.has(e.pointerId)) return;
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pts.size === 2) {
        const p = pinch();
        const r = stage.getBoundingClientRect();
        st.ox += p.x - last.x;
        st.oy += p.y - last.y;
        zoomTo(last.zoom * (p.d / last.d), p.x - r.left - S / 2, p.y - r.top - S / 2);
        last = { ...p, zoom: last.zoom, d: last.d };
      } else if (pts.size === 1) {
        st.ox += e.clientX - last.x;
        st.oy += e.clientY - last.y;
        last = { x: e.clientX, y: e.clientY };
        draw();
      }
    });
    const up = (e) => {
      pts.delete(e.pointerId);
      const rest = [...pts.values()][0];
      last = rest ? { x: rest.x, y: rest.y } : null;
      if (!pts.size) stage.classList.remove('dragging');
    };
    stage.addEventListener('pointerup', up);
    stage.addEventListener('pointercancel', up);
    stage.addEventListener('wheel', (e) => {
      e.preventDefault();
      zoomTo(st.zoom * Math.exp(-e.deltaY * 0.0015), ...center(e));
    }, { passive: false });
    stage.addEventListener('keydown', (e) => {
      const step = e.shiftKey ? 30 : 8;
      const moves = { ArrowLeft: [step, 0], ArrowRight: [-step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] };
      if (moves[e.key]) {
        e.preventDefault();
        st.ox += moves[e.key][0];
        st.oy += moves[e.key][1];
        draw();
      } else if (e.key === '+' || e.key === '=') zoomTo(st.zoom * 1.15);
      else if (e.key === '-') zoomTo(st.zoom / 1.15);
    });
    slider.addEventListener('input', () => zoomTo(Number(slider.value)));
    $('.crop-rotate', m.body).addEventListener('click', () => {
      st.rot = (st.rot + 90) % 360;
      [st.ox, st.oy] = [-st.oy, st.ox];
      draw();
    });
    $('[data-cancel]', m.body).addEventListener('click', () => m.close());
    $('[data-crop-ok]', m.body).addEventListener('click', async () => {
      const c = document.createElement('canvas');
      c.width = c.height = OUT;
      const ctx = c.getContext('2d');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, OUT, OUT);
      const k = OUT / S;
      ctx.imageSmoothingQuality = 'high';
      ctx.translate(OUT / 2 + st.ox * k, OUT / 2 + st.oy * k);
      ctx.rotate((st.rot * Math.PI) / 180);
      ctx.scale(scale() * k, scale() * k);
      ctx.drawImage(img, -w / 2, -h / 2);
      const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.9));
      const name = (file.name || 'foto').replace(/\.[^.]+$/, '') + '.jpg';
      finish(blob ? new File([blob], name, { type: 'image/jpeg' }) : null);
      m.close();
    });
    setTimeout(() => stage.focus({ preventScroll: true }), 60);
  });
}
