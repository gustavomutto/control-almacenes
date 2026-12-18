// Selector de fotos: clic para escoger archivo, arrastrar y soltar, pegar (Ctrl+V)
// o tomar la foto con la cámara del computador. La foto se recorta a un tamaño
// razonable aquí mismo y se guarda como JPG con su miniatura.
import { api } from './api.js';
import { esc, img, modal, aviso } from './ui.js';

const GRANDE = 1200;
const MINI = 360;

function cargarImagen(src) {
  return new Promise((resolve, reject) => {
    const i = new Image();
    i.onload = () => resolve(i);
    i.onerror = () => reject(new Error('No se pudo leer la imagen.'));
    i.src = src;
  });
}

function aJpg(fuente, lado, calidad) {
  const w = fuente.naturalWidth || fuente.videoWidth || fuente.width;
  const h = fuente.naturalHeight || fuente.videoHeight || fuente.height;
  const escala = Math.min(1, lado / Math.max(w, h));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w * escala));
  c.height = Math.max(1, Math.round(h * escala));
  const ctx = c.getContext('2d');
  // Fondo blanco: las fotos PNG con transparencia no quedan negras.
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(fuente, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', calidad);
}

export async function guardarDesdeFuente(fuente) {
  const datos = aJpg(fuente, GRANDE, 0.86);
  const miniatura = aJpg(fuente, MINI, 0.8);
  const r = await api('imagenes.guardar', { datos, miniatura });
  return r.nombre;
}

export async function guardarArchivo(archivo) {
  if (!archivo || !/^image\//.test(archivo.type)) throw new Error('Ese archivo no es una imagen.');
  const url = URL.createObjectURL(archivo);
  try {
    const i = await cargarImagen(url);
    return await guardarDesdeFuente(i);
  } finally {
    URL.revokeObjectURL(url);
  }
}

// Cámara del computador.
export function tomarFoto() {
  return new Promise((resolve) => {
    let stream = null;
    const m = modal({
      titulo: 'Tomar foto',
      clase: 'modal-camara',
      contenido: `<div class="camara"><video autoplay playsinline muted></video><p class="nota" data-estado>Encendiendo la cámara…</p></div>`,
      botones: `<button class="btn" data-cerrar>Cancelar</button><button class="btn btn-primario" data-disparar disabled>📸 Tomar foto</button>`,
      alCerrar: (v) => { if (stream) stream.getTracks().forEach((t) => t.stop()); resolve(v || null); },
    });
    const video = m.el.querySelector('video');
    navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 1280 }, height: { ideal: 960 } }, audio: false })
      .then((s) => {
        stream = s;
        video.srcObject = s;
        m.el.querySelector('[data-estado]').textContent = 'Acomoda la prenda y toma la foto.';
        m.el.querySelector('[data-disparar]').disabled = false;
      })
      .catch(() => { m.el.querySelector('[data-estado]').textContent = 'No se encontró una cámara en este computador.'; });
    m.el.querySelector('[data-disparar]').addEventListener('click', async () => {
      try {
        const nombre = await guardarDesdeFuente(video);
        m.cerrar(nombre);
      } catch (e) { if (!e.mostrado) aviso(e.message, 'error'); }
    });
  });
}

// Recuadro de foto reutilizable. Devuelve { el, valor() } y avisa con alCambiar(nombre).
export function selectorFoto({ valor = '', alCambiar, texto = 'Agregar foto', chico = false } = {}) {
  const el = document.createElement('div');
  el.className = 'selector-foto' + (chico ? ' chico' : '');
  el.tabIndex = 0;
  let actual = valor || '';
  const pintar = () => {
    el.innerHTML = actual
      ? `<img src="${img(actual, chico)}" alt="Foto">
         <div class="selector-acciones">
           <button type="button" class="btn-mini" data-cambiar title="Cambiar foto">Cambiar</button>
           ${chico ? '' : '<button type="button" class="btn-mini" data-camara title="Tomar foto con la cámara">Cámara</button>'}
           <button type="button" class="btn-mini peligro" data-quitar title="Quitar foto">Quitar</button>
         </div>`
      : `<div class="selector-vacio">
           <span class="selector-icono">＋</span>
           <span>${esc(texto)}</span>
           ${chico ? '' : `<small>Clic, arrastra o pega (Ctrl+V)</small>
           <button type="button" class="btn-mini" data-camara>Usar cámara</button>`}
         </div>`;
  };
  const poner = (nombre) => {
    if (!nombre) return;
    actual = nombre;
    pintar();
    alCambiar && alCambiar(actual);
  };
  const elegir = () => {
    const i = document.createElement('input');
    i.type = 'file';
    i.accept = 'image/*';
    i.onchange = async () => {
      if (!i.files[0]) return;
      el.classList.add('cargando');
      try { poner(await guardarArchivo(i.files[0])); } catch (e) { if (!e.mostrado) aviso(e.message, 'error'); }
      el.classList.remove('cargando');
    };
    i.click();
  };
  el.addEventListener('click', async (e) => {
    e.stopPropagation();
    if (e.target.closest('[data-quitar]')) {
      actual = '';
      pintar();
      alCambiar && alCambiar('');
      return;
    }
    if (e.target.closest('[data-camara]')) { poner(await tomarFoto()); return; }
    elegir();
  });
  el.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); elegir(); } });
  el.addEventListener('dragover', (e) => { e.preventDefault(); el.classList.add('arrastrando'); });
  el.addEventListener('dragleave', () => el.classList.remove('arrastrando'));
  el.addEventListener('drop', async (e) => {
    e.preventDefault();
    el.classList.remove('arrastrando');
    const f = [...e.dataTransfer.files].find((x) => /^image\//.test(x.type));
    if (!f) return aviso('Suelta un archivo de imagen.', 'error');
    el.classList.add('cargando');
    try { poner(await guardarArchivo(f)); } catch (er) { if (!er.mostrado) aviso(er.message, 'error'); }
    el.classList.remove('cargando');
  });
  el.addEventListener('paste', async (e) => {
    const item = [...(e.clipboardData || {}).items || []].find((x) => /^image\//.test(x.type));
    if (!item) return;
    e.preventDefault();
    el.classList.add('cargando');
    try { poner(await guardarArchivo(item.getAsFile())); } catch (er) { if (!er.mostrado) aviso(er.message, 'error'); }
    el.classList.remove('cargando');
  });
  pintar();
  return { el, valor: () => actual, enfocar: () => el.focus(), poner };
}
