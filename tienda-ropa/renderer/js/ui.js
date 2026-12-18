// Utilidades de pantalla: formato de pesos, ventanas emergentes, avisos y fotos.

export const $ = (sel, raiz = document) => raiz.querySelector(sel);
export const $$ = (sel, raiz = document) => [...raiz.querySelectorAll(sel)];

export function esc(v) {
  return String(v == null ? '' : v)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

const fmtPesos = new Intl.NumberFormat('es-CO', { maximumFractionDigits: 0 });
export const pesos = (n) => '$ ' + fmtPesos.format(Math.round(Number(n) || 0));
export const numero = (n) => fmtPesos.format(Number(n) || 0);
export const porcentaje = (n) => (Number(n) * 100).toLocaleString('es-CO', { maximumFractionDigits: 1 }) + ' %';

// Lee «$ 12.500» o «12500» como número.
export function leerPesos(v) {
  const n = Number(String(v == null ? '' : v).replace(/[^\d-]/g, ''));
  return Number.isFinite(n) ? n : 0;
}

const dos = (n) => String(n).padStart(2, '0');
export function hoy(d = new Date()) {
  return `${d.getFullYear()}-${dos(d.getMonth() + 1)}-${dos(d.getDate())}`;
}
export function sumarDias(dia, n) {
  const d = new Date(dia + 'T12:00:00');
  d.setDate(d.getDate() + n);
  return hoy(d);
}
const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const DIAS = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];
export function fechaCorta(f) {
  if (!f) return '';
  const [d, h] = String(f).split(' ');
  const [a, m, dia] = d.split('-').map(Number);
  return `${dia} ${MESES[m - 1]} ${a}${h ? ' · ' + hora(f) : ''}`;
}
export function hora(f) {
  const h = String(f).split(' ')[1] || '';
  let [hh, mm] = h.split(':').map(Number);
  const am = hh < 12 ? 'a. m.' : 'p. m.';
  hh = hh % 12 || 12;
  return `${hh}:${dos(mm)} ${am}`;
}
export function diaLargo(dia) {
  const d = new Date(dia + 'T12:00:00');
  return `${DIAS[d.getDay()]} ${d.getDate()} ${MESES[d.getMonth()]} ${d.getFullYear()}`;
}

export const img = (nombre, miniatura = true) => (nombre ? `tienda://img/${miniatura ? 't_' : ''}${nombre}` : '');

// Foto o, si no hay, un recuadro con la inicial.
export function foto(nombre, texto = '', clase = '') {
  if (nombre) return `<img class="foto ${clase}" src="${img(nombre)}" alt="" loading="lazy" draggable="false">`;
  const ini = esc((String(texto).trim()[0] || '·').toUpperCase());
  return `<span class="foto foto-vacia ${clase}" aria-hidden="true">${ini}</span>`;
}

export function varianteTexto(v) {
  return [v.talla && `Talla ${v.talla}`, v.color].filter(Boolean).join(' · ');
}

// ---------- Avisos ----------
export function aviso(texto, tipo = 'ok', ms = 3200) {
  const caja = $('#avisos');
  const el = document.createElement('div');
  el.className = `aviso aviso-${tipo}`;
  el.textContent = texto;
  caja.appendChild(el);
  setTimeout(() => el.classList.add('salir'), ms);
  setTimeout(() => el.remove(), ms + 400);
}

// ---------- Ventanas emergentes ----------
let pila = [];
export function modal({ titulo = '', contenido = '', clase = '', alCerrar, botones = '' } = {}) {
  const fondo = document.createElement('div');
  fondo.className = 'modal-fondo';
  fondo.innerHTML = `
    <div class="modal ${clase}" role="dialog" aria-modal="true" aria-label="${esc(titulo)}">
      <header class="modal-cab">
        <h2>${esc(titulo)}</h2>
        <button type="button" class="btn-icono cerrar" data-cerrar aria-label="Cerrar">✕</button>
      </header>
      <div class="modal-cuerpo">${contenido}</div>
      ${botones ? `<footer class="modal-pie">${botones}</footer>` : ''}
    </div>`;
  $('#modales').appendChild(fondo);
  const anterior = document.activeElement;
  const m = {
    el: fondo.querySelector('.modal'),
    cerrar(valor) {
      if (!fondo.isConnected) return;
      fondo.remove();
      pila = pila.filter((x) => x !== m);
      if (anterior && anterior.focus) anterior.focus();
      if (alCerrar) alCerrar(valor);
    },
  };
  fondo.addEventListener('mousedown', (e) => { if (e.target === fondo) m.cerrar(); });
  fondo.addEventListener('click', (e) => { if (e.target.closest('[data-cerrar]')) m.cerrar(); });
  pila.push(m);
  requestAnimationFrame(() => {
    const primero = m.el.querySelector('[autofocus], input:not([type=hidden]):not([disabled]), select, textarea, .btn-primario');
    if (primero) primero.focus();
  });
  return m;
}

export function cerrarTodos() {
  [...pila].reverse().forEach((m) => m.cerrar());
}

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && pila.length) {
    e.preventDefault();
    pila[pila.length - 1].cerrar();
  }
});

export function confirmar(mensaje, { titulo = 'Confirmar', si = 'Sí', no = 'Cancelar', peligro = false } = {}) {
  return new Promise((resolve) => {
    const m = modal({
      titulo,
      clase: 'modal-chico',
      contenido: `<p class="mensaje">${esc(mensaje)}</p>`,
      botones: `<button class="btn" data-cerrar>${esc(no)}</button>
        <button class="btn ${peligro ? 'btn-peligro' : 'btn-primario'}" data-si>${esc(si)}</button>`,
      alCerrar: (v) => resolve(v === true),
    });
    m.el.querySelector('[data-si]').addEventListener('click', () => m.cerrar(true));
    m.el.querySelector('[data-si]').focus();
  });
}

export function pedirTexto(mensaje, { titulo = '', valor = '', placeholder = '', si = 'Aceptar', requerido = true } = {}) {
  return new Promise((resolve) => {
    const m = modal({
      titulo,
      clase: 'modal-chico',
      contenido: `<form class="form" data-f><label>${esc(mensaje)}<input name="v" value="${esc(valor)}" placeholder="${esc(placeholder)}" ${requerido ? 'required' : ''} autofocus></label></form>`,
      botones: `<button class="btn" data-cerrar>Cancelar</button><button class="btn btn-primario" data-si>${esc(si)}</button>`,
      alCerrar: (v) => resolve(typeof v === 'string' ? v : null),
    });
    const enviar = (e) => {
      e && e.preventDefault();
      const v = m.el.querySelector('input').value.trim();
      if (requerido && !v) return;
      m.cerrar(v);
    };
    m.el.querySelector('[data-f]').addEventListener('submit', enviar);
    m.el.querySelector('[data-si]').addEventListener('click', enviar);
  });
}

// Vista ampliada de una foto.
export function verFoto(nombre, titulo = '') {
  if (!nombre) return;
  modal({ titulo, clase: 'modal-foto', contenido: `<img src="${img(nombre, false)}" alt="${esc(titulo)}">` });
}

export function debounce(fn, ms = 200) {
  let t;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}

// Campo de dinero: muestra puntos de miles mientras se escribe.
export function campoPesos(input) {
  const formatear = () => {
    const n = leerPesos(input.value);
    const pos = input.value.length - input.selectionStart;
    input.value = input.value.trim() === '' ? '' : numero(n);
    const nueva = Math.max(input.value.length - pos, 0);
    try { input.setSelectionRange(nueva, nueva); } catch (_) { /* campo oculto */ }
  };
  input.addEventListener('input', formatear);
  input.addEventListener('focus', () => setTimeout(() => input.select(), 0));
  if (input.value) input.value = numero(leerPesos(input.value));
}

export function prepararCamposPesos(raiz) {
  $$('input[data-pesos]', raiz).forEach((i) => { if (!i.dataset.listo) { i.dataset.listo = '1'; campoPesos(i); } });
}

export function csv(filas, columnas) {
  const c = (v) => {
    const s = String(v == null ? '' : v);
    return /[";\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  // Punto y coma: así lo abre Excel en español sin pedir nada.
  return [columnas.map((x) => c(x.titulo)).join(';'), ...filas.map((f) => columnas.map((x) => c(x.valor(f))).join(';'))].join('\r\n');
}
